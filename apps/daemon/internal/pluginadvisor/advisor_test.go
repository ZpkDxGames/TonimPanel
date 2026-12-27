package pluginadvisor

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func fixture(t *testing.T, bindings ...Binding) *Advisor {
	t.Helper()
	p := filepath.Join(t.TempDir(), "advisor.json")
	b, _ := json.Marshal(configuration{true, bindings})
	if err := os.WriteFile(p, b, 0600); err != nil {
		t.Fatal(err)
	}
	a := New(p)
	if a.invalid {
		t.Fatal("policy rejected")
	}
	a.now = func() time.Time { return time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC) }
	return a
}
func standard() Binding {
	return Binding{SHA256: strings.Repeat("a", 64), Platform: "paper", Minecraft: "26.4.1", Project: "ABCDEFGH", InstalledVersion: "12345678", InstalledSHA512: strings.Repeat("b", 128), Channel: "release"}
}
func record(id, channel, date, sha string) versionRecord {
	v := versionRecord{ID: id, Project: "ABCDEFGH", Version: "1.0", Channel: channel, Status: "listed", Loaders: []string{"paper"}, GameVersions: []string{"26.4.1"}}
	v.Published, _ = time.Parse(time.RFC3339, date)
	f := providerFile{Filename: "release.jar", Primary: true, URL: "https://cdn.modrinth.com/data/ABCDEFGH/versions/" + id + "/release.jar"}
	f.Hashes.SHA512 = sha
	v.Files = []providerFile{f}
	return v
}
func versions(b Binding) []versionRecord {
	current := record(b.InstalledVersion, "release", "2025-11-01T00:00:00Z", b.InstalledSHA512)
	newer := record("98765432", "release", "2025-12-01T00:00:00Z", strings.Repeat("d", 128))
	newer.Version = "0.9" // publication chronology, not guessed lexicographic order
	newer.Notes = "Plain text <strong>not HTML</strong>"
	return []versionRecord{newer, current}
}
func serve(t *testing.T, a *Advisor, data []versionRecord, calls *int, code int) {
	t.Helper()
	a.client.Transport = transportFunc(func(req *http.Request) (*http.Response, error) {
		*calls++
		if req.URL.Scheme != "https" || req.URL.Host != "api.modrinth.com" || req.URL.Path != "/v2/project/ABCDEFGH/version" || req.Header.Get("Authorization") != "" || req.URL.Query().Get("loaders") != "[\"paper\"]" || req.URL.Query().Get("game_versions") != "[\"26.4.1\"]" || strings.Contains(req.URL.String(), strings.Repeat("a", 64)) {
			t.Fatalf("unexpected provider request: %s", req.URL)
		}
		b, _ := json.Marshal(data)
		resp := &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(string(b))), Header: make(http.Header)}
		if code == 302 {
			resp.Header.Set("Location", "https://example.invalid/")
		}
		return resp, nil
	})
}
func TestLocalPolicyAndOptIn(t *testing.T) {
	b := standard()
	p := b
	p.Pinned = true
	p.Project = ""
	p.InstalledVersion = ""
	p.InstalledSHA512 = ""
	p.Channel = ""
	p.SHA256 = strings.Repeat("c", 64)
	a := fixture(t, b, p)
	a.client.Transport = transportFunc(func(*http.Request) (*http.Response, error) { t.Fatal("policy made network request"); return nil, nil })
	for _, x := range []struct{ Hash, Platform, MC, Status string }{
		{b.SHA256, "paper", "26.4.1", "ready"}, {p.SHA256, "paper", "26.4.1", "pinned"}, {b.SHA256, "velocity", "", "unsupported"},
		{b.SHA256, "paper", "26.4", "unmapped"}, {strings.Repeat("e", 64), "paper", "26.4.1", "unmapped"}, {"", "paper", "26.4.1", "unknown"},
	} {
		got := a.Policy(x.Hash, x.Platform, x.MC)
		if got.Status != x.Status {
			t.Fatalf("%+v -> %+v", x, got)
		}
		if x.Status != "ready" {
			if got := a.Check(context.Background(), x.Hash, x.Platform, x.MC); got.Status != x.Status {
				t.Fatal(got)
			}
		}
	}
	if got := New("").Check(context.Background(), b.SHA256, b.Platform, b.Minecraft); got.Status != "disabled" {
		t.Fatal(got)
	}
}
func TestReleaseEvidenceChecks(t *testing.T) {
	b := standard()
	for _, x := range []struct {
		name, want string
		mutate     func([]versionRecord) []versionRecord
	}{
		{"valid", "candidate", func(v []versionRecord) []versionRecord { return v }},
		{"current", "current", func(v []versionRecord) []versionRecord { return v[1:] }},
		{"beta", "current", func(v []versionRecord) []versionRecord { v[0].Channel = "beta"; return v }},
		{"version", "current", func(v []versionRecord) []versionRecord { v[0].GameVersions = []string{"26.4"}; return v }},
		{"loader", "current", func(v []versionRecord) []versionRecord { v[0].Loaders = []string{"bukkit"}; return v }},
		{"untagged", "current", func(v []versionRecord) []versionRecord { v[0].GameVersions = nil; return v }},
		{"installed mismatch", "unknown", func(v []versionRecord) []versionRecord {
			v[1].Files[0].Hashes.SHA512 = strings.Repeat("f", 128)
			return v
		}},
		{"no installed", "unknown", func(v []versionRecord) []versionRecord { return v[:1] }},
		{"unsafe URL", "unknown", func(v []versionRecord) []versionRecord {
			v[0].Files[0].URL = "https://cdn.modrinth.com.example.org/file.jar"
			return v
		}},
		{"duplicate", "unknown", func(v []versionRecord) []versionRecord { return append(v, v[0]) }},
		{"unlisted", "current", func(v []versionRecord) []versionRecord { v[0].Status = "unlisted"; return v }},
	} {
		t.Run(x.name, func(t *testing.T) {
			a := fixture(t, b)
			calls := 0
			serve(t, a, x.mutate(versions(b)), &calls, 200)
			r := a.Check(context.Background(), b.SHA256, b.Platform, b.Minecraft)
			if r.Status != x.want || (r.Release != nil) != (x.want == "candidate") || r.CheckedAt == "" {
				t.Fatalf("%+v", r)
			}
			if r.Release != nil && (r.Release.Version != "0.9" || r.Release.SHA512 != strings.Repeat("d", 128)) {
				t.Fatal(r.Release)
			}
			a.Check(context.Background(), b.SHA256, b.Platform, b.Minecraft)
			if calls != 1 {
				t.Fatal("cache not used")
			}
		})
	}
}
func TestFailureAndCacheExpiry(t *testing.T) {
	b := standard()
	a := fixture(t, b)
	var calls int
	serve(t, a, versions(b), &calls, 200)
	if r := a.Check(context.Background(), b.SHA256, b.Platform, b.Minecraft); r.Status != "candidate" {
		t.Fatal(r)
	}
	old := a.now()
	a.now = func() time.Time { return old.Add(16 * time.Minute) }
	serve(t, a, nil, &calls, 302)
	r := a.Check(context.Background(), b.SHA256, b.Platform, b.Minecraft)
	if r.Status != "unavailable" || r.Release != nil || calls != 2 {
		t.Fatalf("stale release or redirect: %+v calls=%d", r, calls)
	}
}
func TestConflictingMap(t *testing.T) {
	b := standard()
	p := filepath.Join(t.TempDir(), "advisor.json")
	raw, _ := json.Marshal(configuration{true, []Binding{b, b}})
	if err := os.WriteFile(p, raw, 0600); err != nil {
		t.Fatal(err)
	}
	a := New(p)
	if got := a.Policy(b.SHA256, b.Platform, b.Minecraft); got.Status != "unavailable" {
		t.Fatal(got)
	}
}

func TestStrictPolicyAndBoundedResponse(t *testing.T) {
	if uniqueKeys([]byte("{\"enabled\":true,\"Enabled\":false}")) || uniqueKeys([]byte("{\"bindings\":[{\"pinned\":true,\"pinned\":false}]}")) {
		t.Fatal("duplicate field allowed")
	}
	if !uniqueKeys([]byte("{\"enabled\":true,\"bindings\":[]}")) {
		t.Fatal("valid config rejected")
	}
	b := standard()
	a := fixture(t, b)
	a.client.Transport = transportFunc(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(strings.Repeat(" ", maxResponse+1))), Header: make(http.Header)}, nil
	})
	got := a.Check(context.Background(), b.SHA256, b.Platform, b.Minecraft)
	if got.Status != "unavailable" || got.Release != nil {
		t.Fatal(got)
	}
}
func TestRateLimitAndExplicitChannel(t *testing.T) {
	b := standard()
	b.Channel = "beta"
	other := b
	other.SHA256 = strings.Repeat("e", 64)
	a := fixture(t, b, other)
	calls := 0
	v := versions(b)
	v[0].Channel = "beta"
	serve(t, a, v, &calls, 200)
	r := a.Check(context.Background(), b.SHA256, b.Platform, b.Minecraft)
	if r.Status != "candidate" || r.Release == nil || r.Release.Channel != "beta" {
		t.Fatal(r)
	}
	r = a.Check(context.Background(), other.SHA256, b.Platform, b.Minecraft)
	if r.Status != "unavailable" || calls != 1 || r.Release != nil {
		t.Fatal(r)
	}
}
