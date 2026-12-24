package panel

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

type recoveryProbeDriver struct{ attempted chan string }

func (d recoveryProbeDriver) Launch(_ context.Context, c instances.Config, _ *os.File, _, _ io.Writer) (instances.Child, error) {
	d.attempted <- c.ID
	return nil, errors.New("disposable launch failure")
}

func TestJavaRecoveryAuthenticatedPendingStop(t *testing.T) {
	dbDir, root := t.TempDir(), t.TempDir()
	os.Chmod(dbDir, 0700)
	os.Chmod(root, 0700)
	db, err := storage.Open(dbDir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	layout, err := instances.OpenLayout(root)
	if err != nil {
		t.Fatal(err)
	}
	defer layout.Close()
	driver := recoveryProbeDriver{make(chan string, 2)}
	base, err := instances.New(db.DB, layout, driver)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"alpha", "zeta"} {
		l, e := net.Listen("tcp", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		port := l.Addr().(*net.TCPAddr).Port
		l.Close()
		if e = base.Create(instances.Config{ID: id, Name: id, Edition: "java", Software: "vanilla", Version: "test", Port: port, JarFile: "server.jar", MinRAMMB: 64, MaxRAMMB: 256, Exposure: "private"}); e != nil {
			t.Fatal(e)
		}
		if _, e = db.DB.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,'success')", time.Now().UTC().Format(time.RFC3339Nano), id, "instance.start", "Power request processed"); e != nil {
			t.Fatal(e)
		}
	}
	manager, err := instances.New(db.DB, layout, driver)
	if err != nil {
		t.Fatal(err)
	}
	p, err := New(db, "https://panel.example.com", false, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	p.Instances = manager
	if _, err = db.DB.Exec("INSERT INTO owner VALUES(1,'demo',x'00',x'00',x'00',-1)"); err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256([]byte("recovery-test-owner"))
	exp := time.Now().Add(time.Hour).Unix()
	if _, err = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", hash[:], exp, exp); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); manager.RestoreJava(ctx) }()
	defer func() { cancel(); <-done }()
	select {
	case got := <-driver.attempted:
		if got != "alpha" {
			t.Fatal(got)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("first instance never attempted")
	}
	send := func(origin, site string, session bool, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/instances/zeta/action", strings.NewReader(`{"action":"stop","confirm":true,"confirm_name":null,"countdown_seconds":0,"reason":"Synthetic owner stop"}`))
		r.Header.Set("Origin", origin)
		r.Header.Set("Sec-Fetch-Site", site)
		if session {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "recovery-test-owner"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatal(fmt.Sprintf("stop got %d wanted %d", w.Code, want))
		}
	}
	send(p.origin, "same-origin", false, 401)
	send("https://elsewhere.example", "cross-site", true, 403)
	send(p.origin, "same-origin", true, 204)
	select {
	case got := <-driver.attempted:
		t.Fatalf("stopped pending instance launched: %s", got)
	case <-done:
	case <-time.After(8 * time.Second):
		t.Fatal("restore not bounded")
	}
	var desired bool
	if err := db.DB.QueryRow("SELECT desired_running FROM instance_recovery WHERE instance_id='zeta'").Scan(&desired); err != nil || desired {
		t.Fatal("owner stop not persisted", err)
	}
}
