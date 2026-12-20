package pilot

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
	"tonimpanel/daemon/internal/contracts"
)

const ObserverDirectory = "/run/tonimpanel-bedrock-observer"
const ObserverFile = "container.json"
const observerTTL = 10 * time.Second

var ContainerID = regexp.MustCompile("^[a-f0-9]{64}$")

// ContainerSample is written by a separate operator-controlled observer, not by Docker,
// the dashboard, or the NetherNet HTTP responder. It never crosses the Fleet socket.
type ContainerSample struct {
	ID         string `json:"container_id"`
	Running    *bool  `json:"running"`
	StartedAt  string `json:"started_at"`
	ObservedAt string `json:"observed_at"`
	Port       uint16 `json:"private_tcp_port"`
}
type DockerStatus struct {
	id, version string
	port        uint16
	read        func() (ContainerSample, error)
	join        func(context.Context) (joinStatus, error)
	mu          sync.RWMutex
	status      contracts.PilotStatus
}
type joinStatus struct {
	Version  string  `json:"version"`
	Name     string  `json:"name"`
	Level    string  `json:"level"`
	Protocol *uint64 `json:"protocol"`
	GameType *uint64 `json:"gameType"`
	Players  *uint64 `json:"players"`
	Max      *uint64 `json:"maxPlayers"`
}

func NewDockerStatus(id, version string, port uint16) (*DockerStatus, error) {
	if !ContainerID.MatchString(id) || !contracts.BedrockVersion.MatchString(version) || port < 1024 {
		return nil, unavailable
	}
	s := &DockerStatus{id: id, version: version, port: port, read: readContainer}
	client := &http.Client{Timeout: 900 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 4096,
			DialContext: (&net.Dialer{Timeout: 500 * time.Millisecond}).DialContext}}
	s.join = func(ctx context.Context) (joinStatus, error) { return probeNetherNet(ctx, client, port) }
	return s, nil
}
func probeNetherNet(ctx context.Context, c *http.Client, port uint16) (joinStatus, error) {
	var out joinStatus
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, "http://127.0.0.1:"+strconv.Itoa(int(port))+"/v1/join", nil)
	if e != nil {
		return out, unavailable
	}
	res, e := c.Do(req)
	if e != nil {
		return out, unavailable
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return out, unavailable
	}
	body, e := io.ReadAll(io.LimitReader(res.Body, 8193))
	if e != nil || len(body) > 8192 || json.Unmarshal(body, &out) != nil || !contracts.BedrockVersion.MatchString(out.Version) ||
		out.Name == "" || len(out.Name) > 512 || out.Level == "" || len(out.Level) > 512 || out.Protocol == nil || *out.Protocol == 0 || out.GameType == nil ||
		out.Players == nil || out.Max == nil || *out.Max == 0 || *out.Max > 65535 || *out.Players > *out.Max {
		return joinStatus{}, unavailable
	}
	return out, nil
}

func readContainer() (ContainerSample, error) { return readContainerAt(ObserverDirectory, 0) }
func (s *DockerStatus) SetObserverUID(owner uint32) {
	s.read = func() (ContainerSample, error) { return readContainerAt(ObserverDirectory, owner) }
}
func readContainerAt(directory string, owner uint32) (ContainerSample, error) {
	var sample ContainerSample
	fd, e := unix.Openat2(unix.AT_FDCWD, directory, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_RDONLY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if e != nil {
		return sample, unavailable
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if unix.Fstat(fd, &st) != nil || st.Uid != owner || st.Mode&0022 != 0 {
		return sample, unavailable
	}
	n, e := unix.Openat(fd, ObserverFile, unix.O_RDONLY|unix.O_CLOEXEC|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if e != nil {
		return sample, unavailable
	}
	f := os.NewFile(uintptr(n), ObserverFile)
	defer f.Close()
	i, e := f.Stat()
	if e != nil || !i.Mode().IsRegular() || i.Mode().Perm()&0022 != 0 || i.Size() > 2048 {
		return sample, unavailable
	}
	identity, ok := i.Sys().(*syscall.Stat_t)
	if !ok || identity.Uid != owner || identity.Nlink != 1 {
		return sample, unavailable
	}
	dec := json.NewDecoder(io.LimitReader(f, 2049))
	dec.DisallowUnknownFields()
	if dec.Decode(&sample) != nil || dec.Decode(new(any)) != io.EOF {
		return ContainerSample{}, unavailable
	}
	return sample, nil
}
func (s *DockerStatus) valid(sample ContainerSample, now time.Time) bool {
	seen, e := time.Parse(time.RFC3339Nano, sample.ObservedAt)
	if e != nil || seen.After(now) || now.Sub(seen) >= observerTTL || sample.ID != s.id || sample.Running == nil || sample.Port != s.port || sample.Port < 1024 {
		return false
	}
	if *sample.Running {
		start, e := time.Parse(time.RFC3339Nano, sample.StartedAt)
		return e == nil && start.After(time.Unix(0, 0)) && !start.After(seen)
	}
	return sample.StartedAt == ""
}
func (s *DockerStatus) sample(ctx context.Context) (contracts.PilotStatus, bool) {
	first, e := s.read()
	now := time.Now().UTC()
	if e != nil || !s.valid(first, now) {
		return contracts.PilotStatus{}, false
	}
	current := contracts.PilotStatus{ID: contracts.PilotID, Version: s.version, Status: "offline", ObservedAt: first.ObservedAt, Updates: "disabled"}
	if !*first.Running {
		return current, true
	}
	current.Status = "degraded"
	answer, e := s.join(ctx)
	after, err := s.read()
	if err != nil || !s.valid(after, time.Now()) || !*after.Running || after.StartedAt != first.StartedAt {
		return contracts.PilotStatus{}, false
	}
	current.ObservedAt = after.ObservedAt
	if e == nil && matchesBuild(s.version, answer.Version) {
		current.Status = "online"
		current.Players.Online, current.Players.Max = answer.Players, answer.Max
	}
	return current, true
}
func matchesBuild(pinned, observed string) bool {
	// Release suffix may be absent from the game's discovery version; a
	// different reported full build must never be treated as equivalent.
	if pinned == observed {
		return true
	}
	for i := len(pinned) - 1; i > 0; i-- {
		if pinned[i] == '.' {
			dots := 0
			for _, r := range pinned {
				if r == '.' {
					dots++
				}
			}
			return dots == 3 && pinned[:i] == observed
		}
	}
	return false
}
func (s *DockerStatus) Run(ctx context.Context) {
	timer := time.NewTicker(2 * time.Second)
	defer timer.Stop()
	for {
		status, _ := s.sample(ctx)
		s.mu.Lock()
		s.status = status
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
	}
}
func (s *DockerStatus) PilotStatus() (contracts.PilotStatus, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	at, e := time.Parse(time.RFC3339Nano, s.status.ObservedAt)
	return s.status, e == nil && time.Since(at) >= 0 && time.Since(at) < observerTTL
}

// WriteContainerSample is for an independently privileged operator-side
// collector only. A temporary inode is synced and atomically renamed.
func WriteContainerSample(sample ContainerSample) error {
	check := DockerStatus{id: sample.ID, port: sample.Port}
	if !ContainerID.MatchString(sample.ID) || !check.valid(sample, time.Now()) {
		return unavailable
	}
	return writeObserverFile(ObserverFile, sample)
}

func writeObserverFile(name string, sample any) error {
	info, e := os.Lstat(ObserverDirectory)
	if e != nil || !info.IsDir() || info.Mode().Perm()&0022 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return unavailable
	}
	f, e := os.CreateTemp(ObserverDirectory, ".sample-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if e = json.NewEncoder(f).Encode(sample); e != nil {
		f.Close()
		return e
	}
	// Readable only by the dedicated observer group inherited from the
	// operator-created setgid directory; no identity or secrets are published.
	e = errors.Join(f.Chmod(0640), f.Sync(), f.Close())
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), filepath.Join(ObserverDirectory, name))
}

var _ Source = (*DockerStatus)(nil)
