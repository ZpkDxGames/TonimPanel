package telemetry

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

var taskUnits = []string{"mcpanel.service", "caddy.service", "tonim-bedrock-private.service", "tonim-bedrock-ingress-v1.service", "docker.service"}

type taskServiceMeta struct {
	id, state, cgroup     string
	mainPID               *uint64
	restarts, activeSince *uint64
}

// Only known fixed units. No caller strings, shell, journal, or mutation.
type taskServiceSource func(context.Context) (map[string]taskServiceMeta, error)
type cappedTaskWriter struct {
	buf      bytes.Buffer
	max      int
	overflow bool
}

func (w *cappedTaskWriter) Write(b []byte) (int, error) {
	if w.buf.Len()+len(b) > w.max {
		w.overflow = true
		return 0, errors.New("metadata exceeds limit")
	}
	return w.buf.Write(b)
}
func systemdTaskServices(ctx context.Context) (map[string]taskServiceMeta, error) {
	ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	args := []string{"show", "--no-pager", "--property=Id,LoadState,ActiveState,ControlGroup,MainPID,NRestarts,ActiveEnterTimestampMonotonic"}
	args = append(args, taskUnits...)
	command := exec.CommandContext(ctx, "/usr/bin/systemctl", args...)
	command.WaitDelay = 50 * time.Millisecond
	out := &cappedTaskWriter{max: 16384}
	command.Stdout = out
	if e := command.Run(); e != nil {
		// systemctl can report absent optional units with a nonzero status.
		// Only valid loaded unit metadata is accepted; timeout invalidates all.
		if ctx.Err() != nil || out.buf.Len() == 0 {
			return nil, errors.New("systemd metadata unavailable")
		}
	}
	if out.overflow {
		return nil, errors.New("systemd metadata exceeds limit")
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return parseTaskServices(out.buf.String()), nil
}
func parseTaskServices(raw string) map[string]taskServiceMeta {
	out := map[string]taskServiceMeta{}
	for _, block := range strings.Split(strings.TrimSpace(raw), "\n\n") {
		values := map[string]string{}
		for _, l := range strings.Split(block, "\n") {
			k, v, ok := strings.Cut(l, "=")
			if ok {
				values[k] = v
			}
		}
		id := values["Id"]
		known := false
		for _, unit := range taskUnits {
			if unit == id {
				known = true
				break
			}
		}
		if !known || values["LoadState"] != "loaded" {
			continue
		}
		state := values["ActiveState"]
		switch state {
		case "active", "inactive", "activating", "deactivating", "failed", "reloading", "maintenance":
		default:
			state = "unknown"
		}
		meta := taskServiceMeta{id: id, state: state}
		if cg := values["ControlGroup"]; cg == "/system.slice/"+id {
			meta.cgroup = cg
		}
		num := func(k string) *uint64 {
			v, e := strconv.ParseUint(values[k], 10, 64)
			if e != nil {
				return nil
			}
			return safeTaskNumber(v)
		}
		meta.mainPID = num("MainPID")
		if meta.mainPID != nil && *meta.mainPID == 0 {
			meta.mainPID = nil
		}
		meta.restarts = num("NRestarts")
		meta.activeSince = num("ActiveEnterTimestampMonotonic")
		out[id] = meta
	}
	return out
}
func taskServiceMembership(raw string, services map[string]taskServiceMeta) string {
	for _, line := range strings.Split(raw, "\n") {
		_, path, ok := strings.Cut(line, "0::")
		if !ok || !strings.HasPrefix(line, "0::") {
			continue
		}
		for id, meta := range services {
			if meta.cgroup != "" && (path == meta.cgroup || strings.HasPrefix(path, meta.cgroup+"/")) {
				return id
			}
		}
	}
	return ""
}

func taskServiceLabel(id string) string {
	switch id {
	case "mcpanel.service":
		return "TonimPanel"
	case "caddy.service":
		return "Caddy"
	case "tonim-bedrock-private.service":
		return "Bedrock worker"
	case "tonim-bedrock-ingress-v1.service":
		return "Bedrock ingress"
	case "docker.service":
		return "Docker"
	case "systemd":
		return "systemd"
	}
	return fmt.Sprintf("Service")
}
