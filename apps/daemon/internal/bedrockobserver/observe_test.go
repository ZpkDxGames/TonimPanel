package bedrockobserver

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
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

func TestListPopulationRejectsOldOrInvalidAndDoesNotIncludeNames(t *testing.T) {
	at := time.Now().UTC()
	f := func(when time.Time, text string) []byte { return frame(line(when, text)) }
	sent := at.Add(-time.Second)
	found := listPopulation(f(at, "There are 0/10 players online:"), sent, at, "generation")
	if found == nil || *found.Online != 0 || *found.Max != 10 {
		t.Fatal(found)
	}
	for _, b := range [][]byte{f(sent.Add(-time.Second), "There are 0/10 players online:"), f(at, "There are 11/10 players online:"), f(at, "There are 3/0 players online:"), f(at, "Player1")} {
		if listPopulation(b, sent, at, "generation") != nil {
			t.Fatal("unverified list response accepted")
		}
	}
}
func TestAttachNeedsPersistentVerifiedStdin(t *testing.T) {
	var i inspect
	yes, no := true, false
	i.State.Running, i.State.Status, i.State.Pid = true, "running", 999
	i.Config.OpenStdin, i.Config.StdinOnce = &yes, &no
	if !canList(i) {
		t.Fatal("persistent stdin refused")
	}
	i.Config.StdinOnce = &yes
	if canList(i) {
		t.Fatal("one-shot stdin should not be attachable")
	}
	i.Config.StdinOnce = nil
	if canList(i) {
		t.Fatal("unknown stdin lifecycle")
	}
}

func TestNativeListSendsOnlyFixedBytesAfterPinnedAttachUpgrade(t *testing.T) {
	id := strings.Repeat("a", 64)
	image := "sha256:" + strings.Repeat("b", 64)
	start := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano)
	yes, no := true, false
	payload := inspect{ID: id, Image: image, Path: "/pilot-entry"}
	payload.Config.OpenStdin, payload.Config.StdinOnce = &yes, &no
	payload.HostConfig.NetworkMode = "none"
	payload.State.Status, payload.State.StartedAt, payload.State.Running, payload.State.Pid = "running", start, true, 123
	data, _ := json.Marshal(payload)
	for _, tc := range []struct {
		code     int
		expected bool
	}{{101, true}, {200, false}, {401, false}} {
		cmdBytes := make(chan string, 1)
		o := Observer{cfg: Config{ID: id, Image: image, Entrypoint: "/pilot-entry"}, readySeen: time.Now(), readyGeneration: start}
		o.client = &http.Client{Timeout: time.Second, Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			a, b := net.Pipe()
			go func() {
				defer b.Close()
				r, e := http.ReadRequest(bufio.NewReader(b))
				if e != nil {
					return
				}
				switch r.Method {
				case "GET":
					fmt.Fprintf(b, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", len(data), data)
				case "POST":
					if !strings.HasSuffix(r.URL.Path, "/"+id+"/attach") || r.URL.Query().Get("stdin") != "1" || r.URL.Query().Get("stream") != "1" || r.URL.Query().Get("stdout") != "0" || r.URL.Query().Get("logs") != "0" {
						t.Error("unexpected attach request")
						return
					}
					if tc.code != 101 {
						fmt.Fprintf(b, "HTTP/1.1 %d DENIED\r\nContent-Length: 0\r\n\r\n", tc.code)
					} else {
						io.WriteString(b, "HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n")
					}
					_ = b.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
					s, _ := io.ReadAll(b)
					cmdBytes <- string(s)
				default:
					t.Error("unexpected API method")
				}
			}()
			return a, nil
		}}}
		ctx, done := context.WithTimeout(context.Background(), time.Second)
		actual := o.List(ctx)
		done()
		if actual != tc.expected {
			t.Fatal(tc, actual)
		}
		if rendered := <-cmdBytes; tc.expected && rendered != "list\n" || !tc.expected && rendered != "" {
			t.Fatalf("invalid command bytes %q", rendered)
		}
	}
}
