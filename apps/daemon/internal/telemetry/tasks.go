package telemetry

import (
	"context"
	"errors"
	"fmt"
	"os"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
	c "tonimpanel/daemon/internal/contracts"
)

const TaskCadence = 3 * time.Second
const taskScanDeadline = 800 * time.Millisecond
const taskServiceCadence = 15 * time.Second
const taskHistoryWindow = 60 * time.Second
const taskSelectedLimit = 8

// TaskManaged contains only metadata explicitly projected from the manager's
// supervised children (or an authenticated independent Bedrock status feed).
// It must never contain command lines, paths, logs or credentials.
type TaskManaged struct {
	ID, Label, Edition, Software, Version, State string
	PID                                          *uint64
	MemoryLimit, Online, Max                     *uint64
	TPS, MSPT, Latency                           *float64
	Independent                                  bool
	ObservedAt                                   *string
	ContainerCPUPerCore                          *float64
	ContainerMemory                              *uint64
	ObservedRSS                                  *uint64
}

type TaskOptions struct {
	ProcRoot, CgroupRoot string
	PageClockTicks       uint64 // defaults to AT_CLKTCK
	CoreCount            uint64
	SupervisorPID        int
	Managed              func() []TaskManaged
	Independent          func(context.Context) *TaskManaged
	Host                 func() (Sample, bool)
	// Smaller caps are useful for tests. Production defaults are fixed.
	RowLimit int
}

type taskSaved struct {
	ticks       uint64
	read, write *uint64
}
type taskServiceCounters struct{ cpu *uint64 }
type taskHistoryTrack struct {
	points              []c.TaskHistoryPoint
	lastSeen, requested time.Time
	managed             bool
}

type TaskSampler struct {
	cfg               TaskOptions
	serviceSource     taskServiceSource
	serviceAt         time.Time
	services          map[string]taskServiceMeta
	servicesAvailable bool
	prevAt            time.Time
	prevCPU           taskCPU
	prevCPUValid      bool
	prev              map[string]taskSaved
	prevServices      map[string]taskServiceCounters
	collectMu         sync.Mutex // guards sole collector and test invocation, not readers
	mu                sync.RWMutex
	latest            c.TaskSnapshot
	at                time.Time
	history           map[string]*taskHistoryTrack
}

func NewTaskSampler(opt TaskOptions) *TaskSampler {
	if opt.ProcRoot == "" {
		opt.ProcRoot = "/proc"
	}
	if opt.CgroupRoot == "" {
		opt.CgroupRoot = "/sys/fs/cgroup"
	}
	if opt.PageClockTicks == 0 {
		opt.PageClockTicks = taskClockTicks()
	}
	if opt.CoreCount == 0 {
		opt.CoreCount = uint64(runtime.NumCPU())
	}
	if opt.SupervisorPID == 0 {
		opt.SupervisorPID = os.Getpid()
	}
	if opt.RowLimit <= 0 || opt.RowLimit > c.TaskRowLimit {
		opt.RowLimit = c.TaskRowLimit
	}
	source := taskServiceSource(systemdTaskServices)
	// A synthetic proc tree must never discover real host services.
	if opt.ProcRoot != "/proc" {
		source = func(context.Context) (map[string]taskServiceMeta, error) {
			return nil, errors.New("fixture service metadata unavailable")
		}
	}
	return &TaskSampler{cfg: opt, serviceSource: source,
		latest:  c.TaskSnapshot{SampleIntervalMS: uint64(TaskCadence.Milliseconds()), VisibilityScope: "observable_proc", Stale: true, Host: c.TaskHost{CoreCount: opt.CoreCount}, Rows: []c.TaskRow{}},
		history: map[string]*taskHistoryTrack{}, prev: map[string]taskSaved{}, prevServices: map[string]taskServiceCounters{}}
}

func (s *TaskSampler) Run(ctx context.Context) {
	// Shared worker: requests only read cached snapshots. No per-client scans.
	s.collect(ctx, time.Now())
	ticker := time.NewTicker(TaskCadence)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.collect(ctx, time.Now())
		}
	}
}

func (s *TaskSampler) View(now time.Time) c.TaskSnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := s.latest
	// Copy the slice; row pointers are immutable after publication.
	result.Rows = append([]c.TaskRow{}, result.Rows...)
	if s.at.IsZero() {
		result.Stale = true
		result.StaleAgeMS = nil
		return result
	}
	age := max(time.Duration(0), now.Sub(s.at))
	result.StaleAgeMS = ptr(uint64(age.Milliseconds()))
	result.Stale = age > 2*TaskCadence
	return result
}

func taskPoint(r c.TaskRow, at string) c.TaskHistoryPoint {
	return c.TaskHistoryPoint{ObservedAt: at, PID: r.PID, StartTicks: r.StartTicks, CPUHostPercent: r.CPUHostPercent, RSSBytes: r.RSSBytes, MemoryBytes: r.MemoryBytes, ReadBPS: r.ReadBPS, WriteBPS: r.WriteBPS}
}
func (s *TaskSampler) pruneHistory(now time.Time) {
	for id, h := range s.history {
		for len(h.points) > 0 {
			t, e := time.Parse(time.RFC3339Nano, h.points[0].ObservedAt)
			if e == nil && now.Sub(t) <= taskHistoryWindow {
				break
			}
			h.points = h.points[1:]
		}
		if h.managed {
			if now.Sub(h.lastSeen) > taskHistoryWindow {
				delete(s.history, id)
			}
		} else if now.Sub(h.requested) > taskHistoryWindow {
			delete(s.history, id)
		}
	}
}
func (s *TaskSampler) publish(now time.Time, sample c.TaskSnapshot) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneHistory(now)
	at := now.UTC().Format(time.RFC3339Nano)
	for _, row := range sample.Rows {
		h := s.history[row.ID]
		managed := row.Kind == "instance"
		if h == nil && managed {
			// Bound retained historical identities even if configuration changes.
			if len(s.history) >= c.TaskRowLimit+taskSelectedLimit {
				continue
			}
			h = &taskHistoryTrack{managed: true}
			s.history[row.ID] = h
		}
		if h == nil {
			continue
		}
		h.lastSeen = now
		// A missing observation has explicit nulls, not synthetic zero.
		p := taskPoint(row, at)
		h.points = append(h.points, p)
		if len(h.points) > c.TaskHistoryLimit {
			h.points = h.points[len(h.points)-c.TaskHistoryLimit:]
		}
	}
	s.latest = sample
	s.at = now
}

// History registers a limited ephemeral inspector selection, never scans or
// starts a goroutine. Unknown IDs cannot allocate history or select by PID.
func (s *TaskSampler) History(id string, now time.Time) c.TaskHistory {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneHistory(now)
	out := c.TaskHistory{TaskID: id, SampleIntervalMS: uint64(TaskCadence.Milliseconds()), WindowSeconds: 60, State: "not_visible", Stale: s.at.IsZero() || now.Sub(s.at) > 2*TaskCadence, Points: []c.TaskHistoryPoint{}}
	if !c.TaskID.MatchString(id) {
		return out
	}
	var found *c.TaskRow
	for i := range s.latest.Rows {
		if s.latest.Rows[i].ID == id {
			found = &s.latest.Rows[i]
			break
		}
	}
	h := s.history[id]
	if found != nil {
		out.State = "tracked"
		if !out.Stale && h == nil {
			selected := 0
			for _, h := range s.history {
				if !h.managed {
					selected++
				}
			}
			if selected < taskSelectedLimit {
				h = &taskHistoryTrack{requested: now, lastSeen: s.at, managed: found.Kind == "instance"}
				h.points = append(h.points, taskPoint(*found, s.at.UTC().Format(time.RFC3339Nano)))
				s.history[id] = h
			} else {
				out.State = "unavailable"
			}
		}
	} else if h != nil {
		// A missing row in an incomplete scan is not proof the task exited.
		if s.latest.CoverageComplete && !out.Stale {
			out.State = "exited"
		}
	}
	if h != nil {
		if found != nil && !h.managed && !out.Stale {
			h.requested = now
		}
		out.Tracking = h.managed || found != nil
		out.Points = append(out.Points, h.points...)
	}
	return out
}

func taskManagedRows(source func() []TaskManaged) []TaskManaged {
	if source == nil {
		return nil
	}
	raw := source()
	out := make([]TaskManaged, 0, min(len(raw), c.TaskRowLimit))
	seen := map[string]bool{}
	for _, r := range raw {
		if !c.InstanceID.MatchString(r.ID) || seen[r.ID] || r.Independent {
			continue
		}
		if r.Edition != "java" && r.Edition != "bedrock" {
			continue
		}
		seen[r.ID] = true
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func safeManagedString(v string) *string {
	if v == "" {
		return nil
	}
	return ptr(safeTaskLabel(v))
}
func taskManagedState(state string) string {
	switch state {
	case "offline", "starting", "online", "degraded", "stopping", "restarting", "crashed":
		return state
	}
	return "unknown"
}

func taskNewInstance(r TaskManaged) c.TaskRow {
	row := c.TaskRow{ID: "instance:" + r.ID, Kind: "instance", Label: safeTaskLabel(r.Label), InstanceID: ptr(r.ID),
		State: taskManagedState(r.State), Edition: safeManagedString(r.Edition), Software: safeManagedString(r.Software), Version: safeManagedString(r.Version),
		MemoryLimitBytes: safeTaskCount(r.MemoryLimit), PlayersOnline: safeTaskCount(r.Online), PlayersMax: safeTaskCount(r.Max),
		TPS: safeTaskFloat(r.TPS, 10000), MSPT: safeTaskFloat(r.MSPT, 3600000), LatencyMS: safeTaskFloat(r.Latency, 3600000),
		ResourceScope: "unavailable", AvailabilityReason: ptr("process_not_running")}
	if r.PID != nil {
		row.AvailabilityReason = ptr("process_not_visible")
	}
	return row
}

func taskIndependentRow(r TaskManaged, now time.Time, cores uint64) c.TaskRow {
	row := taskNewInstance(r)
	row.ResourceScope = "container"
	row.AvailabilityReason = ptr("independent_container")
	observed, err := time.Parse(time.RFC3339Nano, func() string {
		if r.ObservedAt != nil {
			return *r.ObservedAt
		}
		return ""
	}())
	if err != nil || observed.After(now.Add(time.Second)) || now.Sub(observed) > 15*time.Second {
		row.State = "unknown"
		row.AvailabilityReason = ptr("stale_feed")
		row.ObservedAt = nil
		row.PlayersOnline = nil
		row.PlayersMax = nil
		row.MemoryLimitBytes = nil
		row.TPS = nil
		row.MSPT = nil
		row.LatencyMS = nil
		return row
	}
	row.ObservedAt = ptr(observed.UTC().Format(time.RFC3339Nano))
	if row.State == "online" || row.State == "degraded" {
		if r.ContainerCPUPerCore != nil && cores > 0 {
			v := *r.ContainerCPUPerCore / float64(cores)
			row.CPUHostPercent = safeTaskFloat(&v, 100)
		}
		row.MemoryBytes = safeTaskCount(r.ContainerMemory)
		row.RSSBytes = safeTaskCount(r.ObservedRSS)
	}
	return row
}

func (s *TaskSampler) collect(parent context.Context, now time.Time) {
	s.collectMu.Lock()
	defer s.collectMu.Unlock()
	if parent.Err() != nil {
		return
	}
	managed := taskManagedRows(s.cfg.Managed)
	if s.cfg.Independent != nil {
		ctx, cancel := context.WithTimeout(parent, 250*time.Millisecond)
		r := s.cfg.Independent(ctx)
		cancel()
		if r != nil && r.Independent && r.ID == c.PilotID && r.Edition == "bedrock" {
			duplicate := false
			for _, m := range managed {
				if m.ID == r.ID {
					duplicate = true
				}
			}
			if !duplicate {
				managed = append(managed, *r)
			}
		}
	}
	if s.serviceAt.IsZero() || now.Sub(s.serviceAt) >= taskServiceCadence {
		serviceCtx, serviceCancel := context.WithTimeout(parent, 300*time.Millisecond)
		meta, e := s.serviceSource(serviceCtx)
		if serviceCtx.Err() != nil {
			e = serviceCtx.Err()
		}
		serviceCancel()
		s.servicesAvailable = e == nil
		if e == nil {
			s.services = meta
		} else {
			s.services = nil
		}
		s.serviceAt = now
	}
	ctx, cancel := context.WithTimeout(parent, taskScanDeadline)
	defer cancel()
	budget := taskBudget{ctx: ctx, remaining: taskReadBudget}
	at := now.UTC().Format(time.RFC3339Nano)
	result := c.TaskSnapshot{SampledAt: &at, SampleIntervalMS: uint64(TaskCadence.Milliseconds()), VisibilityScope: "observable_proc", StaleAgeMS: ptr(uint64(0)),
		Rows: []c.TaskRow{}, ServicesAvailable: s.servicesAvailable, Host: c.TaskHost{CoreCount: s.cfg.CoreCount}}
	if s.cfg.Host != nil {
		if baseline, ok := s.cfg.Host(); ok {
			t, e := time.Parse(time.RFC3339Nano, baseline.Timestamp)
			if e == nil && !t.After(now.Add(time.Second)) && now.Sub(t) <= 2*TaskCadence {
				p := baseline.Payload
				result.Host.MemoryUsedBytes = safeTaskCount(p.Memory.UsedBytes)
				result.Host.MemoryTotalBytes = safeTaskCount(p.Memory.TotalBytes)
				result.Host.ReadBPS = safeTaskCount(p.Disk.ReadBps)
				result.Host.WriteBPS = safeTaskCount(p.Disk.WriteBps)
			}
		}
	}
	root, err := openTaskRoot(s.cfg.ProcRoot)
	host := taskCPU{}
	hostValid := false
	uptime := -1.0
	var pids []int
	if err == nil {
		defer root.Close()
		if raw, e := budget.readAt(int(root.Fd()), "stat", 65536); e == nil {
			host, hostValid = parseTaskCPU(raw)
			if n := countTaskCores(raw); n > 0 {
				result.Host.CoreCount = n
			}
		}
		if raw, e := budget.readAt(int(root.Fd()), "uptime", 256); e == nil {
			_, _ = fmt.Sscan(string(raw), &uptime)
		}
		pids, result.EnumerationComplete = enumerateTaskPIDs(root, ctx)
	}
	elapsed := now.Sub(s.prevAt).Seconds()
	hostDelta := uint64(0)
	if hostValid && s.prevCPUValid && elapsed > 0 && elapsed <= 12 {
		if total, busy, ok := taskCPUDelta(s.prevCPU, host); ok {
			hostDelta = total
			result.Host.CPUHostPercent = ptr(100 * float64(busy) / float64(total))
		}
	}
	// Reserve one row for every managed instance before sampling general processes.
	managedCap := min(len(managed), s.cfg.RowLimit)
	result.TruncatedCount = uint64(len(managed) - managedCap)
	managed = managed[:managedCap]
	instanceRows := make([]c.TaskRow, 0, len(managed))
	priority := []int{}
	prioritySet := map[int]bool{}
	for _, m := range managed {
		if m.Independent {
			instanceRows = append(instanceRows, taskIndependentRow(m, now, result.Host.CoreCount))
			continue
		}
		row := taskNewInstance(m)
		instanceRows = append(instanceRows, row)
		if m.PID != nil && *m.PID > 0 && *m.PID <= 2147483647 && !prioritySet[int(*m.PID)] {
			pid := int(*m.PID)
			priority = append(priority, pid)
			prioritySet[pid] = true
		}
	}
	// One service row per loaded fixed unit. PID 1 is added only if observed.
	serviceIDs := make([]string, 0, len(s.services)+1)
	for id := range s.services {
		serviceIDs = append(serviceIDs, id)
	}
	sort.Strings(serviceIDs)
	if len(serviceIDs) > s.cfg.RowLimit-len(instanceRows) {
		result.TruncatedCount += uint64(len(serviceIDs) - (s.cfg.RowLimit - len(instanceRows)))
		serviceIDs = serviceIDs[:s.cfg.RowLimit-len(instanceRows)]
	}
	// Keep managed children ahead of services and general processes even under a tight cap.
	for _, pid := range []int{1, s.cfg.SupervisorPID} {
		if pid > 0 && !prioritySet[pid] {
			priority = append(priority, pid)
			prioritySet[pid] = true
		}
	}
	for _, id := range serviceIDs {
		if pid := s.services[id].mainPID; pid != nil && *pid > 0 && *pid <= 2147483647 && !prioritySet[int(*pid)] {
			priority = append(priority, int(*pid))
			prioritySet[int(*pid)] = true
		}
	}
	priorityCount := len(priority)
	for _, pid := range pids {
		if !prioritySet[pid] {
			priority = append(priority, pid)
			prioritySet[pid] = true
		}
	}
	next := map[string]taskSaved{}
	procs := map[int]c.TaskRow{}
	stats := map[int]taskProcStat{}
	order := []int{}
	processLimit := max(0, s.cfg.RowLimit-len(instanceRows)-len(serviceIDs))
	// Managed rows are preserved even when process child rows cannot fit.
	if root != nil {
		for i, pid := range priority {
			if ctx.Err() != nil || budget.remaining <= 0 {
				result.TruncatedCount += uint64(len(priority) - i)
				break
			}
			if len(order) >= processLimit && i >= priorityCount {
				result.TruncatedCount += uint64(len(priority) - i)
				break
			}
			reading, e := budget.process(int(root.Fd()), pid, s.services)
			if e != nil {
				result.OmittedCount++
				continue
			}
			id := taskPIDID(pid, reading.stat.start)
			row := c.TaskRow{ID: id, Kind: "process", Label: reading.stat.label, PID: ptr(uint64(pid)), StartTicks: ptr(reading.stat.start),
				State: reading.stat.state, RSSBytes: reading.stat.rss, MemoryBytes: reading.stat.rss, Threads: ptr(reading.stat.threads),
				UptimeSeconds: taskUptime(uptime, reading.stat.start, s.cfg.PageClockTicks), ObservedAt: &at, ResourceScope: "process",
				CountsTowardProcessTotals: true}
			if reading.service != "" {
				row.ServiceID = ptr(reading.service)
			}
			old, ok := s.prev[id]
			if ok && hostDelta > 0 {
				row.CPUHostPercent = taskCPUPercent(old.ticks, reading.stat.ticks, hostDelta)
			}
			if ok {
				row.ReadBPS = taskRate(old.read, reading.read, elapsed)
				row.WriteBPS = taskRate(old.write, reading.write, elapsed)
			}
			switch {
			case reading.ioUnavailable:
				row.AvailabilityReason = ptr("io_unavailable")
			case !ok:
				row.AvailabilityReason = ptr("first_sample")
			case reading.stat.ticks < old.ticks || old.read != nil && reading.read != nil && *reading.read < *old.read || old.write != nil && reading.write != nil && *reading.write < *old.write:
				row.AvailabilityReason = ptr("counter_reset")
			case row.CPUHostPercent == nil || row.ReadBPS == nil || row.WriteBPS == nil || row.RSSBytes == nil || row.UptimeSeconds == nil:
				row.AvailabilityReason = ptr("partial_metrics")
			}

			next[id] = taskSaved{ticks: reading.stat.ticks, read: reading.read, write: reading.write}
			procs[pid] = row
			stats[pid] = reading.stat
			if len(order) < processLimit {
				order = append(order, pid)
			} else {
				result.TruncatedCount++
			}
		}
	}
	// Recheck authoritative manager PID references after the scan. Also
	// require the observed process to be a direct child of this daemon.
	// Never guess from comm, argv or service membership.
	current := map[string]*uint64{}
	beforePIDs, afterPIDs := map[uint64]int{}, map[uint64]int{}
	for _, m := range managed {
		if !m.Independent && m.PID != nil {
			beforePIDs[*m.PID]++
		}
	}
	for _, r := range taskManagedRows(s.cfg.Managed) {
		current[r.ID] = r.PID
		if r.PID != nil {
			afterPIDs[*r.PID]++
		}
	}
	for i, m := range managed {
		if m.Independent || m.PID == nil || *m.PID > 2147483647 || *m.PID == 0 {
			continue
		}
		pid := int(*m.PID)
		row, ok := procs[pid]
		st := stats[pid]
		verified := current[m.ID]
		if !ok || verified == nil || *verified != *m.PID || beforePIDs[*m.PID] != 1 || afterPIDs[*m.PID] != 1 || st.ppid != uint64(s.cfg.SupervisorPID) || st.state == "zombie" {
			continue
		}
		group := &instanceRows[i]
		group.PID = row.PID
		group.StartTicks = row.StartTicks
		group.CPUHostPercent = row.CPUHostPercent
		group.RSSBytes = row.RSSBytes
		group.MemoryBytes = row.MemoryBytes
		group.ReadBPS = row.ReadBPS
		group.WriteBPS = row.WriteBPS
		group.Threads = row.Threads
		group.UptimeSeconds = row.UptimeSeconds
		group.ObservedAt = row.ObservedAt
		group.ResourceScope = "instance_primary_process"
		group.AvailabilityReason = row.AvailabilityReason
		group.ServiceID = row.ServiceID
		row.Label = safeTaskLabel(m.Software)
		row.InstanceID = ptr(m.ID)
		row.ParentID = ptr(group.ID)
		procs[pid] = row
	}

	services := make([]c.TaskRow, 0, len(serviceIDs)+1)
	nextService := map[string]taskServiceCounters{}
	for _, id := range serviceIDs {
		meta := s.services[id]
		row := c.TaskRow{ID: "service:" + id, Kind: "service", Label: taskServiceLabel(id), ServiceID: ptr(id), State: meta.state,
			ObservedAt: ptr(s.serviceAt.UTC().Format(time.RFC3339Nano)), RestartCount: meta.restarts, ResourceScope: "metadata_only", AvailabilityReason: ptr("service_membership_only")}
		if meta.activeSince != nil && *meta.activeSince > 0 && uptime >= float64(*meta.activeSince)/1e6 {
			row.UptimeSeconds = ptr(uint64(uptime - float64(*meta.activeSince)/1e6))
		}
		// mcpanel includes managed Java children; do not duplicate them in
		// service aggregate memory. Bedrock's independent feed is also separate.
		if id != "mcpanel.service" && id != "tonim-bedrock-private.service" && meta.state == "active" && meta.cgroup != "" {
			r, cpu, ok := budget.serviceResources(s.cfg.CgroupRoot, id)
			if ok {
				row.ResourceScope = "cgroup"
				row.MemoryBytes = r
				row.ObservedAt = &at
				row.AvailabilityReason = ptr("partial_metrics")
				if previous, ok := s.prevServices[id]; ok && cpu != nil && previous.cpu != nil && *cpu >= *previous.cpu && hostDelta > 0 && s.cfg.PageClockTicks > 0 {
					v := 100 * float64(*cpu-*previous.cpu) * float64(s.cfg.PageClockTicks) / (1e6 * float64(hostDelta))
					row.CPUHostPercent = safeTaskFloat(&v, 100)
				}
				nextService[id] = taskServiceCounters{cpu: cpu}
			} else {
				row.AvailabilityReason = ptr("service_metrics_unavailable")
			}
		}
		services = append(services, row)
	}
	// Expose systemd PID 1 only if actual proc identity is observed, and
	// reserve the row without exceeding the hard cap.
	if pid1, ok := procs[1]; ok && pid1.ServiceID != nil && *pid1.ServiceID == "systemd" {
		if len(instanceRows)+len(services)+len(order) >= s.cfg.RowLimit && len(order) > 0 {
			order = order[:len(order)-1]
			result.TruncatedCount++
		}
		if len(instanceRows)+len(services)+len(order) < s.cfg.RowLimit {
			services = append(services, c.TaskRow{ID: "service:systemd", Kind: "service", Label: "systemd", ServiceID: ptr("systemd"), State: "active", ResourceScope: "metadata_only", ObservedAt: &at, AvailabilityReason: ptr("service_membership_only")})
		}
	}
	serviceSet := map[string]bool{}
	for _, r := range services {
		serviceSet[*r.ServiceID] = true
	}
	result.Rows = append(result.Rows, instanceRows...)
	result.Rows = append(result.Rows, services...)
	for _, pid := range order {
		row := procs[pid]
		if row.AvailabilityReason != nil && *row.AvailabilityReason == "io_unavailable" {
			result.IOUnavailableCount++
		}
		if row.ServiceID != nil && serviceSet[*row.ServiceID] && row.ParentID == nil {
			row.ParentID = ptr("service:" + *row.ServiceID)
		}
		if row.ServiceID != nil && !serviceSet[*row.ServiceID] {
			row.ServiceID = nil
		}
		result.Rows = append(result.Rows, row)
	}
	result.InstanceCount = uint64(len(instanceRows))
	result.ServiceCount = uint64(len(services))
	result.ProcessCount = uint64(len(order))
	result.CoverageComplete = result.EnumerationComplete && result.TruncatedCount == 0 && result.OmittedCount == 0
	s.prev, s.prevAt, s.prevCPU, s.prevCPUValid, s.prevServices = next, now, host, hostValid, nextService
	if parent.Err() != nil {
		return
	}
	// Even a denied proc root publishes explicit coverage, not invented data.
	s.publish(now, result)
}

func (b *taskBudget) serviceResources(root, id string) (memory, cpu *uint64, ok bool) {
	known := false
	for _, unit := range taskUnits {
		if id == unit {
			known = true
			break
		}
	}
	if !known {
		return nil, nil, false
	}
	dir, e := openTaskRoot(root)
	if e != nil {
		return nil, nil, false
	}
	defer dir.Close()
	slice, e := unix.Openat(int(dir.Fd()), "system.slice", unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if e != nil {
		return nil, nil, false
	}
	defer unix.Close(slice)
	unit, e := unix.Openat(slice, id, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if e != nil {
		return nil, nil, false
	}
	defer unix.Close(unit)
	if raw, e := b.readAt(unit, "memory.current", 128); e == nil {
		if n, e := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 64); e == nil {
			memory = safeTaskNumber(n)
		}
	}
	if raw, e := b.readAt(unit, "cpu.stat", 4096); e == nil {
		cpu = taskValue(raw, "usage_usec")
	}
	return memory, cpu, memory != nil || cpu != nil
}
