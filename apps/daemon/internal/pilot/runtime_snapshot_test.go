package pilot

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tonimpanel/daemon/internal/contracts"
)

func TestRuntimeProjection(t *testing.T) {
	now := time.Now().UTC()
	at := func(d time.Duration) string { return now.Add(d).Format(time.RFC3339Nano) }
	id := strings.Repeat("ab", 32)
	start := at(-time.Minute)
	count, max := uint64(0), uint64(20)
	rss, cpu := uint64(125356), 12.4
	sample := RuntimeSnapshot{ID: id, Version: "1.26.71.1", State: "running", StartedAt: start, ObservedAt: at(-time.Second),
		Console:    &ConsoleEvidence{Generation: start, ReadyAt: at(-30 * time.Second), CheckedAt: at(-2 * time.Second)},
		Population: &PopulationEvidence{Generation: start, CheckedAt: at(-2 * time.Second), Source: "console_list", Online: &count, Max: &max},
		Resources:  &ResourceEvidence{Generation: start, CheckedAt: at(-time.Second), CPU: &cpu, RSS: &rss}}
	out, ok := runtimeStatus(sample, id, sample.Version, now)
	if !ok || out.Status != "online" || out.Players.Online == nil || *out.Players.Online != 0 || out.CPU == nil || out.RSS == nil || out.RTT != nil {
		t.Fatalf("%+v", out)
	}
	body, e := json.Marshal(out)
	var validated contracts.PilotStatus
	if e != nil || contracts.Decode(body, &validated) != nil || strings.Contains(string(body), id) {
		t.Fatalf("invalid/private projection %s", body)
	}
	sample.Population.Generation = at(-2 * time.Minute)
	out, ok = runtimeStatus(sample, id, sample.Version, now)
	if !ok || out.Status != "online" || out.Players.Online != nil || out.Players.Max != nil {
		t.Fatalf("old counts: %+v", out)
	}
	body, _ = json.Marshal(out)
	if e := contracts.Decode(body, &validated); e != nil {
		t.Fatal(e)
	}
	sample.Console.CheckedAt = at(-time.Minute)
	sample.Resources.CheckedAt = at(-time.Minute)
	out, ok = runtimeStatus(sample, id, sample.Version, now)
	if !ok || out.Status != "degraded" || out.CPU != nil || out.RSS != nil || out.Players.Online != nil {
		t.Fatalf("stale observations %+v", out)
	}
	sample.ObservedAt = at(time.Second)
	if _, ok := runtimeStatus(sample, id, sample.Version, now); ok {
		t.Fatal("future sample accepted")
	}
	sample.ObservedAt = at(-time.Minute)
	if _, ok := runtimeStatus(sample, id, sample.Version, now); ok {
		t.Fatal("stale sample accepted")
	}
}
func TestRuntimeSnapshotRejectsUnverifiedOrAmbiguousClaims(t *testing.T) {
	for _, bad := range []string{
		`{"container_id":"x","container_id":"y"}`,
		`{"console":{"generation":"a","generation":"b"}}`,
		`{"authenticated_join":true}`,
		`{"Container_ID":"x"}`,
		`{"status":"online"}`,
		`{"console":{"lines":"sensitive content"}}`,
		`{}` + strings.Repeat(" ", 2048),
		`{}{}`,
	} {
		if _, e := decodeSnapshot(strings.NewReader(bad)); e == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	src := RuntimeSnapshot{ID: "test", Version: "1.2.3", State: "offline", ObservedAt: time.Now().UTC().Format(time.RFC3339Nano)}
	b, _ := json.Marshal(src)
	got, e := decodeSnapshot(strings.NewReader(string(b)))
	if e != nil || got != src {
		t.Fatalf("%+v %v", got, e)
	}
}
func TestRuntimeSnapshotFilesystemProvenance(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, runtimeReport)
	uid := uint32(os.Geteuid())
	if err := os.WriteFile(file, []byte("{}"), 0640); err != nil {
		t.Fatal(err)
	}
	f, e := openObserverFile(dir, runtimeReport, uid)
	if e != nil {
		t.Fatal(e)
	}
	f.Close()
	if _, e := openObserverFile(dir, runtimeReport, uid+1); e == nil {
		t.Fatal("wrong UID trusted")
	}
	if e := os.Chmod(file, 0660); e != nil {
		t.Fatal(e)
	}
	if _, e := openObserverFile(dir, runtimeReport, uid); e == nil {
		t.Fatal("group-writable source trusted")
	}
	if e := os.Remove(file); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink("other", file); e != nil {
		t.Fatal(e)
	}
	if _, e := openObserverFile(dir, runtimeReport, uid); e == nil {
		t.Fatal("symlink source trusted")
	}
}
