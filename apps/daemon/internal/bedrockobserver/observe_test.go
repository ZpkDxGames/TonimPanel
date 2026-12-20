package bedrockobserver

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type httpFunc func(*http.Request) (*http.Response, error)

func (f httpFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func frame(lines string) []byte {
	b := make([]byte, 8)
	b[0] = 1
	binary.BigEndian.PutUint32(b[4:], uint32(len(lines)))
	return append(b, []byte(lines)...)
}
func line(at time.Time, event string) string {
	return at.Format(time.RFC3339Nano) + " [2026-12-20 17:48:02:660 INFO] " + event + "\n"
}

func TestConsoleReadyNeedsExactVersionSignInAndStartInOrder(t *testing.T) {
	now := time.Now().UTC()
	start := now.Add(-time.Minute)
	version := line(start.Add(time.Second), "Version: 1.26.71.1")
	sign := line(start.Add(2*time.Second), "Signed in to signaling service successfully")
	ready := line(start.Add(3*time.Second), "Server started.")
	for _, x := range []struct {
		name, logs string
		ok         bool
	}{
		{"real-marker sequence", version + sign + ready, true},
		{"missing auth", version + ready, false},
		{"wrong order", sign + version + ready, false},
		{"old log", line(start.Add(-time.Second), "Version: 1.26.71.1") + sign + ready, false},
		{"shutdown", version + sign + ready + line(start.Add(4*time.Second), "Stopping server..."), false},
		{"other version", strings.Replace(version, "1.26.71.1", "1.26.71.2", 1) + sign + ready, false},
		{"log window cap", version + sign + ready + strings.Repeat(line(start.Add(time.Second), "noise"), 509), false},
	} {
		t.Run(x.name, func(t *testing.T) {
			if _, ok := consoleReady(frame(x.logs), "1.26.71.1", start, now); ok != x.ok {
				t.Fatal(ok)
			}
		})
	}
	if _, ok := consoleReady(frame(version + sign + ready)[:12], "1.26.71.1", start, now); ok {
		t.Fatal("partial frame accepted")
	}
}

func TestDockerObserveGenerationEndpointsAndProjection(t *testing.T) {
	id := strings.Repeat("ab", 32)
	img := "sha256:" + strings.Repeat("cd", 32)
	o := Observer{cfg: Config{ID: id, Image: img, Entrypoint: "/pilot-entry", Version: "1.26.71.1"}}
	start := time.Now().UTC().Add(-time.Minute)
	count := 0
	changed := false
	separated := true
	o.client = &http.Client{Transport: httpFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.Host != "engine" || !strings.HasPrefix(r.URL.Path, apiVersion+"/containers/"+id+"/") {
			t.Fatalf("unexpected request %s %s", r.Method, r.URL)
		}
		var b []byte
		switch {
		case strings.HasSuffix(r.URL.Path, "/json"):
			count++
			var x inspect
			x.ID, x.Image, x.Path = id, img, o.cfg.Entrypoint
			x.HostConfig.NetworkMode = "none"
			if !separated {
				x.HostConfig.NetworkMode = "bridge"
			}
			x.State.Pid, x.State.Running, x.State.Status = 2147483647, true, "running"
			x.State.StartedAt = start.Format(time.RFC3339Nano)
			if changed && count%2 == 0 {
				x.State.Pid--
			}
			b, _ = json.Marshal(x)
		case strings.HasSuffix(r.URL.Path, "/logs"):
			if r.URL.Query().Get("tail") != "512" || r.URL.Query().Get("timestamps") != "1" || r.URL.Query().Get("stdout") != "1" || r.URL.Query().Get("stderr") != "0" {
				t.Fatal("unexpected log query")
			}
			b = frame(line(start.Add(time.Second), "Version: 1.26.71.1") + line(start.Add(2*time.Second), "Signed in to signaling service successfully") + line(start.Add(3*time.Second), "Server started."))
		default:
			t.Fatal("unapproved endpoint")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(b))), Header: make(http.Header)}, nil
	})}
	result, e := o.Observe(context.Background())
	if e != nil || result.State != "running" || result.Console == nil || result.Population != nil || result.Resources != nil {
		t.Fatalf("%+v %v", result, e)
	}
	changed = true
	if _, e = o.Observe(context.Background()); e == nil {
		t.Fatal("generation changed while reading console")
	}
	changed = false
	separated = false
	if _, e = o.Observe(context.Background()); e == nil {
		t.Fatal("foreign network policy accepted")
	}
}
func TestCgroupScopeMustBeExact(t *testing.T) {
	id := strings.Repeat("a", 64)
	for _, x := range []struct {
		path string
		ok   bool
	}{
		{"/user.slice/docker-" + id + ".scope", true}, {"/user.slice/" + id, true}, {"/", false}, {"/foo/docker-" + id + ".scope/sub", false},
		{"/a/../" + id, false}, {"/docker-" + strings.Repeat("b", 64) + ".scope", false},
	} {
		if _, ok := cgroupPath([]byte("0::"+x.path+"\n"), id); ok != x.ok {
			t.Fatalf("%s %v", x.path, ok)
		}
	}
}
