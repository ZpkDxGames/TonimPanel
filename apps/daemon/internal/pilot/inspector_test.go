package pilot

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestInspectorGolden(t *testing.T) {
	var v InspectorView
	fixtures := []struct {
		path string
		out  any
	}{{"api_bedrock_console.json", &v.Console}, {"api_bedrock_telemetry.json", &v.Telemetry}}
	for _, fx := range fixtures {
		raw, e := os.ReadFile("../../../../contracts/fixtures/" + fx.path)
		if e != nil || decodeInspection(raw, fx.out) != nil {
			t.Fatalf("bad fixture %s %v", fx.path, e)
		}
		b, e := json.Marshal(fx.out)
		if e != nil {
			t.Fatal(e)
		}
		var left, right any
		if json.Unmarshal(raw, &left) != nil || json.Unmarshal(b, &right) != nil || !reflect.DeepEqual(left, right) {
			t.Fatal("noncanonical wire shape", fx.path)
		}
	}
	now, _ := time.Parse(time.RFC3339, "2026-01-01T00:00:04Z")
	if !v.valid(now) {
		t.Fatal("golden console and telemetry should be a valid inspector view")
	}
	if v.valid(now.Add(time.Minute)) {
		t.Fatal("stale inspection accepted")
	}
	v.Console.Lines[0].Text = "unsafe arbitrary output"
	if v.valid(now) {
		t.Fatal("free text leaked")
	}
}
func TestInspectorDoesNotLeakWorkerConfiguration(t *testing.T) {
	now := time.Now().UTC()
	start := now.Add(-time.Minute).Format(time.RFC3339Nano)
	id := strings.Repeat("a", 64)
	s := RuntimeSnapshot{ID: id, Version: "1.26.71.1", State: "running", StartedAt: start, ObservedAt: now.Format(time.RFC3339Nano)}
	row, ok := inspection(s, id, s.Version, nil, nil, now)
	if !ok {
		t.Fatal("bad synthetic generation")
	}
	view := row.project()
	out, _ := json.Marshal(view)
	if strings.Contains(string(out), id) || strings.Contains(string(out), "container_id") || len(view.Console.Lines) != 0 || view.Telemetry.CommandsAvailable {
		t.Fatal(string(out))
	}
}
