package pilot

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"os"
	"strconv"
	"strings"
	"time"

	"tonimpanel/daemon/internal/contracts"
)

const inspectorFile = "inspector.json"
const inspectorSocket = "/run/tonimpanel-bedrock/inspector.sock"

// InspectorSnapshot is private normalized observer state. No game messages,
// player identifiers, paths, endpoints, or arbitrary text go over IPC.
type InspectorSnapshot struct {
	ID      string                `json:"container_id"`
	Version string                `json:"version"`
	Status  contracts.PilotStatus `json:"status"`
	ReadyAt *string               `json:"ready_at"`
	Memory  *uint64               `json:"memory_bytes"`
	Limit   *uint64               `json:"memory_limit_bytes"`
}
type ConsoleLine struct {
	ID   string  `json:"id"`
	At   *string `json:"at"`
	Text string  `json:"text"`
}
type ConsoleView struct {
	Lines     []ConsoleLine `json:"lines"`
	Available bool          `json:"available"`
}
type TelemetryView struct {
	State             *string  `json:"state"`
	CPU               *float64 `json:"cpu_percent"`
	Memory            *uint64  `json:"memory_bytes"`
	Limit             *uint64  `json:"memory_limit_bytes"`
	Online            *uint64  `json:"players_online"`
	Max               *uint64  `json:"players_max"`
	SampledAt         *string  `json:"sampled_at"`
	CommandsAvailable bool     `json:"commands_available"`
}
type InspectorView struct {
	Console   ConsoleView   `json:"console"`
	Telemetry TelemetryView `json:"telemetry"`
}
type InspectorReader func(context.Context) (InspectorView, error)

func EmptyInspector() InspectorView {
	return InspectorView{Console: ConsoleView{Lines: []ConsoleLine{}}}
}

func inspection(sample RuntimeSnapshot, id, version string, memory, limit *uint64, now time.Time) (InspectorSnapshot, bool) {
	status, ok := runtimeStatus(sample, id, version, now)
	if !ok {
		return InspectorSnapshot{}, false
	}
	row := InspectorSnapshot{ID: id, Version: version, Status: status}
	if status.Status == "online" && sample.Console != nil {
		row.ReadyAt = &sample.Console.ReadyAt
	}
	if status.Status == "online" || status.Status == "degraded" {
		row.Memory, row.Limit = memory, limit
	}
	return row, true
}

// IngestInspector runs on the trusted root observer only, paired with the
// same-generation runtime ingest. The legacy status socket stays unchanged.
func IngestInspector(sample RuntimeSnapshot, id, version string, memory, limit *uint64) error {
	if os.Geteuid() != 0 || !ContainerID.MatchString(id) || !contracts.BedrockVersion.MatchString(version) {
		return unavailable
	}
	row, ok := inspection(sample, id, version, memory, limit, time.Now())
	if !ok || !row.valid(id, version, time.Now()) {
		return unavailable
	}
	return writeObserverFile(inspectorFile, row)
}
func (s InspectorSnapshot) valid(id, version string, now time.Time) bool {
	seen, ok := formatTime(s.Status.ObservedAt)
	if !ok || seen.After(now) || now.Sub(seen) >= observerTTL || s.ID != id || s.Version != version ||
		s.Status.ID != contracts.PilotID || s.Status.Version != version || s.Status.RTT != nil || s.Status.RSS != nil {
		return false
	}
	b, e := json.Marshal(s.Status)
	var validated contracts.PilotStatus
	if e != nil || contracts.Decode(b, &validated) != nil {
		return false
	}
	if s.ReadyAt != nil {
		at, ok := formatTime(*s.ReadyAt)
		if !ok || at.After(seen) || s.Status.Status != "online" {
			return false
		}
	}
	if (s.Memory != nil || s.Limit != nil) && s.Status.Status != "online" && s.Status.Status != "degraded" {
		return false
	}
	return safeBytes(s.Memory) && safeBytes(s.Limit)
}
func safeBytes(value *uint64) bool { return value == nil || *value <= 9007199254740991 }
func (s InspectorSnapshot) project() InspectorView {
	view := EmptyInspector()
	view.Telemetry = TelemetryView{State: &s.Status.Status, CPU: s.Status.CPU, Memory: s.Memory, Limit: s.Limit,
		Online: s.Status.Players.Online, Max: s.Status.Players.Max, SampledAt: &s.Status.ObservedAt}
	view.Console.Available = true
	if s.ReadyAt != nil {
		view.Console.Lines = append(view.Console.Lines, ConsoleLine{ID: "ready:" + *s.ReadyAt, At: s.ReadyAt, Text: "Bedrock startup and signaling sign-in verified."})
	}
	if counts := view.Telemetry.Online; counts != nil && view.Telemetry.Max != nil {
		at := s.Status.ObservedAt
		view.Console.Lines = append(view.Console.Lines, ConsoleLine{ID: "players:" + at, At: &at, Text: fmt.Sprintf("Players online: %d/%d", *counts, *view.Telemetry.Max)})
	}
	return view
}
func (s *RuntimeSource) inspect() (InspectorView, bool) {
	f, e := openObserverFile(ObserverDirectory, inspectorFile, 0)
	if e != nil {
		return EmptyInspector(), false
	}
	defer f.Close()
	b, e := io.ReadAll(io.LimitReader(f, 2049))
	var row InspectorSnapshot
	if e != nil || len(b) > 2048 || decodeInspection(b, &row) != nil || !row.valid(s.id, s.version, time.Now()) {
		return EmptyInspector(), false
	}
	return row.project(), true
}
func decodeInspection(b []byte, out any) error {
	if !uniqueJSON(b) {
		return unavailable
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if d.Decode(out) != nil || d.Decode(new(any)) != io.EOF {
		return unavailable
	}
	return nil
}
func InspectorObserve(setting string) InspectorReader {
	uid, ok := inspectorUID(setting, "observe")
	if !ok {
		return nil
	}
	return func(ctx context.Context) (InspectorView, error) {
		end := time.Now().Add(deadline)
		conn, e := (&net.Dialer{Deadline: end}).DialContext(ctx, "unix", inspectorSocket)
		if e != nil {
			return EmptyInspector(), unavailable
		}
		defer conn.Close()
		c, ok := conn.(*net.UnixConn)
		if !ok || !peer(c, uid) || c.SetReadDeadline(end) != nil {
			return EmptyInspector(), unavailable
		}
		b, e := io.ReadAll(io.LimitReader(c, 2049))
		var v InspectorView
		if e != nil || len(b) > 2048 || decodeInspection(b, &v) != nil || !v.valid(time.Now()) {
			return EmptyInspector(), unavailable
		}
		return v, nil
	}
}
func (v InspectorView) valid(now time.Time) bool {
	t := v.Telemetry
	if !v.Console.Available || len(v.Console.Lines) > 2 || t.CommandsAvailable || t.State == nil || t.SampledAt == nil || !safeBytes(t.Memory) || !safeBytes(t.Limit) ||
		(t.CPU != nil && (math.IsNaN(*t.CPU) || math.IsInf(*t.CPU, 0) || *t.CPU < 0 || *t.CPU > 1e6)) || (t.Online == nil) != (t.Max == nil) {
		return false
	}
	seen, ok := formatTime(*t.SampledAt)
	if !ok || seen.After(now) || now.Sub(seen) >= observerTTL {
		return false
	}
	switch *t.State {
	case "online", "degraded", "starting", "offline", "stopping", "crashed":
	default:
		return false
	}
	active := *t.State == "online" || *t.State == "degraded"
	if !active && (t.CPU != nil || t.Memory != nil || t.Limit != nil) {
		return false
	}
	if t.Online != nil && (*t.State != "online" || *t.Max == 0 || *t.Max > 65535 || *t.Online > *t.Max) {
		return false
	}
	seenLines := map[string]bool{}
	for _, line := range v.Console.Lines {
		if line.At == nil || *t.State != "online" || seenLines[line.ID] {
			return false
		}
		at, ok := formatTime(*line.At)
		if !ok || at.After(seen) {
			return false
		}
		if line.ID == "ready:"+*line.At && line.Text == "Bedrock startup and signaling sign-in verified." {
			seenLines[line.ID] = true
			continue
		}
		if t.Online != nil && t.Max != nil && line.ID == "players:"+*line.At && line.Text == fmt.Sprintf("Players online: %d/%d", *t.Online, *t.Max) {
			seenLines[line.ID] = true
			continue
		}
		return false
	}
	return true
}
func inspectorUID(setting, expected string) (uint32, bool) {
	role, id, ok := strings.Cut(setting, ":")
	uid, e := strconv.ParseUint(id, 10, 32)
	return uint32(uid), ok && role == expected && e == nil && uid != 0 && uid != uint64(os.Geteuid()) && os.Geteuid() != 0 && strconv.FormatUint(uid, 10) == id
}
func (s *RuntimeSource) PublishInspector(setting string) (io.Closer, error) {
	uid, ok := inspectorUID(setting, "publish")
	if !ok {
		return nil, unavailable
	}
	l, e := net.ListenUnix("unix", &net.UnixAddr{Name: inspectorSocket, Net: "unix"})
	if e != nil {
		return nil, e
	}
	if e = os.Chmod(inspectorSocket, 0660); e != nil {
		l.Close()
		return nil, e
	}
	go func() {
		for {
			c, e := l.AcceptUnix()
			if e != nil {
				return
			}
			if peer(c, uid) && c.SetWriteDeadline(time.Now().Add(deadline)) == nil {
				if v, ok := s.inspect(); ok {
					_ = json.NewEncoder(c).Encode(v)
				}
			}
			c.Close()
		}
	}()
	return l, nil
}
