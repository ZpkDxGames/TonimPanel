package instances

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestAdapter(t *testing.T) {
	m, c := testManager(t)
	if e := m.Create(c); e != nil {
		t.Fatal(e)
	}
	dir := t.TempDir()
	if e := Enroll(m.db, dir, c.ID); e != nil {
		t.Fatal(e)
	}
	if Enroll(m.db, dir, c.ID) == nil {
		t.Fatal("overwrite")
	}
	key, e := os.ReadFile(dir + "/adapter-fixture.secret")
	if e != nil {
		t.Fatal(e)
	}
	body := `{"instance_id":"fixture","tps":19.8,"mspt_avg":24.5,"mspt_p95":33.2,"loaded_chunks":630,"entity_count":148}`
	check := func(data, token, remote string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/internal/adapter/metrics", strings.NewReader(data))
		r.RemoteAddr = remote + ":4444"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		m.adapter(w, r)
		if w.Code != want || w.Body.Len() != 0 {
			t.Fatal(w.Code)
		}
	}
	ip := "127.0.0.1"
	token := string(key)
	check(body, token, ip, 403)
	if e = m.Action(c.ID, "start", false, 0); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "online")
	check(body, "", ip, 403)
	check(body, "mcp6_"+strings.Repeat("a", 64), ip, 403)
	check(body, token, "192.0.2.1", 403)
	check(strings.Replace(body, "fixture", "other", 1), token, ip, 403)
	for _, bad := range []string{strings.Replace(body, "19.8", "-1", 1), strings.Replace(body, "19.8", "null", 1), strings.Replace(body, "{", `{"tps":10,`, 1), strings.Replace(body, "630", "2.5", 1), strings.Replace(body, "entity_count", "extra", 1), strings.Repeat(" ", 4097) + body} {
		check(bad, token, ip, 400)
	}
	check(body, token, ip, 204)
	v, _ := m.Summary(c.ID, "localhost")
	b, _ := json.Marshal(v)
	if !v.Capabilities.DeepMetricsAdapter || *v.GameMetrics.Tps != 19.8 || strings.Contains(string(b), token) {
		t.Fatal("summary")
	}
	m.mu.Lock()
	m.items[c.ID].heartbeat = time.Now().Add(-10 * time.Second)
	m.mu.Unlock()
	v, _ = m.Summary(c.ID, "localhost")
	if v.Capabilities.DeepMetricsAdapter || v.GameMetrics.Tps != nil || v.GameMetrics.Entities != nil {
		t.Fatal("expired")
	}
	if e = m.Action(c.ID, "stop", false, 0); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "offline")
}
