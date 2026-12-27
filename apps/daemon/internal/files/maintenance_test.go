package files

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func maintenanceFixtureWrite(t *testing.T, root, name string, size int) {
	t.Helper()
	p := filepath.Join(root, name)
	if e := os.MkdirAll(filepath.Dir(p), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(p, make([]byte, size), 0600); e != nil {
		t.Fatal(e)
	}
}
func maintenanceFixtureRoot(t *testing.T, dir string) *os.File {
	t.Helper()
	f, e := os.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { f.Close() })
	return f
}
func maintenanceFind(t *testing.T, r MaintenanceInventory, cat string) MaintenanceItem {
	t.Helper()
	for _, item := range r.Items {
		if item.Category == cat {
			return item
		}
	}
	t.Fatalf("missing %s", cat)
	return MaintenanceItem{}
}
func maintenanceExpect(t *testing.T, r MaintenanceInventory, cat, status string, n uint64) {
	t.Helper()
	v := maintenanceFind(t, r, cat)
	if v.Status != status || v.Bytes == nil || *v.Bytes != n {
		t.Fatalf("%s: %+v, want %s/%d", cat, v, status, n)
	}
}
func TestMaintenanceInventoryConfinedCategories(t *testing.T) {
	root, outside, vaultPath := t.TempDir(), t.TempDir(), t.TempDir()
	for n, size := range map[string]int{"survival/level.dat": 4, "survival/region/a.mca": 7, "plugins/A.jar": 3, "plugins/B.jar.disabled": 4, "plugins/A/data.db": 5, "libraries/runtime.jar": 6, "launcher.jar": 8, "cache/sample": 9, "logs/latest.log": 10, "readme.txt": 11, "unknown/not-counted.bin": 10000, "server.properties": 100} {
		maintenanceFixtureWrite(t, root, n, size)
	}
	maintenanceFixtureWrite(t, outside, "outside.dat", 10000)
	if e := os.Symlink(outside, filepath.Join(root, "survival", "escape")); e != nil {
		t.Fatal(e)
	}
	if e := os.Link(filepath.Join(outside, "outside.dat"), filepath.Join(root, "survival", "shared.dat")); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(outside, filepath.Join(root, "plugins", "sub")); e != nil {
		t.Fatal(e)
	}
	// Two registered-looking records, but only one actual matching isolated file.
	for i, entry := range []struct {
		name               string
		actual, registered int
	}{{strings.Repeat("a", 32) + ".tar.zst", 12, 12}, {strings.Repeat("b", 32) + ".tar.zst", 13, 99}} {
		maintenanceFixtureWrite(t, vaultPath, entry.name, entry.actual)
		b := Backup{Name: entry.name, World: "survival", Size: uint64(entry.registered), SHA: strings.Repeat("1", 64), Timestamp: time.Now().UTC().Format(time.RFC3339Nano)}
		data, e := json.Marshal(b)
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(filepath.Join(vaultPath, entry.name+".json"), data, 0600); e != nil {
			t.Fatalf("%d: %v", i, e)
		}
	}
	maintenanceFixtureWrite(t, vaultPath, "unregistered.tar.zst", 1000)
	j := New(maintenanceFixtureRoot(t, root), "")
	result := j.MeasureMaintenance(context.Background(), "test", "launcher.jar", maintenanceFixtureRoot(t, vaultPath), false, 1000)
	if result.Status != "partial" || result.ExcludedEntries < 6 || result.Basis != "apparent-file-bytes" {
		t.Fatalf("coverage not explicit: %+v", result)
	}
	maintenanceExpect(t, result, "worlds", "partial", 11)
	maintenanceExpect(t, result, "plugin-files", "complete", 7)
	maintenanceExpect(t, result, "plugin-data", "partial", 5)
	maintenanceExpect(t, result, "runtime", "complete", 14)
	maintenanceExpect(t, result, "cache", "complete", 9)
	maintenanceExpect(t, result, "logs", "complete", 10)
	maintenanceExpect(t, result, "registered-archives", "partial", 12)
	maintenanceExpect(t, result, "unclassified", "partial", 11)
	if maintenanceFind(t, result, "registered-archives").Protection != "protected" || maintenanceFind(t, result, "logs").Protection != "review-only" {
		t.Fatal("unsafe classification")
	}
}
func TestMaintenanceBudgetAndBedrockScope(t *testing.T) {
	root := t.TempDir()
	maintenanceFixtureWrite(t, root, "worlds/bedrock-world/level.dat", 19)
	maintenanceFixtureWrite(t, root, "worlds/bedrock-world/db/data", 23)
	maintenanceFixtureWrite(t, root, "resource_packs/pack/manifest.json", 31)
	maintenanceFixtureWrite(t, root, "unknown-layer/sentinel", 100)
	j := NewBedrock(maintenanceFixtureRoot(t, root))
	result := j.MeasureMaintenance(context.Background(), "bds", "", nil, false, 1000)
	maintenanceExpect(t, result, "worlds", "complete", 42)
	maintenanceExpect(t, result, "runtime", "complete", 31)
	maintenanceExpect(t, result, "registered-archives", "complete", 0)
	if item := maintenanceFind(t, result, "plugin-files"); item.Status != "unavailable" || item.Bytes != nil {
		t.Fatal("Bedrock should not claim Java plugin sizes")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	stopped := j.MeasureMaintenance(ctx, "bds", "", nil, false, 1000)
	if stopped.Status != "partial" || maintenanceFind(t, stopped, "worlds").Bytes != nil {
		t.Fatalf("cancelled scan shown as zero: %+v", stopped)
	}
	limited := j.MeasureMaintenance(context.Background(), "bds", "", nil, true, 1)
	if limited.Status != "partial" || maintenanceFind(t, limited, "registered-archives").Bytes != nil {
		t.Fatalf("unavailable vault shown as data: %+v", limited)
	}
}
func TestMaintenanceRegistrationMatchesRecovery(t *testing.T) {
	j, v, _, vault := recoveryFixture(t)
	for i, kind := range []string{"valid", "duplicate", "unknown", "uppercase-digest", "zero-size", "reserved-world", "future-time", "escaped-secret"} {
		b := recoverySynthetic(i + 1)
		actual := []byte("four")
		switch kind {
		case "uppercase-digest":
			b.SHA = strings.Repeat("A", 64)
		case "zero-size":
			b.Size = 0
			actual = []byte{}
		case "reserved-world":
			b.World = "plugins"
		case "future-time":
			b.Timestamp = time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano)
			b.Verified = ""
		}
		mustRecovery(t, os.WriteFile(filepath.Join(vault, b.Name), actual, 0600))
		raw, err := json.Marshal(b)
		mustRecovery(t, err)
		data := string(raw)
		switch kind {
		case "duplicate":
			data = strings.TrimSuffix(data, "}") + ",\"size\":4}"
		case "unknown":
			data = strings.TrimSuffix(data, "}") + ",\"unrecognized\":true}"
		case "escaped-secret":
			data = strings.Replace(data, "Manual fixture", "fixture-\\u0073ecret-value", 1)
		}
		mustRecovery(t, os.WriteFile(filepath.Join(vault, b.Name+".json"), []byte(data), 0600))
	}
	c := readRecovery(t, j, v, true)
	registered := 0
	for _, item := range c.Items {
		if item.MetadataState == "registered" {
			registered++
		}
	}
	if !c.Complete || len(c.Items) != 8 || registered != 1 {
		t.Fatal("catalogue accepted contradictory registration")
	}
	inventory := j.MeasureMaintenance(context.Background(), "lab", "server.jar", v, false, 1000)
	maintenanceExpect(t, inventory, "registered-archives", "partial", 4)
	if inventory.ExcludedEntries < 7 {
		t.Fatal("maintenance did not account for excluded registrations")
	}
}
func TestMaintenanceExistingVaultNeverCreatesOrFollows(t *testing.T) {
	root, outside := t.TempDir(), t.TempDir()
	dir := maintenanceFixtureRoot(t, root)
	if vault, unavailable := OpenMaintenanceVault(dir, "lab", 1, 2); vault != nil || unavailable {
		t.Fatal("absent vault should remain absent")
	}
	name := filepath.Join(root, ".backups-lab-1-2")
	if _, err := os.Lstat(name); !os.IsNotExist(err) {
		t.Fatal("inventory created a vault")
	}
	if err := os.Symlink(outside, name); err != nil {
		t.Fatal(err)
	}
	if vault, unavailable := OpenMaintenanceVault(dir, "lab", 1, 2); vault != nil || !unavailable {
		t.Fatal("followed symlink vault")
	}
	if e := os.Remove(name); e != nil {
		t.Fatal(e)
	}
	if e := os.Mkdir(name, 0700); e != nil {
		t.Fatal(e)
	}
	vault, unavailable := OpenMaintenanceVault(dir, "lab", 1, 2)
	if vault == nil || unavailable {
		t.Fatal("existing vault missing")
	}
	vault.Close()
}
