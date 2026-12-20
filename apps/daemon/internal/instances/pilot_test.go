package instances

import (
	"testing"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

func TestPilotProjection(t *testing.T) {
	n, max, latency := uint64(0), uint64(10), 1.5
	entryOne := &entry{config: Config{ID: c.PilotID, Edition: "bedrock", Software: "bds", Version: "1.26.60.1"}, status: "online", child: &process{}, statusProbe: proxyStatus{at: time.Now(), online: &n, max: &max, rtt: &latency}}
	m := Manager{items: map[string]*entry{c.PilotID: entryOne}}
	if s, ok := m.PilotStatus(); !ok || s.Players.Online == nil || *s.Players.Online != 0 || s.Updates != "disabled" {
		t.Fatal("missing observed zero")
	}
	entryOne.statusProbe.at = time.Now().Add(-16 * time.Second)
	if s, ok := m.PilotStatus(); !ok || s.Status != "degraded" || s.Players.Online != nil || s.RTT != nil {
		t.Fatal("stale counts exposed")
	}
	m.mu.Lock()
	_, ok := m.PilotStatus()
	m.mu.Unlock()
	if ok {
		t.Fatal("read during launch")
	}
	m.items["second"] = entryOne
	if _, ok := m.PilotStatus(); ok {
		t.Fatal("not a single pilot")
	}
	delete(m.items, "second")
	entryOne.config.Edition = "java"
	if _, ok := m.PilotStatus(); ok {
		t.Fatal("accepted Java")
	}
}
