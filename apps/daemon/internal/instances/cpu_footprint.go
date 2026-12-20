package instances

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"math/bits"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"tonimpanel/daemon/internal/contracts"
)

const cpuFootprintCadence = 2 * time.Second
const cpuFootprintWindow = 8 * time.Second
const cpuFootprintMaxWindow = 12 * time.Second
const cpuFootprintMaxGap = 5 * time.Second
const cpuFootprintTTL = 6 * time.Second
const cpuFootprintBoundary = 80 * time.Millisecond
const cpuFootprintPIDLimit = 96

var errCPUSample = errors.New("incomplete CPU accounting sample")

// /proc/stat's first eight aggregate fields are in USER_HZ, as are
// utime and stime in /proc/PID/stat. Guest fields are already included.
type hostCPUCounters [8]uint64

func parseHostCPU(line string) (hostCPUCounters, error) {
	var result hostCPUCounters
	values := strings.Fields(line)
	if len(values) < len(result)+1 || values[0] != "cpu" {
		return result, errCPUSample
	}
	for i := range result {
		v, err := strconv.ParseUint(values[i+1], 10, 64)
		if err != nil {
			return hostCPUCounters{}, err
		}
		result[i] = v
	}
	return result, nil
}

func readHostCPU() (hostCPUCounters, error) {
	f, err := os.Open("/proc/stat")
	if err != nil {
		return hostCPUCounters{}, err
	}
	defer f.Close()
	line, err := bufio.NewReaderSize(f, 1024).ReadSlice('\n')
	if err != nil {
		return hostCPUCounters{}, err
	}
	return parseHostCPU(string(line))
}

type processCPUCounters struct{ start, ticks uint64 }

func parseProcessCPU(raw string, pid int) (processCPUCounters, error) {
	open, end := strings.IndexByte(raw, '('), strings.LastIndexByte(raw, ')')
	if open < 1 || end <= open || strings.TrimSpace(raw[:open]) != strconv.Itoa(pid) {
		return processCPUCounters{}, errCPUSample
	}
	f := strings.Fields(raw[end+1:])
	if len(f) < 20 || len(f[0]) != 1 || strings.Contains("ZXx", f[0]) {
		return processCPUCounters{}, errCPUSample
	}
	u, ue := strconv.ParseUint(f[11], 10, 64)
	st, se := strconv.ParseUint(f[12], 10, 64)
	start, te := strconv.ParseUint(f[19], 10, 64)
	ticks, carry := bits.Add64(u, st, 0)
	if ue != nil || se != nil || te != nil || carry != 0 || start == 0 {
		return processCPUCounters{}, errCPUSample
	}
	return processCPUCounters{start: start, ticks: ticks}, nil
}

func readProcessCPU(pid int) (processCPUCounters, error) {
	if pid <= 0 {
		return processCPUCounters{}, errCPUSample
	}
	f, err := os.Open(fmt.Sprintf("/proc/%d/stat", pid))
	if err != nil {
		return processCPUCounters{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil {
		return processCPUCounters{}, err
	}
	if len(data) > 4096 {
		return processCPUCounters{}, errCPUSample
	}
	return parseProcessCPU(string(data), pid)
}

func midpointHostCPU(a, b hostCPUCounters) (hostCPUCounters, bool) {
	var out hostCPUCounters
	for i := range a {
		if b[i] < a[i] {
			return hostCPUCounters{}, false
		}
		out[i] = a[i] + (b[i]-a[i])/2
	}
	return out, true
}

func deltaHostCPU(a, b hostCPUCounters) (total, busy uint64, ok bool) {
	for i := range a {
		if b[i] < a[i] {
			return 0, 0, false
		}
		d := b[i] - a[i]
		var carry uint64
		total, carry = bits.Add64(total, d, 0)
		if carry != 0 {
			return 0, 0, false
		}
		// Match the dashboard's existing busy definition: iowait joins idle.
		if i != 3 && i != 4 {
			busy += d
		}
	}
	return total, busy, total > 0
}

type cpuFootprintTarget struct {
	identity   *entry
	generation uint64
	started    uint64
	pid        int
}

type cpuFootprintReading struct {
	target cpuFootprintTarget
	proc   processCPUCounters
	known  bool
}

type cpuFootprintSample struct {
	at       time.Time
	host     hostCPUCounters
	revision uint64
	stable   bool
	readings map[string]cpuFootprintReading
}

func (m *Manager) cpuFootprintTargets() (map[string]cpuFootprintTarget, uint64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return nil, m.footprintRevision
	}
	out := make(map[string]cpuFootprintTarget, len(m.items))
	for id, en := range m.items {
		v := cpuFootprintTarget{identity: en, generation: en.footprintGeneration}
		if en.child != nil {
			v.pid = en.child.PID()
			v.started = en.footprintStart
			if v.pid <= 0 {
				v.pid = -1
			}
		}
		out[id] = v
	}
	return out, m.footprintRevision
}

func sortedCPUFootprintIDs[T any](m map[string]T) []string {
	out := make([]string, 0, len(m))
	for id := range m {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

func takeCPUFootprint(ctx context.Context, m *Manager) (cpuFootprintSample, bool) {
	targets, rev := m.cpuFootprintTargets()
	if ctx.Err() != nil {
		return cpuFootprintSample{}, false
	}
	// Read the all-core aggregate on both sides of the same bounded process
	// snapshot rather than comparing unrelated host and process series.
	t0 := time.Now()
	a, err := readHostCPU()
	if err != nil {
		return cpuFootprintSample{}, false
	}
	readings := make(map[string]cpuFootprintReading, len(targets))
	var pids int
	for _, id := range sortedCPUFootprintIDs(targets) {
		target := targets[id]
		v := cpuFootprintReading{target: target, known: target.pid == 0}
		if target.pid > 0 && target.started > 0 && pids < cpuFootprintPIDLimit && time.Since(t0) < cpuFootprintBoundary && ctx.Err() == nil {
			pids++
			c, e := readProcessCPU(target.pid)
			v.proc, v.known = c, e == nil && c.start == target.started
		}
		readings[id] = v
	}
	if ctx.Err() != nil || time.Since(t0) >= cpuFootprintBoundary {
		return cpuFootprintSample{}, false
	}
	b, err := readHostCPU()
	t1 := time.Now()
	host, ok := midpointHostCPU(a, b)
	if err != nil || !ok || t1.Sub(t0) >= cpuFootprintBoundary {
		return cpuFootprintSample{}, false
	}
	end, endRev := m.cpuFootprintTargets()
	for id, target := range end {
		v, ok := readings[id]
		if !ok || v.target != target {
			readings[id] = cpuFootprintReading{target: target}
		}
	}
	for id := range readings {
		if _, ok := end[id]; !ok {
			delete(readings, id)
		}
	}
	return cpuFootprintSample{at: t0.Add(t1.Sub(t0) / 2), host: host, revision: endRev, stable: rev == endRev, readings: readings}, true
}

func emptyCPUFootprint(ids []string) contracts.CPUFootprint {
	out := contracts.CPUFootprint{Instances: make([]contracts.InstanceCPUFootprint, 0, len(ids))}
	for _, id := range ids {
		out.Instances = append(out.Instances, contracts.InstanceCPUFootprint{InstanceID: id})
	}
	return out
}

func calculateCPUFootprint(window []cpuFootprintSample) contracts.CPUFootprint {
	if len(window) == 0 {
		return emptyCPUFootprint(nil)
	}
	newest := window[len(window)-1]
	out := emptyCPUFootprint(sortedCPUFootprintIDs(newest.readings))
	if len(window) < 2 {
		return out
	}
	oldest := window[0]
	elapsed := newest.at.Sub(oldest.at)
	if elapsed < cpuFootprintWindow || elapsed > cpuFootprintMaxWindow {
		return out
	}
	total, busy, ok := deltaHostCPU(oldest.host, newest.host)
	if !ok {
		return out
	}
	complete := oldest.stable
	for j := 1; j < len(window); j++ {
		current, previous := window[j], window[j-1]
		d := current.at.Sub(previous.at)
		if _, _, valid := deltaHostCPU(previous.host, current.host); !valid || d <= 0 || d > cpuFootprintMaxGap {
			return out
		}
		if !current.stable || current.revision != oldest.revision || len(current.readings) != len(oldest.readings) {
			complete = false
		}
	}
	percent := func(n uint64) *float64 { v := 100 * float64(n) / float64(total); return &v }
	stamp := newest.at.UTC().Format(time.RFC3339Nano)
	duration := elapsed.Seconds()
	out.SampledAt, out.WindowSeconds, out.HostPercent = &stamp, &duration, percent(busy)
	var accounted uint64
	for i, item := range out.Instances {
		id := item.InstanceID
		tracked, current := oldest.readings[id]
		trust := current && tracked.known
		prior := tracked
		for j := 1; trust && j < len(window); j++ {
			next, present := window[j].readings[id]
			trust = present && next.known && next.target == tracked.target &&
				next.proc.start == tracked.proc.start && next.proc.ticks >= prior.proc.ticks
			prior = next
		}
		if !trust {
			complete = false
			continue
		}
		ticks := prior.proc.ticks - tracked.proc.ticks
		if ticks > total {
			complete = false
			continue
		}
		out.Instances[i].CPUPercent = percent(ticks)
		var carry uint64
		accounted, carry = bits.Add64(accounted, ticks, 0)
		if carry != 0 {
			complete = false
		}
	}
	out.Complete = complete && accounted <= busy
	if out.Complete {
		out.UntrackedPercent = percent(busy - accounted)
	}
	return out
}

type CPUFootprintSampler struct {
	manager *Manager
	cancel  context.CancelFunc
	done    chan struct{}
	mu      sync.RWMutex
	out     contracts.CPUFootprint
	sample  cpuFootprintSample
}

func StartCPUFootprintSampler(m *Manager) *CPUFootprintSampler {
	ctx, cancel := context.WithCancel(context.Background())
	s := &CPUFootprintSampler{manager: m, cancel: cancel, done: make(chan struct{})}
	go s.run(ctx)
	return s
}

func (s *CPUFootprintSampler) Close() {
	s.cancel()
	select {
	case <-s.done:
	case <-time.After(500 * time.Millisecond):
	}
}

func (s *CPUFootprintSampler) run(ctx context.Context) {
	defer close(s.done)
	ticker := time.NewTicker(cpuFootprintCadence)
	defer ticker.Stop()
	history := make([]cpuFootprintSample, 0, 8)
	for {
		sample, ok := takeCPUFootprint(ctx, s.manager)
		if !ok {
			history = history[:0]
			s.mu.Lock()
			s.sample = cpuFootprintSample{}
			s.out = contracts.CPUFootprint{}
			s.mu.Unlock()
		} else {
			if n := len(history); n > 0 {
				old := history[n-1]
				_, _, valid := deltaHostCPU(old.host, sample.host)
				gap := sample.at.Sub(old.at)
				if !valid || gap <= 0 || gap > cpuFootprintMaxGap {
					history = history[:0]
				}
			}
			for len(history) > 0 && (sample.at.Sub(history[0].at) > cpuFootprintMaxWindow || len(history) >= 7) {
				history = history[1:]
			}
			history = append(history, sample)
			result := calculateCPUFootprint(history)
			s.mu.Lock()
			s.sample = sample
			s.out = result
			s.mu.Unlock()
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// View only copies the latest coherent report and rechecks supervisor IDs;
// it never reads procfs or makes a request wait for a new sample.
func (s *CPUFootprintSampler) View(now time.Time) contracts.CPUFootprint {
	targets, revision := s.manager.cpuFootprintTargets()
	ids := sortedCPUFootprintIDs(targets)
	s.mu.RLock()
	cached, sample := s.out, s.sample
	s.mu.RUnlock()
	age := now.Sub(sample.at)
	if cached.SampledAt == nil || age < 0 || age >= cpuFootprintTTL {
		return emptyCPUFootprint(ids)
	}
	rows := make(map[string]*float64, len(cached.Instances))
	for _, row := range cached.Instances {
		rows[row.InstanceID] = row.CPUPercent
	}
	cached.Instances = make([]contracts.InstanceCPUFootprint, 0, len(ids))
	if revision != sample.revision || len(ids) != len(sample.readings) {
		cached.Complete = false
	}
	for _, id := range ids {
		row := contracts.InstanceCPUFootprint{InstanceID: id}
		if observed, ok := sample.readings[id]; ok && observed.target == targets[id] {
			row.CPUPercent = rows[id]
		} else {
			cached.Complete = false
		}
		cached.Instances = append(cached.Instances, row)
	}
	if !cached.Complete {
		cached.UntrackedPercent = nil
	}
	return cached
}
