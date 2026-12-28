package files

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func readFileStudioFixture(t *testing.T, j *PathJail, name string) TextStudio {
	t.Helper()
	v, e := j.ReadTextStudio(name)
	if e != nil || !textRevision.MatchString(v.Revision) {
		t.Fatalf("%#v %v", v, e)
	}
	return v
}
func assertStudioContent(t *testing.T, j *PathJail, name, want string) {
	t.Helper()
	got, e := os.ReadFile(filepath.Join(j.root.Name(), name))
	if e != nil || string(got) != want {
		t.Fatalf("content %q err %v", got, e)
	}
}
func noStudioTemps(t *testing.T, root string) {
	t.Helper()
	items, e := os.ReadDir(root)
	if e != nil {
		t.Fatal(e)
	}
	for _, i := range items {
		if strings.HasPrefix(i.Name(), ".write-") {
			t.Fatal("temporary file leaked", i.Name())
		}
	}
}
func TestTextStudioRevisionsAndAtomicCreation(t *testing.T) {
	j := fixture(t)
	req := TextWrite{Path: "settings.txt", Content: "original", CreateIfAbsent: true}
	if e := j.WriteTextStudio(req); e != nil {
		t.Fatal(e)
	}
	a := readFileStudioFixture(t, j, req.Path)
	if e := j.WriteTextStudio(req); !errors.Is(e, Conflict) {
		t.Fatalf("create collision %v", e)
	}
	if e := j.WriteTextStudio(TextWrite{Path: req.Path, Content: "no revision"}); !errors.Is(e, Invalid) {
		t.Fatal(e)
	}
	if e := j.WriteTextStudio(TextWrite{Path: req.Path, Content: "bad combination", ExpectedRevision: a.Revision, CreateIfAbsent: true}); !errors.Is(e, Invalid) {
		t.Fatal(e)
	}
	assertStudioContent(t, j, req.Path, "original")
	if e := j.WriteTextStudio(TextWrite{Path: req.Path, Content: "original", ExpectedRevision: a.Revision}); e != nil {
		t.Fatal(e)
	}
	b := readFileStudioFixture(t, j, req.Path)
	if b.Revision != a.Revision {
		t.Fatal("no-op changed inode or metadata")
	}
	if e := j.WriteTextStudio(TextWrite{Path: req.Path, Content: "new", ExpectedRevision: a.Revision}); e != nil {
		t.Fatal(e)
	}
	c := readFileStudioFixture(t, j, req.Path)
	if c.Content != "new" || c.Revision == a.Revision {
		t.Fatalf("%#v", c)
	}
	if e := j.WriteTextStudio(TextWrite{Path: req.Path, Content: "stale", ExpectedRevision: a.Revision}); !errors.Is(e, Conflict) {
		t.Fatal(e)
	}
	assertStudioContent(t, j, req.Path, "new")
	noStudioTemps(t, j.root.Name())
}
func TestTextStudioDetectsExternalEditsAndReplacements(t *testing.T) {
	j := fixture(t)
	p := filepath.Join(j.root.Name(), "file.txt")
	if e := os.WriteFile(p, []byte("abcd"), 0640); e != nil {
		t.Fatal(e)
	}
	a := readFileStudioFixture(t, j, "file.txt")
	old, e := os.Stat(p)
	if e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(p, []byte("wxyz"), 0640); e != nil {
		t.Fatal(e)
	}
	if e = os.Chtimes(p, old.ModTime(), old.ModTime()); e != nil {
		t.Fatal(e)
	}
	if e = j.WriteTextStudio(TextWrite{Path: "file.txt", Content: "stale", ExpectedRevision: a.Revision}); !errors.Is(e, Conflict) {
		t.Fatal(e)
	}
	assertStudioContent(t, j, "file.txt", "wxyz")
	b := readFileStudioFixture(t, j, "file.txt")
	tmp := filepath.Join(j.root.Name(), "other.txt")
	if e = os.WriteFile(tmp, []byte("wxyz"), 0640); e != nil {
		t.Fatal(e)
	}
	if e = os.Chtimes(tmp, old.ModTime(), old.ModTime()); e != nil {
		t.Fatal(e)
	}
	if e = os.Rename(tmp, p); e != nil {
		t.Fatal(e)
	}
	if e = j.WriteTextStudio(TextWrite{Path: "file.txt", Content: "stale same bytes", ExpectedRevision: b.Revision}); !errors.Is(e, Conflict) {
		t.Fatal(e)
	}
	c := readFileStudioFixture(t, j, "file.txt")
	if e = os.Chmod(p, 0600); e != nil {
		t.Fatal(e)
	}
	if e = j.WriteTextStudio(TextWrite{Path: "file.txt", Content: "stale mode", ExpectedRevision: c.Revision}); !errors.Is(e, Conflict) {
		t.Fatal(e)
	}
	d := readFileStudioFixture(t, j, "file.txt")
	if e = os.Remove(p); e != nil {
		t.Fatal(e)
	}
	if e = j.WriteTextStudio(TextWrite{Path: "file.txt", Content: "resurrect", ExpectedRevision: d.Revision}); !errors.Is(e, Conflict) {
		t.Fatal(e)
	}
	if _, e = os.Stat(p); !errors.Is(e, os.ErrNotExist) {
		t.Fatal("deleted file recreated", e)
	}
	noStudioTemps(t, j.root.Name())
}

func TestTextStudioConcurrentCreateAndReplacedParent(t *testing.T) {
	j := fixture(t)
	type attempt struct {
		content string
		err     error
	}
	results := make(chan attempt, 8)
	start := make(chan struct{})
	for i := 0; i < cap(results); i++ {
		go func(i int) {
			<-start
			content := fmt.Sprintf("candidate-%d", i)
			results <- attempt{content, j.WriteTextStudio(TextWrite{Path: "concurrent.txt", Content: content, CreateIfAbsent: true})}
		}(i)
	}
	close(start)
	count := 0
	winner := ""
	for i := 0; i < cap(results); i++ {
		r := <-results
		if r.err == nil {
			count++
			winner = r.content
		} else if !errors.Is(r.err, Conflict) {
			t.Fatal("concurrent create did not fail as conflict", r.err)
		}
	}
	if count != 1 {
		t.Fatalf("concurrent no-replace creation committed %d files", count)
	}
	assertStudioContent(t, j, "concurrent.txt", winner)
	root := j.root.Name()
	parent := filepath.Join(root, "configs")
	if e := os.Mkdir(parent, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(parent, "a.txt"), []byte("same"), 0600); e != nil {
		t.Fatal(e)
	}
	old := readFileStudioFixture(t, j, "configs/a.txt")
	if e := os.Rename(parent, filepath.Join(root, "previous-configs")); e != nil {
		t.Fatal(e)
	}
	if e := os.Mkdir(parent, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(parent, "a.txt"), []byte("same"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := j.WriteTextStudio(TextWrite{Path: old.Path, Content: "stale", ExpectedRevision: old.Revision}); !errors.Is(e, Conflict) {
		t.Fatal("replacement parent accepted stale revision", e)
	}
	assertStudioContent(t, j, "configs/a.txt", "same")
	assertStudioContent(t, j, "previous-configs/a.txt", "same")
	noStudioTemps(t, root)
	noStudioTemps(t, parent)
}

func studioNamedACL(owner, named, group, mask byte) []byte {
	acl := []byte{2, 0, 0, 0, 1, 0, owner, 0, 255, 255, 255, 255, 2, 0, named, 0, 0, 0, 0, 0, 4, 0, group, 0, 255, 255, 255, 255, 16, 0, mask, 0, 255, 255, 255, 255, 32, 0, 0, 0, 255, 255, 255, 255}
	// A mapped UID is required for an actual ACL xattr in a user namespace.
	// The named entry intentionally uses our fixture UID (possibly redundant
	// with owner); the test still proves preservation of the ACL and mask.
	binary.LittleEndian.PutUint32(acl[16:20], uint32(os.Geteuid()))
	return acl
}

func TestTextStudioPrivateCreateInDefaultACLDirectory(t *testing.T) {
	j := fixture(t)
	parent := filepath.Join(j.root.Name(), "configs")
	if e := os.Mkdir(parent, 0770); e != nil {
		t.Fatal(e)
	}
	if e := os.Chmod(parent, os.ModeSetgid|0770); e != nil {
		t.Fatal(e)
	}
	var before unix.Stat_t
	if e := unix.Stat(parent, &before); e != nil {
		t.Fatal(e)
	}
	acl := studioNamedACL(7, 5, 5, 5)
	aclErr := unix.Setxattr(parent, "system.posix_acl_default", acl, 0)
	if aclErr != nil {
		t.Logf("Default ACL fixture unavailable: %v", aclErr)
	}
	if e := j.WriteTextStudio(TextWrite{Path: "configs/new.yml", Content: "safe: true", CreateIfAbsent: true}); e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(parent, "new.yml")
	var made, after unix.Stat_t
	if e := unix.Stat(file, &made); e != nil || made.Mode&07777 != 0600 || made.Uid != uint32(os.Geteuid()) || made.Gid != before.Gid {
		t.Fatal("new file did not preserve private mode/parent GID", e)
	}
	if e := unix.Stat(parent, &after); e != nil || after.Mode != before.Mode || after.Uid != before.Uid || after.Gid != before.Gid || after.Ino != before.Ino {
		t.Fatal("parent authority metadata changed", e)
	}
	if aclErr == nil {
		b := make([]byte, 1024)
		n, e := unix.Getxattr(parent, "system.posix_acl_default", b)
		if e != nil || string(b[:n]) != string(acl) {
			t.Fatal("parent default ACL changed", e)
		}
		n, e = unix.Getxattr(file, studioACL, b)
		if e != nil || n != len(acl) || b[30] != 0 {
			t.Fatal("inherited named ACL did not retain private effective group mask", e)
		}
		t.Log("Verified actual parent default ACL and private inherited file mask")
	}
	noStudioTemps(t, parent)
}
func TestTextStudioPreservesMetadataAndFailsClosed(t *testing.T) {
	j := fixture(t)
	p := filepath.Join(j.root.Name(), "config.yml")
	if e := os.WriteFile(p, []byte("a: true"), 0640); e != nil {
		t.Fatal(e)
	}
	prior, e := os.Stat(p)
	if e != nil {
		t.Fatal(e)
	}
	var beforeStat unix.Stat_t
	if e = unix.Stat(p, &beforeStat); e != nil {
		t.Fatal(e)
	}
	// POSIX ACL with one extra named user; the kernel derives the group-mode
	// mask from the ACL. Test preservation when the filesystem supports ACLs.
	acl := studioNamedACL(6, 4, 4, 4)
	aclErr := unix.Setxattr(p, studioACL, acl, 0)
	if aclErr != nil {
		t.Logf("Access ACL fixture unavailable: %v", aclErr)
	}
	a := readFileStudioFixture(t, j, "config.yml")
	if e = j.WriteTextStudio(TextWrite{Path: a.Path, Content: "a: false", ExpectedRevision: a.Revision}); e != nil {
		t.Fatal(e)
	}
	after, e := os.Stat(p)
	if e != nil || after.Mode().Perm() != prior.Mode().Perm() {
		t.Fatalf("mode %v %v", after, e)
	}
	var afterStat unix.Stat_t
	// Owner/group preservation checked against file owner in this process and
	// containing directory's group through a fresh stat.
	if e = unix.Stat(p, &afterStat); e != nil || afterStat.Uid != beforeStat.Uid || afterStat.Gid != beforeStat.Gid {
		t.Fatal("owner or group changed", e)
	}
	if aclErr == nil {
		got := make([]byte, 1024)
		n, e := unix.Getxattr(p, studioACL, got)
		if e != nil || string(got[:n]) != string(acl) {
			t.Fatalf("ACL did not survive: %v", e)
		}
		t.Log("Verified actual POSIX access ACL bytes survived atomic update")
	}
	if e = os.Chmod(p, 0444); e != nil {
		t.Fatal(e)
	}
	b := readFileStudioFixture(t, j, "config.yml")
	if e = j.WriteTextStudio(TextWrite{Path: b.Path, Content: "readonly override", ExpectedRevision: b.Revision}); !errors.Is(e, Denied) {
		t.Fatal(e)
	}
	assertStudioContent(t, j, b.Path, "a: false")
	if e = os.Chmod(p, 0640); e != nil {
		t.Fatal(e)
	}
	if e = unix.Setxattr(p, "user.studio-fixture", []byte("private"), 0); e == nil {
		c := readFileStudioFixture(t, j, b.Path)
		if e = j.WriteTextStudio(TextWrite{Path: c.Path, Content: "metadata-strip", ExpectedRevision: c.Revision}); !errors.Is(e, Denied) {
			t.Fatal(e)
		}
		assertStudioContent(t, j, c.Path, "a: false")
		t.Log("Verified unknown xattr prevents replacement")
	} else {
		t.Logf("Custom xattr fixture unavailable: %v", e)
	}
	noStudioTemps(t, j.root.Name())
}

func TestTextStudioSharedProtectedContentAndNames(t *testing.T) {
	j := fixture(t)
	pass := sha256.Sum256([]byte("keystore:" + j.secret))
	values := []string{j.secret, "MCP6_fixture-adapter-token", hex.EncodeToString(pass[:])}
	if e := j.WriteTextStudio(TextWrite{Path: "safe.txt", Content: "ordinary", CreateIfAbsent: true}); e != nil {
		t.Fatal(e)
	}
	safe := readFileStudioFixture(t, j, "safe.txt")
	for i, value := range values {
		name := fmt.Sprintf("protected-%d.txt", i)
		if e := os.WriteFile(filepath.Join(j.root.Name(), name), []byte(value), 0600); e != nil {
			t.Fatal(e)
		}
		if _, e := j.ReadTextStudio(name); !errors.Is(e, Denied) {
			t.Fatal("studio exposed protected contents")
		}
		if _, e := j.Text(name); !errors.Is(e, Denied) {
			t.Fatal("legacy text exposed protected contents")
		}
		if e := j.WriteTextStudio(TextWrite{Path: name, Content: "overwrite", ExpectedRevision: strings.Repeat("a", 64)}); !errors.Is(e, Denied) {
			t.Fatal("protected contents replaced")
		}
		if e := j.Delete(name, true); !errors.Is(e, Denied) {
			t.Fatal("protected contents deleted")
		}
		if e := j.WriteTextStudio(TextWrite{Path: safe.Path, Content: value, ExpectedRevision: safe.Revision}); !errors.Is(e, Denied) {
			t.Fatal("protected contents inserted")
		}
		if e := j.WriteTextStudio(TextWrite{Path: fmt.Sprintf("new-%d.txt", i), Content: value, CreateIfAbsent: true}); !errors.Is(e, Denied) {
			t.Fatal("explicit creation inserted protected contents")
		}
		protectedName := value + ".txt"
		if e := os.WriteFile(filepath.Join(j.root.Name(), protectedName), []byte("ordinary"), 0600); e != nil {
			t.Fatal(e)
		}
		if _, e := j.ReadTextStudio(protectedName); !errors.Is(e, Denied) {
			t.Fatal("protected filename read")
		}
		if _, e := j.Text(protectedName); !errors.Is(e, Denied) {
			t.Fatal("legacy protected filename read")
		}
		if e := j.Delete(protectedName, true); !errors.Is(e, Denied) {
			t.Fatal("protected filename deleted")
		}
		if e := j.WriteTextStudio(TextWrite{Path: protectedName, Content: "ordinary", CreateIfAbsent: true}); !errors.Is(e, Denied) {
			t.Fatal("protected filename accepted")
		}
	}
	if e := os.WriteFile(filepath.Join(j.root.Name(), "misleading-\u202e.txt"), []byte("ordinary"), 0600); e != nil {
		t.Fatal(e)
	}
	studio, e := j.ListStudio("")
	if e != nil {
		t.Fatal(e)
	}
	legacy, e := j.List("")
	if e != nil || len(legacy.Entries) != len(studio.Entries) {
		t.Fatal("legacy listing diverged", e)
	}
	for _, row := range studio.Entries {
		if j.protectedMetadata(row.Name) || strings.ContainsRune(row.Name, '\u202e') {
			t.Fatal("protected filename exposed in listing")
		}
	}
	assertStudioContent(t, j, safe.Path, "ordinary")
	if e := j.Delete(safe.Path, true); e != nil {
		t.Fatal("ordinary explicitly confirmed delete rejected", e)
	}
	if _, e := os.Stat(filepath.Join(j.root.Name(), safe.Path)); !os.IsNotExist(e) {
		t.Fatal("ordinary delete failed")
	}
	if e := os.WriteFile(filepath.Join(j.root.Name(), "oversized.txt"), []byte(strings.Repeat("x", TextLimit+1)), 0600); e != nil {
		t.Fatal(e)
	}
	if e := j.Delete("oversized.txt", true); !errors.Is(e, Invalid) {
		t.Fatal("unreadable oversized file deleted", e)
	}
	noStudioTemps(t, j.root.Name())
}
func TestTextStudioJailAndLimits(t *testing.T) {
	j := fixture(t)
	outside := filepath.Join(t.TempDir(), "private.txt")
	if e := os.WriteFile(outside, []byte("outside"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(outside, filepath.Join(j.root.Name(), "symlink.txt")); e != nil {
		t.Fatal(e)
	}
	if e := os.Link(outside, filepath.Join(j.root.Name(), "hard.txt")); e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"../private.txt", "%2e%2e/private.txt", "management.p12", "server.properties", "symlink.txt", "hard.txt", "sub/../bad.txt", "secret.key"} {
		if _, e := j.ReadTextStudio(name); !errors.Is(e, Denied) {
			t.Fatalf("read %s %v", name, e)
		}
		if e := j.WriteTextStudio(TextWrite{Path: name, Content: "safe", CreateIfAbsent: true}); !errors.Is(e, Denied) {
			t.Fatalf("create %s %v", name, e)
		}
	}
	if e := j.WriteTextStudio(TextWrite{Path: "big.txt", Content: strings.Repeat("x", TextLimit+1), CreateIfAbsent: true}); !errors.Is(e, Invalid) {
		t.Fatal(e)
	}
	if e := j.WriteTextStudio(TextWrite{Path: "nul.txt", Content: "x\x00", CreateIfAbsent: true}); !errors.Is(e, Invalid) {
		t.Fatal(e)
	}
	if e := j.WriteTextStudio(TextWrite{Path: "secret.txt", Content: j.secret, CreateIfAbsent: true}); !errors.Is(e, Denied) {
		t.Fatal(e)
	}
	p := filepath.Join(j.root.Name(), "hidden.txt")
	if e := os.WriteFile(p, []byte(j.secret), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e := j.ReadTextStudio("hidden.txt"); !errors.Is(e, Denied) {
		t.Fatal(e)
	}
	out, e := os.ReadFile(outside)
	if e != nil || string(out) != "outside" {
		t.Fatalf("%s %v", out, e)
	}
	studio, e := j.ListStudio("")
	if e != nil {
		t.Fatal(e)
	}
	found := false
	for _, i := range studio.Entries {
		if i.Name == "hidden.txt" {
			_, e := time.Parse(time.RFC3339Nano, i.ModifiedAt)
			found = e == nil
		}
	}
	if !found {
		t.Fatal("missing observed modified timestamp")
	}
	noStudioTemps(t, j.root.Name())
}
