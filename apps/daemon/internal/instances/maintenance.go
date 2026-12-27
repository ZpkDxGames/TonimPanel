package instances

import (
	"context"
	"database/sql"
	"time"
	"tonimpanel/daemon/internal/files"
)

const maintenanceScanLimit = 1500 * time.Millisecond
const maintenanceEntryLimit = 12000

// MaintenanceInventory is an explicit request only. It shares the bounded
// filesystem worker with the existing background storage measurements.
func (m *Manager) MaintenanceInventory(ctx context.Context, id string) (files.MaintenanceInventory, error) {
	if !m.diskScan.TryLock() {
		return files.MaintenanceInventory{}, files.Conflict
	}
	defer m.diskScan.Unlock()
	m.mu.Lock()
	en := m.items[id]
	if en == nil || m.closed {
		m.mu.Unlock()
		return files.MaintenanceInventory{}, sql.ErrNoRows
	}
	cfg := en.config
	if en.busy {
		m.mu.Unlock()
		return files.MaintenanceInventory{}, files.Conflict
	}
	m.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, maintenanceScanLimit)
	defer cancel()
	bedrock := cfg.Edition == "bedrock"
	root, e := m.layout.directory(cfg)
	if e != nil {
		return files.UnavailableMaintenance(id, bedrock), nil
	}
	defer root.Close()
	j := files.New(root, cfg.secret)
	if bedrock {
		j = files.NewBedrock(root)
	}
	vault, unavailable := files.OpenMaintenanceVault(m.layout.root, id, cfg.Device, cfg.Inode)
	if vault != nil {
		defer vault.Close()
	}
	result := j.MeasureMaintenance(ctx, id, cfg.JarFile, vault, unavailable, maintenanceEntryLimit)
	m.mu.Lock()
	defer m.mu.Unlock()
	current := m.items[id]
	if m.closed || current == nil || current.config.Device != cfg.Device || current.config.Inode != cfg.Inode || current.config.Directory != cfg.Directory {
		return files.UnavailableMaintenance(id, bedrock), nil
	}
	return result, nil
}
