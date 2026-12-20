package instances

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"

	"golang.org/x/sys/unix"
	"tonimpanel/daemon/internal/contracts"
)

var ErrBedrock = errors.New("Bedrock profile unavailable")
var bdsVersion = contracts.BedrockVersion

// The operator pins one installed build and a pool of adjacent UDP pairs.
// Neither the executable, interpreter nor environment comes from a request.
type BedrockProfile struct {
	rejected                   atomic.Bool
	root, version, interpreter string
	ports                      []int
	binary, box                os.FileInfo
	verifyTree                 func() error
}

func pinnedExecutable(name, digest string) (os.FileInfo, error) {
	if !canonical(name) || len(digest) != 64 || os.Geteuid() == 0 {
		return nil, ErrBedrock
	}
	f, e := openNoLinks(unix.AT_FDCWD, name, unix.O_RDONLY|unix.O_NONBLOCK)
	if e != nil {
		return nil, ErrBedrock
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0111 == 0 || st.Mode().Perm()&0022 != 0 || st.Size() > 2<<30 {
		return nil, ErrBedrock
	}
	h := sha256.New()
	if _, e = io.Copy(h, f); e != nil || hex.EncodeToString(h.Sum(nil)) != digest {
		return nil, ErrBedrock
	}
	return st, nil
}

func LoadBedrock(root, instanceRoot, dataRoot, version, digest, ports, box, boxDigest string) (*BedrockProfile, error) {
	if root == "" {
		if version != "" || digest != "" || ports != "" || box != "" || boxDigest != "" {
			return nil, ErrBedrock
		}
		return nil, nil
	}
	if !separateRoots(root, box, instanceRoot, dataRoot) {
		return nil, ErrBedrock
	}
	return loadProfile(root, instanceRoot, version, digest, ports, box, boxDigest, func() error {
		return verifyDistribution(root, box)
	})
}

func loadProfile(root, instanceRoot, version, digest, ports, box, boxDigest string, verify func() error) (*BedrockProfile, error) {
	if root == "" {
		return nil, nil
	}
	if !canonical(root) || strings.ContainsAny(root, ":\n\r") || strings.HasPrefix(root+"/", instanceRoot+"/") || !bdsVersion.MatchString(version) {
		return nil, ErrBedrock
	}
	if box == "" && boxDigest != "" || verify == nil || verify() != nil {
		return nil, ErrBedrock
	}
	p := &BedrockProfile{root: root, version: version, interpreter: box, verifyTree: verify}
	var e error
	if p.binary, e = pinnedExecutable(filepath.Join(root, "bedrock_server"), digest); e != nil {
		return nil, e
	}
	for _, folder := range []string{"behavior_packs", "resource_packs"} {
		info, err := os.Lstat(filepath.Join(root, folder))
		if err != nil || !info.IsDir() {
			return nil, ErrBedrock
		}
	}
	if runtime.GOARCH != "amd64" && box == "" {
		return nil, ErrBedrock
	}
	if box != "" {
		if strings.HasPrefix(box, instanceRoot+"/") {
			return nil, ErrBedrock
		}
		if p.box, e = pinnedExecutable(box, boxDigest); e != nil {
			return nil, e
		}
	}
	for _, token := range strings.Split(ports, ",") {
		n, err := strconv.Atoi(token)
		if err != nil || n < 1024 || n > 65534 || len(p.ports) >= 64 || strconv.Itoa(n) != token {
			return nil, ErrBedrock
		}
		for _, prev := range p.ports {
			if prev >= n-1 && prev <= n+1 {
				return nil, ErrBedrock
			}
		}
		p.ports = append(p.ports, n)
	}
	slices.Sort(p.ports)
	return p, nil
}

func reopenPinned(path string, original os.FileInfo) (*os.File, error) {
	f, e := openNoLinks(unix.AT_FDCWD, path, unix.O_RDONLY|unix.O_NONBLOCK)
	if e != nil {
		return nil, ErrBedrock
	}
	st, e := f.Stat()
	if e != nil || !os.SameFile(original, st) || st.Size() != original.Size() || st.Mode() != original.Mode() || st.ModTime() != original.ModTime() || st.Sys().(*syscall.Stat_t).Ctim != original.Sys().(*syscall.Stat_t).Ctim {
		f.Close()
		return nil, ErrBedrock
	}
	return f, nil
}
func unchanged(path string, original os.FileInfo) bool {
	f, err := reopenPinned(path, original)
	if err != nil {
		return false
	}
	f.Close()
	return true
}
func (p *BedrockProfile) ready() bool {
	return p != nil && !p.rejected.Load() && unchanged(filepath.Join(p.root, "bedrock_server"), p.binary) && (p.interpreter == "" || unchanged(p.interpreter, p.box))
}

// A failed tree check invalidates the loaded profile for the lifetime of
// this daemon. A corrected deployment must pass startup verification again.
func (p *BedrockProfile) verifiedFor(c Config) bool {
	if !p.supports(c) {
		return false
	}
	if p.verifyTree == nil || p.verifyTree() != nil {
		p.rejected.Store(true)
		return false
	}
	return !p.rejected.Load()
}

func (p *BedrockProfile) supports(c Config) bool {
	return p.ready() && p.version == c.Version && slices.Contains(p.ports, c.Port)
}
func (m *Manager) profile() *BedrockProfile {
	driver, _ := m.driver.(LocalProcessDriver)
	return driver.Bedrock
}
func (m *Manager) Profiles() contracts.InstanceProfiles {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := contracts.InstanceProfiles{Ports: []uint64{}}
	p := m.profile()
	if !p.ready() {
		driver, _ := m.driver.(LocalProcessDriver)
		out.Rejected = driver.BedrockRejected || p != nil
		return out
	}
	out.Version = p.version
	for _, n := range p.ports {
		if !m.portUsed(Config{Edition: "bedrock", Port: n}) {
			out.Ports = append(out.Ports, uint64(n))
		}
	}
	return out
}
func (m *Manager) portUsed(c Config) bool {
	end := c.Port
	if c.Edition == "bedrock" {
		end++
	}
	for _, en := range m.items {
		other := en.config
		last := other.Port
		if other.Edition == "bedrock" {
			last++
		}
		if other.Port <= end && last >= c.Port || other.managementPort >= c.Port && other.managementPort <= end {
			return true
		}
	}
	return false
}
func availableUDP(n int) bool {
	for i, network := range []string{"udp4", "udp6"} {
		conn, e := net.ListenUDP(network, &net.UDPAddr{Port: n + i})
		if e != nil {
			return false
		}
		conn.Close()
	}
	return true
}

func bedrockBindings(c Config) string {
	return fmt.Sprintf("server-port=%d\nserver-portv6=%d\nenable-lan-visibility=false\nonline-mode=true\nlevel-name=Bedrock level\n", c.Port, c.Port+1)
}

// Copy only clean distribution assets, never binaries, mutable worlds or identities.
// Copy outside the supervisor lock and publish the complete tree without replacement.
func (m *Manager) stageBedrock(c Config) (string, error) {
	p := m.profile()
	if !p.verifiedFor(c) {
		return "", ErrBedrock
	}
	if !availableUDP(c.Port) {
		return "", ErrState
	}
	stage, e := os.MkdirTemp(m.layout.path, ".bds-")
	if e != nil {
		return "", e
	}
	ok := false
	defer func() {
		if !ok {
			os.RemoveAll(stage)
		}
	}()
	for _, folder := range []string{"behavior_packs", "resource_packs", "config", "definitions", "structures", "world_templates"} {
		src := filepath.Join(p.root, folder)
		st, e := os.Lstat(src)
		if errors.Is(e, os.ErrNotExist) && folder != "behavior_packs" && folder != "resource_packs" {
			continue
		}
		if e != nil || !st.IsDir() {
			return "", ErrBedrock
		}
		if e = filepath.WalkDir(src, func(_ string, item os.DirEntry, err error) error {
			if err != nil || !item.IsDir() && !item.Type().IsRegular() {
				return ErrBedrock
			}
			return nil
		}); e != nil {
			return "", ErrBedrock
		}
		if e = os.CopyFS(filepath.Join(stage, folder), os.DirFS(src)); e != nil {
			return "", e
		}
	}
	if e = os.Mkdir(filepath.Join(stage, "worlds"), 0700); e != nil {
		return "", e
	}
	ok = true
	return stage, nil
}

func (d LocalProcessDriver) launchBedrock(ctx context.Context, c Config, dir *os.File, stdout, stderr io.Writer) (Child, error) {
	p := d.Bedrock
	if !p.verifiedFor(c) {
		return nil, ErrBedrock
	}
	if !availableUDP(c.Port) {
		return nil, ErrState
	}
	binary := filepath.Join(p.root, "bedrock_server")
	bds, err := reopenPinned(binary, p.binary)
	if err != nil {
		return nil, err
	}
	defer bds.Close()
	cmd := exec.CommandContext(ctx, "/proc/self/fd/3")
	cmd.Args[0] = binary
	cmd.ExtraFiles = []*os.File{bds}
	env := []string{"LANG=C.UTF-8", "PATH=/usr/bin:/bin"}
	if p.interpreter != "" {
		box, err := reopenPinned(p.interpreter, p.box)
		if err != nil {
			return nil, err
		}
		defer box.Close()
		cmd = exec.CommandContext(ctx, "/proc/self/fd/3", "/proc/self/fd/4")
		cmd.Args[0] = p.interpreter
		cmd.ExtraFiles = []*os.File{box, bds}
		env = append(env, "BOX64_LD_LIBRARY_PATH="+p.root)
	} else {
		env = append(env, "LD_LIBRARY_PATH="+p.root)
	}
	cmd.Env = env
	return startProcess(cmd, dir, stdout, stderr)
}
