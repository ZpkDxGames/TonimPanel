package instances

import (
	"context"
	"errors"
	"testing"
	"time"
	"tonimpanel/daemon/internal/files"
)

func TestMaintenanceSerializesWithStorageSampler(t *testing.T) {
	m := &Manager{items: map[string]*entry{"lab": {config: Config{ID: "lab", Directory: "/synthetic-unreachable", Device: 1, Inode: 2}}}}
	target := m.storageTargets()[0]
	now := time.Now()
	s := &StorageSampler{manager: m, samples: map[string]storageRecord{"lab": {target: target, at: now, size: files.StorageSize{Bytes: 123}}}}
	attempts := map[string]storageAttempt{}
	m.diskScan.Lock()
	if _, e := m.MaintenanceInventory(context.Background(), "lab"); !errors.Is(e, files.Conflict) {
		m.diskScan.Unlock()
		t.Fatalf("competing scan: %v", e)
	}
	s.collect(context.Background(), attempts)
	m.diskScan.Unlock()
	if _, ok := attempts["lab"]; ok {
		t.Fatal("skipped sampler consumed its cadence")
	}
	if cached := s.View(now).Instances[0]; cached.SizeBytes == nil || *cached.SizeBytes != 123 {
		t.Fatal("skipped sampler discarded last valid measurement")
	}
}
