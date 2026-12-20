package pilot

import (
	"context"
	"net"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

type staticSource struct{ s c.PilotStatus }

func (f staticSource) PilotStatus() (c.PilotStatus, bool) { return f.s, true }

func TestReadOnlyFeed(t *testing.T) {
	uid := uint32(os.Geteuid())
	if a, b, e := Configure("", nil); a != nil || b != nil || e != nil {
		t.Fatal("default enabled")
	}
	for _, bad := range []string{"observe:0", "observe:00", "observe:" + strconv.Itoa(os.Geteuid()), "publish:1", "observe:-1", "http:42", "observe: 4"} {
		if _, _, e := Configure(bad, nil); e == nil {
			t.Fatal(bad)
		}
	}
	for _, name := range []string{"valid", "peer", "caller", "expired", "future", "wrong-id", "extra", "bad-version"} {
		t.Run(name, func(t *testing.T) {
			path := t.TempDir() + "/f.sock"
			now := time.Now().UTC()
			source := staticSource{c.PilotStatus{ID: c.PilotID, Version: "1.26.60.1", Updates: "disabled", Status: "offline"}}
			caller, worker := uid, uid
			switch name {
			case "caller":
				caller++
			case "peer":
				worker++
			case "expired":
				now = now.Add(-16 * time.Second)
			case "future":
				now = now.Add(time.Minute)
			case "wrong-id":
				source.s.ID = "other"
			case "extra":
				source.s.Version = strings.Repeat("a", limit+1)
			case "bad-version":
				source.s.Version = "invalid"
			}
			source.s.ObservedAt = now.Format(time.RFC3339Nano)
			l, e := listen(path, caller, source)
			if e != nil {
				t.Fatal(e)
			}
			defer l.Close()
			v, e := read(context.Background(), path, worker)
			if name == "valid" {
				if e != nil || v != source.s {
					t.Fatal(v, e)
				}
			} else if e == nil || v != (c.PilotStatus{}) {
				t.Fatal("accepted invalid feed")
			}
		})
	}
}
func TestUnresponsiveFeed(t *testing.T) {
	path := t.TempDir() + "/silent.sock"
	l, e := net.Listen("unix", path)
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	start := time.Now()
	if _, e = read(context.Background(), path, uint32(os.Geteuid())); e == nil || time.Since(start) > 3*time.Second {
		t.Fatal("expected bounded failure")
	}
}
