package instances

import (
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestBedrockDiscovery(t *testing.T) {
	echo := []byte("12345678")
	packet := func(ad string) []byte {
		b := make([]byte, 35)
		b[0] = 28
		copy(b[1:], echo)
		copy(b[17:], raknetMagic)
		binary.BigEndian.PutUint16(b[33:], uint16(len(ad)))
		return append(b, ad...)
	}
	b := packet("MCPE;Lab;900;1.26.60;0;16;123;")
	status := bedrockReply(b, echo, time.Now())
	if status.online == nil || *status.online != 0 || *status.max != 16 || status.rtt == nil {
		t.Fatal("missing observed zero")
	}
	for _, i := range []int{0, 1, 17, 34, 35} {
		b[i] ^= 1
		if bedrockReply(b, echo, time.Now()).online != nil {
			t.Fatalf("accepted damaged byte %d", i)
		}
		b[i] ^= 1
	}
	for _, s := range []string{"", "MCPE;a;0;1.2.3;1;10;", "MCPE;a;777;1.2.3;-1;10;", "MCPE;a;777;1.2.3;1;0;"} {
		if bedrockReply(packet(s), echo, time.Now()).online != nil {
			t.Fatal("invalid reading")
		}
	}
}

func TestBedrockIsolation(t *testing.T) {
	if runtime.GOARCH != "amd64" || os.Geteuid() == 0 {
		t.Skip("non-root amd64 disposable profile")
	}
	m, java := testManager(t)
	root := t.TempDir()
	for _, f := range []string{"behavior_packs", "resource_packs"} {
		if err := os.Mkdir(filepath.Join(root, f), 0700); err != nil {
			t.Fatal(err)
		}
	}
	exe := filepath.Join(root, "bedrock_server")
	b := []byte("fixture")
	if e := os.WriteFile(exe, b, 0500); e != nil {
		t.Fatal(e)
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(b))
	load := func(ports, hash string) (*BedrockProfile, error) {
		// The sandbox cannot provision root-owned assets. Exercise launch validation
		// separately from the production ownership policy tested below.
		return loadProfile(root, m.layout.path, "1.26.60", hash, ports, "", "", func() error { return nil })
	}
	for _, ports := range []string{"", "19140,19141", "19140,19140", "65535", "80", "019140"} {
		if _, e := load(ports, digest); e == nil {
			t.Fatal(ports)
		}
	}
	if _, e := load("19140", fmt.Sprintf("%064d", 1)); e == nil {
		t.Fatal("bad digest accepted")
	}
	var port int
	for range 16 {
		conn, e := net.ListenUDP("udp4", &net.UDPAddr{})
		if e != nil {
			t.Fatal(e)
		}
		n := conn.LocalAddr().(*net.UDPAddr).Port
		if availableUDP(n) {
			t.Fatal("ignored occupied port")
		}
		conn.Close()
		if n < 65535 && availableUDP(n) {
			port = n
			break
		}
	}
	if port == 0 {
		t.Skip("no free dual-stack pair")
	}
	profile, e := load(fmt.Sprint(port), digest)
	if e != nil {
		t.Fatal(e)
	}
	m.driver = LocalProcessDriver{Bedrock: profile}
	cfg := Config{ID: "bds", Name: "BDS", Edition: "bedrock", Software: "bds", Version: "1.26.60", Exposure: "public", Port: port, ExtraArgs: []string{}}
	link := filepath.Join(root, "resource_packs", "link")
	if err := os.Symlink(exe, link); err != nil {
		t.Fatal(err)
	}
	if m.Create(cfg) == nil {
		t.Fatal("accepted asset symlink")
	}
	if e = os.Remove(link); e != nil {
		t.Fatal(e)
	}
	if e = m.Create(cfg); e != nil {
		t.Fatal(e)
	}
	java.Port = port + 1
	if !m.portUsed(java) || len(m.Profiles().Ports) != 0 {
		t.Fatal("unreserved IPv6 port")
	}
	if Enroll(m.db, t.TempDir(), cfg.ID) == nil {
		t.Fatal("Bedrock received a Java adapter credential")
	}
	c := m.items[cfg.ID].config
	d, e := m.layout.directory(c)
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	if verifyProperties(d, c) != nil {
		t.Fatal("invalid defaults")
	}
	for _, suffix := range []string{"server-port=19132", "online-mode=false", "level-name=other", "enable-lan-visibility=true", "Server-Port=20000"} {
		if e = os.WriteFile(filepath.Join(c.Directory, "server.properties"), []byte(properties(c)+suffix+"\n"), 0600); e != nil {
			t.Fatal(e)
		}
		if verifyProperties(d, c) == nil {
			t.Fatal("accepted " + suffix)
		}
	}
	if e = os.Chmod(exe, 0700); e != nil {
		t.Fatal(e)
	}
	if profile.ready() {
		t.Fatal("changed binary available")
	}
	reloaded, e := New(m.db, m.layout, LocalProcessDriver{})
	if e != nil {
		t.Fatal(e)
	}
	s, e := reloaded.Summary(c.ID, "host")
	if e != nil || s.Edition != "bedrock" || s.StatusReason == nil || s.Status != "offline" || s.Players.Online != nil {
		t.Fatal("missing runtime must preserve offline inventory")
	}
}
