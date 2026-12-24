package panel

import (
	"context"
	"crypto/sha256"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/storage"
	"tonimpanel/daemon/internal/telemetry"
)

func TestTaskReadOnlyBoundary(t *testing.T) {
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	db, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	p, e := New(db, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	p.Tasks = telemetry.NewTaskSampler(telemetry.TaskOptions{ProcRoot: t.TempDir()})
	if _, e = db.DB.Exec("INSERT INTO owner VALUES(1,'lab',x'00',x'00',x'00',-1)"); e != nil {
		t.Fatal(e)
	}
	sum := sha256.Sum256([]byte("task-fixture-session"))
	idle := time.Now().Add(3 * time.Minute).Unix()
	if _, e = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", sum[:], idle+60, idle); e != nil {
		t.Fatal(e)
	}
	request := func(method, path, site, origin string, auth bool, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, nil)
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if auth {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "task-fixture-session"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s got %d want %d", method, path, w.Code, want)
		}
		return w
	}
	latest := "/api/vps/tasks/latest"
	history := "/api/vps/tasks/history?task_id=instance%3Asmp"
	for _, path := range []string{latest, history} {
		request("GET", path, "same-origin", "", false, 401)
		request("GET", path, "cross-site", "", true, 403)
		request("GET", path, "same-origin", "https://other.example", true, 403)
		request("POST", path, "same-origin", "https://panel.example.com", true, 404)
	}
	w := request("GET", latest, "same-origin", "", true, 200)
	if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Cross-Origin-Resource-Policy") != "same-origin" {
		t.Fatal("missing response protections")
	}
	var view contracts.TaskSnapshot
	if e = contracts.Decode(w.Body.Bytes(), &view); e != nil || !view.Stale || view.SampledAt != nil || len(view.Rows) != 0 {
		t.Fatal("invalid initial snapshot", e)
	}
	// Start the actual shared worker with a disposable proc tree and confirm
	// the protected HTTP response contains the observed process, not mock
	// data or sensitive files. No production service or socket is needed.
	proc := t.TempDir()
	if e := os.Mkdir(filepath.Join(proc, "42"), 0700); e != nil {
		t.Fatal(e)
	}
	for name, content := range map[string]string{
		"stat":       "cpu 100 0 0 900 0 0 0 0 0 0\n",
		"uptime":     "1000 900\n",
		"42/stat":    "42 (fixture-process) S 1 0 0 0 0 0 0 0 0 0 7 0 0 0 0 0 1 0 123 0 1\n",
		"42/status":  "VmRSS: 4 kB\n",
		"42/io":      "read_bytes: 0\nwrite_bytes: 0\n",
		"42/cgroup":  "0::/\n",
		"42/cmdline": "private-fixture-command",
		"42/environ": "SECRET=private-fixture-secret",
	} {
		if e := os.WriteFile(filepath.Join(proc, name), []byte(content), 0600); e != nil {
			t.Fatal(e)
		}
	}
	p.Tasks = telemetry.NewTaskSampler(telemetry.TaskOptions{ProcRoot: proc, SupervisorPID: 42, PageClockTicks: 100, CoreCount: 4})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); p.Tasks.Run(ctx) }()
	defer func() { cancel(); <-done }()
	deadline := time.Now().Add(3 * time.Second)
	for p.Tasks.View(time.Now()).SampledAt == nil && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	w = request("GET", latest, "same-origin", "", true, 200)
	if e = contracts.Decode(w.Body.Bytes(), &view); e != nil || view.Stale || len(view.Rows) != 1 || view.Rows[0].ID != "process:42:123" || strings.Contains(w.Body.String(), "private-fixture") {
		t.Fatal("invalid populated HTTP task snapshot", e, w.Body.String())
	}
	w = request("GET", history, "same-origin", "", true, 200)
	var h contracts.TaskHistory
	if e = contracts.Decode(w.Body.Bytes(), &h); e != nil || h.Tracking || len(h.Points) != 0 {
		t.Fatal("unknown task registered", e)
	}
	request("GET", latest+"?foo=1", "same-origin", "", true, 400)
	request("GET", "/api/vps/tasks/history?task_id=../../etc/passwd", "same-origin", "", true, 400)
	request("GET", history+"&task_id=instance%3Alobby", "same-origin", "", true, 400)
	request("GET", "/api/vps/tasks/history?task_id="+strings.Repeat("a", 300), "same-origin", "", true, 400)
	var after int64
	if e = db.DB.QueryRow("SELECT idle FROM sessions").Scan(&after); e != nil || after != idle {
		t.Fatal("passive task reads extend session")
	}
	if _, e = db.DB.Exec("UPDATE sessions SET expires=?", time.Now().Add(-time.Second).Unix()); e != nil {
		t.Fatal(e)
	}
	request("GET", latest, "same-origin", "", true, 401)
	request("GET", history, "same-origin", "", true, 401)
}

func TestTaskReadRateLimit(t *testing.T) {
	p := &Panel{}
	now := time.Now()
	for i := 0; i < 12; i++ {
		if !p.allowTaskRead(now) {
			t.Fatal("burst rejected early")
		}
	}
	if p.allowTaskRead(now) {
		t.Fatal("unlimited reads")
	}
	if !p.allowTaskRead(now.Add(time.Second)) {
		t.Fatal("did not refill")
	}
}
