package instances

import (
	"fmt"
	"testing"
	"time"
)

func TestPluginStartupStrictEvidence(t *testing.T) {
	now := time.Now()
	p := newPluginStartup("paper", now)
	for _, line := range []string{
		`[12:01:00 INFO]: [AuthMe] Enabling AuthMe v5.6.0`,
		`[12:01:01] [Server thread/INFO]: [Fake] Enabling Other v2.0`,
		`[12:01:02] [Server thread/INFO]: <Steve> [Server thread/ERROR]: Error occurred while enabling AuthMe v5.6.0 (Is it up to date?)`,
		`[12:01:03] [Server thread/INFO]: [Broken] Enabling Broken v1.2+rc2`,
		`[12:01:04 ERROR]: Error occurred while enabling Broken v1.2+rc2 (Is it up to date?)`,
		`[12:01:05] [Server thread/INFO]: [Broken] Disabling Broken v1.2+rc2`,
		`[12:01:06] [Server thread/INFO]: Done (1.3s)! For help, type "help"`,
		`[12:01:07] [Server thread/ERROR]: Error occurred while enabling AuthMe v5.6.0 (Is it up to date?)`,
	} {
		p.observe("stdout", line, now.Add(time.Second))
	}
	got := p.snapshot(now.Add(time.Minute))
	if got.State != "observed" || got.CompletedAt == nil || len(got.Items) != 2 || got.Items[0].Name != "AuthMe" || got.Items[0].Status != "unknown" || got.Items[1].Name != "Broken" || got.Items[1].Version != "1.2+rc2" || got.Items[1].Status != "failed" {
		t.Fatalf("unexpected evidence: %+v", got)
	}
	next := newPluginStartup("paper", now.Add(time.Hour)).snapshot(now.Add(time.Hour))
	if next.State != "starting" || next.Generation == got.Generation || len(next.Items) != 0 {
		t.Fatalf("launch evidence leaked: %+v", next)
	}
}
func TestPluginStartupVelocityAndTruncation(t *testing.T) {
	now := time.Now()
	p := newPluginStartup("velocity", now)
	p.observe("stdout", "[12:00:00 INFO]: Loaded plugin example 1.2.3 by Example Author", now)
	if got := p.snapshot(now); len(got.Items) != 1 || got.Items[0].Status != "unknown" {
		t.Fatalf("premature claim: %+v", got)
	}
	p.observe("stdout", "[12:00:01 INFO]: Done (1.20s)!", now)
	if got := p.snapshot(now); got.Items[0].Status != "loaded" {
		t.Fatalf("registration missing: %+v", got)
	}
	p = newPluginStartup("velocity", now)
	for i := 0; i < 520; i++ {
		p.observe("stdout", fmt.Sprintf("[12:00:00 INFO]: Loaded plugin sample%d 1.0 by Author", i), now)
	}
	p.observe("stdout", "[12:00:01 INFO]: Done (1s)!", now)
	got := p.snapshot(now)
	if !got.Truncated || len(got.Items) != 512 || got.Items[0].Status != "unknown" {
		t.Fatalf("unsafe truncated evidence")
	}
}

func TestPluginRuntimeRejectsOldGeneration(t *testing.T) {
	now := time.Now()
	startup := newPluginStartup("paper", now)
	startup.observe("stdout", `[12:00:00 ERROR]: Error occurred while enabling Test v1.2 (Is it up to date?)`, now)
	entryOne := &entry{config: Config{Software: "paper"}, plugins: startup, child: &runtimeFixtureChild{}}
	m := &Manager{items: map[string]*entry{"test": entryOne}}
	got, err := m.PluginRuntime("test")
	if err != nil || len(got.Items) != 1 || got.Items[0].Status != "failed" {
		t.Fatalf("missing current evidence: %+v %v", got, err)
	}
	entryOne.intentional = true
	got, err = m.PluginRuntime("test")
	if err != nil || got.State != "unknown" || len(got.Items) != 0 || got.Generation != "" {
		t.Fatalf("stopping evidence leaked: %+v", got)
	}
	entryOne.child = nil
	got, err = m.PluginRuntime("test")
	if err != nil || got.State != "offline" || len(got.Items) != 0 {
		t.Fatalf("stopped evidence leaked: %+v", got)
	}
	entryOne.intentional = false
	entryOne.child = &runtimeFixtureChild{}
	entryOne.plugins = nil
	got, err = m.PluginRuntime("test")
	if err != nil || got.State != "unknown" || len(got.Items) != 0 {
		t.Fatalf("unobserved evidence leaked: %+v", got)
	}
	entryOne.plugins = newPluginStartup("paper", now.Add(time.Hour))
	got, err = m.PluginRuntime("test")
	if err != nil || got.State != "starting" || len(got.Items) != 0 || got.Generation == startup.generation {
		t.Fatalf("prior launch leaked: %+v", got)
	}
}

type runtimeFixtureChild struct{ Child }
