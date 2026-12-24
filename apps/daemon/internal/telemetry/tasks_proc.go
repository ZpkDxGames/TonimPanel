package telemetry

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

const taskSafeInt = uint64(9007199254740991)
const taskReadBudget = 4 << 20
const taskEnumerationLimit = 8192

var errTaskRead = errors.New("task observation unavailable")

type taskBudget struct {
	ctx       context.Context
	remaining int
}

func (b *taskBudget) readAt(dir int, name string, maximum int) ([]byte, error) {
	if b.ctx.Err() != nil || b.remaining <= 0 {
		return nil, errTaskRead
	}
	if maximum >= b.remaining {
		maximum = b.remaining - 1
	}
	if maximum <= 0 {
		return nil, errTaskRead
	}
	fd, e := unix.Openat(dir, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if e != nil {
		return nil, e
	}
	f := os.NewFile(uintptr(fd), name)
	defer f.Close()
	data, e := io.ReadAll(io.LimitReader(f, int64(maximum+1)))
	b.remaining -= len(data)
	if e != nil || len(data) > maximum {
		return nil, errTaskRead
	}
	return data, nil
}

type taskProcStat struct {
	label, state                string
	ppid, start, ticks, threads uint64
	rss                         *uint64
}

func parseTaskStat(data []byte, pid int, pageSize uint64) (taskProcStat, error) {
	raw := string(data)
	open, close := strings.IndexByte(raw, '('), strings.LastIndexByte(raw, ')')
	if open < 1 || close <= open || strings.TrimSpace(raw[:open]) != strconv.Itoa(pid) {
		return taskProcStat{}, errTaskRead
	}
	f := strings.Fields(raw[close+1:])
	if len(f) < 22 || len(f[0]) != 1 {
		return taskProcStat{}, errTaskRead
	}
	v := taskProcStat{label: safeTaskLabel(raw[open+1 : close]), state: taskProcessState(f[0])}
	pp, e1 := strconv.ParseUint(f[1], 10, 64)
	u, e2 := strconv.ParseUint(f[11], 10, 64)
	s, e3 := strconv.ParseUint(f[12], 10, 64)
	threads, e4 := strconv.ParseUint(f[17], 10, 64)
	start, e5 := strconv.ParseUint(f[19], 10, 64)
	ticks, carry := bits.Add64(u, s, 0)
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || e5 != nil || carry != 0 || start > taskSafeInt || threads > taskSafeInt {
		return taskProcStat{}, errTaskRead
	}
	v.ppid, v.start, v.ticks, v.threads = pp, start, ticks, threads
	if rss, e := strconv.ParseUint(f[21], 10, 64); e == nil && pageSize > 0 && rss <= taskSafeInt/pageSize {
		v.rss = ptr(rss * pageSize)
	}
	return v, nil
}

func taskProcessState(s string) string {
	switch s {
	case "R":
		return "running"
	case "S":
		return "sleeping"
	case "D":
		return "waiting"
	case "T", "t":
		return "stopped"
	case "Z", "X", "x":
		return "zombie"
	case "I":
		return "idle"
	default:
		return "unknown"
	}
}

// comm is a short process label, never argv or an executable path. Do not
// allow terminal escapes, markup, paths, credentials-like strings or addresses.
func safeTaskLabel(s string) string {
	lower := strings.ToLower(s)
	if strings.ContainsAny(s, "/\\@:\x00") || strings.Contains(lower, "password") || strings.Contains(lower, "token=") || strings.Contains(lower, "secret=") || strings.Contains(lower, "key=") {
		return "Process"
	}
	var b strings.Builder
	for _, r := range s {
		if b.Len() >= 80 {
			break
		}
		if r < 32 || r > 126 || strings.ContainsRune("<>", r) {
			b.WriteByte('_')
		} else {
			b.WriteRune(r)
		}
	}
	out := strings.TrimSpace(b.String())
	if out == "" {
		return "Process"
	}
	if strings.Count(out, ".") == 3 {
		p := strings.Split(out, ".")
		ip := true
		for _, v := range p {
			n, e := strconv.Atoi(v)
			if e != nil || n < 0 || n > 255 {
				ip = false
			}
		}
		if ip {
			return "Process"
		}
	}
	return out
}

func safeTaskNumber(n uint64) *uint64 {
	if n > taskSafeInt {
		return nil
	}
	return ptr(n)
}
func safeTaskFloat(p *float64, max float64) *float64 {
	if p == nil || math.IsNaN(*p) || math.IsInf(*p, 0) || *p < 0 || *p > max {
		return nil
	}
	return ptr(*p)
}
func safeTaskCount(p *uint64) *uint64 {
	if p == nil {
		return nil
	}
	return safeTaskNumber(*p)
}

func taskValue(data []byte, key string) *uint64 {
	for _, l := range strings.Split(string(data), "\n") {
		f := strings.Fields(l)
		if len(f) >= 2 && f[0] == key {
			v, e := strconv.ParseUint(f[1], 10, 64)
			if e == nil {
				return safeTaskNumber(v)
			}
			return nil
		}
	}
	return nil
}
func statRSS(data []byte) *uint64 {
	for _, l := range strings.Split(string(data), "\n") {
		f := strings.Fields(l)
		if len(f) == 3 && f[0] == "VmRSS:" && f[2] == "kB" {
			v, e := strconv.ParseUint(f[1], 10, 64)
			if e == nil && v <= taskSafeInt/1024 {
				return ptr(v * 1024)
			}
			return nil
		}
	}
	return nil
}

type taskProcReading struct {
	stat          taskProcStat
	read, write   *uint64
	service       string
	ioUnavailable bool
}

func (b *taskBudget) process(root int, pid int, services map[string]taskServiceMeta) (taskProcReading, error) {
	var out taskProcReading
	if b.ctx.Err() != nil || pid < 1 {
		return out, errTaskRead
	}
	dir, e := unix.Openat(root, strconv.Itoa(pid), unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if e != nil {
		return out, e
	}
	defer unix.Close(dir)
	raw, e := b.readAt(dir, "stat", 4096)
	if e != nil {
		return out, e
	}
	a, e := parseTaskStat(raw, pid, uint64(os.Getpagesize()))
	if e != nil {
		return out, e
	}
	if status, e := b.readAt(dir, "status", 16384); e == nil {
		if rss := statRSS(status); rss != nil {
			a.rss = rss
		}
	}
	if data, e := b.readAt(dir, "io", 4096); e == nil {
		out.read = taskValue(data, "read_bytes:")
		out.write = taskValue(data, "write_bytes:")
	}
	out.ioUnavailable = out.read == nil || out.write == nil
	if data, e := b.readAt(dir, "cgroup", 4096); e == nil {
		out.service = taskServiceMembership(string(data), services)
	}
	if pid == 1 && a.label == "systemd" {
		out.service = "systemd"
	}
	raw, e = b.readAt(dir, "stat", 4096)
	if e != nil {
		return taskProcReading{}, e
	}
	z, e := parseTaskStat(raw, pid, uint64(os.Getpagesize()))
	if e != nil || a.start != z.start || a.ppid != z.ppid {
		return taskProcReading{}, errTaskRead
	}
	// Prefer the latest counters and state; RSS from status describes this identity.
	z.rss = a.rss
	out.stat = z
	return out, nil
}

func enumerateTaskPIDs(root *os.File, ctx context.Context) ([]int, bool) {
	pids := make([]int, 0, 256)
	count := 0
	complete := false
	for count < taskEnumerationLimit && ctx.Err() == nil {
		entries, err := root.ReadDir(min(128, taskEnumerationLimit-count))
		count += len(entries)
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			n, e := strconv.Atoi(entry.Name())
			if e == nil && n > 0 && n <= 2147483647 && strconv.Itoa(n) == entry.Name() {
				pids = append(pids, n)
			}
		}
		if err == io.EOF {
			complete = true
			break
		}
		if err != nil || len(entries) == 0 {
			break
		}
	}
	sort.Ints(pids)
	return pids, complete
}

// /proc/stat and its aggregate report all visible cores, which can differ
// from runtime.NumCPU when the daemon is constrained by a cpuset.
func countTaskCores(data []byte) uint64 {
	var count uint64
	for _, line := range strings.Split(string(data), "\n") {
		f := strings.Fields(line)
		if len(f) == 0 || !strings.HasPrefix(f[0], "cpu") || f[0] == "cpu" {
			continue
		}
		if _, e := strconv.ParseUint(f[0][3:], 10, 32); e == nil {
			count++
		}
	}
	return count
}

type taskCPU [8]uint64

func parseTaskCPU(b []byte) (taskCPU, bool) {
	var out taskCPU
	first, _, _ := strings.Cut(string(b), "\n")
	f := strings.Fields(first)
	if len(f) < 9 || f[0] != "cpu" {
		return out, false
	}
	for i := range out {
		v, e := strconv.ParseUint(f[i+1], 10, 64)
		if e != nil {
			return taskCPU{}, false
		}
		out[i] = v
	}
	return out, true
}
func taskCPUDelta(a, b taskCPU) (uint64, uint64, bool) {
	var total, busy uint64
	for i, v := range b {
		if v < a[i] {
			return 0, 0, false
		}
		d := v - a[i]
		var c uint64
		total, c = bits.Add64(total, d, 0)
		if c != 0 {
			return 0, 0, false
		}
		if i != 3 && i != 4 {
			busy += d
		}
	}
	return total, busy, total > 0
}
func taskCPUPercent(old, new, host uint64) *float64 {
	if host == 0 || new < old || new-old > host {
		return nil
	}
	return ptr(100 * float64(new-old) / float64(host))
}
func taskRate(old, new *uint64, seconds float64) *uint64 {
	if old == nil || new == nil || *new < *old || seconds <= 0 || seconds > 12 {
		return nil
	}
	f := float64(*new-*old) / seconds
	if math.IsInf(f, 0) || math.IsNaN(f) || f > float64(taskSafeInt) {
		return nil
	}
	return ptr(uint64(f))
}
func taskClockTicks() uint64 {
	f, e := os.Open("/proc/self/auxv")
	if e != nil {
		return 0
	}
	defer f.Close()
	// AT_CLKTCK on Linux amd64/arm64. Fixed bounded aux vector.
	for i := 0; i < 128; i++ {
		var pair [2]uint64
		if binary.Read(f, binary.NativeEndian, &pair) != nil {
			return 0
		}
		if pair[0] == 17 && pair[1] > 0 && pair[1] <= 100000 {
			return pair[1]
		}
		if pair[0] == 0 {
			return 0
		}
	}
	return 0
}
func taskUptime(host float64, start, hz uint64) *uint64 {
	if hz == 0 || math.IsNaN(host) || math.IsInf(host, 0) || host > float64(taskSafeInt) || host < float64(start)/float64(hz) {
		return nil
	}
	return ptr(uint64(host - float64(start)/float64(hz)))
}
func taskPIDID(pid int, start uint64) string { return fmt.Sprintf("process:%d:%d", pid, start) }
func openTaskRoot(path string) (*os.File, error) {
	fd, e := unix.Open(filepath.Clean(path), unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if e != nil {
		return nil, e
	}
	return os.NewFile(uintptr(fd), "proc"), nil
}
