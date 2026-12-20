package bedrockobserver

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

type cpuMeter struct {
	generation, path         string
	inode, dev, ticks, usage uint64
	at                       time.Time
}

func boundedFile(base int, name string, max int64) ([]byte, error) {
	fd, e := unix.Openat2(base, name, &unix.OpenHow{Flags: unix.O_RDONLY | unix.O_CLOEXEC | unix.O_NONBLOCK, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		return nil, e
	}
	f := os.NewFile(uintptr(fd), name)
	defer f.Close()
	b, e := io.ReadAll(io.LimitReader(f, max+1))
	if e != nil || int64(len(b)) > max {
		return nil, denied
	}
	return b, nil
}
func pidTicks(pid int) (uint64, error) {
	b, e := boundedFile(unix.AT_FDCWD, "/proc/"+strconv.Itoa(pid)+"/stat", 4096)
	if e != nil {
		return 0, e
	}
	i := bytes.LastIndex(b, []byte(") "))
	if i < 0 {
		return 0, denied
	}
	fields := strings.Fields(string(b[i+2:]))
	if len(fields) < 20 {
		return 0, denied
	}
	return strconv.ParseUint(fields[19], 10, 64)
}
func cgroupPath(b []byte, id string) (string, bool) {
	for _, line := range strings.Split(string(b), "\n") {
		if !strings.HasPrefix(line, "0::") {
			continue
		}
		value := strings.TrimPrefix(line, "0::")
		end := filepath.Base(value)
		if !filepath.IsAbs(value) || filepath.Clean(value) != value || value == "/" || !(end == id || end == "docker-"+id+".scope") {
			return "", false
		}
		return filepath.Join("/sys/fs/cgroup", strings.TrimPrefix(value, "/")), true
	}
	return "", false
}
func (m *cpuMeter) sample(id, generation string, pid int, now time.Time) (cpu *float64, memory, limit *uint64) {
	ticks, e := pidTicks(pid)
	if e != nil || ticks == 0 {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	before, e := boundedFile(unix.AT_FDCWD, "/proc/"+strconv.Itoa(pid)+"/cgroup", 8192)
	if e != nil {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	path, ok := cgroupPath(before, id)
	if !ok {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	dir, e := unix.Openat2(unix.AT_FDCWD, path, &unix.OpenHow{Flags: unix.O_RDONLY | unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	defer unix.Close(dir)
	var info unix.Stat_t
	group, e := boundedFile(dir, "cgroup.procs", 8192)
	if e != nil || unix.Fstat(dir, &info) != nil || !strings.Contains("\n"+string(group)+"\n", "\n"+strconv.Itoa(pid)+"\n") {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	b, e := boundedFile(dir, "cpu.stat", 4096)
	cur, me := boundedFile(dir, "memory.current", 128)
	max, le := boundedFile(dir, "memory.max", 128)
	again, err := pidTicks(pid)
	after, pathErr := boundedFile(unix.AT_FDCWD, "/proc/"+strconv.Itoa(pid)+"/cgroup", 8192)
	if err != nil || pathErr != nil || again != ticks || !bytes.Equal(before, after) {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	if me == nil {
		memory = measureBytes(cur, false)
	}
	if le == nil {
		limit = measureBytes(max, true)
	}
	if e != nil {
		*m = cpuMeter{}
		return nil, memory, limit
	}
	for _, line := range strings.Split(string(b), "\n") {
		k, v, ok := strings.Cut(line, " ")
		if !ok || k != "usage_usec" {
			continue
		}
		value, e := strconv.ParseUint(v, 10, 64)
		if e != nil {
			break
		}
		old := *m
		*m = cpuMeter{generation: generation, path: path, inode: info.Ino, dev: uint64(info.Dev), ticks: ticks, usage: value, at: now}
		delta := now.Sub(old.at)
		if old.generation != generation || old.path != path || old.inode != m.inode || old.dev != m.dev || old.ticks != ticks ||
			value < old.usage || delta < time.Second || delta > 10*time.Second {
			return nil, memory, limit
		}
		percent := float64(value-old.usage) / (float64(delta) / float64(time.Microsecond)) * 100
		if percent > 1e6 {
			return nil, memory, limit
		}
		return &percent, memory, limit
	}
	*m = cpuMeter{}
	return nil, memory, limit
}

func measureBytes(raw []byte, positive bool) *uint64 {
	v, e := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 64)
	if e != nil || v > 9007199254740991 || (positive && v == 0) {
		return nil
	}
	return &v
}
