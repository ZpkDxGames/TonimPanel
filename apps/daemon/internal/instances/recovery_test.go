package instances

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
	"tonimpanel/daemon/internal/storage"
)

func anotherPort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func reloaded(t *testing.T, old *Manager) *Manager {
	t.Helper()
	next, err := New(old.db, old.layout, fakeDriver{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { finish(t, next) })
	return next
}

func finish(t *testing.T, m *Manager) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := m.Shutdown(ctx); err != nil {
		t.Error(err)
	}
}

func desired(t *testing.T, m *Manager, id string) bool {
	t.Helper()
	var v bool
	if err := m.db.QueryRow("SELECT desired_running FROM instance_recovery WHERE instance_id=?", id).Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestJavaRecoveryPreservesIntent(t *testing.T) {
	m, c := testManager(t)
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	if err := m.ActionConfirmed(c.ID, "start", false, 0, nil); err != nil {
		t.Fatal(err)
	}
	first := waitState(t, m, c.ID, "online")
	if !desired(t, m, c.ID) {
		t.Fatal("owner start not durable")
	}
	finish(t, m)
	if !desired(t, m, c.ID) {
		t.Fatal("daemon shutdown erased intent")
	}
	next := reloaded(t, m)
	next.restoreJava(context.Background(), 0)
	second := waitState(t, next, c.ID, "online")
	if first.Metrics.PID == second.Metrics.PID {
		t.Fatal("not a new tracked process")
	}
	next.restoreJava(context.Background(), 0)
	if err := next.ActionConfirmed(c.ID, "stop", false, 0, nil); err != nil {
		t.Fatal(err)
	}
	waitState(t, next, c.ID, "offline")
	if desired(t, next, c.ID) {
		t.Fatal("owner stop not durable")
	}
	finish(t, next)
	third := reloaded(t, next)
	third.restoreJava(context.Background(), 0)
	waitState(t, third, c.ID, "offline")
	if third.items[c.ID].child != nil {
		t.Fatal("intentional stop recovered")
	}
}

func TestJavaRecoveryLegacyAndPendingStop(t *testing.T) {
	m, c := testManager(t)
	c.ID = "alpha"
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	b := c
	b.ID = "zeta"
	b.Port = anotherPort(t)
	if err := m.Create(b); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{c.ID, b.ID} {
		if err := m.audit(id, "instance.start", "Power request processed", "success"); err != nil {
			t.Fatal(err)
		}
		if err := m.audit(id, "instance.stop", "Power request processed", "failure"); err != nil {
			t.Fatal(err)
		}
		if err := m.audit(id, "instance.kill", "Owner requested power action", "requested"); err != nil {
			t.Fatal(err)
		}
	}
	// Neither supervisor actions, failed requests nor old deleted records
	// are accepted owner power state. Bedrock is never recovered.
	never := c
	never.ID = "never"
	never.Port = anotherPort(t)
	if err := m.Create(never); err != nil {
		t.Fatal(err)
	}
	for _, x := range [][3]string{
		{"instance.start", "Power request processed", "success"},
		{"instance.delete", "Directory retired by owner", "success"},
		{"instance.start", "Supervisor restart", "requested"},
	} {
		if err := m.audit(never.ID, x[0], x[1], x[2]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := m.db.Exec("INSERT INTO instances(id,name,edition) VALUES('native-bedrock','Bedrock','bedrock')"); err != nil {
		t.Fatal(err)
	}
	if err := m.audit("native-bedrock", "instance.start", "Power request processed", "success"); err != nil {
		t.Fatal(err)
	}
	next := reloaded(t, m)
	if !desired(t, next, c.ID) || !desired(t, next, b.ID) || desired(t, next, never.ID) {
		t.Fatal("incorrect migration")
	}
	var found int
	if err := m.db.QueryRow("SELECT count(*) FROM instance_recovery WHERE instance_id='native-bedrock'").Scan(&found); err != nil || found != 0 {
		t.Fatal("bedrock recovery")
	}
	done := make(chan struct{})
	go func() { next.restoreJava(context.Background(), 2*time.Second); close(done) }()
	// First candidate has a child, second is pending during the spacing.
	deadline := time.Now().Add(time.Second)
	for {
		next.mu.Lock()
		launched := next.items[c.ID].child != nil
		next.mu.Unlock()
		if launched {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("first recovery did not launch")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := next.ActionConfirmed(b.ID, "stop", false, 0, nil); err != nil {
		t.Fatal(err)
	}
	<-done
	waitState(t, next, c.ID, "online")
	waitState(t, next, b.ID, "offline")
	if desired(t, next, b.ID) {
		t.Fatal("pending stop lost")
	}
	if next.items[b.ID].child != nil || next.items[never.ID].child != nil {
		t.Fatal("unwanted process")
	}
}

func TestJavaRecoveryFailedLaunchAndBusyPort(t *testing.T) {
	m, c := testManager(t)
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(m.items[c.ID].config.Directory, "server.properties")
	good, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("server-port=1"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := m.ActionConfirmed(c.ID, "start", false, 0, nil); err == nil {
		t.Fatal("invalid configuration launched")
	}
	if desired(t, m, c.ID) {
		t.Fatal("failed new owner launch armed recovery")
	}
	if err := os.WriteFile(path, good, 0600); err != nil {
		t.Fatal(err)
	}
	if err := m.ActionConfirmed(c.ID, "start", false, 0, nil); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, c.ID, "online")
	finish(t, m)
	occupied, err := net.Listen("tcp", bind(c))
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	next := reloaded(t, m)
	next.restoreJava(context.Background(), 0)
	if !desired(t, next, c.ID) || next.items[c.ID].child != nil {
		t.Fatal("failed recovery lost intent or occupied port launched")
	}
	occupied.Close()
	next.restoreJava(context.Background(), 0)
	if next.items[c.ID].child != nil {
		t.Fatal("recovery retried in same daemon")
	}
	var count int
	if err := m.db.QueryRow("SELECT count(*) FROM audit_logs WHERE instance_id=? AND action='instance.recover' AND outcome='failure'", c.ID).Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
	if err := next.ActionConfirmed(c.ID, "stop", false, 0, nil); err != nil {
		t.Fatal(err)
	}
	if desired(t, next, c.ID) {
		t.Fatal("failed recovery cannot be disarmed")
	}
}

func TestJavaRecoveryAbruptDaemonExitHelper(t *testing.T) {
	if os.Getenv("MCP_RECOVERY_HELPER") != "1" {
		return
	}
	base := os.Getenv("MCP_RECOVERY_BASE")
	port, err := strconv.Atoi(os.Getenv("MCP_RECOVERY_PORT"))
	if err != nil {
		t.Fatal(err)
	}
	db, err := storage.Open(filepath.Join(base, "db"))
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(base, "instances")
	if err := os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	layout, err := OpenLayout(root)
	if err != nil {
		t.Fatal(err)
	}
	m, err := New(db.DB, layout, fakeDriver{})
	if err != nil {
		t.Fatal(err)
	}
	c := Config{ID: "abrupt", Name: "Synthetic", Edition: "java", Software: "vanilla", Version: "test", JarFile: "server.jar", Port: port, MinRAMMB: 64, MaxRAMMB: 256, Exposure: "private"}
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	if err := m.ActionConfirmed(c.ID, "start", false, 0, nil); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, c.ID, "online")
	fmt.Println("RECOVERY_FIXTURE_READY")
	select {
	case <-time.After(time.Minute):
		t.Fatal("helper was not stopped")
	}
}

func TestJavaRecoveryAbruptDaemonExit(t *testing.T) {
	base := t.TempDir()
	if err := os.Chmod(base, 0700); err != nil {
		t.Fatal(err)
	}
	port := anotherPort(t)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=^TestJavaRecoveryAbruptDaemonExitHelper$")
	cmd.Env = []string{"MCP_RECOVERY_HELPER=1", "MCP_RECOVERY_BASE=" + base, fmt.Sprintf("MCP_RECOVERY_PORT=%d", port)}
	p, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	ready := make(chan bool, 1)
	go func() {
		sc := bufio.NewScanner(p)
		for sc.Scan() {
			if sc.Text() == "RECOVERY_FIXTURE_READY" {
				ready <- true
				return
			}
		}
		ready <- false
	}()
	select {
	case ok := <-ready:
		if !ok {
			t.Fatal("helper failed")
		}
	case <-time.After(15 * time.Second):
		t.Fatal("helper timeout")
	}
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = cmd.Wait()
	// The old synthetic child gets EOF on its pipe when the daemon dies.
	deadline := time.Now().Add(5 * time.Second)
	for {
		l, e := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if e == nil {
			l.Close()
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("old child did not exit")
		}
		time.Sleep(20 * time.Millisecond)
	}
	db, err := storage.Open(filepath.Join(base, "db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	layout, err := OpenLayout(filepath.Join(base, "instances"))
	if err != nil {
		t.Fatal(err)
	}
	defer layout.Close()
	m, err := New(db.DB, layout, fakeDriver{})
	if err != nil {
		t.Fatal(err)
	}
	defer finish(t, m)
	if !desired(t, m, "abrupt") {
		t.Fatal("durable owner intent lost on SIGKILL")
	}
	m.restoreJava(context.Background(), 0)
	waitState(t, m, "abrupt", "online")
}

func TestRecoveryStopAliases(t *testing.T) {
	for _, command := range []string{"stop", "/STOP", "end", "/END", "end now"} {
		if !powerStopCommand(Config{Software: "velocity"}, command) {
			t.Fatalf("untracked proxy shutdown: %s", command)
		}
	}
	for _, command := range []string{"end", "list", ""} {
		if powerStopCommand(Config{Software: "paper"}, command) {
			t.Fatalf("unexpected Paper command blocked: %s", command)
		}
	}
}
