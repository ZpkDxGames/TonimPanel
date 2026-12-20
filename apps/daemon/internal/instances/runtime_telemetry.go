package instances

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
	"tonimpanel/daemon/internal/contracts"
)

const statusPacketLimit = 64 << 10
const statusDeadline = 400 * time.Millisecond
const statusInterval = 5 * time.Second
const statusTTL = 15 * time.Second

var errStatus = errors.New("invalid Minecraft status reply")

type proxyStatus struct {
	at          time.Time
	online, max *uint64
	rtt         *float64
}

func appendVarInt(data []byte, v uint32) []byte {
	for v >= 128 {
		data = append(data, byte(v)|128)
		v >>= 7
	}
	return append(data, byte(v))
}

func readVarInt(r io.ByteReader) (uint32, error) {
	var n uint32
	for shift := uint(0); shift <= 28; shift += 7 {
		b, e := r.ReadByte()
		if e != nil {
			return 0, e
		}
		if shift == 28 && b > 15 {
			return 0, errStatus
		}
		n |= uint32(b&127) << shift
		if b&128 == 0 {
			return n, nil
		}
	}
	return 0, errStatus
}

func putStatusFrame(w io.Writer, payload []byte) error {
	frame := append(appendVarInt(nil, uint32(len(payload))), payload...)
	if n, e := w.Write(frame); e != nil {
		return e
	} else if n != len(frame) {
		return io.ErrShortWrite
	}
	return nil
}
func statusFrame(r *bufio.Reader) (*bytes.Reader, error) {
	n, e := readVarInt(r)
	if e != nil {
		return nil, e
	}
	if n == 0 || n > statusPacketLimit {
		return nil, errStatus
	}
	b := make([]byte, n)
	if _, e = io.ReadFull(r, b); e != nil {
		return nil, e
	}
	return bytes.NewReader(b), nil
}

// Probe only the fixed IPv4 loopback port of a running supervised Velocity.
// This is a server-list status ping, never player latency or remote probing.
func probeProxy(port int) (proxyStatus, error) {
	var result proxyStatus
	if port < 1024 || port > 65535 {
		return result, errStatus
	}
	conn, e := net.DialTimeout("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), statusDeadline)
	if e != nil {
		return result, e
	}
	defer conn.Close()
	if e = conn.SetDeadline(time.Now().Add(statusDeadline)); e != nil {
		return result, e
	}
	host := "localhost"
	handshake := appendVarInt([]byte{0}, ^uint32(0))
	handshake = appendVarInt(handshake, uint32(len(host)))
	handshake = append(handshake, host...)
	handshake = binary.BigEndian.AppendUint16(handshake, uint16(port))
	handshake = append(handshake, 1)
	if e = putStatusFrame(conn, handshake); e != nil {
		return result, e
	}
	if e = putStatusFrame(conn, []byte{0}); e != nil {
		return result, e
	}
	in := bufio.NewReader(conn)
	frame, e := statusFrame(in)
	if e != nil {
		return result, e
	}
	id, e := readVarInt(frame)
	if e != nil || id != 0 {
		return result, errStatus
	}
	n, e := readVarInt(frame)
	if e != nil || n != uint32(frame.Len()) {
		return result, errStatus
	}
	wire := make([]byte, n)
	if _, e = io.ReadFull(frame, wire); e != nil {
		return result, e
	}
	// Decode only capped, nonnegative aggregate counts; never retain sample player names.
	var status struct {
		Players *struct {
			Online *uint64 `json:"online"`
			Max    *uint64 `json:"max"`
		} `json:"players"`
	}
	if e = json.Unmarshal(wire, &status); e != nil {
		return result, errStatus
	}
	if status.Players != nil {
		if p := status.Players.Online; p != nil && *p <= 1000000 {
			result.online = p
		}
		if p := status.Players.Max; p != nil && *p <= 1000000 {
			result.max = p
		}
	}
	result.at = time.Now()
	start := time.Now()
	nonce := binary.BigEndian.AppendUint64([]byte{1}, uint64(start.UnixNano()))
	if e = putStatusFrame(conn, nonce); e != nil {
		return result, nil
	}
	pong, e := statusFrame(in)
	if e != nil || pong.Len() != len(nonce) {
		return result, nil
	}
	reply := make([]byte, pong.Len())
	if _, e = io.ReadFull(pong, reply); e == nil && bytes.Equal(nonce, reply) {
		ms := float64(time.Since(start).Nanoseconds()) / 1e6
		result.rtt = &ms
	}
	return result, nil
}

var releaseVersion = regexp.MustCompile(`(?m)^JAVA_VERSION="([0-9][0-9A-Za-z._+-]{0,63})"\r?$`)

// Read the root-owned release manifest of an already approved system Java path.
// Never read the live command line, environment, or management credentials.
func systemJavaVersion(path string) *string {
	if !canonical(path) || !strings.HasPrefix(path, "/usr/lib/jvm/") || !strings.HasSuffix(path, "/bin/java") {
		return nil
	}
	manifest := filepath.Join(filepath.Dir(filepath.Dir(path)), "release")
	f, e := openNoLinks(unix.AT_FDCWD, manifest, unix.O_RDONLY|unix.O_NONBLOCK)
	if e != nil {
		return nil
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0022 != 0 || info.Size() > 65536 {
		return nil
	}
	var st unix.Stat_t
	if unix.Fstat(int(f.Fd()), &st) != nil || st.Uid != 0 {
		return nil
	}
	data, e := io.ReadAll(io.LimitReader(f, 65537))
	if e != nil || len(data) > 65536 {
		return nil
	}
	if match := releaseVersion.FindSubmatch(data); len(match) == 2 {
		v := string(match[1])
		return &v
	}
	return nil
}

func (m *Manager) RuntimeTelemetry(now time.Time) contracts.InstanceRuntimeList {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := contracts.InstanceRuntimeList{Instances: []contracts.InstanceRuntime{}}
	for _, en := range m.items {
		cfg := en.config
		item := contracts.InstanceRuntime{ID: cfg.ID, JVMLaunchFlags: []string{
			fmt.Sprintf("-Xms%dM", cfg.MinRAMMB), fmt.Sprintf("-Xmx%dM", cfg.MaxRAMMB),
		}}
		if cfg.Edition == "bedrock" {
			item.JVMLaunchFlags = []string{}
			if p := en.statusProbe; en.child != nil && p.online != nil && now.Sub(p.at) < statusTTL {
				item.BedrockStatus = &contracts.ProxyStatusReading{SampledAt: p.at.UTC().Format(time.RFC3339Nano), Online: p.online, Max: p.max, LoopbackPingMS: p.rtt}
			}
			out.Instances = append(out.Instances, item)
			continue
		}
		for _, flag := range cfg.ExtraArgs {
			switch flag {
			case "-XX:+UseG1GC", "-XX:+ParallelRefProcEnabled", "-XX:+AlwaysPreTouch":
				item.JVMLaunchFlags = append(item.JVMLaunchFlags, flag)
			}
		}
		if en.child != nil {
			item.JavaVersion = en.javaVersion
			if cfg.Software == "velocity" && !en.statusProbe.at.IsZero() && now.Sub(en.statusProbe.at) < statusTTL {
				p := en.statusProbe
				item.ProxyStatus = &contracts.ProxyStatusReading{
					SampledAt: p.at.UTC().Format(time.RFC3339Nano), Online: p.online, Max: p.max, LoopbackPingMS: p.rtt,
				}
			}
		}
		out.Instances = append(out.Instances, item)
	}
	sort.Slice(out.Instances, func(i, j int) bool { return out.Instances[i].ID < out.Instances[j].ID })
	return out
}
