package pluginadvisor

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
)

const (
	origin      = "https://api.modrinth.com/v2"
	maxConfig   = 128 << 10
	maxResponse = 4 << 20
	maxEntries  = 128
)

var (
	digest256        = regexp.MustCompile("^[0-9a-f]{64}$")
	digest512        = regexp.MustCompile("^[0-9a-f]{128}$")
	providerID       = regexp.MustCompile("^[A-Za-z0-9]{8}$")
	minecraftVersion = regexp.MustCompile("^[0-9]{1,4}(\\.[0-9]{1,4}){1,3}$")
)

type Binding struct {
	SHA256           string `json:"sha256"`
	Platform         string `json:"platform"`
	Minecraft        string `json:"minecraft"`
	Pinned           bool   `json:"pinned"`
	Project          string `json:"project_id"`
	InstalledVersion string `json:"installed_version_id"`
	InstalledSHA512  string `json:"installed_sha512"`
	Channel          string `json:"channel"`
}

type configuration struct {
	Enabled  bool      `json:"enabled"`
	Bindings []Binding `json:"bindings"`
}

type Dependency struct {
	ProjectID string `json:"project_id"`
	VersionID string `json:"version_id"`
	Type      string `json:"type"`
}
type Release struct {
	ID           string       `json:"id"`
	Version      string       `json:"version"`
	Date         string       `json:"date"`
	Channel      string       `json:"channel"`
	Notes        string       `json:"notes"`
	SHA512       string       `json:"sha512"`
	Filename     string       `json:"filename"`
	Dependencies []Dependency `json:"dependencies"`
}
type Result struct {
	Status    string   `json:"status"`
	Reason    string   `json:"reason"`
	CheckedAt string   `json:"checked_at"`
	Provider  string   `json:"provider"`
	ProjectID string   `json:"project_id"`
	Release   *Release `json:"release"`
}

type key struct{ hash, platform, mc string }
type cached struct {
	result  Result
	expires time.Time
}

type Advisor struct {
	enabled  bool
	invalid  bool
	bindings map[key]Binding
	client   *http.Client
	mu       sync.Mutex
	cache    map[key]cached
	next     time.Time
	busy     bool
	now      func() time.Time
}

func supports(p string) bool {
	return slices.Contains([]string{"paper", "velocity", "fabric", "neoforge"}, p)
}
func channel(s string) bool {
	return slices.Contains([]string{"release", "beta", "alpha"}, s)
}
func status(s, reason string) Result { return Result{Status: s, Reason: reason} }

// New loads a bounded local operator policy once. An unset path or absent file
// disables all provider access. Never supply a path derived from the web.
func New(configPath string) *Advisor {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	a := &Advisor{bindings: make(map[key]Binding), cache: make(map[key]cached), now: time.Now,
		client: &http.Client{Transport: transport, Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if configPath == "" {
		return a
	}
	if !filepath.IsAbs(configPath) {
		a.invalid = true
		return a
	}
	info, err := os.Lstat(configPath)
	if errors.Is(err, os.ErrNotExist) {
		return a
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxConfig || (runtime.GOOS != "windows" && info.Mode().Perm() != 0600) {
		a.invalid = true
		return a
	}
	f, err := os.Open(configPath)
	if err != nil {
		a.invalid = true
		return a
	}
	defer f.Close()
	actual, err := f.Stat()
	if err != nil || !os.SameFile(info, actual) || !actual.Mode().IsRegular() || (runtime.GOOS != "windows" && actual.Mode().Perm() != 0600) {
		a.invalid = true
		return a
	}
	data, err := io.ReadAll(io.LimitReader(f, maxConfig+1))
	if err != nil || len(data) > maxConfig {
		a.invalid = true
		return a
	}
	var c configuration
	if !uniqueKeys(data) || !decode(data, &c, true) || len(c.Bindings) > maxEntries {
		a.invalid = true
		return a
	}
	a.enabled = c.Enabled
	// Every entry must be explicit and internally consistent. Duplicate mapping
	// keys fail closed; don't let file order silently replace an operator pin.
	for _, b := range c.Bindings {
		k := key{b.SHA256, b.Platform, b.Minecraft}
		_, dupe := a.bindings[k]
		if dupe || !digest256.MatchString(b.SHA256) || !supports(b.Platform) || !minecraftVersion.MatchString(b.Minecraft) ||
			(!b.Pinned && (!providerID.MatchString(b.Project) || !providerID.MatchString(b.InstalledVersion) || !digest512.MatchString(b.InstalledSHA512) || !channel(b.Channel))) ||
			(b.Pinned && (b.Project != "" || b.InstalledVersion != "" || b.InstalledSHA512 != "" || b.Channel != "")) {
			a.invalid = true
			return a
		}
		a.bindings[k] = b
	}
	return a
}

// Reject duplicate JSON object fields rather than silently letting later values
// override an explicit pin or binding. Bounded nesting also rejects pathological
// operator files. The normal decoder still validates known field names/types.
func uniqueKeys(data []byte) bool {
	d := json.NewDecoder(strings.NewReader(string(data)))
	var walk func(int) bool
	walk = func(depth int) bool {
		if depth > 16 {
			return false
		}
		tok, e := d.Token()
		if e != nil {
			return false
		}
		switch tok {
		case json.Delim('{'):
			seen := map[string]bool{}
			for d.More() {
				k, e := d.Token()
				name, ok := k.(string)
				if e != nil || !ok {
					return false
				}
				name = strings.ToLower(name)
				if seen[name] {
					return false
				}
				seen[name] = true
				if !walk(depth + 1) {
					return false
				}
			}
			end, e := d.Token()
			return e == nil && end == json.Delim('}')
		case json.Delim('['):
			for d.More() {
				if !walk(depth + 1) {
					return false
				}
			}
			end, e := d.Token()
			return e == nil && end == json.Delim(']')
		default:
			return true
		}
	}
	if !walk(0) {
		return false
	}
	_, e := d.Token()
	return e == io.EOF
}

func decode(data []byte, v any, strict bool) bool {
	dec := json.NewDecoder(strings.NewReader(string(data)))
	if strict {
		dec.DisallowUnknownFields()
	}
	if dec.Decode(v) != nil {
		return false
	}
	var extra any
	return dec.Decode(&extra) == io.EOF
}

// Policy reports local eligibility only; it never contacts a provider.
func (a *Advisor) Policy(sha256, platform, minecraft string) Result {
	if a == nil {
		return status("disabled", "No provider policy configured.")
	}
	if a.invalid {
		return status("unavailable", "Local provider policy is invalid.")
	}
	if !supports(platform) || !minecraftVersion.MatchString(minecraft) {
		return status("unsupported", "Exact Minecraft version and supported platform are required.")
	}
	if !digest256.MatchString(sha256) {
		return status("unknown", "Verified local SHA-256 unavailable.")
	}
	b, found := a.bindings[key{sha256, platform, minecraft}]
	if found && b.Pinned {
		return status("pinned", "Operator-pinned artifact; no provider requests.")
	}
	if !a.enabled {
		return status("disabled", "Provider checking is disabled.")
	}
	if !found {
		return status("unmapped", "No reviewed mapping for this exact artifact, platform and Minecraft version.")
	}
	r := status("ready", "Reviewed local mapping; check explicitly for provider release evidence.")
	r.Provider = "modrinth"
	r.ProjectID = b.Project
	return r
}

type providerFile struct {
	URL      string `json:"url"`
	Filename string `json:"filename"`
	Primary  bool   `json:"primary"`
	Hashes   struct {
		SHA512 string `json:"sha512"`
	} `json:"hashes"`
}
type versionRecord struct {
	ID           string         `json:"id"`
	Project      string         `json:"project_id"`
	Version      string         `json:"version_number"`
	Published    time.Time      `json:"date_published"`
	Channel      string         `json:"version_type"`
	Status       string         `json:"status"`
	GameVersions []string       `json:"game_versions"`
	Loaders      []string       `json:"loaders"`
	Notes        string         `json:"changelog"`
	Files        []providerFile `json:"files"`
	Deps         []struct {
		Project string `json:"project_id"`
		Version string `json:"version_id"`
		Type    string `json:"dependency_type"`
	} `json:"dependencies"`
}

func compatible(v versionRecord, b Binding) bool {
	return slices.Contains(v.GameVersions, b.Minecraft) && slices.Contains(v.Loaders, b.Platform) && v.Status == "listed"
}

// Never follow returned artifact URLs. Validate the official CDN location as
// part of an artifact metadata consistency check; the browser receives no URL.
func validFile(f providerFile, v versionRecord) bool {
	u, err := url.Parse(f.URL)
	if err != nil || u.Scheme != "https" || u.Host != "cdn.modrinth.com" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return false
	}
	if f.Filename == "" || len(f.Filename) > 255 || strings.ContainsAny(f.Filename, "/\\:") || !strings.HasSuffix(f.Filename, ".jar") || clean(f.Filename, 255) != f.Filename {
		return false
	}
	return u.Path == "/data/"+v.Project+"/versions/"+v.ID+"/"+f.Filename && digest512.MatchString(f.Hashes.SHA512)
}
func chosenFile(v versionRecord) (providerFile, bool) {
	var selected providerFile
	count := 0
	for _, f := range v.Files {
		if f.Primary {
			selected = f
			count++
		}
	}
	if count == 0 && len(v.Files) == 1 {
		selected = v.Files[0]
		count = 1
	}
	return selected, count == 1 && validFile(selected, v)
}

func clean(s string, n int) string {
	var b strings.Builder
	for _, r := range s {
		if unicode.IsControl(r) && r != '\n' && r != '\t' || unicode.Is(unicode.Cf, r) {
			continue
		}
		if b.Len()+len(string(r)) > n {
			break
		}
		b.WriteRune(r)
	}
	return b.String()
}

// Check uses only reviewed project IDs and explicit platform/version filters.
// A recent result is cached; failed requests never serve old candidate details.
func (a *Advisor) Check(ctx context.Context, sha256, platform, minecraft string) Result {
	r := a.Policy(sha256, platform, minecraft)
	if r.Status != "ready" {
		return r
	}
	k := key{sha256, platform, minecraft}
	now := a.now()
	a.mu.Lock()
	if c, ok := a.cache[k]; ok && now.Before(c.expires) {
		a.mu.Unlock()
		return c.result
	}
	if a.busy || now.Before(a.next) {
		a.mu.Unlock()
		r.Status = "unavailable"
		r.Reason = "Provider check limited; retry in a few seconds."
		return r
	}
	a.busy = true
	a.next = now.Add(3 * time.Second)
	a.mu.Unlock()
	result := a.fetch(ctx, a.bindings[k], r)
	a.mu.Lock()
	defer a.mu.Unlock()
	a.busy = false
	expiry := 15 * time.Minute
	if result.Status == "unavailable" || result.Status == "unknown" {
		expiry = time.Minute
	}
	a.cache[k] = cached{result, a.now().Add(expiry)}
	return result
}

func (a *Advisor) fetch(ctx context.Context, b Binding, r Result) Result {
	r.CheckedAt = a.now().UTC().Format(time.RFC3339Nano)
	r.Status = "unavailable"
	r.Reason = "Provider could not return verified metadata."
	loaders, _ := json.Marshal([]string{b.Platform})
	versions, _ := json.Marshal([]string{b.Minecraft})
	q := url.Values{"loaders": {string(loaders)}, "game_versions": {string(versions)}, "include_changelog": {"true"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, origin+"/project/"+b.Project+"/version?"+q.Encode(), nil)
	if err != nil {
		return r
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "TonimPanel/10.2 (https://github.com/ZpkDxGames/TonimPanel)")
	resp, err := a.client.Do(req)
	if err != nil {
		return r
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return r
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponse+1))
	if err != nil || len(raw) > maxResponse {
		return r
	}
	var records []versionRecord
	if !decode(raw, &records, false) || records == nil || len(records) > 2048 {
		return r
	}
	r.Status = "unknown"
	r.Reason = "Installed provider release could not be verified for this exact platform and game version."
	var installed *versionRecord
	seen := make(map[string]bool, len(records))
	for i := range records {
		v := &records[i]
		if !providerID.MatchString(v.ID) || v.Project != b.Project || v.Published.IsZero() || v.Published.After(a.now().Add(time.Minute)) || seen[v.ID] {
			r.Reason = "Provider response contains inconsistent release metadata."
			return r
		}
		seen[v.ID] = true
		if v.ID == b.InstalledVersion && compatible(*v, b) {
			for _, f := range v.Files {
				if validFile(f, *v) && f.Hashes.SHA512 == b.InstalledSHA512 {
					installed = v
					break
				}
			}
		}
	}
	if installed == nil {
		return r
	}
	// Select by verified publication chronology within the explicitly selected
	// release channel. A same-day or equal-time ambiguity is not guessed.
	var latest *versionRecord
	for i := range records {
		v := &records[i]
		if !compatible(*v, b) || v.Channel != b.Channel {
			continue
		}
		if v.ID != installed.ID && v.Published.Equal(installed.Published) {
			r.Reason = "Publication order is ambiguous."
			return r
		}
		if !v.Published.After(installed.Published) {
			continue
		}
		if latest != nil && v.Published.Equal(latest.Published) {
			r.Reason = "Publication order is ambiguous."
			return r
		}
		if latest == nil || v.Published.After(latest.Published) {
			latest = v
		}
	}
	if latest == nil {
		r.Status = "current"
		r.Reason = "No newer listed release in the selected channel with exact compatibility tags."
		return r
	}
	f, ok := chosenFile(*latest)
	if !ok || latest.Version == "" || len(latest.Version) > 128 || clean(latest.Version, 128) != latest.Version || !channel(latest.Channel) || len(latest.Deps) > 128 {
		r.Reason = "Newer release metadata is ambiguous or has no verified primary JAR."
		return r
	}
	deps := make([]Dependency, 0, len(latest.Deps))
	for _, d := range latest.Deps {
		if (d.Project != "" && !providerID.MatchString(d.Project)) || (d.Version != "" && !providerID.MatchString(d.Version)) || !slices.Contains([]string{"required", "optional", "incompatible", "embedded"}, d.Type) {
			r.Reason = "Release dependency metadata is inconsistent."
			return r
		}
		deps = append(deps, Dependency{d.Project, d.Version, d.Type})
	}
	notes := clean(latest.Notes, 8192)
	if len(notes) >= 8188 {
		notes += " [truncated]"
	}
	r.Status = "candidate"
	r.Reason = "A newer publication has exact declared compatibility tags; dependencies and runtime still require isolated testing."
	r.Release = &Release{latest.ID, latest.Version, latest.Published.UTC().Format(time.RFC3339Nano), latest.Channel, notes, f.Hashes.SHA512, f.Filename, deps}
	return r
}
