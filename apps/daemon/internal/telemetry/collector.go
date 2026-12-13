package telemetry

import (
	"fmt"
	"golang.org/x/sys/unix"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

type Sample = c.WsVpsTelemetry
type Collector struct {
	Root string
	prev map[string]uint64
	last time.Time
}

func ptr[T any](v T) *T             { return &v }
func read(root, file string) string { b, _ := os.ReadFile(root + "/" + file); return string(b) }
func fields(root, file string) [][]string {
	var out [][]string
	for _, l := range strings.Split(read(root, file), "\n") {
		if f := strings.Fields(l); len(f) > 0 {
			out = append(out, f)
		}
	}
	return out
}
func counters(root, file string) map[string]uint64 {
	m := map[string]uint64{}
	for _, f := range fields(root, file) {
		if len(f) >= 2 {
			v, e := strconv.ParseUint(f[1], 10, 64)
			if e == nil {
				m[strings.TrimSuffix(f[0], ":")] = v
			}
		}
	}
	return m
}
func (s *Collector) Sample(now time.Time) Sample {
	root := s.Root
	if root == "" {
		root = "/proc"
	}
	elapsed := now.Sub(s.last).Seconds()
	next := map[string]uint64{}
	delta := func(key string, v uint64) *uint64 {
		next[key] = v
		old, ok := s.prev[key]
		if !ok || v < old || elapsed <= 0 {
			return nil
		}
		return ptr(v - old)
	}
	rate := func(key, raw string, scale uint64) *uint64 {
		v, e := strconv.ParseUint(raw, 10, 64)
		if e != nil {
			return nil
		}
		d := delta(key, v)
		if d == nil {
			return nil
		}
		return ptr(uint64(float64(*d) * float64(scale) / elapsed))
	}
	var p c.WsVpsTelemetryPayload
	p.Hostname, _ = os.Hostname()
	var uptime float64
	if _, err := fmt.Sscan(read(root, "uptime"), &uptime); err == nil && uptime >= 0 {
		p.UptimeSeconds = ptr(uint64(uptime))
	}
	p.Cpu.CoreCount = uint64(runtime.NumCPU())
	p.Cpu.CoresPercent = []*float64{}
	p.Cpu.LoadAvg = []*float64{}
	for _, f := range fields(root, "stat") {
		if !strings.HasPrefix(f[0], "cpu") || len(f) < 5 {
			continue
		}
		var total, idle uint64
		valid := true
		for i := 1; i < len(f) && i <= 8; i++ {
			v, e := strconv.ParseUint(f[i], 10, 64)
			if e != nil {
				valid = false
				break
			}
			total += v
			if i == 4 || i == 5 {
				idle += v
			}
		}
		if !valid {
			continue
		}
		t := delta(f[0], total)
		d := delta(f[0]+"idle", idle)
		var pct *float64
		if t != nil && d != nil && *t > 0 && *t >= *d {
			pct = ptr(100 * float64(*t-*d) / float64(*t))
		}
		if f[0] == "cpu" {
			p.Cpu.TotalPercent = pct
		} else {
			p.Cpu.CoresPercent = append(p.Cpu.CoresPercent, pct)
		}
	}
	for i, x := range strings.Fields(read(root, "loadavg")) {
		if i == 3 {
			break
		}
		v, e := strconv.ParseFloat(x, 64)
		if e == nil {
			p.Cpu.LoadAvg = append(p.Cpu.LoadAvg, ptr(v))
		}
	}
	m := counters(root, "meminfo")
	mem := func(k string) *uint64 {
		v, ok := m[k]
		if !ok {
			return nil
		}
		return ptr(v * 1024)
	}
	p.Memory.TotalBytes = mem("MemTotal")
	p.Memory.AvailableBytes = mem("MemAvailable")
	p.Memory.SwapTotalBytes = mem("SwapTotal")
	diff := func(a, b *uint64) *uint64 {
		if a == nil || b == nil || *a < *b {
			return nil
		}
		return ptr(*a - *b)
	}
	p.Memory.UsedBytes = diff(p.Memory.TotalBytes, p.Memory.AvailableBytes)
	p.Memory.SwapUsedBytes = diff(p.Memory.SwapTotalBytes, mem("SwapFree"))
	vm := counters(root, "vmstat")
	for k, target := range map[string]**uint64{"pswpin": &p.Memory.SwapInBps, "pswpout": &p.Memory.SwapOutBps} {
		if v, ok := vm[k]; ok {
			*target = rate(k, strconv.FormatUint(v, 10), uint64(os.Getpagesize()))
		}
	}
	p.Disk.Mount = "/"
	var stat syscall.Statfs_t
	if syscall.Statfs("/", &stat) == nil {
		p.Disk.TotalBytes = ptr(stat.Blocks * uint64(stat.Bsize))
		p.Disk.UsedBytes = ptr((stat.Blocks - stat.Bfree) * uint64(stat.Bsize))
	}
	var dev syscall.Stat_t
	if syscall.Stat("/", &dev) == nil {
		for _, f := range fields(root, "diskstats") {
			if len(f) > 9 && f[0] == fmt.Sprint(unix.Major(uint64(dev.Dev))) && f[1] == fmt.Sprint(unix.Minor(uint64(dev.Dev))) {
				p.Disk.ReadBps = rate(f[2]+"read", f[5], 512)
				p.Disk.WriteBps = rate(f[2]+"write", f[9], 512)
			}
		}
	}
	iface := ""
	for _, f := range fields(root, "net/route") {
		if len(f) > 2 && f[1] == "00000000" {
			iface = f[0]
			break
		}
	}
	for _, f := range fields(root, "net/dev") {
		if len(f) >= 17 && strings.TrimSuffix(f[0], ":") == iface {
			p.Network.Interface = iface
			p.Network.RxBps = rate(iface+"rx", f[1], 1)
			p.Network.TxBps = rate(iface+"tx", f[9], 1)
		}
	}
	s.prev = next
	s.last = now
	return Sample{Type: "vps.telemetry", Timestamp: now.UTC().Format(time.RFC3339Nano), Payload: p}
}
