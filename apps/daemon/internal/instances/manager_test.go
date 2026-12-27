package instances

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
	"tonimpanel/daemon/internal/mcproto"
	"tonimpanel/daemon/internal/storage"
)

func TestFakeChild(t *testing.T) {
	if os.Getenv("MCP_TEST_CHILD") != "1" {
		return
	}
	listen, e := net.Listen("tcp", "127.0.0.1:"+os.Getenv("MCP_TEST_PORT"))
	if e != nil {
		os.Exit(3)
	}
	defer listen.Close()
	go func() {
		for {
			c, e := listen.Accept()
			if e != nil {
				return
			}
			c.Close()
		}
	}()
	proxy := os.Getenv("PROFILE") == "velocity"
	if proxy {
		fmt.Println("Done (fixture)!")
	} else {
		fmt.Println("Done (fixture)! For help, type help")
	}
	s := bufio.NewScanner(os.Stdin)
	for s.Scan() {
		if proxy {
			if s.Text() == "end" {
				os.Exit(0)
			}
			os.Exit(42)
		}
		switch s.Text() {
		case "stop":
			os.Exit(0)
		case "crash":
			for i := 0; i < 60; i++ {
				fmt.Println("fixture", i)
			}
			fmt.Fprintln(os.Stderr, "test crash")
			os.Exit(42)
		}
	}
	os.Exit(0)
}

type fakeDriver struct{}

func (fakeDriver) Launch(ctx context.Context, c Config, _ *os.File, out, er io.Writer) (Child, error) {
	exe, e := os.Executable()
	if e != nil {
		return nil, e
	}
	cmd := exec.CommandContext(ctx, exe, "-test.run=^TestFakeChild$")
	cmd.Env = []string{"PROFILE=" + c.Software, "MCP_TEST_CHILD=1", fmt.Sprintf("MCP_TEST_PORT=%d", c.Port)}
	cmd.Stdout, cmd.Stderr = out, er
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	r, w, e := os.Pipe()
	if e != nil {
		return nil, e
	}
	defer r.Close()
	cmd.Stdin = r
	if e = cmd.Start(); e != nil {
		w.Close()
		return nil, e
	}
	return &process{cmd, w}, nil
}
func testManager(t *testing.T) (*Manager, Config) {
	t.Helper()
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := storage.Open(filepath.Join(dir, "db"))
	if e != nil {
		t.Fatal(e)
	}
	root := filepath.Join(dir, "fresh")
	os.Mkdir(root, 0700)
	l, e := OpenLayout(root)
	if e != nil {
		t.Fatal(e)
	}
	m, e := New(db.DB, l, fakeDriver{})
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		m.Shutdown(ctx)
		db.DB.Close()
		l.Close()
	})
	sock, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	port := sock.Addr().(*net.TCPAddr).Port
	sock.Close()
	return m, Config{ID: "fixture", Name: "Disposable", Edition: "java", Software: "vanilla", Version: "test", JarFile: "server.jar", Port: port, MinRAMMB: 64, MaxRAMMB: 22000, Exposure: "private"}
}
func waitState(t *testing.T, m *Manager, id, state string) Snapshot {
	t.Helper()
	until := time.Now().Add(8 * time.Second)
	for time.Now().Before(until) {
		v, e := m.Snapshot(id)
		if e == nil && v.Status == state {
			return v
		}
		time.Sleep(20 * time.Millisecond)
	}
	v, _ := m.Snapshot(id)
	t.Fatalf("wanted %s got %s", state, v.Status)
	return Snapshot{}
}
func TestSupervision(t *testing.T) {
	m, c := testManager(t)
	if e := m.Create(c); e != nil {
		t.Fatal(e)
	}
	if e := m.ActionConfirmed(c.ID, "start", false, 0, nil); e != nil {
		t.Fatal(e)
	}
	s := waitState(t, m, c.ID, "online")
	if s.Metrics.PID < 1 || s.Metrics.RSSBytes == nil || !s.HeadroomWarning {
		t.Fatal(s)
	}
	if e := m.ActionConfirmed(c.ID, "kill", false, 0, nil); e == nil {
		t.Fatal("unconfirmed kill")
	}
	wrongName := "the wrong instance"
	if e := m.ActionConfirmed(c.ID, "kill", true, 0, &wrongName); e == nil {
		t.Fatal("mismatched typed kill confirmation accepted")
	}

	if e := m.Command(c.ID, "token fixture-sensitive-value"); e != nil {
		t.Fatal(e)
	}
	if e := m.Command(c.ID, "crash"); e != nil {
		t.Fatal(e)
	}
	s = waitState(t, m, c.ID, "crashed")
	if s.LastCrash == nil || s.LastCrash.ExitCode == nil || *s.LastCrash.ExitCode != 42 || len(s.LastCrash.Lines) != 50 {
		t.Fatal(s)
	}
	var n, total int
	if e := m.db.QueryRow("SELECT count(*),count(CASE WHEN summary LIKE '%fixture-sensitive-value%' THEN 1 END) FROM audit_logs").Scan(&total, &n); e != nil || n != 0 || total < 8 {
		t.Fatal("audit", n, total, e)
	}
	if e := m.ActionConfirmed(c.ID, "start", false, 0, nil); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "online")
	if e := m.ActionConfirmed(c.ID, "restart", false, 0, nil); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "online")
	if e := m.ActionConfirmed(c.ID, "stop", false, 1, nil); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "offline")
}
func TestIsolation(t *testing.T) {
	m, c := testManager(t)
	for _, id := range []string{"../escape", "/tmp", "a/b", ".", "x..y"} {
		bad := c
		bad.ID = id
		if m.Create(bad) == nil {
			t.Fatal(id)
		}
	}
	if e := os.Mkdir(filepath.Join(m.layout.path, c.ID), 0700); e != nil {
		t.Fatal(e)
	}
	if m.Create(c) == nil {
		t.Fatal("adopted existing directory")
	}
	c.ID = "owned"
	if e := m.Create(c); e != nil {
		t.Fatal(e)
	}
	en := m.items[c.ID]
	path := en.config.Directory
	if e := os.Rename(path, path+"-old"); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(path+"-old", path); e != nil {
		t.Fatal(e)
	}
	if m.ActionConfirmed(c.ID, "start", false, 0, nil) == nil {
		t.Fatal("followed symlink")
	}
	for _, arg := range []string{"-javaagent:foo", "@args", "-XX:OnError=bad"} {
		c.ExtraArgs = []string{arg}
		if c.validate() == nil {
			t.Fatal("unsafe flag")
		}
	}
	c.ExtraArgs = nil
	c.JavaPath = "/bin/sh"
	if _, e := (LocalProcessDriver{JavaPath: c.JavaPath}).executable(c); e == nil {
		t.Fatal("shell executable accepted")
	}
	for _, jar := range []string{"../x.jar", "/a.jar", "bad\\x.jar", strings.Repeat("a", 129) + ".jar"} {
		c.JarFile = jar
		if c.validate() == nil {
			t.Fatal(jar)
		}
	}
}
func TestPrivateManagement(t *testing.T) {
	m, c := testManager(t)
	c.Version = "1.21.11"
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	en := m.items[c.ID]
	cfg := en.config
	if !cfg.enabled || len(cfg.secret) != 40 || cfg.managementPort == c.Port {
		t.Fatal("provisioning")
	}
	dir, err := m.layout.directory(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	if err = verifyProperties(dir, cfg); err != nil {
		t.Fatal(err)
	}
	if en.management().Connected {
		t.Fatal("offline")
	}
	path := filepath.Join(cfg.Directory, "server.properties")
	if err = os.WriteFile(path, []byte(properties(cfg)+"management-server-host=0.0.0.0\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if verifyProperties(dir, cfg) == nil {
		t.Fatal("accepted conflicting host")
	}
}

func TestManagementAudit(t *testing.T) {
	m, c := testManager(t)
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"ban", "allowlist_remove", "deop"} {
		a := mcproto.Action{Action: name, Player: mcproto.Player{ID: "00000000-0000-4000-8000-000000000001", Name: "Test"}}
		if !errors.Is(m.Operate(context.Background(), c.ID, &a, nil), mcproto.ErrRejected) {
			t.Fatal(name)
		}
		a.Confirm = true
		if !errors.Is(m.Operate(context.Background(), c.ID, &a, nil), mcproto.ErrUnavailable) {
			t.Fatal("offline")
		}
	}
	var n int
	if err := m.db.QueryRow("SELECT count(*) FROM audit_logs WHERE action LIKE 'player.%' AND summary LIKE '%Test' AND outcome='failure'").Scan(&n); err != nil || n != 6 {
		t.Fatal(n, err)
	}
}
func TestManagementReleases(t *testing.T) {
	for version, want := range map[string]bool{"1.21.8": false, "1.21.9": true, "1.21.11": true, "1.22": true, "26.1": true, "26.2.1": true, "27.1": true, "26.1-pre1": false, "custom": false, "1.21.09": false} {
		if supportsManagement(version) != want {
			t.Fatal(version)
		}
	}
}
func TestVelocity(t *testing.T) {
	m, c := testManager(t)
	c.Software = "velocity"
	c.Version = "26.1"
	if e := m.Create(c); e != nil {
		t.Fatal(e)
	}
	cfg := m.items[c.ID].config
	if cfg.enabled {
		t.Fatal("management")
	}
	d, e := m.layout.directory(cfg)
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	for _, n := range []string{"server.properties", "management.p12", "eula.txt"} {
		if f, e := openNoLinks(int(d.Fd()), n, 0); e == nil {
			f.Close()
			t.Fatal(n)
		}
	}
	if e = m.ActionConfirmed(c.ID, "start", false, 0, nil); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "online")
	if e = m.ActionConfirmed(c.ID, "stop", false, 90, nil); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "offline")
	cfg.Exposure = "public"
	if verifyProperties(d, cfg) == nil || !strings.Contains(properties(cfg), "0.0.0.0:") {
		t.Fatal("bind")
	}
}
