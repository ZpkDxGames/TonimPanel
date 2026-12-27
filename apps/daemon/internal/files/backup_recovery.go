package files

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"regexp"
	"sort"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const recoveryEntryLimit = 8192
const recoveryRecordLimit = 256
const recoverySidecarLimit = 4096
const recoveryTimeLimit = 2 * time.Second

var recoveryDigest = regexp.MustCompile("^[a-f0-9]{64}$")

type RecoveryCatalog struct {
	Scope     string         `json:"scope"`
	ScannedAt string         `json:"scanned_at"`
	Complete  bool           `json:"complete"`
	Reason    string         `json:"reason"`
	Items     []RecoveryItem `json:"items"`
}

type RecoveryItem struct {
	Name             string  `json:"name"`
	World            string  `json:"world"`
	Label            string  `json:"label"`
	Size             uint64  `json:"size"`
	ObservedSize     *uint64 `json:"observed_size"`
	SHA256           string  `json:"sha256"`
	Timestamp        string  `json:"timestamp"`
	VerifiedAt       string  `json:"verified_at"`
	MetadataState    string  `json:"metadata_state"`
	ArchiveState     string  `json:"archive_state"`
	DestinationState string  `json:"destination_state"`
	RestoreState     string  `json:"restore_state"`
	Reason           string  `json:"reason"`
	Provenance       string  `json:"provenance"`
	CreationReason   string  `json:"creation_reason"`
	Protection       string  `json:"protection"`
}

func recoveryBlank(name string) RecoveryItem {
	return RecoveryItem{Name: name, MetadataState: "invalid", ArchiveState: "unknown", DestinationState: "unknown",
		RestoreState: "blocked", Reason: "Registration sidecar is missing, unreadable or invalid.", Provenance: "unconfirmed", CreationReason: "unknown", Protection: "unknown"}
}

// recoveryStat examines metadata through an O_PATH descriptor, never opening
// archive data nor a device or pipe. In particular a hard link does not count
// as a trustworthy archive even if apparent size happens to match.
func recoveryStat(root *os.File, name string) (os.FileInfo, error) {
	f, err := openSizeNode(root, name, unix.O_PATH)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	return info, nil
}

func recoveryRegular(info os.FileInfo) bool {
	if info == nil || !info.Mode().IsRegular() {
		return false
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Nlink == 1
}

func recoverySameFile(a, b os.FileInfo) bool {
	if !recoveryRegular(a) || !recoveryRegular(b) || !os.SameFile(a, b) || a.Size() != b.Size() || !a.ModTime().Equal(b.ModTime()) {
		return false
	}
	prev := a.Sys().(*syscall.Stat_t)
	current := b.Sys().(*syscall.Stat_t)
	return prev.Mode == current.Mode && prev.Uid == current.Uid && prev.Ctim == current.Ctim
}

func (j *PathJail) recoveryWorld(world string) bool {
	if !j.worldCandidate(world) {
		return false
	}
	f, err := recoveryStat(j.root, world)
	if err != nil || !f.IsDir() {
		return false
	}
	info, err := recoveryStat(j.root, world+"/level.dat")
	if err == nil {
		return recoveryRegular(info)
	}
	if errors.Is(err, unix.ENOENT) && dimension(world) != "" {
		marker, err := recoveryStat(j.root, world+"/"+dimension(world))
		return err == nil && marker.IsDir()
	}
	return false
}

// Only the existing registration format is accepted. Unknown fields, duplicate
// fields and malformed sidecars are not silently promoted to valid records.
func (j *PathJail) recoveryRecord(v *os.File, name string, at time.Time) (LabeledBackup, error) {
	var b LabeledBackup
	if !archiveName.MatchString(name) {
		return b, Denied
	}
	sidecar := name + ".json"
	meta, err := recoveryStat(v, sidecar)
	if err != nil || !recoveryRegular(meta) || meta.Size() > recoverySidecarLimit || meta.Size() <= 0 {
		return b, Invalid
	}
	f, err := regular(v, sidecar)
	if err != nil {
		return b, err
	}
	defer f.Close()
	before, err := f.Stat()
	if err != nil || !recoverySameFile(meta, before) {
		return b, Conflict
	}
	raw, err := io.ReadAll(io.LimitReader(f, recoverySidecarLimit+1))
	if err != nil || len(raw) > recoverySidecarLimit || int64(len(raw)) != before.Size() || !utf8.Valid(raw) || j.protectedMetadata(string(raw)) {
		return b, Invalid
	}
	after, err := f.Stat()
	if err != nil || !recoverySameFile(before, after) {
		return b, Conflict
	}
	current, err := recoveryStat(v, sidecar)
	if err != nil || !recoverySameFile(after, current) {
		return b, Conflict
	}
	// Validate exact flat fields with a decoder to reject duplicates/null and
	// trailing data. Versioned unknown metadata can be shown as invalid until
	// its format is explicitly supported.
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	token, err := dec.Token()
	if err != nil || token != json.Delim('{') {
		return b, Invalid
	}
	fields := map[string]json.RawMessage{}
	for dec.More() {
		t, err := dec.Token()
		key, ok := t.(string)
		if err != nil || !ok {
			return b, Invalid
		}
		if _, dup := fields[key]; dup {
			return b, Invalid
		}
		switch key {
		case "name", "world", "size", "sha256", "timestamp", "verified_at", "label":
		default:
			return b, Invalid
		}
		var value json.RawMessage
		if dec.Decode(&value) != nil || string(value) == "null" {
			return b, Invalid
		}
		fields[key] = value
	}
	if token, err = dec.Token(); err != nil || token != json.Delim('}') {
		return b, Invalid
	}
	if _, err = dec.Token(); err != io.EOF {
		return b, Invalid
	}
	for _, required := range []string{"name", "world", "size", "sha256", "timestamp"} {
		if _, ok := fields[required]; !ok {
			return b, Invalid
		}
	}
	if json.Unmarshal(raw, &b) != nil || b.Name != name || !j.worldCandidate(b.World) || strings.ContainsFunc(b.World, unsafeRecoveryRune) ||
		b.Size == 0 || b.Size > maxWorld+(1<<30) || !recoveryDigest.MatchString(b.SHA) {
		return LabeledBackup{}, Invalid
	}
	if j.protectedMetadata(b.Name) || j.protectedMetadata(b.World) || j.protectedMetadata(b.SHA) || j.protectedMetadata(b.Label) {
		return LabeledBackup{}, Invalid
	}
	if b.Label != "" && (len(b.Label) > 80 || !j.safe(b.Label) || strings.Contains(b.Label, "/") || strings.ContainsFunc(b.Label, unsafeRecoveryRune)) {
		return LabeledBackup{}, Invalid
	}
	created, e := time.Parse(time.RFC3339Nano, b.Timestamp)
	if e != nil || created.Year() < 1970 || created.After(at.Add(5*time.Minute)) {
		return LabeledBackup{}, Invalid
	}
	b.Timestamp = created.UTC().Format(time.RFC3339Nano)
	if b.Verified != "" {
		verified, e := time.Parse(time.RFC3339Nano, b.Verified)
		if e != nil || verified.Before(created) || verified.After(at.Add(5*time.Minute)) {
			return LabeledBackup{}, Invalid
		}
		b.Verified = verified.UTC().Format(time.RFC3339Nano)
	}
	return b, nil
}
func unsafeRecoveryRune(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }

func (j *PathJail) recoveryItem(v *os.File, name string, at time.Time, offline bool) RecoveryItem {
	out := recoveryBlank(name)
	b, err := j.recoveryRecord(v, name, at)
	if err != nil {
		return out
	}
	out.World = b.World
	out.Label = b.Label
	out.Size = b.Size
	out.SHA256 = b.SHA
	out.Timestamp = b.Timestamp
	out.VerifiedAt = b.Verified
	out.MetadataState = "registered"
	out.Provenance = "registered_world_snapshot"
	info, err := recoveryStat(v, name)
	switch {
	case errors.Is(err, unix.ENOENT):
		out.ArchiveState = "missing"
		out.Reason = "Registered archive file is absent."
		return out
	case err != nil || !recoveryRegular(info):
		out.ArchiveState = "unsafe"
		out.Reason = "Archive is not an accessible single-link regular file."
		return out
	default:
		n := uint64(info.Size())
		out.ObservedSize = &n
		if n != b.Size {
			out.ArchiveState = "size_mismatch"
			out.Reason = "Observed archive size differs from registered size."
			return out
		}
		out.ArchiveState = "present"
	}
	if !j.recoveryWorld(b.World) {
		out.DestinationState = "missing_or_unsafe"
		out.Reason = "Current destination world or required world marker is missing or unsafe."
		return out
	}
	out.DestinationState = "present"
	if !offline {
		out.RestoreState = "offline_required"
		out.Reason = "The instance must be offline; a fresh digest check and destination preflight are still necessary."
		return out
	}
	verified, err := time.Parse(time.RFC3339Nano, b.Verified)
	if b.Verified == "" || err != nil || info.ModTime().After(verified) {
		out.RestoreState = "verify_required"
		out.Reason = "No applicable prior digest verification recorded; check the archive before planning a restore."
		return out
	}
	out.RestoreState = "preflight_required"
	out.Reason = "Prior digest verification recorded; current digest, archive structure and destination safety still require checks."
	return out
}

// RecoveryCatalog lists registered WORLD snapshots only. No decompression,
// hashing, writes, scheduling or restore is performed. An absent sidecar means
// an archive candidate is unconfirmed and never adopted. A malformed sidecar
// is marked invalid, never actionable. Complete means enumeration completed;
// it does not mean the records or actual archives are healthy.
func (j *PathJail) RecoveryCatalog(ctx context.Context, v *os.File, offline bool) (RecoveryCatalog, error) {
	start := time.Now()
	out := RecoveryCatalog{Scope: "registered_world_snapshots", ScannedAt: start.UTC().Format(time.RFC3339Nano), Items: []RecoveryItem{}, Complete: false}
	if v == nil {
		out.Complete = true
		return out, nil
	}
	if !job.TryLock() {
		out.Reason = "A backup operation is in progress; refresh to inspect the registered catalogue."
		return out, nil
	}
	defer job.Unlock()
	dir, err := directory(v, ".")
	if err != nil {
		return out, err
	}
	defer dir.Close()
	ctx, cancel := context.WithTimeout(ctx, recoveryTimeLimit)
	defer cancel()
	entries := 0
	seen := map[string]bool{}
	for {
		if ctx.Err() != nil {
			out.Reason = "Scan stopped at its time limit or cancellation."
			break
		}
		names, e := dir.Readdirnames(128)
		for _, n := range names {
			if ctx.Err() != nil {
				out.Reason = "Scan stopped at its time limit or cancellation."
				break
			}
			entries++
			if entries > recoveryEntryLimit {
				out.Reason = "Vault entry limit reached; catalogue is partial."
				break
			}
			name := strings.TrimSuffix(n, ".json")
			if !archiveName.MatchString(name) || seen[name] {
				continue
			}
			seen[name] = true
			if len(out.Items) >= recoveryRecordLimit {
				out.Reason = "Registered record limit reached; catalogue is partial."
				break
			}
			out.Items = append(out.Items, j.recoveryItem(v, name, start, offline))
		}
		if out.Reason != "" {
			break
		}
		if e == io.EOF {
			out.Complete = true
			break
		}
		if e != nil {
			out.Reason = "Vault enumeration was interrupted; catalogue is partial."
			break
		}
	}
	sort.Slice(out.Items, func(i, k int) bool {
		if out.Items[i].Timestamp == out.Items[k].Timestamp {
			return out.Items[i].Name < out.Items[k].Name
		}
		return out.Items[i].Timestamp > out.Items[k].Timestamp
	})
	return out, nil
}
