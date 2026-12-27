package instances

import (
	"database/sql"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// PluginRuntime is bounded startup-log evidence tied to a single child.
// It is NOT a live plugin-manager query; timestamps describe observations.
type PluginRuntime struct {
	Platform    string              `json:"platform"`
	State       string              `json:"state"`
	Generation  string              `json:"generation"`
	StartedAt   *string             `json:"started_at"`
	CompletedAt *string             `json:"completed_at"`
	SampledAt   string              `json:"sampled_at"`
	Truncated   bool                `json:"truncated"`
	Items       []PluginRuntimeItem `json:"items"`
}

type PluginRuntimeItem struct {
	Name       string `json:"name"`
	Version    string `json:"version"`
	Status     string `json:"status"`
	ObservedAt string `json:"observed_at"`
	Evidence   string `json:"evidence"`
}

// Never interpret chat, a bare substring, a previous launch, or a stack
// trace as a plugin state. Accept only a deliberately narrow set of
// startup logger formats. Unknown is the default.
const identity = "([A-Za-z0-9_.-]{1,80})"
const exactVersion = "([A-Za-z0-9_.+~-]{1,95})"

var paperStart = regexp.MustCompile(`^\[Server thread/INFO\]: \[` + identity + `\] Enabling ` + identity + ` v` + exactVersion + `$`)
var paperDisable = regexp.MustCompile(`^\[Server thread/INFO\]: \[` + identity + `\] Disabling ` + identity + ` v` + exactVersion + `$`)
var paperFail = regexp.MustCompile(`^\[Server thread/ERROR\]: Error occurred while enabling ` + identity + ` v` + exactVersion + ` \(Is it up to date\?\)$`)
var paperDone = regexp.MustCompile(`^\[Server thread/INFO\]: Done \([0-9]+(?:\.[0-9]+)?s\)! For help, type "help"$`)
var velocityLoaded = regexp.MustCompile(`^\[INFO\] Loaded plugin ` + identity + ` ` + exactVersion + ` by [^\r\n]{1,512}$`)
var velocityDone = regexp.MustCompile(`^\[INFO\] Done \([0-9]+(?:\.[0-9]+)?s\)!$`)

// Velocity's default prefix differs from Paper: [HH:mm:ss INFO] rather
// than [HH:mm:ss] [Server thread/INFO]:. Normalize just this form.
var paperPrefix = regexp.MustCompile(`^\[[0-9]{2}:[0-9]{2}:[0-9]{2} (INFO|ERROR)\]:? `)
var velocityPrefix = regexp.MustCompile(`^\[[0-9]{2}:[0-9]{2}:[0-9]{2} INFO\]:? `)

type pluginStartup struct {
	mu         sync.Mutex
	platform   string
	generation string
	started    time.Time
	completed  time.Time
	truncated  bool
	items      map[string]PluginRuntimeItem
}

func newPluginStartup(platform string, started time.Time) *pluginStartup {
	return &pluginStartup{platform: platform, generation: started.UTC().Format(time.RFC3339Nano), started: started, items: map[string]PluginRuntimeItem{}}
}
func stampPlugin(t time.Time) *string {
	if t.IsZero() {
		return nil
	}
	value := t.UTC().Format(time.RFC3339Nano)
	return &value
}
func (p *pluginStartup) observe(stream, line string, now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.completed.IsZero() || (p.platform != "paper" && p.platform != "velocity") {
		return
	}
	if strings.HasSuffix(line, " [truncated]") {
		p.truncated = true
		return
	}
	if stream != "stdout" {
		return
	}
	line = prefix.ReplaceAllString(line, "")
	if p.platform == "paper" {
		line = paperPrefix.ReplaceAllString(line, "[Server thread/${1}]: ")
	}
	if p.platform == "velocity" {
		line = velocityPrefix.ReplaceAllString(line, "[INFO] ")
	}
	var name, version, status, evidence string
	if p.platform == "paper" {
		if paperDone.MatchString(line) {
			p.completed = now
			return
		}
		if m := paperFail.FindStringSubmatch(line); m != nil {
			name, version, status, evidence = m[1], m[2], "failed", "paper-enable-failed"
		} else if m := paperStart.FindStringSubmatch(line); m != nil && m[1] == m[2] {
			name, version, status, evidence = m[2], m[3], "unknown", "paper-enable-observed"
		} else if m := paperDisable.FindStringSubmatch(line); m != nil && m[1] == m[2] {
			name, version, status, evidence = m[2], m[3], "unknown", "paper-disable-observed"
		}
	} else {
		if velocityDone.MatchString(line) {
			p.completed = now
			return
		}
		if m := velocityLoaded.FindStringSubmatch(line); m != nil {
			name, version, status, evidence = m[1], m[2], "unknown", "velocity-loaded"
		}
	}
	if name == "" || strings.Contains(strings.ToLower(name+" "+version), "mcp6_") {
		return
	}
	key := name + "\x00" + version
	if old, ok := p.items[key]; ok && old.Status == "failed" {
		return
	}
	if _, ok := p.items[key]; !ok && len(p.items) >= 512 {
		p.truncated = true
		return
	}
	p.items[key] = PluginRuntimeItem{Name: name, Version: version, Status: status, ObservedAt: now.UTC().Format(time.RFC3339Nano), Evidence: evidence}
}

func (p *pluginStartup) snapshot(now time.Time) PluginRuntime {
	p.mu.Lock()
	defer p.mu.Unlock()
	state := "starting"
	if p.platform != "paper" && p.platform != "velocity" {
		state = "unknown"
	} else if !p.completed.IsZero() {
		state = "observed"
	}
	out := PluginRuntime{Platform: p.platform, State: state, Generation: p.generation, StartedAt: stampPlugin(p.started), CompletedAt: stampPlugin(p.completed), SampledAt: now.UTC().Format(time.RFC3339Nano), Truncated: p.truncated, Items: make([]PluginRuntimeItem, 0, len(p.items))}
	for _, item := range p.items {
		// Velocity's exact Loaded plugin event records registration during this
		// launch, not continued health or successful execution of plugin code.
		if item.Evidence == "velocity-loaded" && !p.completed.IsZero() && !p.truncated {
			item.Status = "loaded"
		}
		out.Items = append(out.Items, item)
	}
	sort.Slice(out.Items, func(i, j int) bool {
		a, b := out.Items[i], out.Items[j]
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.Version < b.Version
	})
	return out
}

func (m *Manager) PluginRuntime(id string) (PluginRuntime, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return PluginRuntime{}, sql.ErrNoRows
	}
	now := time.Now()
	empty := PluginRuntime{Platform: en.config.Software, State: "unknown", SampledAt: now.UTC().Format(time.RFC3339Nano), Items: []PluginRuntimeItem{}}
	if en.child == nil {
		empty.State = "offline"
		return empty, nil
	}
	if m.closed || en.intentional || en.plugins == nil {
		return empty, nil
	}
	return en.plugins.snapshot(now), nil
}
