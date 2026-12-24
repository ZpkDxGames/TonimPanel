package telemetry

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	c "tonimpanel/daemon/internal/contracts"
)

func putTask(t testing.TB, root, name, data string) {
	t.Helper()
	p := filepath.Join(root, name)
	if e := os.MkdirAll(filepath.Dir(p), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(p, []byte(data), 0600); e != nil {
		t.Fatal(e)
	}
}
func fakeStat(pid, ppid int, name, state string, start, ticks uint64) string {
	f := make([]string, 22)
	for i := range f {
		f[i] = "0"
	}
	f[0] = state
	f[1] = fmt.Sprint(ppid)
	f[11] = fmt.Sprint(ticks)
	f[17] = "3"
	f[19] = fmt.Sprint(start)
	f[21] = "5"
	return fmt.Sprintf("%d (%s) %s\n", pid, name, strings.Join(f, " "))
}
func fakeTaskProc(t testing.TB, root string, pid, ppid int, name string, start, ticks, read, write uint64, group string) {
	dir := fmt.Sprint(pid)
	putTask(t, root, dir+"/stat", fakeStat(pid, ppid, name, "S", start, ticks))
	putTask(t, root, dir+"/status", "Name: secret-ignored\nVmRSS: 20 kB\n")
	putTask(t, root, dir+"/io", fmt.Sprintf("rchar: 999999\nread_bytes: %d\nwrite_bytes: %d\n", read, write))
	putTask(t, root, dir+"/cgroup", "0::"+group+"\n")
	// These must never be read or serialized.
	putTask(t, root, dir+"/cmdline", "secret-password=/private/path\x00")
	putTask(t, root, dir+"/environ", "PRIVATE_TOKEN=fixture-secret\x00")
}
func fixtureRoot(t testing.TB) string {
	root := t.TempDir()
	putTask(t, root, "stat", "cpu 1000 0 0 1000 0 0 0 0 0 0\n")
	putTask(t, root, "uptime", "10000.0 20000.0\n")
	fakeTaskProc(t, root, 1, 0, "systemd", 0, 3, 1, 1, "/init.scope")
	fakeTaskProc(t, root, 42, 1, "mcpanel", 101, 30, 100, 100, "/system.slice/mcpanel.service")
	return root
}
func taskRow(t testing.TB, s c.TaskSnapshot, id string) c.TaskRow {
	t.Helper()
	for _, r := range s.Rows {
		if r.ID == id {
			return r
		}
	}
	t.Fatalf("missing %s; rows=%+v", id, s.Rows)
	return c.TaskRow{}
}
func taskHas(s c.TaskSnapshot, id string) bool {
	for _, r := range s.Rows {
		if r.ID == id {
			return true
		}
	}
	return false
}
func taskContract(t testing.TB, s c.TaskSnapshot) {
	t.Helper()
	wire, e := json.Marshal(s)
	if e != nil {
		t.Fatal(e)
	}
	var decoded c.TaskSnapshot
	if e = c.Decode(wire, &decoded); e != nil {
		t.Fatal(e, string(wire))
	}
	for _, word := range []string{"secret-password", "PRIVATE_TOKEN", "fixture-secret", "/private/path", "/system.slice/", "cmdline", "environ"} {
		if strings.Contains(string(wire), word) {
			t.Fatalf("leaked %s", word)
		}
	}
}

func TestTaskProcParseAndBounds(t *testing.T) {
	row, e := parseTaskStat([]byte(fakeStat(100, 42, "some) name (x\x1b<", "S", 500, 42)), 100, 4096)
	if e != nil || row.start != 500 || row.ticks != 42 || row.ppid != 42 || row.label != "some) name (x__" || *row.rss != 20480 {
		t.Fatalf("parse %+v %v", row, e)
	}
	for _, bad := range []string{"100 broken", fakeStat(101, 42, "wrong", "S", 500, 42), "100 (x) S 0"} {
		if _, e := parseTaskStat([]byte(bad), 100, 4096); e == nil {
			t.Fatal("accepted malformed stat")
		}
	}
	if safeTaskLabel("/private/file") != "Process" || safeTaskLabel("192.0.2.1") != "Process" {
		t.Fatal("unsafe label")
	}
	// Host counter wrap/reset must be a gap rather than fake idle.
	a := taskCPU{100, 0, 0, 100}
	b := taskCPU{99, 0, 0, 200}
	if _, _, ok := taskCPUDelta(a, b); ok {
		t.Fatal("accepted counter reset")
	}
	if taskCPUPercent(100, 99, 1200) != nil || taskCPUPercent(100, 1401, 1200) != nil || taskRate(ptr(uint64(4)), ptr(uint64(3)), 3) != nil {
		t.Fatal("invented rate")
	}
	root := fixtureRoot(t)
	putTask(t, root, "99/stat", strings.Repeat("9", 4097))
	f, e := openTaskRoot(root)
	if e != nil {
		t.Fatal(e)
	}
	defer f.Close()
	budget := taskBudget{ctx: context.Background(), remaining: taskReadBudget}
	if _, e := budget.process(int(f.Fd()), 99, nil); e == nil {
		t.Fatal("oversized stat accepted")
	}
	// No symlink detour into other files.
	if e = os.Mkdir(filepath.Join(root, "98"), 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(filepath.Join(root, "42/stat"), filepath.Join(root, "98/stat")); e != nil {
		t.Fatal(e)
	}
	if _, e = budget.process(int(f.Fd()), 98, nil); e == nil {
		t.Fatal("followed symlink")
	}
	budget.remaining = 1
	if _, e = budget.readAt(int(f.Fd()), "stat", 65536); e == nil {
		t.Fatal("read past budget")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	budget.ctx = ctx
	budget.remaining = 4096
	if _, e = budget.process(int(f.Fd()), 42, nil); e == nil {
		t.Fatal("read after deadline")
	}
}

func TestTaskSamplerManagedAndHistory(t *testing.T) {
	root := fixtureRoot(t)
	cg := t.TempDir()
	now := time.Now().UTC().Truncate(time.Second)
	fakeTaskProc(t, root, 100, 42, "3", 500, 100, 1000, 2000, "/system.slice/mcpanel.service")
	fakeTaskProc(t, root, 101, 1, "caddy", 300, 20, 500, 500, "/system.slice/caddy.service")
	fakeTaskProc(t, root, 102, 1, "java", 700, 12, 100, 100, "/system.slice/unknown.service")
	// EACCES for ordinary non-root test runner; missing io models same unavailable
	// metric when test is run as root.
	if os.Geteuid() != 0 {
		if e := os.Chmod(filepath.Join(root, "1/io"), 0000); e != nil {
			t.Fatal(e)
		}
	} else {
		if e := os.Remove(filepath.Join(root, "1/io")); e != nil {
			t.Fatal(e)
		}
	}
	putTask(t, cg, "system.slice/caddy.service/memory.current", "81920\n")
	putTask(t, cg, "system.slice/caddy.service/cpu.stat", "usage_usec 1000000\n")
	pid := uint64(100)
	var managedCalls atomic.Int32
	managed := func() []TaskManaged {
		managedCalls.Add(1)
		return []TaskManaged{{ID: "smp", Label: "TonimSMP", Edition: "java", Software: "paper", Version: "26.3", State: "online", PID: &pid, MemoryLimit: ptr(uint64(5 << 30)), TPS: ptr(20.0)}}
	}
	independent := func(context.Context) *TaskManaged {
		at := now.UTC().Format(time.RFC3339Nano)
		return &TaskManaged{ID: c.PilotID, Label: "TonimBedrock", Edition: "bedrock", Software: "bds", Independent: true, ObservedAt: &at, State: "online", ContainerCPUPerCore: ptr(80.0), ContainerMemory: ptr(uint64(2 << 30))}
	}
	s := NewTaskSampler(TaskOptions{ProcRoot: root, CgroupRoot: cg, PageClockTicks: 100, CoreCount: 4, SupervisorPID: 42, Managed: managed, Independent: independent})
	s.serviceSource = func(context.Context) (map[string]taskServiceMeta, error) {
		return map[string]taskServiceMeta{
			"mcpanel.service": {id: "mcpanel.service", state: "active", cgroup: "/system.slice/mcpanel.service", mainPID: ptr(uint64(42))},
			"caddy.service":   {id: "caddy.service", state: "active", cgroup: "/system.slice/caddy.service", mainPID: ptr(uint64(101)), restarts: ptr(uint64(1))}}, nil
	}
	s.collect(context.Background(), now)
	first := s.View(now)
	taskContract(t, first)
	r := taskRow(t, first, "instance:smp")
	if r.PID == nil || *r.PID != 100 || r.CPUHostPercent != nil || r.ReadBPS != nil || r.CountsTowardProcessTotals {
		t.Fatal("bad first sample", r)
	}
	if p := taskRow(t, first, "process:100:500"); p.ParentID == nil || *p.ParentID != "instance:smp" || !p.CountsTowardProcessTotals || p.Label != "paper" {
		t.Fatal("bad grouping", p)
	}
	if p := taskRow(t, first, "process:102:700"); p.InstanceID != nil || p.ParentID != nil {
		t.Fatal("guessed identity from comm")
	}
	if p := taskRow(t, first, "process:1:0"); p.ReadBPS != nil || p.AvailabilityReason == nil || *p.AvailabilityReason != "io_unavailable" {
		t.Fatal("permission-limited io", p)
	}
	if p := taskRow(t, first, "instance:tonimbedrock"); p.PID != nil || p.RSSBytes != nil || p.CPUHostPercent == nil || *p.CPUHostPercent != 20 || p.MemoryBytes == nil || p.ResourceScope != "container" {
		t.Fatal("incorrect independent container", p)
	}
	if svc := taskRow(t, first, "service:mcpanel.service"); svc.MemoryBytes != nil || svc.CountsTowardProcessTotals {
		t.Fatal("duplicated daemon child aggregate")
	}
	if svc := taskRow(t, first, "service:caddy.service"); svc.MemoryBytes == nil || *svc.MemoryBytes != 81920 || svc.ResourceScope != "cgroup" {
		t.Fatal("missing cgroup metrics")
	}
	if h := s.History("process:102:700", now); !h.Tracking || len(h.Points) != 1 {
		t.Fatal("selection not tracked")
	}
	// Three seconds on 4 CPUs -> 1200 aggregate ticks; 300 task ticks -> 25%.
	putTask(t, root, "stat", "cpu 1300 0 0 1900 0 0 0 0 0 0\n")
	fakeTaskProc(t, root, 100, 42, "3", 500, 400, 4000, 8000, "/system.slice/mcpanel.service")
	putTask(t, cg, "system.slice/caddy.service/cpu.stat", "usage_usec 1600000\n")
	now = now.Add(3 * time.Second)
	s.collect(context.Background(), now)
	second := s.View(now)
	taskContract(t, second)
	r = taskRow(t, second, "instance:smp")
	if r.CPUHostPercent == nil || *r.CPUHostPercent != 25 || r.ReadBPS == nil || *r.ReadBPS != 1000 || r.WriteBPS == nil || *r.WriteBPS != 2000 || *second.Host.CPUHostPercent != 25 {
		t.Fatal("normalized rates incorrect", r, second.Host)
	}
	if svc := taskRow(t, second, "service:caddy.service"); svc.CPUHostPercent == nil || *svc.CPUHostPercent != 5 {
		t.Fatal("cgroup normalization", svc)
	}
	h := s.History("instance:smp", now)
	if len(h.Points) != 2 || h.Points[0].CPUHostPercent != nil || h.Points[1].CPUHostPercent == nil {
		t.Fatal("history gap semantics", h)
	}
	// PID recycled: new identity gets no previous counters. Managed identity
	// remains stable while the selected process identity does not change.
	fakeTaskProc(t, root, 102, 1, "new", 800, 1, 1, 1, "/system.slice/other.service")
	putTask(t, root, "stat", "cpu 1400 0 0 3000 0 0 0 0 0 0\n")
	now = now.Add(3 * time.Second)
	s.collect(context.Background(), now)
	third := s.View(now)
	taskContract(t, third)
	if taskHas(third, "process:102:700") || taskRow(t, third, "process:102:800").CPUHostPercent != nil {
		t.Fatal("PID reuse carried counters")
	}
	if old := s.History("process:102:700", now); old.State != "exited" || len(old.Points) != 2 {
		t.Fatal("old identity not retained", old)
	}
	if !s.View(now.Add(7 * time.Second)).Stale {
		t.Fatal("missing stale flag")
	}
	// Requests never call supervisor or scan; concurrent readers are race-safe.
	before := managedCalls.Load()
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				v := s.View(now)
				if len(v.Rows) == 0 {
					t.Error("lost snapshot")
				}
				s.History("instance:smp", now)
			}
		}()
	}
	wg.Wait()
	if managedCalls.Load() != before {
		t.Fatal("HTTP equivalent read triggered sampling")
	}
}

func TestTaskCapTimeoutAndStaleIndependent(t *testing.T) {
	root := fixtureRoot(t)
	for i := 100; i < 140; i++ {
		fakeTaskProc(t, root, i, 42, "worker", uint64(i), 1, 0, 0, "/system.slice/unknown.service")
	}
	now := time.Now().UTC()
	pid := uint64(139)
	old := now.Add(-time.Minute).Format(time.RFC3339Nano)
	s := NewTaskSampler(TaskOptions{ProcRoot: root, CgroupRoot: t.TempDir(), RowLimit: 5, SupervisorPID: 42, PageClockTicks: 100, CoreCount: 4,
		Managed: func() []TaskManaged {
			return []TaskManaged{{ID: "towny", Label: "Towny", Edition: "java", Software: "paper", State: "online", PID: &pid}}
		},
		Independent: func(context.Context) *TaskManaged {
			return &TaskManaged{ID: c.PilotID, Label: "TonimBedrock", Edition: "bedrock", Software: "bds", Independent: true, State: "online", ObservedAt: &old, ContainerCPUPerCore: ptr(100.0), ContainerMemory: ptr(uint64(1 << 30))}
		}})
	s.serviceSource = func(ctx context.Context) (map[string]taskServiceMeta, error) { <-ctx.Done(); return nil, ctx.Err() }
	start := time.Now()
	s.collect(context.Background(), now)
	if time.Since(start) > 2*time.Second {
		t.Fatal("metadata stalled scan")
	}
	v := s.View(now)
	taskContract(t, v)
	if len(v.Rows) > 5 || v.TruncatedCount == 0 || v.CoverageComplete || v.ServicesAvailable {
		t.Fatal("bad bounds", v)
	}
	if r := taskRow(t, v, "instance:towny"); r.PID == nil || *r.PID != 139 {
		t.Fatal("managed child lost at cap")
	}
	if r := taskRow(t, v, "instance:tonimbedrock"); r.CPUHostPercent != nil || r.MemoryBytes != nil || r.State != "unknown" || r.ObservedAt != nil {
		t.Fatal("stale independent feed not cleared", r)
	}
}
func TestServiceMembershipRejectsUntrustedPaths(t *testing.T) {
	meta := parseTaskServices("Id=caddy.service\nLoadState=loaded\nActiveState=active\nControlGroup=/system.slice/caddy.service\nMainPID=22\nNRestarts=4\n\nId=evil.service\nLoadState=loaded\nActiveState=active\nControlGroup=/system.slice/evil.service\n\nId=docker.service\nLoadState=loaded\nActiveState=active\nControlGroup=/etc/evil\n")
	if len(meta) != 2 || meta["docker.service"].cgroup != "" || taskServiceMembership("0::/system.slice/caddy.service/child\n", meta) != "caddy.service" || taskServiceMembership("0::/system.slice/caddy.service-fake\n", meta) != "" || taskServiceMembership("0::/etc/evil\n", meta) != "" {
		t.Fatal("unverified unit membership")
	}
	w := cappedTaskWriter{max: 3}
	if _, e := w.Write([]byte("abcd")); e == nil || !w.overflow {
		t.Fatal("metadata not bounded")
	}
}
func TestManagedPIDRevalidation(t *testing.T) {
	root := fixtureRoot(t)
	fakeTaskProc(t, root, 100, 1, "java", 100, 5, 0, 0, "/system.slice/mcpanel.service")
	s := NewTaskSampler(TaskOptions{ProcRoot: root, SupervisorPID: 42, Managed: func() []TaskManaged {
		return []TaskManaged{{ID: "smp", Label: "SMP", Edition: "java", Software: "paper", State: "online", PID: ptr(uint64(100))}}
	}})
	s.serviceSource = func(context.Context) (map[string]taskServiceMeta, error) { return nil, errors.New("unavailable") }
	now := time.Now()
	s.collect(context.Background(), now)
	r := taskRow(t, s.View(now), "instance:smp")
	if r.PID != nil || r.ResourceScope != "unavailable" {
		t.Fatal("associated unrelated process")
	}
}
func BenchmarkTaskSamplerRealProc(b *testing.B) {
	s := NewTaskSampler(TaskOptions{})
	// No systemd invocations in benchmark: measure scan cost separately.
	s.serviceSource = func(context.Context) (map[string]taskServiceMeta, error) { return nil, errors.New("not benchmarked") }
	for i := 0; i < b.N; i++ {
		s.collect(context.Background(), time.Now())
		_ = s.View(time.Now())
	}
}

func TestTaskHistoryBoundedSelections(t *testing.T) {
	root := fixtureRoot(t)
	for i := 100; i < 115; i++ {
		fakeTaskProc(t, root, i, 1, "worker", uint64(i), 1, 0, 0, "/")
	}
	now := time.Now().UTC()
	s := NewTaskSampler(TaskOptions{ProcRoot: root, SupervisorPID: 42})
	s.serviceSource = func(context.Context) (map[string]taskServiceMeta, error) { return nil, errors.New("unavailable") }
	s.collect(context.Background(), now)
	for i := 100; i < 115; i++ {
		h := s.History(taskPIDID(i, uint64(i)), now)
		if i < 108 && !h.Tracking {
			t.Fatal("valid selection rejected")
		}
		if i >= 108 && (h.Tracking || h.State != "unavailable") {
			t.Fatal("selection bound exceeded")
		}
	}
	if len(s.history) != taskSelectedLimit {
		t.Fatal("wrong track count")
	}
	if h := s.History("process:9999:1", now); h.Tracking || len(h.Points) != 0 {
		t.Fatal("unknown selection allocated")
	}
	now = now.Add(61 * time.Second)
	s.collect(context.Background(), now)
	if len(s.history) != 0 {
		t.Fatal("expired selections retained")
	}
	if h := s.History("process:114:114", now); !h.Tracking {
		t.Fatal("selection slot not freed")
	}
}

func TestTaskSamplerCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	s := NewTaskSampler(TaskOptions{ProcRoot: fixtureRoot(t), SupervisorPID: 42})
	started := make(chan struct{})
	s.serviceSource = func(ctx context.Context) (map[string]taskServiceMeta, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	}
	done := make(chan struct{})
	go func() { defer close(done); s.Run(ctx) }()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("worker missing")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("worker failed to stop")
	}
}

func TestTaskDuplicateManagedPIDNotAttributed(t *testing.T) {
	root := fixtureRoot(t)
	fakeTaskProc(t, root, 100, 42, "3", 100, 5, 0, 0, "/")
	s := NewTaskSampler(TaskOptions{ProcRoot: root, SupervisorPID: 42, Managed: func() []TaskManaged {
		return []TaskManaged{{ID: "smp", Label: "SMP", Edition: "java", Software: "paper", State: "online", PID: ptr(uint64(100))}, {ID: "towny", Label: "Towny", Edition: "java", Software: "paper", State: "online", PID: ptr(uint64(100))}}
	}})
	s.serviceSource = func(context.Context) (map[string]taskServiceMeta, error) { return nil, errors.New("unavailable") }
	now := time.Now()
	s.collect(context.Background(), now)
	v := s.View(now)
	taskContract(t, v)
	if taskRow(t, v, "instance:smp").PID != nil || taskRow(t, v, "instance:towny").PID != nil || taskRow(t, v, "process:100:100").InstanceID != nil {
		t.Fatal("duplicated ambiguous identity")
	}
}
