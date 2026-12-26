package panel

import (
	"errors"
	"io"
	"net/http"

	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
)

// accessWhitelist is routed exclusively inside ServeHTTP's authenticated owner
// and same-origin mutation gate. No endpoint accepts an instance ID or path.
func (p *Panel) accessWhitelist(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		reject(w, 405)
		return
	}
	if r.URL.RawQuery != "" {
		reject(w, 400)
		return
	}
	id, protected := p.WhitelistInstanceID, p.WhitelistProtectedNames
	enabled := p.Instances != nil && contracts.ValidWhitelistConfig(id, protected)
	unavailable := func(reason string) {
		out := contracts.AccessWhitelistSnapshot{Players: []contracts.AccessWhitelistEntry{}, Reason: &reason}
		if contracts.InstanceID.MatchString(id) {
			out.InstanceID = &id
		}
		output(w, http.StatusOK, out)
	}
	if r.Method == http.MethodGet {
		if !enabled {
			unavailable("Network nickname whitelist integration is not configured.")
			return
		}
		out, err := p.Instances.AccessWhitelist(id, protected)
		if err != nil {
			unavailable("Configured Velocity whitelist is unavailable or unsafe. Check the file, owner protection and instance configuration; then refresh.")
			return
		}
		output(w, http.StatusOK, out)
		return
	}
	if !enabled {
		reject(w, 409)
		return
	}
	var req contracts.AccessWhitelistMutation
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	if err != nil || contracts.DecodeAccessWhitelistMutation(body, &req) != nil || req.Validate() != nil {
		reject(w, 400)
		return
	}
	out, err := p.Instances.MutateAccessWhitelist(id, protected, req)
	switch {
	case errors.Is(err, instances.ErrWhitelistProtected):
		reject(w, 403)
	case err != nil:
		reject(w, 409)
	default:
		output(w, http.StatusOK, out)
	}
}
