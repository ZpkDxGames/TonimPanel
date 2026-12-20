// Package bedrockobserver is a privileged, narrow, read-only observation
// boundary; it is not imported by the panel or the status publisher.
package bedrockobserver

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/pilot"
)

const apiVersion = "/v1.43"

var denied = errors.New("private observer unavailable")

type Config struct {
	Socket                         string
	UID                            uint32
	Device, Inode                  uint64
	ID, Image, Entrypoint, Version string
}
type inspect struct {
	ID     string `json:"Id"`
	Image  string
	Path   string
	Config struct {
		Tty                  bool
		OpenStdin, StdinOnce *bool
	}
	HostConfig struct {
		NetworkMode  string
		Privileged   bool
		PortBindings map[string]json.RawMessage
	}

	State struct {
		Status, StartedAt           string
		Running, Paused, Restarting bool
		Pid                         int
	}
}
type Observer struct {
	canAttach        bool
	listMu           sync.RWMutex
	readyGeneration  string
	readySeen        time.Time
	listAccepted     time.Time
	listedGeneration string
	cfg              Config
	client           *http.Client
	meter            cpuMeter
	memory, limit    *uint64
}

func New(cfg Config) (*Observer, error) {
	if cfg.UID == 0 || cfg.Device == 0 || cfg.Inode == 0 || !pilot.ContainerID.MatchString(cfg.ID) ||
		!strings.HasPrefix(cfg.Image, "sha256:") || !pilot.ContainerID.MatchString(strings.TrimPrefix(cfg.Image, "sha256:")) ||
		!filepath.IsAbs(cfg.Entrypoint) || filepath.Clean(cfg.Entrypoint) != cfg.Entrypoint ||
		!contracts.BedrockVersion.MatchString(cfg.Version) || !socketMeta(cfg) {
		return nil, denied
	}
	dial := func(ctx context.Context, _, _ string) (net.Conn, error) {
		if !socketMeta(cfg) {
			return nil, denied
		}
		conn, e := (&net.Dialer{Timeout: 500 * time.Millisecond}).DialContext(ctx, "unix", cfg.Socket)
		if e != nil {
			return nil, denied
		}
		c, ok := conn.(*net.UnixConn)
		if !ok || !verifyPeer(c, cfg.UID) || !socketMeta(cfg) {
			conn.Close()
			return nil, denied
		}
		return c, nil
	}
	return &Observer{cfg: cfg, client: &http.Client{Timeout: time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{DialContext: dial, DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 4096}}}, nil
}
func socketMeta(c Config) bool {
	p := c.Socket
	if !filepath.IsAbs(p) || filepath.Clean(p) != p || p == "/" || strings.ContainsAny(p, "\r\n") {
		return false
	}
	for q := p; ; q = filepath.Dir(q) {
		i, e := os.Lstat(q)
		if e != nil || i.Mode()&os.ModeSymlink != 0 {
			return false
		}
		st, ok := i.Sys().(*syscall.Stat_t)
		if !ok {
			return false
		}
		if q == p {
			if i.Mode()&os.ModeSocket == 0 || i.Mode().Perm()&0007 != 0 || st.Uid != c.UID || uint64(st.Dev) != c.Device || st.Ino != c.Inode {
				return false
			}
		} else if !i.IsDir() || i.Mode().Perm()&0022 != 0 || st.Uid != 0 && st.Uid != c.UID {
			return false
		}
		if q == "/" {
			return true
		}
	}
}
func verifyPeer(c *net.UnixConn, uid uint32) bool {
	raw, e := c.SyscallConn()
	if e != nil {
		return false
	}
	match := false
	return raw.Control(func(fd uintptr) {
		peer, e := unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
		match = e == nil && peer.Uid == uid
	}) == nil && match
}
func (o *Observer) get(ctx context.Context, resource string, cap int64) ([]byte, error) {
	request, e := http.NewRequestWithContext(ctx, http.MethodGet, "http://engine"+apiVersion+"/containers/"+o.cfg.ID+"/"+resource, nil)
	if e != nil {
		return nil, denied
	}
	response, e := o.client.Do(request)
	if e != nil {
		return nil, denied
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return nil, denied
	}
	raw, e := io.ReadAll(io.LimitReader(response.Body, cap+1))
	if e != nil || int64(len(raw)) > cap {
		return nil, denied
	}
	return raw, nil
}
func (o *Observer) readInspect(ctx context.Context) (inspect, error) {
	var i inspect
	body, e := o.get(ctx, "json", 128<<10)
	if e != nil || json.Unmarshal(body, &i) != nil || i.ID != o.cfg.ID || i.Image != o.cfg.Image || i.Path != o.cfg.Entrypoint || i.Config.Tty || i.HostConfig.NetworkMode != "none" || i.HostConfig.Privileged || len(i.HostConfig.PortBindings) != 0 {
		return inspect{}, denied
	}
	return i, nil
}
func inspectStatus(i inspect) string {
	s := i.State
	switch {
	case s.Paused || s.Restarting || s.Status == "removing":
		return ""
	case s.Running && s.Status == "running" && s.Pid > 1:
		return "running"
	case !s.Running && s.Pid == 0 && (s.Status == "created" || s.Status == "exited"):
		return "offline"
	case !s.Running && s.Pid == 0 && s.Status == "dead":
		return "crashed"
	default:
		return ""
	}
}
func (o *Observer) Observe(ctx context.Context) (pilot.RuntimeSnapshot, error) {
	var empty pilot.RuntimeSnapshot
	o.memory, o.limit = nil, nil
	initial, e := o.readInspect(ctx)
	if e != nil {
		return empty, denied
	}
	state := inspectStatus(initial)
	if state == "" {
		return empty, denied
	}
	out := pilot.RuntimeSnapshot{ID: o.cfg.ID, Version: o.cfg.Version, State: state}
	if state != "running" {
		o.meter = cpuMeter{}
		out.ObservedAt = time.Now().UTC().Format(time.RFC3339Nano)
		return out, nil
	}
	start, e := time.Parse(time.RFC3339Nano, initial.State.StartedAt)
	if e != nil || start.IsZero() || start.After(time.Now()) {
		return empty, denied
	}
	out.StartedAt = start.UTC().Format(time.RFC3339Nano)
	query := url.Values{"stdout": {"1"}, "stderr": {"0"}, "timestamps": {"1"}, "tail": {"512"}, "since": {fmt.Sprintf("%d.%09d", start.Unix(), start.Nanosecond())}}
	raw, logErr := o.get(ctx, "logs?"+query.Encode(), 256<<10)
	end, e := o.readInspect(ctx)
	if e != nil || inspectStatus(end) != state || end.State.Pid != initial.State.Pid || end.State.StartedAt != initial.State.StartedAt {
		return empty, denied
	}
	now := time.Now().UTC()
	out.ObservedAt = now.Format(time.RFC3339Nano)
	o.canAttach = canList(end)
	if logErr == nil {
		if ready, ok := consoleReady(raw, o.cfg.Version, start, now); ok {
			out.Console = &pilot.ConsoleEvidence{Generation: out.StartedAt, ReadyAt: ready.UTC().Format(time.RFC3339Nano), CheckedAt: out.ObservedAt}
			o.listMu.RLock()
			sent, generation := o.listAccepted, o.listedGeneration
			o.listMu.RUnlock()
			if generation == out.StartedAt && !sent.IsZero() {
				out.Population = listPopulation(raw, sent, now, out.StartedAt)
			}

		}
	}
	cpu, memory, limit := o.meter.sample(o.cfg.ID, out.StartedAt, end.State.Pid, now)
	o.memory, o.limit = memory, limit
	if cpu != nil {
		out.Resources = &pilot.ResourceEvidence{Generation: out.StartedAt, CheckedAt: out.ObservedAt, CPU: cpu}
	}
	return out, nil
}

var marker = regexp.MustCompile(`^\[[^\r\n\]]{1,60} INFO\] (Version: [0-9.]+|Signed in to signaling service successfully|Server started\.?)$`)
var ending = regexp.MustCompile(`(?i)^\[[^\r\n\]]{1,60} (?:INFO|WARN|ERROR|FATAL)\] (?:stopping server|server stop(?:ped|ping)|crashreporter|crash report|server shutdown|quit correctly)\b`)

func consoleReady(raw []byte, version string, start, now time.Time) (time.Time, bool) {
	// Without a gap-free per-boot journal, reaching the tail cap is ambiguity.
	// Docker's stdout multiplex protocol is documented for non-TTY log streams.
	var text bytes.Buffer
	for len(raw) != 0 {
		if len(raw) < 8 || raw[0] != 1 || raw[1] != 0 || raw[2] != 0 || raw[3] != 0 {
			return time.Time{}, false
		}
		size := int(binary.BigEndian.Uint32(raw[4:8]))
		if size < 1 || size > len(raw)-8 {
			return time.Time{}, false
		}
		text.Write(raw[8 : 8+size])
		raw = raw[8+size:]
	}
	lines := strings.Split(strings.TrimSuffix(text.String(), "\n"), "\n")
	if len(lines) >= 512 || !strings.HasSuffix(text.String(), "\n") {
		return time.Time{}, false
	}
	var ready, last time.Time
	verified := false
	signedIn := false
	for _, line := range lines {
		ts, content, ok := strings.Cut(line, " ")
		when, e := time.Parse(time.RFC3339Nano, ts)
		if !ok || e != nil || when.Before(start) || when.After(now) || when.Before(last) {
			return time.Time{}, false
		}
		last = when
		content = strings.TrimSuffix(content, "\r")
		m := marker.FindStringSubmatch(content)
		if ending.MatchString(content) || strings.HasPrefix(content, "CrashReporter Key:") || content == "Quit correctly" {
			return time.Time{}, false
		}
		if len(m) == 0 {
			continue
		}
		if strings.HasPrefix(m[1], "Version: ") {
			if m[1] != "Version: "+version {
				return time.Time{}, false
			}
			verified = true
		} else if m[1] == "Signed in to signaling service successfully" {
			signedIn = verified
		} else if verified && signedIn {
			ready = when
		}
	}
	return ready, !ready.IsZero()
}

// Run periodically passes the same canonical data through the existing
// root-only ingestion function. Failure never refreshes a previous report.
func (o *Observer) Run(ctx context.Context, report func(RuntimeUnavailable bool)) {
	t := time.NewTicker(3 * time.Second)
	defer t.Stop()
	for {
		attempt, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
		snapshot, e := o.Observe(attempt)
		cancel()
		if e == nil {
			var packet []byte
			packet, e = json.Marshal(snapshot)
			if e == nil {
				e = pilot.IngestRuntime(bytes.NewReader(packet), o.cfg.ID, o.cfg.Version)
				if e == nil {
					e = pilot.IngestInspector(snapshot, o.cfg.ID, o.cfg.Version, o.memory, o.limit)
				}
			}
		}
		o.listMu.Lock()
		o.readyGeneration = ""
		if e == nil && snapshot.Console != nil {
			o.readyGeneration = snapshot.StartedAt
			o.readySeen = time.Now()
			if !o.canAttach {
				o.readyGeneration = ""
			}
		}
		o.listMu.Unlock()
		report(e != nil)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
func uintEnv(name string, bits int) (uint64, error) {
	input := os.Getenv(name)
	v, e := strconv.ParseUint(input, 10, bits)
	if e != nil || v == 0 || strconv.FormatUint(v, 10) != input {
		return 0, fmt.Errorf("observer configuration")
	}
	return v, nil
}
func FromEnv() (*Observer, error) {
	uid, e := uintEnv("PANEL_BEDROCK_DOCKER_UID", 32)
	if e != nil {
		return nil, e
	}
	dev, e := uintEnv("PANEL_BEDROCK_DOCKER_SOCKET_DEV", 64)
	if e != nil {
		return nil, e
	}
	ino, e := uintEnv("PANEL_BEDROCK_DOCKER_SOCKET_INO", 64)
	if e != nil {
		return nil, e
	}
	return New(Config{Socket: os.Getenv("PANEL_BEDROCK_DOCKER_SOCKET"), UID: uint32(uid), Device: dev, Inode: ino,
		ID: os.Getenv("PANEL_BEDROCK_CONTAINER_ID"), Image: os.Getenv("PANEL_BEDROCK_DOCKER_IMAGE_ID"),
		Entrypoint: os.Getenv("PANEL_BEDROCK_DOCKER_ENTRYPOINT"), Version: os.Getenv("PANEL_BEDROCK_VERSION")})
}
