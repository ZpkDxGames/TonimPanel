package panel

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/storage"
)

func TestBoundaries(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, err := storage.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	origin := "https://panel.example.com"
	p, err := New(db, origin, false, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	seed := []byte("fixture-owner-secret")
	pw := "fixture-only password"
	if err = db.CreateOwner("owner", []byte(pw), base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(seed)); err != nil {
		t.Fatal(err)
	}
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], uint64(time.Now().Unix()/30))
	h := hmac.New(sha1.New, seed)
	h.Write(b[:])
	d := h.Sum(nil)
	off := d[19] & 15
	otp := fmt.Sprintf("%06d", (binary.BigEndian.Uint32(d[off:off+4])&0x7fffffff)%1000000)
	body := fmt.Sprintf(`{"username":"owner","password":%q,"totp":%q}`, pw, otp)
	var cookie *http.Cookie
	check := func(method, path, from, site string, want int) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if from != "" {
			r.Header.Set("Origin", from)
		}
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s got %d want %d", method, path, w.Code, want)
		}
		return w
	}
	check("GET", "/api/auth/me", "", "", 401)
	check("GET", "/ws", "", "", 403)
	check("GET", "/ws", origin, "same-origin", 401)
	check("POST", "/api/auth/login", "", "", 403)
	check("POST", "/api/auth/login", origin, "cross-site", 403)
	w := check("POST", "/api/auth/login", origin, "same-origin", 200)
	cookie = w.Result().Cookies()[0]
	if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || cookie.MaxAge <= 0 {
		t.Fatal("cookie flags")
	}
	check("GET", "/api/auth/sessions", "", "same-origin", 200)
	check("DELETE", "/api/auth/sessions/*", origin, "same-origin", 400)
	check("POST", "/api/auth/sessions/revoke-all", "", "same-origin", 403)
	var before, after int64
	if _, err := db.DB.Exec("UPDATE sessions SET idle=?", time.Now().Add(time.Minute).Unix()); err != nil {
		t.Fatal(err)
	}
	if err := db.DB.QueryRow("SELECT idle FROM sessions").Scan(&before); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/instances/fixture/players", "/api/instances/fixture/gamerules", "/api/instances", "/api/instances/test", "/api/auth/me", "/api/shell/health", "/api/vps/telemetry/history"} {
		for _, tc := range []struct{ origins, sites []string }{{nil, nil}, {nil, []string{"cross-site"}}, {[]string{""}, []string{"same-origin"}}, {[]string{"https://elsewhere.example"}, []string{"same-origin"}}, {[]string{origin, origin}, []string{"same-origin"}}, {nil, []string{"same-origin", "same-origin"}}} {
			r := httptest.NewRequest("GET", path, nil)
			r.AddCookie(cookie)
			r.Header["Origin"] = tc.origins
			r.Header["Sec-Fetch-Site"] = tc.sites
			w := httptest.NewRecorder()
			p.ServeHTTP(w, r)
			if w.Code != 403 {
				t.Fatal("GET boundary", path, w.Code)
			}
		}
	}
	health := check("GET", "/api/shell/health", origin, "same-origin", 200)
	var version contracts.ApiShellHealth
	if err := json.Unmarshal(health.Body.Bytes(), &version); err != nil || version.Version != "10.5.0-rc.1" {
		t.Fatalf("release identity mismatch: %v %s", err, version.Version)
	}
	check("GET", "/api/shell/health", "", "same-origin", 200)
	if err := db.DB.QueryRow("SELECT idle FROM sessions").Scan(&after); err != nil || before != after {
		t.Fatal("passive poll extended session")
	}
	for method, path := range map[string]string{"POST": "/api/instances/fixture/players/action", "PATCH": "/api/instances/fixture/gamerules"} {
		check(method, path, "", "same-origin", 403)
		check(method, path, origin, "", 403)
		check(method, path, origin, "cross-site", 403)
		check(method, path, "https://other.example", "same-origin", 403)
	}
	check("POST", "/api/auth/activity", origin, "same-origin", 204)
	if err := db.DB.QueryRow("SELECT idle FROM sessions").Scan(&after); err != nil || after <= before {
		t.Fatal("activity failed to extend session")
	}
	check("GET", "/ws", origin, "same-origin", 404)
	check("GET", "/ws", "https://other.example", "", 403)
	for _, site := range []string{"", "none", "same-site", "unexpected", "cross-site", "same-origin, cross-site"} {
		for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
			check(method, "/api/auth/logout", origin, site, 403)
		}
	}
	check("POST", "/api/auth/logout", "", "same-origin", 403)
	check("GET", "/api/auth/me", "", "same-origin", 200)
	check("POST", "/api/auth/logout", origin, "same-origin", 204)
	check("GET", "/api/auth/me", "", "", 401)
	for i := 0; i < 4; i++ {
		check("POST", "/api/auth/login", origin, "same-origin", 401)
	}
	check("POST", "/api/auth/login", origin, "same-origin", 429)
	var rows int
	err = db.DB.QueryRow("SELECT count(*) FROM audit_logs WHERE summary='Owner authentication' AND action IN ('auth.login','auth.logout')").Scan(&rows)
	if err != nil || rows != 6 {
		t.Fatal("auth trace", rows, err)
	}
}

func TestCookieOrigin(t *testing.T) {
	for _, tc := range []struct {
		origin            string
		local, secure, ok bool
	}{
		{"https://panel.example.com", false, true, true}, {"https://localhost", true, false, false},
		{"http://127.0.0.1", true, false, true}, {"http://[::1]", true, false, true},
		{"http://localhost", false, false, false}, {"http://external.example", true, false, false},
		{"https://panel.example.com", false, false, false}, {"http://localhost", true, true, true},
	} {
		p, err := New(nil, tc.origin, tc.local, tc.secure, nil)
		if (err == nil) != tc.ok {
			t.Fatalf("%+v: %v", tc, err)
		}
		if tc.ok {
			w := httptest.NewRecorder()
			p.cookie(w, "fixture", 60, time.Now())
			if w.Result().Cookies()[0].Secure != tc.secure {
				t.Fatal(tc)
			}
		}
	}
}
