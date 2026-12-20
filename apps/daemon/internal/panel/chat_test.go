package panel

import (
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/chat"
	"tonimpanel/daemon/internal/storage"
)

func TestOwnerChatRouteBoundary(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := storage.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	p, err := New(db, "https://panel.example.com", false, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, site, origin, path, body string, signed bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if signed {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "synthetic-chat-owner"})
		}
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w
	}
	if got := request("GET", "same-origin", "", "/api/chat", "", false).Code; got != 401 {
		t.Fatal("chat leaked without auth", got)
	}
	if _, err = db.DB.Exec("INSERT INTO owner VALUES(1,'Tonim',x'00',x'00',x'00',-1)"); err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256([]byte("synthetic-chat-owner"))
	idle := time.Now().Add(time.Minute).Unix()
	if _, err = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", hash[:], idle+60, idle); err != nil {
		t.Fatal(err)
	}
	disabled := request("GET", "same-origin", "", "/api/chat", "", true)
	if disabled.Code != 200 || !strings.Contains(disabled.Body.String(), `"available":false`) {
		t.Fatal("disabled state not explicit")
	}
	token := "tpchat_" + strings.Repeat("c", 64)
	p.Chat, err = chat.New(chat.Config{Targets: []chat.PeerConfig{{ID: "test", Name: "Test", Token: token, Send: true}}})
	if err != nil {
		t.Fatal(err)
	}
	bridgePoll := func(body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/v1/chat/sync", strings.NewReader(body))
		r.RemoteAddr = "127.0.0.1:5002"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("X-Chat-Instance", "test")
		w := httptest.NewRecorder()
		p.Chat.ServeHTTP(w, r)
		return w
	}
	const pulse = `{"events":[],"receipts":[]}`
	if response := bridgePoll(pulse); response.Code != 200 {
		t.Fatal("synthetic bridge poll", response.Code)
	}
	if got := request("GET", "cross-site", "", "/api/chat", "", true).Code; got != 403 {
		t.Fatal("cross-site read", got)
	}
	const out = `{"target":"test","kind":"chat","message":"sample only"}`
	if got := request("POST", "same-origin", "", "/api/chat", out, true).Code; got != 403 {
		t.Fatal("cross-site write", got)
	}
	if got := request("POST", "same-origin", p.origin, "/api/chat", strings.Replace(out, "{", `{"author":"Other",`, 1), true).Code; got != 400 {
		t.Fatal("client author accepted", got)
	}
	sent := request("POST", "same-origin", p.origin, "/api/chat", out, true)
	if sent.Code != 202 || !strings.Contains(sent.Body.String(), `"author":"Tonim"`) {
		t.Fatal("wrong author or queue status", sent.Code)
	}
	var message chat.Message
	if err := json.Unmarshal(sent.Body.Bytes(), &message); err != nil || message.ID == "" {
		t.Fatalf("send response: %v", err)
	}
	var reply struct {
		Commands []struct {
			ID string `json:"id"`
		} `json:"commands"`
	}
	w := bridgePoll(pulse)
	if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil || len(reply.Commands) != 1 {
		t.Fatalf("bridge response: %v", err)
	}
	w = bridgePoll(`{"events":[],"receipts":[{"id":"` + reply.Commands[0].ID + `","delivered":false,"status":"no_recipients","segments":null}]}`)
	if w.Code != 200 {
		t.Fatal("bridge receipt", w.Code)
	}
	retry := "/api/chat/" + message.ID + "/retry"
	if got := request("POST", "same-origin", p.origin, retry, "", false).Code; got != 401 {
		t.Fatal(got)
	}
	if got := request("POST", "cross-site", "https://other.example", retry, "", true).Code; got != 403 {
		t.Fatal(got)
	}
	if got := request("POST", "same-origin", p.origin, retry, `{"target":"universal"}`, true).Code; got != 400 {
		t.Fatal(got)
	}
	if got := request("POST", "same-origin", p.origin, retry, "", true).Code; got != 202 {
		t.Fatal(got)
	}
	if got := request("POST", "same-origin", p.origin, retry, "", true).Code; got != 409 {
		t.Fatal(got)
	}
	var count int
	if e := db.DB.QueryRow("SELECT count(*) FROM audit_logs WHERE action = 'chat.retry' AND summary NOT LIKE '%sample only%'").Scan(&count); e != nil || count != 1 {
		t.Fatal("retry auditing", count, e)
	}
	const history = "/api/chat/history"
	const confirmation = `{"confirm":true}`
	if got := request("DELETE", "same-origin", p.origin, history, confirmation, false).Code; got != 401 {
		t.Fatal(got)
	}
	if got := request("DELETE", "cross-site", "https://other.example", history, confirmation, true).Code; got != 403 {
		t.Fatal(got)
	}
	if got := request("DELETE", "same-origin", p.origin, history, `{"confirm":false}`, true).Code; got != 400 {
		t.Fatal(got)
	}
	if cleared := request("DELETE", "same-origin", p.origin, history, confirmation, true); cleared.Code != 200 || !strings.Contains(cleared.Body.String(), `"cleared":1`) {
		t.Fatal(cleared.Code, cleared.Body.String())
	}
	if reply := request("GET", "same-origin", "", "/api/chat", "", true); reply.Code != 200 || !strings.Contains(reply.Body.String(), `"messages":[]`) {
		t.Fatal(reply.Code, reply.Body.String())
	}
	if got := request("POST", "same-origin", p.origin, retry, "", true).Code; got != 404 {
		t.Fatal(got)
	}
	if got := request("GET", "same-origin", "", "/api/chat/avatar/AvatarLab", "", true).Code; got != 404 {
		t.Fatal("opted-out proxy enabled", got)
	}
}
