package files

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func recoveryFixture(t *testing.T) (*PathJail, *os.File, string, string) {
	t.Helper()
	root, vault := t.TempDir(), t.TempDir()
	r, e := os.Open(root)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { r.Close() })
	v, e := os.Open(vault)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { v.Close() })
	mustRecovery(t, os.Mkdir(filepath.Join(root, "world"), 0700))
	mustRecovery(t, os.WriteFile(filepath.Join(root, "world", "level.dat"), []byte("fixture"), 0600))
	return New(r, "fixture-secret-value"), v, root, vault
}
func mustRecovery(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}
func recoveryWriteRecord(t *testing.T, vault string, b LabeledBackup) {
	t.Helper()
	raw, e := json.Marshal(b)
	mustRecovery(t, e)
	mustRecovery(t, os.WriteFile(filepath.Join(vault, b.Name+".json"), raw, 0600))
}
func recoverySynthetic(n int) LabeledBackup {
	return LabeledBackup{Name: fmt.Sprintf("%032x.tar.zst", n), World: "world", SHA: strings.Repeat("a", 64), Size: 4, Timestamp: time.Now().Add(-time.Hour).UTC().Format(time.RFC3339Nano), Verified: time.Now().UTC().Format(time.RFC3339Nano), Label: "Manual fixture"}
}
func readRecovery(t *testing.T, j *PathJail, v *os.File, offline bool) RecoveryCatalog {
	t.Helper()
	c, e := j.RecoveryCatalog(context.Background(), v, offline)
	mustRecovery(t, e)
	return c
}
func TestRecoveryCatalogueMissingAndCurrent(t *testing.T) {
	j, v, root, _ := recoveryFixture(t)
	c := readRecovery(t, j, nil, true)
	if !c.Complete || len(c.Items) != 0 || c.Scope != "registered_world_snapshots" {
		t.Fatal(c)
	}
	// A real registered snapshot records the digest from the existing create
	// pipeline. The catalogue still asks for fresh preflight, not "verified now".
	b, e := j.CreateSnapshot(v, "world")
	mustRecovery(t, e)
	c = readRecovery(t, j, v, true)
	if !c.Complete || len(c.Items) != 1 {
		t.Fatal(c)
	}
	r := c.Items[0]
	if r.Name != b.Name || r.MetadataState != "registered" || r.ArchiveState != "present" || r.ObservedSize == nil || *r.ObservedSize != b.Size || r.RestoreState != "preflight_required" || r.DestinationState != "present" || r.VerifiedAt != b.Verified || r.Protection != "unknown" || r.CreationReason != "unknown" {
		t.Fatal(r)
	}
	c = readRecovery(t, j, v, false)
	if c.Items[0].RestoreState != "offline_required" {
		t.Fatal(c)
	}
	mustRecovery(t, os.Remove(filepath.Join(root, "world", "level.dat")))
	r = readRecovery(t, j, v, true).Items[0]
	if r.RestoreState != "blocked" || r.DestinationState != "missing_or_unsafe" {
		t.Fatal(r)
	}
}
func TestRecoveryMetadataUnsafeAndContradictory(t *testing.T) {
	j, v, _, vault := recoveryFixture(t)
	for _, tc := range []struct{ kind, archive, metadata, restore string }{
		{"present", "present", "registered", "preflight_required"},
		{"missing", "missing", "registered", "blocked"},
		{"size", "size_mismatch", "registered", "blocked"},
		{"symlink", "unsafe", "registered", "blocked"},
		{"hardlink", "unsafe", "registered", "blocked"},
		{"duplicate", "unknown", "invalid", "blocked"},
		{"secret", "unknown", "invalid", "blocked"},
		{"escaped-secret", "unknown", "invalid", "blocked"},
		{"escaped-derived-credential", "unknown", "invalid", "blocked"},
		{"uppercase-adapter-token", "unknown", "invalid", "blocked"},
		{"wrong-name", "unknown", "invalid", "blocked"},
		{"badsha", "unknown", "invalid", "blocked"},
		{"wrong-time", "unknown", "invalid", "blocked"},
		{"future", "unknown", "invalid", "blocked"},
		{"unsafe-world", "unknown", "invalid", "blocked"},
		{"oversize", "unknown", "invalid", "blocked"},
		{"no-sidecar", "unknown", "invalid", "blocked"},
		{"no-verification", "present", "registered", "verify_required"},
		{"modified-after", "present", "registered", "verify_required"},
		{"unsafe-sidecar", "unknown", "invalid", "blocked"},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			// Unique IDs keep all invalid cases visible rather than poisoning the whole list.
			b := recoverySynthetic(1 + len(readRecovery(t, j, v, true).Items))
			p := filepath.Join(vault, b.Name)
			switch tc.kind {
			case "missing":
			case "size":
				mustRecovery(t, os.WriteFile(p, []byte("extra"), 0600))
			case "symlink":
				mustRecovery(t, os.Symlink(filepath.Join(vault, "arbitrary.txt"), p))
			case "hardlink":
				q := filepath.Join(vault, "other-"+b.Name)
				mustRecovery(t, os.WriteFile(q, []byte("four"), 0600))
				mustRecovery(t, os.Link(q, p))
			default:
				mustRecovery(t, os.WriteFile(p, []byte("four"), 0600))
				past := time.Now().Add(-time.Minute)
				mustRecovery(t, os.Chtimes(p, past, past))
			}
			name := b.Name
			rawPath := filepath.Join(vault, name+".json")
			switch tc.kind {
			case "no-sidecar":
			case "duplicate":
				raw, e := json.Marshal(b)
				mustRecovery(t, e)
				mustRecovery(t, os.WriteFile(rawPath, []byte(strings.TrimSuffix(string(raw), "}")+",\"name\":\""+name+"\"}"), 0600))
			case "escaped-secret":
				raw, e := json.Marshal(b)
				mustRecovery(t, e)
				mustRecovery(t, os.WriteFile(rawPath, []byte(strings.Replace(string(raw), "Manual fixture", "fixture-\\u0073ecret-value", 1)), 0600))
			case "escaped-derived-credential":
				raw, e := json.Marshal(b)
				mustRecovery(t, e)
				pass := sha256.Sum256([]byte("keystore:" + j.secret))
				value := hex.EncodeToString(pass[:])
				escaped := fmt.Sprintf("\\u%04x%s", value[0], value[1:])
				mustRecovery(t, os.WriteFile(rawPath, []byte(strings.Replace(string(raw), "Manual fixture", escaped, 1)), 0600))
			case "wrong-name":
				b.Name = recoverySynthetic(99999).Name
				raw, e := json.Marshal(b)
				mustRecovery(t, e)
				mustRecovery(t, os.WriteFile(rawPath, raw, 0600))
			case "unsafe-sidecar":
				q := filepath.Join(vault, "sidecar-other")
				mustRecovery(t, os.WriteFile(q, []byte("{}"), 0600))
				mustRecovery(t, os.Symlink(q, rawPath))
			case "oversize":
				mustRecovery(t, os.WriteFile(rawPath, []byte(strings.Repeat("x", recoverySidecarLimit+1)), 0600))
			default:
				switch tc.kind {
				case "secret":
					b.Label = "fixture-secret-value"
				case "uppercase-adapter-token":
					b.Label = "MCP6_fixture-placeholder"
				case "badsha":
					b.SHA = "wrong"
				case "wrong-time":
					b.Verified = "not-a-date"
				case "future":
					b.Verified = time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano)
				case "unsafe-world":
					b.World = "../world"
				case "no-verification":
					b.Verified = ""
				case "modified-after":
					b.Verified = time.Now().Add(-time.Hour / 2).UTC().Format(time.RFC3339Nano)
				}
				recoveryWriteRecord(t, vault, b)
			}
			c := readRecovery(t, j, v, true)
			if !c.Complete {
				t.Fatal(c)
			}
			var found *RecoveryItem
			for i := range c.Items {
				if c.Items[i].Name == name {
					found = &c.Items[i]
					break
				}
			}
			if found == nil || found.ArchiveState != tc.archive || found.MetadataState != tc.metadata || found.RestoreState != tc.restore {
				t.Fatalf("unexpected %#v", found)
			}
			if found.MetadataState == "invalid" && (found.World != "" || found.Label != "" || found.SHA256 != "" || found.ObservedSize != nil || found.Provenance != "unconfirmed") {
				t.Fatal("invalid metadata leaked")
			}
		})
	}
	// Catalogue does not inspect or adopt unrelated ZIPs or arbitrary names.
	mustRecovery(t, os.WriteFile(filepath.Join(vault, "manual-world.zip"), []byte("no registry"), 0600))
	c := readRecovery(t, j, v, true)
	for _, item := range c.Items {
		if item.Name == "manual-world.zip" {
			t.Fatal(item)
		}
	}
}
func TestRecoveryPartialAndBusy(t *testing.T) {
	j, v, _, vault := recoveryFixture(t)
	for i := 1; i <= recoveryRecordLimit+1; i++ {
		b := recoverySynthetic(i)
		mustRecovery(t, os.WriteFile(filepath.Join(vault, b.Name+".json"), []byte("{}"), 0600))
	}
	c := readRecovery(t, j, v, true)
	if c.Complete || len(c.Items) != recoveryRecordLimit || c.Reason == "" {
		t.Fatal(c.Complete, len(c.Items), c.Reason)
	}
	job.Lock()
	c, e := j.RecoveryCatalog(context.Background(), v, true)
	job.Unlock()
	if e != nil || c.Complete || len(c.Items) != 0 || !strings.Contains(c.Reason, "progress") {
		t.Fatal(c, e)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	c, e = j.RecoveryCatalog(ctx, v, true)
	if e != nil || c.Complete || c.Reason == "" {
		t.Fatal(c, e)
	}
}
