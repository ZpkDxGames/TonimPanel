package panel

import (
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

func TestNetworkAccessWhitelistHTTP(t *testing.T) {
	dir, root := t.TempDir(), t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.Chmod(root, 0700); e != nil {
		t.Fatal(e)
	}
	store, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer store.DB.Close()
	layout, e := instances.OpenLayout(root)
	if e != nil {
		t.Fatal(e)
	}
	defer layout.Close()
	manager, e := instances.New(store.DB, layout, nil)
	if e != nil {
		t.Fatal(e)
	}
	if e = manager.Create(instances.Config{ID: "fixture-proxy", Name: "Fixture Proxy", Edition: "java", Version: "fixture", Software: "velocity", Port: 25565, JarFile: "server.jar", MinRAMMB: 64, MaxRAMMB: 256, Exposure: "private"}); e != nil {
		t.Fatal(e)
	}
	if _, e = store.DB.Exec("INSERT INTO owner VALUES(1,'fixture',x'00',x'00',x'00',-1)"); e != nil {
		t.Fatal(e)
	}
	const token = "fixture-token"
	sum := sha256.Sum256([]byte(token))
	expiry := time.Now().Add(time.Hour).Unix()
	if _, e = store.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", sum[:], expiry, expiry); e != nil {
		t.Fatal(e)
	}
	p, e := New(store, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	p.Instances = manager
	path := filepath.Join(root, "fixture-proxy", "plugins", "tonimnamewhitelist", "players.txt")
	if e = os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(filepath.Dir(filepath.Dir(path)), "TonimNameWhitelist.jar"), []byte("fixture jar"), 0600); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(path, []byte("FixtureOwner\nFixtureFriend\n"), 0600); e != nil {
		t.Fatal(e)
	}
	request := func(method, route, body, origin string, session bool, status int) string {
		t.Helper()
		r := httptest.NewRequest(method, route, strings.NewReader(body))
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if session {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: token})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s expected %d got %d: %s", method, route, status, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	const route = "/api/access/whitelist"
	var disabled contracts.AccessWhitelistSnapshot
	if e = json.Unmarshal([]byte(request("GET", route, "", "", true, 200)), &disabled); e != nil || disabled.Validate() != nil || disabled.Available {
		t.Fatal(disabled, e)
	}
	request("POST", route, "{}", p.origin, true, 409)
	p.WhitelistInstanceID = "fixture-proxy"
	p.WhitelistProtectedNames = []string{"FixtureOwner"}
	request("GET", route, "", "", false, 401)
	request("GET", route+"?instance=paper", "", "", true, 400)
	request("PUT", route, "{}", p.origin, true, 405)
	var active contracts.AccessWhitelistSnapshot
	if e = json.Unmarshal([]byte(request("GET", route, "", "", true, 200)), &active); e != nil || active.Validate() != nil || !active.Available {
		t.Fatal(active, e)
	}
	payload := func(op, name, rev string, confirm bool) string {
		b, e := json.Marshal(contracts.AccessWhitelistMutation{Operation: op, Nickname: name, Revision: rev, Confirm: confirm})
		if e != nil {
			t.Fatal(e)
		}
		return string(b)
	}
	request("POST", route, payload("add", "Other", *active.Revision, true), p.origin, false, 401)
	request("POST", route, payload("add", "Other", *active.Revision, true), "https://untrusted.example", true, 403)
	request("POST", route, payload("add", "Other", *active.Revision, false), p.origin, true, 400)
	request("POST", route, strings.TrimSuffix(payload("add", "Other", *active.Revision, true), "}")+`,"path":"../../whitelist.json"}`, p.origin, true, 400)
	request("POST", route, payload("remove", "fixtureOWNER", *active.Revision, true), p.origin, true, 403)
	request("POST", route, payload("add", "Other\nBad", *active.Revision, true), p.origin, true, 400)
	var changed contracts.AccessWhitelistSnapshot
	if e = json.Unmarshal([]byte(request("POST", route, payload("add", "Other", *active.Revision, true), p.origin, true, 200)), &changed); e != nil || changed.Validate() != nil || len(changed.Players) != 3 {
		t.Fatal(changed, e)
	}
	request("POST", route, payload("remove", "Other", *active.Revision, true), p.origin, true, 409)
	if actual, e := os.ReadFile(path); e != nil || string(actual) != "FixtureOwner\nFixtureFriend\nOther\n" {
		t.Fatal("unexpected whitelist change", string(actual), e)
	}
	if e = os.Remove(path); e != nil {
		t.Fatal(e)
	}
	var unavailable contracts.AccessWhitelistSnapshot
	if e = json.Unmarshal([]byte(request("GET", route, "", "", true, 200)), &unavailable); e != nil || unavailable.Validate() != nil || unavailable.Available || unavailable.InstanceID == nil {
		t.Fatal(unavailable, e)
	}
	request("POST", route, payload("add", "New", *changed.Revision, true), p.origin, true, 409)
	if _, e = os.Stat(path); !os.IsNotExist(e) {
		t.Fatal("recreated missing whitelist", e)
	}
}
