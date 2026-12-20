package pilot

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"tonimpanel/daemon/internal/contracts"
)

func TestDockerStatusAuthenticProbeOutcome(t *testing.T) {
	id := strings.Repeat("c", 64)
	for _, tc := range []struct {
		name, version             string
		result                    string
		running, expired, changed bool
	}{
		{"nethernet", "1.26.71", "online", true, false, false},
		{"different build", "1.26.71.2", "degraded", true, false, false},
		{"no probe", "", "offline", false, false, false},
		{"old sample", "1.26.71", "", true, true, false},
		{"recreated midprobe", "1.26.71", "", true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			now := time.Now().UTC()
			if tc.expired {
				now = now.Add(-time.Minute)
			}
			observation := ContainerSample{ID: id, Running: &tc.running, Port: 19132, ObservedAt: now.Format(time.RFC3339Nano)}
			if tc.running {
				observation.StartedAt = now.Add(-time.Hour).Format(time.RFC3339Nano)
			}
			s, _ := NewDockerStatus(id, "1.26.71.1", 19132)
			s.read = func() (ContainerSample, error) { return observation, nil }
			pings := 0
			s.join = func(context.Context) (joinStatus, error) {
				pings++
				if tc.changed {
					observation.StartedAt = now.Add(-time.Minute).Format(time.RFC3339Nano)
				}
				count, max := uint64(0), uint64(5)
				return joinStatus{Version: tc.version, Players: &count, Max: &max}, nil
			}
			out, ok := s.sample(context.Background())
			if ok != (tc.result != "") || out.Status != tc.result || out.RTT != nil || out.CPU != nil || out.RSS != nil {
				t.Fatalf("%+v %v", out, ok)
			}
			if !tc.running && pings != 0 {
				t.Fatal("offline process probed")
			}
			if ok {
				body, _ := json.Marshal(out)
				var parsed contracts.PilotStatus
				if e := contracts.Decode(body, &parsed); e != nil {
					t.Fatal(e)
				}
			}
		})
	}
}
func TestFixedNetherNetProbe(t *testing.T) {
	for _, tc := range []struct {
		code    int
		body    string
		success bool
	}{
		{200, `{"name":"Private","version":"1.26.71","level":"Private World","protocol":1000,"players":0,"maxPlayers":10,"gameType":0,"unrelated":"ignored"}`, true},
		{200, `{"version":"1.26.71","players":0,"maxPlayers":10}`, false},
		{200, `{}`, false},
		{302, "", false},
		{200, strings.Repeat("x", 9000), false},
	} {
		h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "GET" || r.URL.RequestURI() != "/v1/join" || r.Header.Get("Authorization") != "" {
				t.Error("unexpected request")
			}
			if tc.code == 302 {
				w.Header().Set("Location", "/not-authorized")
			}
			w.WriteHeader(tc.code)
			w.Write([]byte(tc.body))
		}))
		_, p, _ := net.SplitHostPort(h.Listener.Addr().String())
		n, _ := strconv.ParseUint(p, 10, 16)
		s, _ := NewDockerStatus(strings.Repeat("a", 64), "1.26.71.1", uint16(n))
		_, e := s.join(context.Background())
		h.Close()
		if (e == nil) != tc.success {
			t.Fatalf("HTTP %d expected valid %v: %v", tc.code, tc.success, e)
		}
	}
}
func TestObserverReadRejectsBadPermissionsAndLinks(t *testing.T) {
	d := t.TempDir()
	p := filepath.Join(d, ObserverFile)
	if e := os.WriteFile(p, []byte(`{"container_id":"none","running":false,"started_at":"","observed_at":"none","private_tcp_port":19132}`), 0600); e != nil {
		t.Fatal(e)
	}
	uid := uint32(os.Getuid())
	if _, e := readContainerAt(d, uid); e != nil {
		t.Fatal(e)
	}
	if e := os.Chmod(p, 0666); e != nil {
		t.Fatal(e)
	}
	if _, e := readContainerAt(d, uid); e == nil {
		t.Fatal("writer permissions accepted")
	}
	target := filepath.Join(d, "target")
	if e := os.Rename(p, target); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(target, p); e != nil {
		t.Fatal(e)
	}
	if _, e := readContainerAt(d, uid); e == nil {
		t.Fatal("symlink accepted")
	}
}
