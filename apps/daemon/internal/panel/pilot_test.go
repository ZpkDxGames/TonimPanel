package panel

import (
	"context"
	"crypto/sha256"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

func TestPilotBoundary(t *testing.T) {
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

	if _, err = db.DB.Exec("INSERT INTO owner VALUES(1,'lab',x'00',x'00',x'00',-1)"); err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256([]byte("pilot-owner"))
	end := time.Now().Add(time.Minute).Unix()
	if _, err = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", hash[:], end+60, end); err != nil {
		t.Fatal(err)
	}
	read := func(method, site string, owner bool, want int) {
		t.Helper()
		r := httptest.NewRequest(method, "/api/bedrock/status", nil)
		r.Header.Set("Sec-Fetch-Site", site)
		r.Header.Set("Origin", "https://panel.example.com")
		if owner {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "pilot-owner"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%d want %d", w.Code, want)
		}
		if want == 200 {
			var s contracts.PilotStatus
			if contracts.Decode(w.Body.Bytes(), &s) != nil {
				t.Fatal("bad status")
			}
		}
	}
	read("GET", "same-origin", true, 204)
	calls := 0
	p.Pilot = func(context.Context) (contracts.PilotStatus, error) {
		calls++
		if calls == 2 {
			return contracts.PilotStatus{}, os.ErrNotExist
		}
		return contracts.PilotStatus{ID: contracts.PilotID, Version: "1.26.60.1", Status: "offline", ObservedAt: time.Now().UTC().Format(time.RFC3339Nano), Updates: "disabled"}, nil
	}
	read("GET", "same-origin", false, 401)
	read("GET", "cross-site", true, 403)
	read("POST", "same-origin", true, 404)
	if calls != 0 {
		t.Fatal("unexpected worker access")
	}
	read("GET", "same-origin", true, 200)
	read("GET", "same-origin", true, 503)
	var after int64
	if db.DB.QueryRow("SELECT idle FROM sessions").Scan(&after) != nil || after != end {
		t.Fatal("passive reads changed idle expiry")
	}
}

func TestBedrockOperatorBoundaries(t *testing.T) {
	state := t.TempDir()
	if e := os.Chmod(state, 0700); e != nil {
		t.Fatal(e)
	}
	db, e := storage.Open(state)
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	p, e := New(db, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.DB.Exec("INSERT INTO owner VALUES(1,'lab',x'00',x'00',x'00',-1)"); e != nil {
		t.Fatal(e)
	}
	sum := sha256.Sum256([]byte("pilot-owner"))
	until := time.Now().Add(time.Minute).Unix()
	if _, e = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", sum[:], until+60, until); e != nil {
		t.Fatal(e)
	}
	req := func(method, path, site, body string, auth bool, expected int) string {
		t.Helper()
		q := httptest.NewRequest(method, path, strings.NewReader(body))
		q.Header.Set("Content-Type", "application/json")
		q.Header.Set("Sec-Fetch-Site", site)
		q.Header.Set("Origin", "https://panel.example.com")
		if auth {
			q.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "pilot-owner"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, q)
		if w.Code != expected || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %d != %d", path, w.Code, expected)
		}
		return w.Body.String()
	}
	const c = "/api/bedrock/console"
	const met = "/api/bedrock/telemetry"
	const action = "/api/bedrock/commands"
	list := `{"action":"list"}`
	req("GET", c, "same-origin", "", false, 401)
	req("GET", met, "cross-site", "", true, 403)
	if think := req("GET", met, "same-origin", "", true, 200); !strings.Contains(think, `"memory_bytes":null`) {
		t.Fatal(think)
	}
	req("POST", action, "same-origin", list, false, 401)
	req("POST", action, "cross-site", list, true, 403)
	req("POST", action, "same-origin", list, true, 503)
	calls := 0
	p.BedrockList.Submit = func(context.Context) bool { calls++; return true }
	req("POST", action, "same-origin", `{"action":"time"}`, true, 503)
	req("POST", action, "same-origin", `{"action":"say","message":"secret"}`, true, 400)
	req("POST", action, "same-origin", `{"action":"list","action":"list"}`, true, 400)
	req("POST", action, "same-origin", list+strings.Repeat(" ", 256), true, 400)
	req("POST", action+"?instance=java", "same-origin", list, true, 400)
	if calls != 0 {
		t.Fatal("invalid input reached broker")
	}
	reply := req("POST", action, "same-origin", list, true, 202)
	if calls != 1 || !strings.Contains(reply, `"accepted":true`) {
		t.Fatal(reply)
	}
	var actionCount int
	if e := db.DB.QueryRow("SELECT count(*) FROM audit_logs WHERE instance_id='tonimbedrock' AND action='bedrock.command.list' AND summary='List submitted to private Bedrock stdin' AND outcome='accepted'").Scan(&actionCount); e != nil || actionCount != 1 {
		t.Fatal("missing or misclassified command audit", e, actionCount)
	}
	var idle int64
	if e := db.DB.QueryRow("SELECT idle FROM sessions").Scan(&idle); e != nil || idle != until {
		t.Fatal("unexpected session extension")
	}
}
