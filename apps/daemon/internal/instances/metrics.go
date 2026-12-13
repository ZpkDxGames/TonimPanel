package instances

import (
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"
)

type Metrics struct {
	PID           int
	UptimeSeconds uint64
	CPUPercent    *float64
	RSSBytes      *uint64
}

func clockTicks() (uint64, error) {
	f, e := os.Open("/proc/self/auxv")
	if e != nil {
		return 0, e
	}
	defer f.Close()
	var pair [2]uint64
	for {
		if e := binary.Read(f, binary.NativeEndian, &pair); e != nil {
			return 0, e
		}
		if pair[0] == 17 && pair[1] > 0 {
			return pair[1], nil
		}
		if pair[0] == 0 {
			return 0, io.EOF
		}
	}
}

type meter struct {
	at             time.Time
	ticks, started uint64
}

func (m *meter) sample(pid int, now time.Time, hz uint64) (Metrics, error) {
	result := Metrics{PID: pid}
	raw, e := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid))
	if e != nil {
		return result, e
	}
	i := strings.LastIndexByte(string(raw), ')')
	if i < 0 {
		return result, io.ErrUnexpectedEOF
	}
	f := strings.Fields(string(raw[i+1:]))
	if len(f) < 22 || hz == 0 {
		return result, io.ErrUnexpectedEOF
	}
	value := func(i int) (uint64, error) { return strconv.ParseUint(f[i], 10, 64) }
	u, e := value(11)
	if e != nil {
		return result, e
	}
	s, e := value(12)
	if e != nil {
		return result, e
	}
	start, e := value(19)
	if e != nil {
		return result, e
	}
	rss, e := value(21)
	if e != nil {
		return result, e
	}
	bytes := rss * uint64(os.Getpagesize())
	result.RSSBytes = &bytes
	up, e := os.ReadFile("/proc/uptime")
	if e != nil {
		return result, e
	}
	var secs float64
	if _, e = fmt.Sscan(string(up), &secs); e != nil {
		return result, e
	}
	if secs >= float64(start)/float64(hz) {
		result.UptimeSeconds = uint64(secs - float64(start)/float64(hz))
	}
	ticks := u + s
	if m.started == start && ticks >= m.ticks && now.After(m.at) {
		v := 100 * float64(ticks-m.ticks) / (float64(hz) * now.Sub(m.at).Seconds())
		result.CPUPercent = &v
	}
	*m = meter{now, ticks, start}
	return result, nil
}
