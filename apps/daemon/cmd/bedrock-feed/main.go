// bedrock-feed publishes one exact private Docker-backed NetherNet service.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"tonimpanel/daemon/internal/bedrockobserver"
	"tonimpanel/daemon/internal/pilot"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		fmt.Fprintln(os.Stderr, "Bedrock feed unavailable; check its private configuration")
		os.Exit(1)
	}
}
func run(ctx context.Context) error {
	if len(os.Args) != 2 {
		return fmt.Errorf("mode")
	}
	id := os.Getenv("PANEL_BEDROCK_CONTAINER_ID")
	if !pilot.ContainerID.MatchString(id) {
		return fmt.Errorf("container identity")
	}
	if os.Args[1] == "observe-docker-runtime" {
		if os.Geteuid() != 0 {
			return fmt.Errorf("observer ownership")
		}
		src, e := bedrockobserver.FromEnv()
		if e != nil {
			return e
		}
		if os.Getenv("PANEL_BEDROCK_ENABLE_LIST") == "1" {
			uid, e := strconv.ParseUint(os.Getenv("PANEL_BEDROCK_READER_UID"), 10, 32)
			if e != nil {
				return e
			}
			listener, e := pilot.ListenList(uint32(uid), src.ListAvailable, src.List)
			if e != nil {
				return e
			}
			defer listener.Close()
		}
		reported := false
		src.Run(ctx, func(unavailable bool) {
			if unavailable && !reported {
				fmt.Fprintln(os.Stderr, "Bedrock runtime sample unavailable")
			}
			reported = unavailable
		})
		return nil
	}
	if os.Args[1] == "ingest-runtime" {
		return pilot.IngestRuntime(os.Stdin, id, os.Getenv("PANEL_BEDROCK_VERSION"))
	}
	if os.Args[1] == "publish-runtime" {
		src, e := pilot.NewRuntimeSource(id, os.Getenv("PANEL_BEDROCK_VERSION"))
		if e != nil {
			return e
		}
		_, listener, e := pilot.Configure("publish:"+os.Getenv("PANEL_BEDROCK_READER_UID"), src)
		if e != nil {
			return e
		}
		defer listener.Close()
		inspector, e := src.PublishInspector("publish:" + os.Getenv("PANEL_BEDROCK_READER_UID"))
		if e != nil {
			return e
		}
		defer inspector.Close()
		src.Run(ctx)
		return nil
	}
	port, e := strconv.ParseUint(os.Getenv("PANEL_BEDROCK_NETHERNET_PORT"), 10, 16)
	if e != nil || port < 1024 {
		return fmt.Errorf("private port")
	}
	switch os.Args[1] {
	case "snapshot":
		bin := os.Getenv("PANEL_BEDROCK_DOCKER_BIN")
		sock := os.Getenv("PANEL_BEDROCK_DOCKER_SOCKET")
		if !trustedLocal(bin, false) || !trustedLocal(sock, true) {
			return fmt.Errorf("private Docker paths")
		}
		ctx, stop := context.WithTimeout(ctx, 2*time.Second)
		defer stop()
		// Full immutable ID only, fixed local Docker socket, inspect-only,
		// static projection. Never pass through a command or environment from HTTP.
		cmd := exec.CommandContext(ctx, bin, "--host", "unix://"+sock, "container", "inspect", "--format", `{"id":{{json .Id}},"running":{{json .State.Running}},"started_at":{{json .State.StartedAt}},"state":{{json .State.Status}},"tcp":{{json (index .NetworkSettings.Ports "19132/tcp")}}}`, id)
		cmd.Env = []string{"PATH=/usr/bin:/bin", "LANG=C"}
		raw, e := cmd.Output()
		if e != nil || len(raw) > 2048 {
			return fmt.Errorf("snapshot")
		}
		var row struct {
			ID        string `json:"id"`
			Running   *bool  `json:"running"`
			StartedAt string `json:"started_at"`
			State     string `json:"state"`
			TCP       []struct {
				HostIP   string
				HostPort string
			} `json:"tcp"`
		}
		if json.Unmarshal(raw, &row) != nil || row.ID != id || row.Running == nil {
			return fmt.Errorf("snapshot")
		}
		if *row.Running {
			if row.State != "running" || len(row.TCP) != 1 || row.TCP[0].HostIP != "127.0.0.1" || row.TCP[0].HostPort != strconv.FormatUint(port, 10) {
				return fmt.Errorf("private Docker bridge mapping")
			}
		}
		if !*row.Running {
			row.StartedAt = ""
		}
		return pilot.WriteContainerSample(pilot.ContainerSample{ID: row.ID, Port: uint16(port), Running: row.Running, StartedAt: row.StartedAt, ObservedAt: time.Now().UTC().Format(time.RFC3339Nano)})
	case "publish":
		src, e := pilot.NewDockerStatus(id, os.Getenv("PANEL_BEDROCK_VERSION"), uint16(port))
		if e != nil {
			return e
		}
		uid, e := strconv.ParseUint(os.Getenv("PANEL_BEDROCK_OBSERVER_UID"), 10, 32)
		if e != nil || uid == uint64(os.Geteuid()) {
			return fmt.Errorf("observer identity")
		}
		src.SetObserverUID(uint32(uid))
		_, listener, e := pilot.Configure("publish:"+os.Getenv("PANEL_BEDROCK_READER_UID"), src)
		if e != nil {
			return e
		}
		defer listener.Close()
		src.Run(ctx)
		return nil
	default:
		return fmt.Errorf("mode")
	}
}

// Accept only protected, operator-configured local paths. A root process
// cannot execute a non-root-owned launcher. A rootless observer may use
// its own CLI and socket, but no other user's mutable files.
func trustedLocal(path string, socket bool) bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || path == "/" || strings.ContainsAny(path, "\r\n?#%") {
		return false
	}
	uid := uint32(os.Geteuid())
	for cur := path; ; cur = filepath.Dir(cur) {
		i, e := os.Lstat(cur)
		if e != nil || i.Mode()&(os.ModeSymlink|os.ModeSetuid|os.ModeSetgid) != 0 {
			return false
		}
		id, ok := i.Sys().(*syscall.Stat_t)
		if !ok || (id.Uid != 0 && id.Uid != uid) {
			return false
		}
		if cur == path && socket {
			if id.Uid != uid || i.Mode()&os.ModeSocket == 0 || i.Mode().Perm()&0007 != 0 {
				return false
			}
		} else if i.Mode().Perm()&0022 != 0 || (cur == path && (!i.Mode().IsRegular() || i.Mode().Perm()&0100 == 0 || id.Nlink != 1)) || (cur != path && !i.IsDir()) {
			return false
		}
		if cur == "/" {
			return true
		}
	}
}
