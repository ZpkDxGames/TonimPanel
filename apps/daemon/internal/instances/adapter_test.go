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
	c.Software = "paper"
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
	if e = m.ActionConfirmed(c.ID, "start", false, 0, nil); e != nil {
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
	details := func(body string, token string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/internal/adapter/details", strings.NewReader(body))
		r.RemoteAddr = ip + ":4444"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		m.adapter(w, r)
		if w.Code != want || w.Body.Len() != 0 {
			t.Fatal("details status", w.Code)
		}
	}
	paperSample := strings.Replace(sampleDetails, `"survival"`, `"fixture"`, 1)
	details(paperSample, "mcp6_"+strings.Repeat("b", 64), 403)
	details(strings.Replace(paperSample, `"world"`, `".."`, 1), token, 400)
	multiDimension := strings.Replace(paperSample, `"loaded_chunks":100,"players":1}]`, `"loaded_chunks":100,"players":1},{"folder":"world","dimension":"minecraft:the_nether","loaded_chunks":40,"players":0},{"folder":"world","dimension":"minecraft:the_end","loaded_chunks":5,"players":0}]`, 1)
	details(multiDimension, "mcp6_"+strings.Repeat("b", 64), 403)
	details(multiDimension, token, 204)
	details(strings.Replace(multiDimension, "minecraft:the_end", "minecraft:the_nether", 1), token, 400)
	observed, err := m.WorldRuntime(c.ID, time.Now())
	if err != nil || observed.SampledAt == nil || !observed.WorldsComplete || len(observed.Worlds) != 3 || len(observed.Players) != 0 {
		t.Fatal("missing world or unverified roster projected", err)
	}
	if observed.Worlds[0].Dimension != "minecraft:overworld" || observed.Worlds[1].Dimension != "minecraft:the_nether" || observed.Worlds[2].Dimension != "minecraft:the_end" {
		t.Fatal("same-folder dimensions were lost or duplicate frame contaminated cache")
	}
	if expired, _ := m.WorldRuntime(c.ID, time.Now().Add(statusTTL+time.Second)); expired.SampledAt != nil || len(expired.Worlds) != 0 {
		t.Fatal("stale world runtime exposed")
	}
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
	if e = m.ActionConfirmed(c.ID, "stop", false, 0, nil); e != nil {
		t.Fatal(e)
	}
	waitState(t, m, c.ID, "offline")
}
