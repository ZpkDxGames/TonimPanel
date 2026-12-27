package panel

import (
	"database/sql"
	"errors"
	"net/http"
	"os"
	"strings"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/recoverycatalog"
)

func recoveryReadOnly(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet {
		reject(w, 405)
		return false
	}
	if r.URL.RawPath != "" || r.URL.RawQuery != "" {
		reject(w, 400)
		return false
	}
	sites := r.Header.Values("Sec-Fetch-Site")
	if len(sites) != 1 || sites[0] != "same-origin" {
		reject(w, 403)
		return false
	}
	return true
}
func (p *Panel) recoveryExternal(w http.ResponseWriter, r *http.Request) {
	if !recoveryReadOnly(w, r) {
		return
	}
	if p.PilotPublisher {
		reject(w, 404)
		return
	}
	if !p.recoveryRead.TryLock() {
		reject(w, 409)
		return
	}
	defer p.recoveryRead.Unlock()
	// Manifest parser returns a fail-closed and path-free status even when the
	// configured input is unavailable. Never surface filesystem error strings.
	result, _ := recoverycatalog.Read(p.RecoveryManifest, p.ManagedInstanceRoot)
	output(w, 200, result)
}
func (p *Panel) recoveryInstance(w http.ResponseWriter, r *http.Request, id, route string) {
	if !recoveryReadOnly(w, r) {
		return
	}
	m := p.Instances
	if m == nil {
		reject(w, 503)
		return
	}
	if route == "maintenance" {
		inventory, e := m.MaintenanceInventory(r.Context(), id)
		if e != nil {
			if errors.Is(e, sql.ErrNoRows) {
				reject(w, 404)
			} else {
				reject(w, 409)
			}
			return
		}
		output(w, 200, inventory)
		return
	}
	if !p.recoveryRegistered.TryLock() {
		reject(w, 409)
		return
	}
	defer p.recoveryRegistered.Unlock()
	instance, e := m.Summary(id, "")
	if e != nil {
		reject(w, 404)
		return
	}
	if strings.EqualFold(instance.Software, "velocity") {
		reject(w, 403)
		return
	}
	var catalogue files.RecoveryCatalog
	e = m.Access(id, "", func(ws instances.Workspace) error {
		if ws.Proxy {
			return files.Denied
		}
		vault, e := ws.ExistingVault()
		if e != nil && !os.IsNotExist(e) {
			return e
		}
		if vault != nil {
			defer vault.Close()
		}
		jail, closeWorld, e := ws.Jail.WorldRoot()
		if e != nil {
			return e
		}
		defer closeWorld()
		catalogue, e = jail.RecoveryCatalog(r.Context(), vault, ws.Offline)
		return e
	})
	switch {
	case errors.Is(e, files.Denied):
		reject(w, 403)
	case errors.Is(e, sql.ErrNoRows):
		reject(w, 404)
	case e != nil:
		reject(w, 409)
	default:
		output(w, 200, catalogue)
	}
}
