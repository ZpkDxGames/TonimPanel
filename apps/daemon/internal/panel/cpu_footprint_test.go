package panel

import (
	"crypto/sha256"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

func TestCPUFootprintPassiveAPI(t *testing.T) {
	state := t.TempDir()
	if err := os.Chmod(state, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := storage.Open(state)
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	m, err := instances.New(db.DB, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	p, err := New(db, "https://panel.example.com", false, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	p.Instances = m
	p.CPUFootprint = instances.StartCPUFootprintSampler(m)
	defer p.CPUFootprint.Close()
	if _, err = db.DB.Exec("INSERT INTO owner VALUES(1,'lab',x'00',x'00',x'00',-1)"); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte("cpu-footprint-lab"))
	idle := time.Now().Add(3 * time.Minute).Unix()
	if _, err = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", sum[:], idle+60, idle); err != nil {
		t.Fatal(err)
	}
	read := func(site string, auth bool, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/vps/instances/cpu-footprint", nil)
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		if auth {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "cpu-footprint-lab"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("CPU footprint response %d, want %d", w.Code, status)
		}
		return w
	}
	read("same-origin", false, 401)
	read("cross-site", true, 403)
	read("", true, 403)
	w := read("same-origin", true, 200)
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("protected sample cached by browser")
	}
	var result contracts.CPUFootprint
	if err = contracts.Decode(w.Body.Bytes(), &result); err != nil || len(result.Instances) != 0 {
		t.Fatal("initial sample contract", err)
	}
	// The real worker reads aggregate procfs; wait for a comparable interval.
	for stop := time.Now().Add(14 * time.Second); result.HostPercent == nil; {
		if time.Now().After(stop) {
			t.Fatal("real host sampler did not publish a coherent window")
		}
		time.Sleep(125 * time.Millisecond)
		w = read("same-origin", true, 200)
		if err = contracts.Decode(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
	}
	if !result.Complete || result.UntrackedPercent == nil || *result.HostPercent != *result.UntrackedPercent || *result.HostPercent < 0 || *result.HostPercent > 100 {
		t.Fatal("empty supervised inventory should account for host as untracked")
	}
	var after int64
	if err = db.DB.QueryRow("SELECT idle FROM sessions").Scan(&after); err != nil || after != idle {
		t.Fatal("read extended authentication idle lifetime")
	}
}
