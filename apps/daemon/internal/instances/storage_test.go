package instances

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
	"tonimpanel/daemon/internal/files"
)

func TestStorageCacheIsReadOnlyAndExpires(t *testing.T) {
	m := &Manager{items: map[string]*entry{
		"mc": {config: Config{ID: "mc", Directory: "/nonexistent", Device: 2, Inode: 4}},
	}}
	// There is deliberately no Layout or DB: a poll may only read memory.
	finished := time.Now().UTC()
	s := &StorageSampler{manager: m, samples: make(map[string]storageRecord)}
	assertUnavailable := func(now time.Time) {
		t.Helper()
		rows := s.View(now).Instances
		if len(rows) != 1 || rows[0].InstanceID != "mc" || rows[0].SampledAt != nil || rows[0].SizeBytes != nil || rows[0].FilesystemAvailableBytes != nil || rows[0].Worlds != nil {
			t.Fatalf("want one explicitly unavailable sample, got %+v", rows)
		}
	}
	assertUnavailable(finished)
	available := uint64(2000)
	s.samples["mc"] = storageRecord{
		target: storageIdentity{false, "mc", "/nonexistent", 2, 4},
		at:     finished, size: files.StorageSize{Bytes: 1000, FilesystemAvailableBytes: &available, Worlds: []files.WorldSize{}},
	}
	row := s.View(finished.Add(time.Second)).Instances[0]
	if row.SizeBytes == nil || *row.SizeBytes != 1000 || row.SampledAt == nil || row.Worlds == nil || len(*row.Worlds) != 0 || row.FilesystemAvailableBytes == nil || *row.FilesystemAvailableBytes != 2000 {
		t.Fatalf("want fresh allocated size, free space and empty measured worlds, got %+v", row)
	}
	assertUnavailable(finished.Add(storageExpires))
	m.items["mc"].config.Inode++
	assertUnavailable(finished.Add(time.Second))
}

func TestStorageCacheClearsOnReadFailure(t *testing.T) {
	root := t.TempDir()
	if err := os.Chmod(root, 0700); err != nil {
		t.Fatal(err)
	}
	layout, err := OpenLayout(root)
	if err != nil {
		t.Fatal(err)
	}
	defer layout.Close()
	c, err := layout.create("mc")
	if err != nil {
		t.Fatal(err)
	}
	c.ID = "mc"
	fileName := filepath.Join(c.Directory, "file.txt")
	if err = os.WriteFile(fileName, []byte("readable metadata"), 0600); err != nil {
		t.Fatal(err)
	}
	m := &Manager{layout: layout, items: map[string]*entry{"mc": {config: c}}}
	s := &StorageSampler{manager: m, samples: make(map[string]storageRecord)}
	s.collect(context.Background(), nil)
	if r := s.View(time.Now()).Instances[0]; r.SampledAt == nil || r.SizeBytes == nil {
		t.Fatalf("first scan did not publish a measurement: %+v", r)
	}
	if err = os.Rename(c.Directory, c.Directory+".removed"); err != nil {
		t.Fatal(err)
	}
	s.collect(context.Background(), nil)
	if r := s.View(time.Now()).Instances[0]; r.SampledAt != nil || r.SizeBytes != nil || r.Worlds != nil {
		t.Fatalf("failed scan left previous numbers visible: %+v", r)
	}
}
