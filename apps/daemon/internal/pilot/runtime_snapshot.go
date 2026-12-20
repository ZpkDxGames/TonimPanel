package pilot

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"math"
	"os"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
	"tonimpanel/daemon/internal/contracts"
)

const runtimeReport = "runtime.json"

// RuntimeSnapshot is the normalized input of the independently trusted
// root observer. No lines, usernames, join URLs, credentials, or commands.
type RuntimeSnapshot struct {
	ID         string              `json:"container_id"`
	Version    string              `json:"version"`
	State      string              `json:"state"`
	StartedAt  string              `json:"started_at"`
	ObservedAt string              `json:"observed_at"`
	Console    *ConsoleEvidence    `json:"console"`
	Population *PopulationEvidence `json:"population"`
	Resources  *ResourceEvidence   `json:"resources"`
}
type ConsoleEvidence struct {
	Generation string `json:"generation"`
	ReadyAt    string `json:"ready_at"`
	CheckedAt  string `json:"checked_at"`
}
type PopulationEvidence struct {
	Generation string  `json:"generation"`
	CheckedAt  string  `json:"checked_at"`
	Source     string  `json:"source"`
	Online     *uint64 `json:"online"`
	Max        *uint64 `json:"max"`
}
type ResourceEvidence struct {
	Generation string   `json:"generation"`
	CheckedAt  string   `json:"checked_at"`
	CPU        *float64 `json:"cpu_percent"`
	RSS        *uint64  `json:"rss_bytes"`
}
type RuntimeSource struct {
	id, version string
	mu          sync.RWMutex
	status      contracts.PilotStatus
}

func NewRuntimeSource(id, version string) (*RuntimeSource, error) {
	if !ContainerID.MatchString(id) || !contracts.BedrockVersion.MatchString(version) {
		return nil, unavailable
	}
	return &RuntimeSource{id: id, version: version}, nil
}
func decodeSnapshot(r io.Reader) (RuntimeSnapshot, error) {
	var data RuntimeSnapshot
	body, e := io.ReadAll(io.LimitReader(r, 2049))
	if e != nil || len(body) > 2048 {
		return data, unavailable
	}
	e = decodeRuntimeBytes(body, &data)
	return data, e
}
func decodeRuntimeBytes(body []byte, data *RuntimeSnapshot) error {
	// encoding/json accepts duplicate keys by default. The trusted producer
	// supplies one canonical JSON value; rule out duplicate/ambiguous keys.
	if !uniqueJSON(body) {
		return unavailable
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	if d.Decode(data) != nil || d.Decode(new(any)) != io.EOF {
		return unavailable
	}
	return nil
}
func formatTime(s string) (time.Time, bool) {
	t, e := time.Parse(time.RFC3339Nano, s)
	return t, e == nil && t.After(time.Unix(0, 0)) && len(s) > 0 && s[len(s)-1] == 'Z'
}
func runtimeStatus(sample RuntimeSnapshot, id, version string, now time.Time) (contracts.PilotStatus, bool) {
	var none contracts.PilotStatus
	seen, ok := formatTime(sample.ObservedAt)
	if !ok || seen.After(now) || now.Sub(seen) >= observerTTL || sample.ID != id || sample.Version != version {
		return none, false
	}
	out := contracts.PilotStatus{ID: contracts.PilotID, Version: version, ObservedAt: sample.ObservedAt, Updates: "disabled"}
	switch sample.State {
	case "offline", "crashed":
		if sample.StartedAt != "" || sample.Console != nil || sample.Population != nil || sample.Resources != nil {
			return none, false
		}
		out.Status = sample.State
		return out, true
	case "starting", "running", "stopping":
		if _, ok := formatTime(sample.StartedAt); !ok {
			return none, false
		}
	default:
		return none, false
	}
	start, _ := formatTime(sample.StartedAt)
	if start.After(seen) {
		return none, false
	}
	if sample.State == "starting" || sample.State == "stopping" {
		out.Status = sample.State
		return out, true
	}
	out.Status = "degraded"
	fresh := func(gen, at string) bool {
		ts, ok := formatTime(at)
		return gen == sample.StartedAt && ok && !ts.Before(start) && !ts.After(seen) && now.Sub(ts) < observerTTL
	}
	if c := sample.Console; c != nil && fresh(c.Generation, c.CheckedAt) {
		ready, ok := formatTime(c.ReadyAt)
		checked, _ := formatTime(c.CheckedAt)
		if ok && !ready.Before(start) && !ready.After(checked) {
			out.Status = "online"
		}
	}
	if p := sample.Population; out.Status == "online" && p != nil && fresh(p.Generation, p.CheckedAt) &&
		(p.Source == "console_list" || p.Source == "complete_event_state") && p.Online != nil && p.Max != nil &&
		*p.Max > 0 && *p.Max <= 65535 && *p.Online <= *p.Max {
		out.Players.Online, out.Players.Max = p.Online, p.Max
	}
	if m := sample.Resources; m != nil && fresh(m.Generation, m.CheckedAt) {
		if m.CPU != nil && !math.IsNaN(*m.CPU) && !math.IsInf(*m.CPU, 0) && *m.CPU >= 0 && *m.CPU <= 1e6 {
			out.CPU = m.CPU
		}
		if m.RSS != nil && *m.RSS <= 9007199254740991 {
			out.RSS = m.RSS
		}
	}
	return out, true
}
func (s *RuntimeSource) Run(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		status, ok := s.read()
		s.mu.Lock()
		if ok {
			s.status = status
		} else {
			s.status = contracts.PilotStatus{}
		}
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
func (s *RuntimeSource) PilotStatus() (contracts.PilotStatus, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	t, ok := formatTime(s.status.ObservedAt)
	age := time.Since(t)
	return s.status, ok && age >= 0 && age < observerTTL
}
func (s *RuntimeSource) read() (contracts.PilotStatus, bool) {
	f, e := openObserverFile(ObserverDirectory, runtimeReport, 0)
	if e != nil {
		return contracts.PilotStatus{}, false
	}
	defer f.Close()
	raw, e := decodeSnapshot(f)
	if e != nil {
		return contracts.PilotStatus{}, false
	}
	return runtimeStatus(raw, s.id, s.version, time.Now())
}
func IngestRuntime(r io.Reader, id, version string) error {
	if os.Geteuid() != 0 || !ContainerID.MatchString(id) || !contracts.BedrockVersion.MatchString(version) {
		return unavailable
	}
	s, e := decodeSnapshot(r)
	// Validate even optional evidence against malformed/unknown fields before
	// replacing the last good file. Unusable sub-observations stay nullable.
	if _, ok := runtimeStatus(s, id, version, time.Now()); e != nil || !ok {
		return unavailable
	}
	return writeObserverFile(runtimeReport, s)
}
func openObserverFile(dir, name string, owner uint32) (*os.File, error) {
	fd, e := unix.Openat2(unix.AT_FDCWD, dir, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_RDONLY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		return nil, unavailable
	}
	defer unix.Close(fd)
	var d unix.Stat_t
	if unix.Fstat(fd, &d) != nil || d.Uid != owner || d.Mode&0022 != 0 {
		return nil, unavailable
	}
	n, e := unix.Openat(fd, name, unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if e != nil {
		return nil, unavailable
	}
	var f unix.Stat_t
	if unix.Fstat(n, &f) != nil || f.Uid != owner || f.Nlink != 1 || f.Mode&unix.S_IFMT != unix.S_IFREG || f.Mode&0037 != 0 || f.Size > 2048 {
		unix.Close(n)
		return nil, unavailable
	}
	return os.NewFile(uintptr(n), name), nil
}

var _ Source = (*RuntimeSource)(nil)

func uniqueJSON(body []byte) bool {
	d := json.NewDecoder(bytes.NewReader(body))
	var value func(depth int) bool
	value = func(depth int) bool {
		if depth > 5 {
			return false
		}
		token, e := d.Token()
		if e != nil {
			return false
		}
		delim, ok := token.(json.Delim)
		if !ok {
			return true
		}
		if delim == '[' {
			for d.More() {
				if !value(depth + 1) {
					return false
				}
			}
			last, e := d.Token()
			return e == nil && last == json.Delim(']')
		}
		if delim != '{' {
			return false
		}
		seen := map[string]bool{}
		for d.More() {
			k, e := d.Token()
			key, ok := k.(string)
			if e != nil || !ok || key != strings.ToLower(key) || seen[key] || !value(depth+1) {
				return false
			}
			seen[key] = true
		}
		last, e := d.Token()
		return e == nil && last == json.Delim('}')
	}
	return value(0) && d.Decode(new(any)) == io.EOF
}
