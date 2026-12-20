package instances

import (
	"database/sql"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"sort"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

func (m *Manager) Summary(id, host string) (c.ApiInstanceSummary, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.summary(id, host)
}
func (m *Manager) summary(id, host string) (c.ApiInstanceSummary, error) {
	var v c.ApiInstanceSummary
	en := m.items[id]
	if en == nil {
		return v, sql.ErrNoRows
	}
	s := en.config
	v.Id, v.Name, v.Edition, v.Software, v.Version = id, s.Name, s.Edition, s.Software, s.Version
	v.Status = en.status
	if s.Edition == "java" && en.child != nil && time.Since(en.heartbeat) < 10*time.Second {
		d := en.deep
		v.Capabilities.DeepMetricsAdapter = true
		v.GameMetrics = c.ApiInstanceSummaryGameMetrics{Tps: &d.TPS, MsptAvg: &d.Avg, P95: &d.P95, Chunks: &d.Chunks, Entities: &d.Entities}
	}
	if state := en.management(); state.Connected {
		v.Capabilities.ManagementProtocol = true
		count := uint64(len(state.Online))
		v.Players.Online = &count
		v.Players.Max = &state.Max
	}
	if s.Edition == "bedrock" {
		v.Players.Online, v.Players.Max = en.bedrockCounts()
		if !m.profile().supports(s) {
			reason := "Bedrock runtime unavailable"
			v.StatusReason = &reason
		}
	}
	v.RuntimeDriver = "local_process"
	v.Exposure = s.Exposure
	if s.Exposure == "private" {
		host = "127.0.0.1"
	}
	v.Address = fmt.Sprintf("%s:%d", host, s.Port)
	v.UptimeSeconds = en.metrics.UptimeSeconds
	if en.child != nil {
		pid := uint64(en.child.PID())
		v.PID = &pid
	}
	v.Resources.CpuPercent = en.metrics.CPUPercent
	v.Resources.RamUsedBytes = en.metrics.RSSBytes
	v.Resources.RamAllocatedBytes = uint64(s.MaxRAMMB) << 20
	if cr := en.crash; cr != nil {
		r := &c.CrashRecord{Signal: cr.Signal, CrashedAt: cr.At, Lines: append([]string{}, cr.Lines...)}
		if cr.ExitCode != nil {
			n := uint64(*cr.ExitCode)
			r.ExitCode = &n
		}
		v.LastCrash = r
	}
	var total int
	for _, other := range m.items {
		if other.child != nil {
			total += other.config.MaxRAMMB
		}
	}
	v.HeadroomWarning = total > 21*1024
	return v, nil
}
func (m *Manager) List(host string) c.ApiInstanceList {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := c.ApiInstanceList{Instances: []c.ApiInstanceSummary{}}
	for id := range m.items {
		v, _ := m.summary(id, host)
		out.Instances = append(out.Instances, v)
	}
	sort.Slice(out.Instances, func(i, j int) bool { return out.Instances[i].Id < out.Instances[j].Id })
	return out
}
func (m *Manager) Update(id string, in c.ApiInstanceUpdate) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return sql.ErrNoRows
	}
	if en.busy || en.child != nil {
		return ErrState
	}
	cfg := en.config
	cfg.Name = in.Name
	cfg.MinRAMMB = int(in.MinRamMb)
	cfg.MaxRAMMB = int(in.MaxRamMb)
	cfg.AutoRestart = in.AutoRestart
	if err := cfg.validate(); err != nil {
		return err
	}
	_, err := m.db.Exec("UPDATE instances SET name=?,min_ram_mb=?,max_ram_mb=?,auto_restart=? WHERE id=?", cfg.Name, cfg.MinRAMMB, cfg.MaxRAMMB, cfg.AutoRestart, id)
	if err == nil {
		en.config = cfg
	}
	return err
}
func (m *Manager) Delete(id, name string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return sql.ErrNoRows
	}
	if en.busy || en.child != nil || en.config.Name != name || m.closed {
		return ErrState
	}
	dir, e := m.layout.directory(en.config)
	if e != nil {
		return e
	}
	dir.Close()
	tx, e := m.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if _, e = tx.Exec("DELETE FROM instance_events WHERE instance_id=?", id); e != nil {
		return e
	}
	if _, e = tx.Exec("DELETE FROM instances WHERE id=?", id); e != nil {
		return e
	}
	if _, e = tx.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,'instance.delete','Directory retired by owner','success')", time.Now().UTC().Format(time.RFC3339Nano), id); e != nil {
		return e
	}
	root := int(m.layout.root.Fd())
	retired := fmt.Sprintf(".retired-%s-%d", id, time.Now().UnixNano())
	if e = unix.Renameat2(root, id, root, retired, unix.RENAME_NOREPLACE); e != nil {
		return e
	}
	if e = tx.Commit(); e != nil {
		return errors.Join(e, unix.Renameat2(root, retired, root, id, unix.RENAME_NOREPLACE))
	}
	delete(m.items, id)
	m.footprintRevision++
	return nil
}

func (m *Manager) Totals() *c.WsVpsTelemetryPayloadInstancesSummary {
	m.mu.Lock()
	defer m.mu.Unlock()
	v := &c.WsVpsTelemetryPayloadInstancesSummary{TotalPlayers: new(uint64)}
	for _, en := range m.items {
		switch en.status {
		case "online":
			v.Online++
		case "offline":
			v.Offline++
		case "crashed":
			v.Crashed++
		case "degraded":
			v.Degraded++
		default:
			v.Transitioning++
		}
		// Only backend worlds count here. Proxy players overlap and a proxy
		// without management must not invalidate the Paper/Fabric total.
		if en.child != nil && en.config.Software != "velocity" && v.TotalPlayers != nil {
			if en.config.Edition == "bedrock" {
				count, _ := en.bedrockCounts()
				if count == nil {
					v.TotalPlayers = nil
				} else {
					*v.TotalPlayers += *count
				}
			} else if state := en.management(); state.Connected {
				*v.TotalPlayers += uint64(len(state.Online))
			} else {
				v.TotalPlayers = nil
			}
		}
	}
	return v
}
