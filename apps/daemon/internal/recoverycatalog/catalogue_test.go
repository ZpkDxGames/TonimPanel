package recoverycatalog

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func fixture(t *testing.T) (string, string, string, manifest) {
	t.Helper()
	// The fixture is isolated on the temporary filesystem. The test anchor
	// preserves NO_XDEV checks even when the host mounts /tmp separately.
	home := t.TempDir()
	managed := filepath.Join(home, "servers")
	backup := filepath.Join(home, "archives")
	for _, d := range []string{managed, backup} {
		if e := os.Mkdir(d, 0700); e != nil {
			t.Fatal(e)
		}
	}
	f := filepath.Join(backup, "smp.tar.zst")
	if e := os.WriteFile(f, []byte("cold snapshot"), 0600); e != nil {
		t.Fatal(e)
	}
	i, e := os.Stat(f)
	if e != nil {
		t.Fatal(e)
	}
	created := i.ModTime().UTC().Format(time.RFC3339Nano)
	verified := time.Now().UTC().Format(time.RFC3339Nano)
	m := manifest{Version: 1, Roots: []rootRecord{{ID: "cold", Path: backup}}, Entries: []artifactRecord{
		{ID: "smp-before", Label: "SMP before upgrade", InstanceID: "smp", Scope: "instance", Root: "cold", Artifact: "smp.tar.zst", CreatedAt: created, ModifiedAt: created, Reason: "Cold pre-upgrade snapshot", Bytes: uint64(i.Size()), SHA256: strings.Repeat("a", 64), VerifiedAt: verified, OperatorAttested: true, Pinned: true, Protected: true},
	}}
	return filepath.Join(home, "manifest.json"), managed, backup, m
}
func save(t *testing.T, p string, m manifest) {
	t.Helper()
	b, e := json.Marshal(m)
	if e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(p, b, 0600); e != nil {
		t.Fatal(e)
	}
}
func readFixture(t *testing.T, manifestPath, managedRoot string) (Catalogue, error) {
	t.Helper()
	anchor := filepath.Dir(managedRoot)
	base, err := os.Open(anchor)
	if err != nil {
		t.Fatal(err)
	}
	defer base.Close()
	return readAtRoot(base, anchor, manifestPath, managedRoot)
}

func TestExternalCataloguePublicRootRejectsCrossMount(t *testing.T) {
	p, managed, _, m := fixture(t)
	save(t, p, m)
	var host, local unix.Stat_t
	if err := unix.Stat("/", &host); err != nil {
		t.Fatal(err)
	}
	if err := unix.Stat(managed, &local); err != nil {
		t.Fatal(err)
	}
	if host.Dev == local.Dev {
		t.Skip("fixture shares the root device; separate-mount refusal is not exercised on this host")
	}
	got, err := Read(p, managed)
	if err == nil || got.Complete || len(got.Items) != 0 || got.Reason != "Managed storage boundary could not be verified" {
		t.Fatal("production catalogue followed a separate filesystem mount")
	}
}
func TestExternalCatalogueExactMetadata(t *testing.T) {
	p, managed, backup, m := fixture(t)
	save(t, p, m)
	// Read only explicit records, even if an unrelated backup exists beside it.
	if e := os.WriteFile(filepath.Join(backup, "not-listed.tar.zst"), []byte("not catalogued"), 0600); e != nil {
		t.Fatal(e)
	}
	got, e := readFixture(t, p, managed)
	if e != nil || !got.Enabled || !got.Complete || len(got.Items) != 1 {
		t.Fatalf("%#v %v", got, e)
	}
	a := got.Items[0]
	if a.Status != "present" || a.RestoreEligibility != "manual-review-only" || a.Verification != "operator-attested" || a.MeasuredBytes == nil || *a.MeasuredBytes != m.Entries[0].Bytes || !a.Pinned || !a.Protected || a.ModifiedAt != a.DeclaredModifiedAt || a.DeclaredSHA256 != m.Entries[0].SHA256 {
		t.Fatalf("%#v", a)
	}
	b, e := json.Marshal(got)
	if e != nil || strings.Contains(string(b), backup) || strings.Contains(string(b), "smp.tar.zst") {
		t.Fatalf("path leaked %v", e)
	}
	// Manifest deliberately claims an arbitrary digest. A match of stat
	// metadata never validates that digest or registers an automatic restore.
	if !strings.Contains(a.Detail, "contents not checked") {
		t.Fatal(a.Detail)
	}
}
func TestExternalCatalogueMissingChangedDenied(t *testing.T) {
	p, managed, backup, m := fixture(t)
	add := func(id, file string) {
		a := m.Entries[0]
		a.ID = id
		a.Artifact = file
		a.Scope = "external"
		a.OperatorAttested = false
		a.VerifiedAt = ""
		a.SHA256 = ""
		m.Entries = append(m.Entries, a)
	}
	add("missing", "missing.tar.zst")
	add("changed", "changed.tar.zst")
	add("link", "link.tar.zst")
	add("hard", "hard.tar.zst")
	add("same-size", "same-size.tar.zst")
	if e := os.WriteFile(filepath.Join(backup, "changed.tar.zst"), []byte("changed"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(filepath.Join(backup, "smp.tar.zst"), filepath.Join(backup, "link.tar.zst")); e != nil {
		t.Fatal(e)
	}
	outside := filepath.Join(t.TempDir(), "unlisted.tar.zst")
	if e := os.WriteFile(outside, []byte("outside secret"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := os.Link(outside, filepath.Join(backup, "hard.tar.zst")); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(backup, "same-size.tar.zst"), []byte("cold snapshot"), 0600); e != nil {
		t.Fatal(e)
	}
	old := time.Now().Add(-time.Hour)
	if e := os.Chtimes(filepath.Join(backup, "same-size.tar.zst"), old, old); e != nil {
		t.Fatal(e)
	}
	save(t, p, m)
	g, e := readFixture(t, p, managed)
	if e != nil || g.Complete || len(g.Items) != 6 {
		t.Fatalf("%#v %v", g, e)
	}
	for i, status := range []string{"present", "missing", "changed", "unavailable", "unavailable", "changed"} {
		if g.Items[i].Status != status {
			t.Errorf("%#v expected %s", g.Items[i], status)
		}
	}
	if g.Items[3].MeasuredBytes != nil || g.Items[4].MeasuredBytes != nil {
		t.Fatal("unsafe path was measured")
	}
}
func TestExternalCatalogueRejectsUnsafeManifest(t *testing.T) {
	p, managed, backup, m := fixture(t)
	disabled, e := Read("", managed)
	if e != nil || disabled.Enabled || disabled.Complete || len(disabled.Items) != 0 {
		t.Fatalf("%#v %v", disabled, e)
	}
	assertRejected := func(label, p string) {
		t.Helper()
		g, e := readFixture(t, p, managed)
		if e == nil || g.Complete || len(g.Items) != 0 || strings.Contains(g.Reason, backup) || strings.Contains(e.Error(), backup) {
			t.Fatalf("%s: %#v %v", label, g, e)
		}
	}
	save(t, p, m)
	if e := os.Chmod(p, 0644); e != nil {
		t.Fatal(e)
	}
	assertRejected("permissions", p)
	if e := os.Chmod(p, 0600); e != nil {
		t.Fatal(e)
	}
	link := filepath.Join(filepath.Dir(p), "link.json")
	if e := os.Symlink(p, link); e != nil {
		t.Fatal(e)
	}
	assertRejected("link", link)
	hard := filepath.Join(filepath.Dir(p), "hard.json")
	if e := os.Link(p, hard); e != nil {
		t.Fatal(e)
	}
	assertRejected("hardlink", p)
	if e := os.Remove(hard); e != nil {
		t.Fatal(e)
	}
	inTree := filepath.Join(managed, "manifest.json")
	save(t, inTree, m)
	assertRejected("inside managed root", inTree)
	for _, which := range []string{"duplicate", "unknown", "null", "missing-field", "truncated", "oversized"} {
		b, e := json.Marshal(m)
		if e != nil {
			t.Fatal(e)
		}
		raw := string(b)
		switch which {
		case "duplicate":
			raw = strings.Replace(raw, "\"version\":1", "\"version\":1,\"version\":1", 1)
		case "unknown":
			raw = strings.Replace(raw, "\"version\":1", "\"version\":1,\"secret\":true", 1)
		case "null":
			raw = strings.Replace(raw, "\"protected\":true", "\"protected\":null", 1)
		case "missing-field":
			raw = strings.Replace(raw, ",\"protected\":true", "", 1)
		case "truncated":
			raw = raw[:len(raw)-8]
		case "oversized":
			raw = strings.Repeat(" ", maxManifest+1)
		}
		if e := os.WriteFile(p, []byte(raw), 0600); e != nil {
			t.Fatal(e)
		}
		assertRejected(which, p)
	}
	original := m.Entries[0]
	for _, unsafe := range []string{"../archives/smp.tar.zst", "/etc/passwd.tar.zst", "a//b.zip", "a\\b.zip", "a/.//b.zip", "not-an-archive.txt"} {
		m.Entries[0] = original
		m.Entries[0].Artifact = unsafe
		save(t, p, m)
		assertRejected("unsafe artifact", p)
	}
	m.Entries[0] = original
	m.Roots[0].Path = managed
	save(t, p, m)
	assertRejected("managed root", p)
	m.Roots[0].Path = filepath.Dir(managed)
	save(t, p, m)
	assertRejected("ancestor root", p)
	m.Roots[0].Path = backup
	m.Entries[0].VerifiedAt = ""
	save(t, p, m)
	assertRejected("invalid attestation", p)
	m.Entries[0] = original
	for i := 0; i < maxEntries; i++ {
		a := original
		a.ID = fmt.Sprintf("item-%d", i)
		a.Artifact = fmt.Sprintf("archive-%d.zip", i)
		m.Entries = append(m.Entries, a)
	}
	save(t, p, m)
	assertRejected("record budget", p)
}
func TestExternalCatalogueMissingRootAndAttestation(t *testing.T) {
	p, managed, backup, m := fixture(t)
	if e := os.Rename(backup, backup+"-moved"); e != nil {
		t.Fatal(e)
	}
	save(t, p, m)
	g, e := readFixture(t, p, managed)
	if e != nil || g.Complete || len(g.Items) != 1 || g.Items[0].Status != "unavailable" || g.Items[0].Verification != "unavailable" || g.Items[0].VerifiedAt == "" || g.Items[0].MeasuredBytes != nil {
		t.Fatalf("%#v %v", g, e)
	}
}
