package instances

import (
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

// PilotStatus samples only the private worker's fixed instance. Do not queue
// readers behind a long game launch or advertise stale discovery as healthy.
func (m *Manager) PilotStatus() (c.PilotStatus, bool) {
	if !m.mu.TryLock() {
		return c.PilotStatus{}, false
	}
	defer m.mu.Unlock()
	en := m.items[c.PilotID]
	if en == nil || en.config.Edition != "bedrock" || en.config.Software != "bds" || len(m.items) != 1 {
		return c.PilotStatus{}, false
	}
	now := time.Now().UTC()
	s := c.PilotStatus{ID: c.PilotID, Version: en.config.Version, Status: en.status, ObservedAt: now.Format(time.RFC3339Nano), Updates: "disabled"}
	if en.child != nil && (s.Status == "online" || s.Status == "degraded") {
		s.CPU, s.RSS = en.metrics.CPUPercent, en.metrics.RSSBytes
	}
	if s.Status == "online" {
		probe := en.statusProbe
		age := now.Sub(probe.at)
		if en.child == nil || age < 0 || age >= statusTTL || probe.online == nil || probe.max == nil || probe.rtt == nil || *probe.online > *probe.max {
			s.Status = "degraded"
		} else {
			s.ObservedAt = probe.at.UTC().Format(time.RFC3339Nano)
			s.Players.Online, s.Players.Max, s.RTT = probe.online, probe.max, probe.rtt
		}
	}
	return s, true
}
