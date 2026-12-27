package instances

import (
	"database/sql"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"os"
	"tonimpanel/daemon/internal/files"
)

type Workspace struct {
	Jail                    *files.PathJail
	Folder, Name            string
	Platform, Version       string
	Restart                 bool
	Offline, Proxy, Bedrock bool
	vault                   func() (*os.File, error)
	existingVault           func() (*os.File, error)
}

func (w Workspace) Vault() (*os.File, error) { return w.vault() }
func (w Workspace) ExistingVault() (*os.File, error) {
	if w.existingVault == nil {
		return nil, files.Denied
	}
	return w.existingVault()
}

// Reserve an instance without holding the supervisor mutex over disk or network IO.
func (m *Manager) Access(id, action string, fn func(Workspace) error) (err error) {
	m.mu.Lock()
	en := m.items[id]
	if en == nil {
		m.mu.Unlock()
		return sql.ErrNoRows
	}
	if en.busy || m.closed {
		m.mu.Unlock()
		return files.Conflict
	}
	cfg := en.config
	dir, err := m.layout.directory(cfg)
	if err != nil {
		m.mu.Unlock()
		return files.Denied
	}
	defer dir.Close()
	en.busy = true
	offline := en.child == nil && en.status == "offline"
	en.blockStart = offline
	w := Workspace{Bedrock: cfg.Edition == "bedrock", Proxy: cfg.Software == "velocity", Jail: files.New(dir, cfg.secret), Name: cfg.Name, Folder: files.Folder(cfg.Software), Platform: cfg.Software, Version: cfg.Version, Restart: en.dirty, Offline: offline}
	if w.Bedrock {
		w.Jail = files.NewBedrock(dir)
	}
	w.existingVault = func() (*os.File, error) {
		f, unavailable := files.OpenMaintenanceVault(m.layout.root, id, cfg.Device, cfg.Inode)
		if unavailable {
			return nil, files.Denied
		}
		if f == nil {
			return nil, os.ErrNotExist
		}
		return f, nil
	}
	w.vault = func() (*os.File, error) {
		name := fmt.Sprintf(".backups-%s-%d-%d", id, cfg.Device, cfg.Inode)
		root := int(m.layout.root.Fd())
		if e := unix.Mkdirat(root, name, 0700); e != nil && !errors.Is(e, unix.EEXIST) {
			return nil, e
		}
		f, e := openNoLinks(root, name, unix.O_RDONLY|unix.O_DIRECTORY)
		if e != nil {
			return nil, files.Denied
		}
		i, e := f.Stat()
		if e != nil || i.Mode().Perm() != 0700 {
			f.Close()
			return nil, files.Denied
		}
		return f, nil
	}
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		en.busy = false
		en.blockStart = false
		if action == "" {
			return
		}
		result := "failure"
		if err == nil {
			result = "success"
			if en.child != nil && (action == "settings" || action == "upload" || action == "toggle" || action == "text" || action == "delete") {
				en.dirty = true
			}
		}
		err = errors.Join(err, m.audit(id, "files."+action, "Workspace mutation", result))
	}()
	if action != "" {
		if err = m.audit(id, "files."+action, "Workspace request", "requested"); err != nil {
			return err
		}
	}
	return fn(w)
}
