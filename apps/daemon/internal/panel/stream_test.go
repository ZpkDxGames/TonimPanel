package panel

import (
	"crypto/sha256"
	"github.com/gorilla/websocket"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/storage"
	"tonimpanel/daemon/internal/telemetry"
)

func TestStreamRechecksWithoutExtending(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	_, e = db.DB.Exec("INSERT INTO owner VALUES (1,'test',x'00',x'00',x'00',-1)")
	if e != nil {
		t.Fatal(e)
	}
	p, e := New(db, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	p.Telemetry = &telemetry.Service{DB: db.DB}
	srv := httptest.NewServer(p)
	defer srv.Close()
	addr := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/telemetry"
	for _, mode := range []string{"revoke", "expire"} {
		t.Run(mode, func(t *testing.T) {
			token := sha256.Sum256([]byte(mode))
			expiration := time.Now().Add(time.Minute).Unix()
			if _, e := db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", token[:], expiration, expiration); e != nil {
				t.Fatal(e)
			}
			h := http.Header{"Origin": []string{p.origin}, "Cookie": []string{"mcpanel_session=" + mode}}
			deny := func(headers http.Header, want int) {
				t.Helper()
				conn, r, err := websocket.DefaultDialer.Dial(addr, headers)
				if conn != nil {
					conn.Close()
				}
				if err == nil || r == nil || r.StatusCode != want {
					t.Fatalf("expected handshake status %d", want)
				}
				r.Body.Close()
			}
			for _, values := range [][]string{{"cross-site"}, {"same-site"}, {"none"}, {""}, {"same-origin", "same-origin"}, {"same-origin", "cross-site"}, {"same-origin, cross-site"}} {
				bad := h.Clone()
				bad["Sec-Fetch-Site"] = values
				deny(bad, 403)
			}
			for _, origins := range [][]string{nil, {"https://other.example"}, {p.origin, p.origin}} {
				bad := h.Clone()
				bad["Origin"] = origins
				deny(bad, 403)
			}
			bad := h.Clone()
			bad.Set("Cookie", "mcpanel_session=invalid")
			deny(bad, 401)
			bad.Del("Cookie")
			deny(bad, 401)
			if mode == "expire" {
				h.Set("Sec-Fetch-Site", "same-origin")
			}
			conn, _, e := websocket.DefaultDialer.Dial(addr, h)
			if e != nil {
				t.Fatal(e)
			}
			defer conn.Close()
			done := make(chan struct{})
			defer close(done)
			go func() {
				ticker := time.NewTicker(10 * time.Millisecond)
				defer ticker.Stop()
				for {
					select {
					case <-done:
						return
					case <-ticker.C:
						p.Hub.Publish(telemetry.Sample{})
					}
				}
			}()
			for _, typ := range []string{"subscribe", "unsubscribe"} {
				if e := conn.WriteJSON(map[string]string{"type": typ, "instance_id": "test"}); e != nil {
					t.Fatal(e)
				}
			}
			conn.SetReadDeadline(time.Now().Add(8 * time.Second))
			if _, _, e = conn.ReadMessage(); e != nil {
				t.Fatal(e)
			}
			var idle int64
			if e = db.DB.QueryRow("SELECT idle FROM sessions WHERE hash=?", token[:]).Scan(&idle); e != nil || idle != expiration {
				t.Fatal("passive update", idle, e)
			}
			if mode == "revoke" {
				e = db.Logout(mode)
			} else {
				_, e = db.DB.Exec("UPDATE sessions SET expires=0 WHERE hash=?", token[:])
			}
			if e != nil {
				t.Fatal(e)
			}
			for e == nil {
				_, _, e = conn.ReadMessage()
			}
			if !websocket.IsCloseError(e, 1008) {
				t.Fatal(e)
			}
		})
	}
}
