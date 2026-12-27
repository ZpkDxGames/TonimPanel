// Package recoverycatalog describes explicitly registered cold archives, never
// discovers files or reads archive contents. It grants no restore capability.
package recoverycatalog

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const (
	maxManifest    = 256 << 10
	maxRoots       = 8
	maxEntries     = 200
	maxSafeInteger = 1<<53 - 1
)

var invalid = errors.New("recovery catalogue unavailable")
var identifier = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,62}$")
var digest = regexp.MustCompile("^[a-f0-9]{64}$")

type Catalogue struct {
	Enabled   bool    `json:"enabled"`
	ScannedAt string  `json:"scanned_at"`
	Complete  bool    `json:"complete"`
	Reason    string  `json:"reason"`
	Items     []Entry `json:"items"`
}
type Entry struct {
	ID                 string  `json:"id"`
	Label              string  `json:"label"`
	InstanceID         string  `json:"instance_id"`
	Scope              string  `json:"scope"`
	CreatedAt          string  `json:"created_at"`
	Reason             string  `json:"reason"`
	DeclaredBytes      uint64  `json:"declared_bytes"`
	MeasuredBytes      *uint64 `json:"measured_bytes"`
	DeclaredSHA256     string  `json:"declared_sha256"`
	DeclaredModifiedAt string  `json:"declared_modified_at"`
	ModifiedAt         string  `json:"modified_at"`
	VerifiedAt         string  `json:"verified_at"`
	Verification       string  `json:"verification"`
	Pinned             bool    `json:"pinned"`
	Protected          bool    `json:"protected"`
	Status             string  `json:"status"`
	Detail             string  `json:"detail"`
	RestoreEligibility string  `json:"restore_eligibility"`
}

type rootRecord struct {
	ID   string `json:"id"`
	Path string `json:"path"`
}
type artifactRecord struct {
	ID               string `json:"id"`
	Label            string `json:"label"`
	InstanceID       string `json:"instance_id"`
	Scope            string `json:"scope"`
	Root             string `json:"root"`
	Artifact         string `json:"artifact"`
	CreatedAt        string `json:"created_at"`
	ModifiedAt       string `json:"modified_at"`
	Reason           string `json:"reason"`
	Bytes            uint64 `json:"bytes"`
	SHA256           string `json:"sha256"`
	VerifiedAt       string `json:"verified_at"`
	OperatorAttested bool   `json:"operator_attested"`
	Pinned           bool   `json:"pinned"`
	Protected        bool   `json:"protected"`
}
type manifest struct {
	Version int              `json:"version"`
	Roots   []rootRecord     `json:"roots"`
	Entries []artifactRecord `json:"entries"`
}

func cleanPart(s string) bool {
	if s == "" || s == "." || s == ".." || len(s) > 255 || strings.TrimSpace(s) != s || strings.ContainsAny(s, "\\:%\x00\r\n") || !utf8.ValidString(s) {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return false
		}
	}
	return true
}
func relative(s string) bool {
	if s == "" || len(s) > 1024 || path.IsAbs(s) || path.Clean(s) != s {
		return false
	}
	for _, p := range strings.Split(s, "/") {
		if !cleanPart(p) {
			return false
		}
	}
	return true
}
func absolute(s string) bool {
	return strings.HasPrefix(s, "/") && relative(strings.TrimPrefix(s, "/"))
}
func within(s, root string) bool { return s == root || strings.HasPrefix(s, root+"/") }
func overlap(a, b string) bool   { return within(a, b) || within(b, a) }
func publicText(s string, max int) bool {
	if len(s) < 1 || len(s) > max || !utf8.ValidString(s) || strings.TrimSpace(s) != s || strings.ContainsAny(s, "/\\\x00\r\n") {
		return false
	}
	lower := strings.ToLower(s)
	if strings.Contains(lower, "bearer ") || strings.Contains(lower, "mcp6_") {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return false
		}
	}
	return true
}
func archiveName(s string) bool {
	lower := strings.ToLower(s)
	for _, ext := range []string{".tar.zst", ".tar.gz", ".tar.xz", ".tar", ".tgz", ".zip", ".zst", ".sqlite", ".sqlite3", ".db", ".sql.gz"} {
		if strings.HasSuffix(lower, ext) {
			return true
		}
	}
	return false
}
func timestamp(s string) (time.Time, bool) {
	t, e := time.Parse(time.RFC3339Nano, s)
	return t, e == nil && len(s) <= 40 && t.Year() >= 1970 && t.Year() <= 9999
}

// openat2's beneath/no-links/no-mount flags apply from an already pinned
// directory. Absolute trust roots are deliberately restricted to the root
// filesystem: a filesystem or bind mount is never followed, even explicitly.
func pinned(root *os.File, name string, flags int) (*os.File, error) {
	// openat2 rejects O_PATH with O_NONBLOCK. Metadata-only descriptors never
	// open device/FIFO contents; readable descriptors still cannot block on a pipe.
	if flags&unix.O_PATH == 0 {
		flags |= unix.O_NONBLOCK
	}
	n, e := unix.Openat2(int(root.Fd()), name, &unix.OpenHow{Flags: uint64(flags | unix.O_CLOEXEC), Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS | unix.RESOLVE_NO_XDEV})
	if e != nil {
		return nil, e
	}
	return os.NewFile(uintptr(n), "catalogue descriptor"), nil
}
func stat(f *os.File) (unix.Stat_t, error) {
	var s unix.Stat_t
	e := unix.Fstat(int(f.Fd()), &s)
	return s, e
}
func unchanged(a, b unix.Stat_t) bool {
	return a.Dev == b.Dev && a.Ino == b.Ino && a.Mode == b.Mode && a.Uid == b.Uid && a.Nlink == b.Nlink && a.Size == b.Size && a.Mtim == b.Mtim && a.Ctim == b.Ctim
}
func regular(s unix.Stat_t) bool {
	return s.Mode&unix.S_IFMT == unix.S_IFREG && s.Nlink == 1 && s.Size >= 0
}
func readManifest(openAbsolute func(string, int) (*os.File, error), filename string) (manifest, error) {
	var m manifest
	f, e := openAbsolute(filename, unix.O_RDONLY)
	if e != nil {
		return m, invalid
	}
	defer f.Close()
	before, e := stat(f)
	if e != nil || !regular(before) || before.Size < 1 || before.Size > maxManifest || before.Mode&07777 != 0600 || before.Uid != uint32(os.Geteuid()) {
		return m, invalid
	}
	data, e := io.ReadAll(io.LimitReader(f, maxManifest+1))
	if e != nil || len(data) > maxManifest || int64(len(data)) != before.Size || !utf8.Valid(data) {
		return m, invalid
	}
	after, e := stat(f)
	if e != nil || !unchanged(before, after) {
		return m, invalid
	}
	check, e := openAbsolute(filename, unix.O_PATH)
	if e != nil {
		return m, invalid
	}
	current, e := stat(check)
	check.Close()
	if e != nil || !unchanged(after, current) {
		return m, invalid
	}
	if !manifestKeys(data) {
		return m, invalid
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if e = dec.Decode(&m); e != nil {
		return m, invalid
	}
	if dec.Decode(new(any)) != io.EOF {
		return m, invalid
	}
	return m, nil
}

// Validate exact keys, all required fields and duplicate-key rejection before
// decoding typed values. Reject null wherever a primitive is required.
func exactObject(raw json.RawMessage, keys string) (map[string]json.RawMessage, bool) {
	expected := map[string]bool{}
	for _, k := range strings.Fields(keys) {
		expected[k] = true
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	op, e := d.Token()
	if e != nil || op != json.Delim('{') {
		return nil, false
	}
	fields := map[string]json.RawMessage{}
	for d.More() {
		k, e := d.Token()
		s, ok := k.(string)
		if e != nil || !ok || !expected[s] || fields[s] != nil {
			return nil, false
		}
		var value json.RawMessage
		if d.Decode(&value) != nil || bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return nil, false
		}
		fields[s] = value
	}
	end, e := d.Token()
	if e != nil || end != json.Delim('}') || len(fields) != len(expected) {
		return nil, false
	}
	if _, e = d.Token(); e != io.EOF {
		return nil, false
	}
	return fields, true
}
func manifestKeys(data []byte) bool {
	top, ok := exactObject(data, "version roots entries")
	if !ok {
		return false
	}
	for k, fields := range map[string]string{"roots": "id path", "entries": "id label instance_id scope root artifact created_at modified_at reason bytes sha256 verified_at operator_attested pinned protected"} {
		var rows []json.RawMessage
		if json.Unmarshal(top[k], &rows) != nil || rows == nil || k == "roots" && len(rows) > maxRoots || k == "entries" && len(rows) > maxEntries {
			return false
		}
		for _, row := range rows {
			if _, ok = exactObject(row, fields); !ok {
				return false
			}
		}
	}
	return true
}
func validate(m manifest, manifestPath, managedRoot string, now time.Time) bool {
	if m.Version != 1 || len(m.Roots) > maxRoots || len(m.Entries) > maxEntries {
		return false
	}
	roots := map[string]string{}
	for _, r := range m.Roots {
		if !identifier.MatchString(r.ID) || !absolute(r.Path) || overlap(r.Path, managedRoot) || within(manifestPath, r.Path) || roots[r.ID] != "" {
			return false
		}
		for _, old := range roots {
			if overlap(old, r.Path) {
				return false
			}
		}
		roots[r.ID] = r.Path
	}
	ids := map[string]bool{}
	artifacts := map[string]bool{}
	for _, a := range m.Entries {
		if !identifier.MatchString(a.ID) || ids[a.ID] || roots[a.Root] == "" || !relative(a.Artifact) || !archiveName(a.Artifact) || artifacts[a.Root+"/"+a.Artifact] || !publicText(a.Label, 128) || !publicText(a.Reason, 320) || a.Bytes > maxSafeInteger || a.Bytes == 0 {
			return false
		}
		ids[a.ID] = true
		artifacts[a.Root+"/"+a.Artifact] = true
		if a.InstanceID != "" && !identifier.MatchString(a.InstanceID) {
			return false
		}
		switch a.Scope {
		case "instance":
			if a.InstanceID == "" || !a.OperatorAttested {
				return false
			}
		case "panel":
			if a.InstanceID != "" {
				return false
			}
		case "external":
		default:
			return false
		}
		if a.SHA256 != "" && !digest.MatchString(a.SHA256) {
			return false
		}
		created, c := timestamp(a.CreatedAt)
		modified, m := timestamp(a.ModifiedAt)
		if !c || !m || created.After(now.Add(time.Minute)) || modified.After(now.Add(time.Minute)) {
			return false
		}
		if a.OperatorAttested {
			verified, v := timestamp(a.VerifiedAt)
			if !v || a.SHA256 == "" || verified.Before(created) || verified.Before(modified) || verified.After(now.Add(time.Minute)) {
				return false
			}
		} else if a.VerifiedAt != "" {
			return false
		}
	}
	return true
}
func describe(a artifactRecord) Entry {
	v := "not-attested"
	if a.OperatorAttested {
		v = "operator-attested"
	}
	return Entry{ID: a.ID, Label: a.Label, InstanceID: a.InstanceID, Scope: a.Scope, CreatedAt: a.CreatedAt, Reason: a.Reason, DeclaredBytes: a.Bytes, DeclaredSHA256: a.SHA256, DeclaredModifiedAt: a.ModifiedAt, VerifiedAt: a.VerifiedAt, Verification: v, Pinned: a.Pinned, Protected: a.Protected, Status: "unavailable", Detail: "Trusted archive directory unavailable", RestoreEligibility: "manual-review-only"}
}
func inspect(f *os.File, a artifactRecord, v *Entry) {
	if f == nil {
		return
	}
	artifact, e := pinned(f, a.Artifact, unix.O_PATH)
	if errors.Is(e, unix.ENOENT) {
		v.Status = "missing"
		v.Detail = "Registered archive is absent"
		return
	}
	if e != nil {
		v.Detail = "Archive path could not be opened safely"
		return
	}
	defer artifact.Close()
	s, e := stat(artifact)
	if e != nil || !regular(s) || s.Size > maxSafeInteger {
		v.Detail = "Archive is not a safely measurable regular file"
		return
	}
	// Reopen the exact path to detect removal/replacement while sampling.
	check, e := pinned(f, a.Artifact, unix.O_PATH)
	if e != nil {
		v.Detail = "Archive changed during observation"
		return
	}
	current, e := stat(check)
	check.Close()
	if e != nil || !unchanged(s, current) {
		v.Detail = "Archive changed during observation"
		return
	}
	n := uint64(s.Size)
	mtime := time.Unix(s.Mtim.Sec, s.Mtim.Nsec).UTC()
	v.MeasuredBytes = &n
	v.ModifiedAt = mtime.Format(time.RFC3339Nano)
	expected, _ := timestamp(a.ModifiedAt)
	if n != a.Bytes || !mtime.Equal(expected) {
		v.Status = "changed"
		v.Detail = "Measured size or modification time differs from manifest"
		return
	}
	v.Status = "present"
	v.Detail = "Regular file size and modification time match manifest; contents not checked"
}

// Read accepts only the startup-operator's manifest path, never request input.
// Both config and managedRoot must be absolute no-link paths; unreadable
// config is reported as unavailable without echoing host paths or parser errors.
func Read(manifestPath, managedRoot string) (Catalogue, error) {
	base, _ := os.Open("/")
	if base != nil {
		defer base.Close()
	}
	return readAtRoot(base, "/", manifestPath, managedRoot)
}

// readAtRoot is confined to an already pinned filesystem anchor. Production
// always uses "/" above; tests can isolate a fixture on a mounted temporary
// filesystem without changing any production path or NO_XDEV policy.
func readAtRoot(base *os.File, anchor, manifestPath, managedRoot string) (Catalogue, error) {
	now := time.Now().UTC()
	out := Catalogue{Enabled: manifestPath != "", ScannedAt: now.Format(time.RFC3339Nano), Items: []Entry{}}
	fail := func(reason string) (Catalogue, error) { out.Reason = reason; return out, invalid }
	if manifestPath == "" {
		out.Reason = "External backup catalogue not configured"
		return out, nil
	}
	if !absolute(manifestPath) || !absolute(managedRoot) || within(manifestPath, managedRoot) {
		return fail("Catalogue configuration is not permitted")
	}
	if base == nil {
		return fail("Catalogue root unavailable")
	}
	openAbsolute := func(name string, flags int) (*os.File, error) {
		prefix := strings.TrimSuffix(anchor, "/") + "/"
		if !strings.HasPrefix(name, prefix) {
			return nil, invalid
		}
		return pinned(base, strings.TrimPrefix(name, prefix), flags)
	}
	managed, e := openAbsolute(managedRoot, unix.O_PATH|unix.O_DIRECTORY)
	if e != nil {
		return fail("Managed storage boundary could not be verified")
	}
	defer managed.Close()
	m, e := readManifest(openAbsolute, manifestPath)
	if e != nil || !validate(m, manifestPath, managedRoot, now) {
		return fail("Catalogue manifest could not be verified")
	}
	dirs := map[string]*os.File{}
	out.Complete = true
	for _, r := range m.Roots {
		f, e := openAbsolute(r.Path, unix.O_PATH|unix.O_DIRECTORY)
		if e == nil {
			dirs[r.ID] = f
			defer f.Close()
		} else {
			out.Complete = false
			out.Reason = "One or more registered roots are unavailable"
		}
	}
	for _, a := range m.Entries {
		item := describe(a)
		inspect(dirs[a.Root], a, &item)
		if item.Status != "present" {
			out.Complete = false
			out.Reason = "Some registered artifacts could not be confirmed"
		}
		if item.Status != "present" && item.Verification == "operator-attested" {
			item.Verification = "unavailable"
		}
		out.Items = append(out.Items, item)
	}
	// If a directory path was swapped during the scan, discard all measurements
	// rooted there instead of reporting observations from a detached directory.
	for _, r := range m.Roots {
		f := dirs[r.ID]
		if f == nil {
			continue
		}
		check, err := openAbsolute(r.Path, unix.O_PATH|unix.O_DIRECTORY)
		same := false
		if err == nil {
			prior, e1 := stat(f)
			cur, e2 := stat(check)
			check.Close()
			same = e1 == nil && e2 == nil && prior.Dev == cur.Dev && prior.Ino == cur.Ino
		}
		if !same {
			out.Complete = false
			out.Reason = "A registered root changed during observation"
			for i, a := range m.Entries {
				if a.Root == r.ID {
					out.Items[i].Status = "unavailable"
					out.Items[i].Detail = "Trusted archive directory changed"
					out.Items[i].MeasuredBytes = nil
					out.Items[i].ModifiedAt = ""
					if a.OperatorAttested {
						out.Items[i].Verification = "unavailable"
					}
				}
			}
		}
	}
	out.ScannedAt = time.Now().UTC().Format(time.RFC3339Nano)
	return out, nil
}
