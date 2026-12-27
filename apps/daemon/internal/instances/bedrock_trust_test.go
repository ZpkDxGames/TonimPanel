package instances

import (
	"crypto/sha256"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"
)

type sampleInstall struct {
	os.FileInfo
	mode  os.FileMode
	uid   uint32
	links uint64
}

func fixtureLinks[T ~uint32 | ~uint64](n *T, value uint64) { *n = T(value) }
func (s sampleInstall) Sys() any {
	st := &syscall.Stat_t{Uid: s.uid}
	fixtureLinks(&st.Nlink, s.links) // Linux arm64 and amd64 use different Nlink widths.
	return st
}
func (s sampleInstall) Mode() os.FileMode { return s.mode }
func (s sampleInstall) IsDir() bool       { return s.mode.IsDir() }

func TestSystemAssetPolicy(t *testing.T) {
	if !systemAsset(sampleInstall{mode: 0755, links: 1}, false) || !systemAsset(sampleInstall{mode: os.ModeDir | 0755, links: 3}, true) {
		t.Fatal("rejected ordinary root-owned installation")
	}
	for _, mode := range []os.FileMode{0777, 0664, os.ModeSymlink | 0755, os.ModeDir | 0775, os.ModeSetuid | 0555, os.ModeNamedPipe | 0644, os.ModeDevice | 0600} {
		if systemAsset(sampleInstall{mode: mode, links: 1}, mode.IsDir()) {
			t.Fatalf("accepted %s", mode)
		}
	}
	if systemAsset(sampleInstall{mode: 0555, uid: 1000, links: 1}, false) || systemAsset(sampleInstall{mode: 0644, links: 2}, false) {
		t.Fatal("accepted non-system or linked file")
	}
}

func TestBedrockTrustAndSeparation(t *testing.T) {
	data, instances, root := t.TempDir(), t.TempDir(), t.TempDir()
	if !separateRoots(root, "", data, instances) {
		t.Fatal("disjoint roots rejected")
	}
	if separateRoots(root, filepath.Join(data, "box"), data, instances) || separateRoots(filepath.Join(instances, "bin"), "", data, instances) || separateRoots(filepath.Dir(root), "", root) {
		t.Fatal("accepted overlapping runtime")
	}
	alias := filepath.Join(t.TempDir(), "alias")
	if os.Symlink(data, alias) != nil || separateRoots(filepath.Join(data, "runtime"), "", alias, instances) {
		t.Fatal("missed data alias")
	}
	if p, e := LoadBedrock("", instances, data, "", "", "", "", ""); p != nil || e != nil {
		t.Fatal("absent profile")
	}
	if p, e := LoadBedrock("", instances, data, "", "", "19140", "", ""); p != nil || e == nil {
		t.Fatal("partial configuration")
	}
	if trustedChain(root, true) {
		t.Fatal("accepted a temporary root")
	}
	m := Manager{driver: LocalProcessDriver{BedrockRejected: true}}
	if v := m.Profiles(); !v.Rejected || v.Version != "" || len(v.Ports) > 0 {
		t.Fatal("unsafe rejected profile")
	}
}

func TestBedrockRecheckAndFixtureLaunch(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("supervisor requires non-root account")
	}
	root := t.TempDir()
	for _, dir := range []string{"behavior_packs", "resource_packs"} {
		if err := os.Mkdir(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	exe := filepath.Join(root, "bedrock_server")
	command := exec.Command("go", "build", "-trimpath", "-buildvcs=false", "-o", exe, "../../../../tools/BedrockFixture.go")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatal(err, string(output))
	}
	b, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(b))
	for _, shim := range []bool{false, true} {
		if runtime.GOARCH != "amd64" && !shim {
			continue
		}
		t.Run(fmt.Sprintf("shim-%v", shim), func(t *testing.T) {
			m, _ := testManager(t)
			box, boxDigest := "", ""
			if shim {
				box = filepath.Join(root, "interpreter-fixture")
				boxDigest = digest
				if err := os.WriteFile(box, b, 0700); err != nil {
					t.Fatal(err)
				}
			}
			conn, err := net.ListenUDP("udp4", &net.UDPAddr{})
			if err != nil {
				t.Fatal(err)
			}
			n := conn.LocalAddr().(*net.UDPAddr).Port
			conn.Close()
			if n > 65534 || !availableUDP(n) {
				t.Skip("dual stack pair unavailable")
			}
			// Substitute only the administrative file ownership decision. The
			// executable pin, child process, descriptor handoff and UDP are real.
			trusted := true
			p, err := loadProfile(root, m.layout.path, "1.26.60", digest, fmt.Sprint(n), box, boxDigest, func() error {
				if !trusted {
					return ErrBedrock
				}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			m.driver = LocalProcessDriver{Bedrock: p}
			cfg := Config{ID: "fresh", Name: "Fresh", Edition: "bedrock", Software: "bds", Version: "1.26.60", Exposure: "public", Port: n, ExtraArgs: []string{}}
			if err = m.Create(cfg); err != nil {
				t.Fatal(err)
			}
			if err = m.ActionConfirmed(cfg.ID, "start", true, 0, nil); err != nil {
				t.Fatal(err)
			}
			waitState(t, m, cfg.ID, "online")
			if err = m.ActionConfirmed(cfg.ID, "stop", true, 0, nil); err != nil {
				t.Fatal(err)
			}
			waitState(t, m, cfg.ID, "offline")
			trusted = false
			if err = m.ActionConfirmed(cfg.ID, "start", true, 0, nil); err == nil {
				t.Fatal("start after trust loss")
			}
			if !m.Profiles().Rejected {
				t.Fatal("failure not reported")
			}
			trusted = true
			if p.ready() {
				t.Fatal("profile should require operator reload")
			}
		})
	}
}
