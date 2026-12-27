package files

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

// TextStudio is an opt-in read shape. Revision is opaque to the client and
// binds exact bytes, path, pinned parent identity and file identity/metadata.
type TextStudio struct {
	Path     string `json:"path"`
	Content  string `json:"content"`
	Revision string `json:"revision"`
}
type TextWrite struct {
	Path             string `json:"path"`
	Content          string `json:"content"`
	ExpectedRevision string `json:"expected_revision"`
	CreateIfAbsent   bool   `json:"create_if_absent"`
}

var textRevision = regexp.MustCompile("^[a-f0-9]{64}$")

func (v TextStudio) ValidRevision() bool { return textRevision.MatchString(v.Revision) }

func (b TextWrite) ValidPrecondition() bool {
	return b.CreateIfAbsent && b.ExpectedRevision == "" || !b.CreateIfAbsent && textRevision.MatchString(b.ExpectedRevision)
}

func validTextData(s string) bool {
	return len(s) <= TextLimit && utf8.ValidString(s) && !strings.ContainsRune(s, 0)
}
func (j *PathJail) studioSafePath(s string) bool {
	return j.safe(s) && !j.protectedMetadata(s) && !strings.ContainsFunc(s, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Cf, r)
	})
}

func studioStat(f *os.File) (unix.Stat_t, error) {
	var s unix.Stat_t
	e := unix.Fstat(fd(f), &s)
	return s, e
}
func sameStudioFile(a, b unix.Stat_t) bool {
	return a.Dev == b.Dev && a.Ino == b.Ino && a.Mode == b.Mode && a.Uid == b.Uid && a.Gid == b.Gid && a.Nlink == b.Nlink && a.Size == b.Size && a.Mtim == b.Mtim && a.Ctim == b.Ctim
}
func sameStudioDir(a, b unix.Stat_t) bool { return a.Dev == b.Dev && a.Ino == b.Ino }
func studioRegular(s unix.Stat_t) bool {
	return s.Mode&unix.S_IFMT == unix.S_IFREG && s.Nlink == 1 && s.Size >= 0
}
func studioParentStill(root *os.File, parent string, initial unix.Stat_t) bool {
	current, e := directory(root, parent)
	if e != nil {
		return false
	}
	defer current.Close()
	s, e := studioStat(current)
	return e == nil && sameStudioDir(initial, s)
}
func readStudio(f *os.File) (string, unix.Stat_t, error) {
	before, e := studioStat(f)
	if e != nil || !studioRegular(before) {
		return "", before, Denied
	}
	if before.Size > TextLimit {
		return "", before, Invalid
	}
	if _, e = f.Seek(0, io.SeekStart); e != nil {
		return "", before, e
	}
	b, e := io.ReadAll(io.LimitReader(f, TextLimit+1))
	if e != nil {
		return "", before, e
	}
	after, e := studioStat(f)
	if e != nil || !sameStudioFile(before, after) || int64(len(b)) != before.Size {
		return "", before, Conflict
	}
	value := string(b)
	if !validTextData(value) {
		return "", before, Invalid
	}
	return value, before, nil
}
func studioRevision(name, value string, parent, file unix.Stat_t) string {
	h := sha256.New()
	// Delimit all metadata from arbitrary path/content using length+fixed
	// separators. Never return raw inode, owner or filesystem identifiers.
	fmt.Fprintf(h, "text-studio-v1|%d:%s|%d:%d|%d:%d:%d:%d:%d:%d:%d:%d:%d:%d:%d|", len(name), name, parent.Dev, parent.Ino, file.Dev, file.Ino, file.Mode, file.Uid, file.Gid, file.Nlink, file.Size, file.Mtim.Sec, file.Mtim.Nsec, file.Ctim.Sec, file.Ctim.Nsec)
	io.WriteString(h, value)
	return hex.EncodeToString(h.Sum(nil))
}
func studioCurrent(dir *os.File, base string, original unix.Stat_t) bool {
	check, e := regular(dir, base)
	if e != nil {
		return false
	}
	defer check.Close()
	s, e := studioStat(check)
	return e == nil && sameStudioFile(original, s)
}
func (j *PathJail) ReadTextStudio(name string) (TextStudio, error) {
	out := TextStudio{}
	if !j.studioSafePath(name) || !textFile(name) {
		return out, Denied
	}
	out.Path = name
	parent, base := path.Dir(name), path.Base(name)
	dir, e := directory(j.root, parent)
	if e != nil {
		return out, e
	}
	defer dir.Close()
	p, e := studioStat(dir)
	if e != nil {
		return out, e
	}
	f, e := regular(dir, base)
	if e != nil {
		return out, e
	}
	defer f.Close()
	value, s, e := readStudio(f)
	if e != nil {
		return out, e
	}
	if j.protectedMetadata(value) {
		return out, Denied
	}
	if !studioParentStill(j.root, parent, p) || !studioCurrent(dir, base, s) {
		return out, Conflict
	}
	out.Content = value
	out.Revision = studioRevision(name, value, p, s)
	return out, nil
}

// Copy only known text-file metadata. Unknown extended attributes fail closed,
// avoiding an atomic rename that silently discards security labels or custom
// policy. POSIX access ACLs are preserved exactly, including an absent ACL.
const studioACL = "system.posix_acl_access"

func listStudioAttrs(f *os.File) ([]string, error) {
	n, e := unix.Flistxattr(fd(f), nil)
	if errors.Is(e, unix.ENOTSUP) {
		return nil, nil
	}
	if e != nil || n < 0 || n > 65536 {
		return nil, Denied
	}
	if n == 0 {
		return nil, nil
	}
	b := make([]byte, n)
	k, e := unix.Flistxattr(fd(f), b)
	if e != nil || k < 0 || k > len(b) {
		return nil, Denied
	}
	return strings.FieldsFunc(string(b[:k]), func(r rune) bool { return r == 0 }), nil
}
func readStudioACL(f *os.File) ([]byte, error) {
	attrs, e := listStudioAttrs(f)
	if e != nil {
		return nil, e
	}
	found := false
	for _, a := range attrs {
		if a != studioACL {
			return nil, Denied
		}
		found = true
	}
	if !found {
		return nil, nil
	}
	n, e := unix.Fgetxattr(fd(f), studioACL, nil)
	if e != nil || n <= 0 || n > 65536 {
		return nil, Denied
	}
	b := make([]byte, n)
	k, e := unix.Fgetxattr(fd(f), studioACL, b)
	if e != nil || k != n {
		return nil, Denied
	}
	return b, nil
}
func applyStudioMetadata(f *os.File, s unix.Stat_t, acl []byte) error {
	current, e := studioStat(f)
	if e != nil {
		return Denied
	}
	if current.Uid != s.Uid || current.Gid != s.Gid {
		if e = unix.Fchown(fd(f), int(s.Uid), int(s.Gid)); e != nil {
			return Denied
		}
	}
	if e = unix.Fchmod(fd(f), s.Mode&0777); e != nil {
		return Denied
	}
	if acl != nil {
		if e = unix.Fsetxattr(fd(f), studioACL, acl, 0); e != nil {
			return Denied
		}
	} else {
		e = unix.Fremovexattr(fd(f), studioACL)
		if e != nil && !errors.Is(e, unix.ENODATA) && !errors.Is(e, unix.ENOTSUP) {
			return Denied
		}
	}
	check, e := studioStat(f)
	if e != nil || check.Mode&07777 != s.Mode&07777 || check.Uid != s.Uid || check.Gid != s.Gid {
		return Denied
	}
	actual, e := readStudioACL(f)
	if e != nil || string(acl) != string(actual) {
		return Denied
	}
	return nil
}
func (j *PathJail) WriteTextStudio(b TextWrite) error {
	name, value := b.Path, b.Content
	if j.bedrock && strings.HasPrefix(name, "worlds/") || !j.studioSafePath(name) || !textFile(name) {
		return Denied
	}
	if !validTextData(value) {
		return Invalid
	}
	if j.protectedMetadata(value) {
		return Denied
	}
	if !b.ValidPrecondition() {
		return Invalid
	}
	parent, base := path.Dir(name), path.Base(name)
	dir, e := directory(j.root, parent)
	if e != nil {
		return e
	}
	defer dir.Close()
	p, e := studioStat(dir)
	if e != nil {
		return e
	}
	var previous *os.File
	var original unix.Stat_t
	var oldValue string
	var acl []byte
	if b.CreateIfAbsent {
		if f, err := regular(dir, base); err == nil {
			f.Close()
			return Conflict
		} else if !errors.Is(err, unix.ENOENT) {
			return err
		}
	} else {
		// Require actual write authority on the previous inode, not merely
		// permission to rename files in its directory. Opening does not modify it.
		previous, e = open(dir, base, unix.O_RDWR, 0)
		if errors.Is(e, unix.ENOENT) {
			return Conflict
		}
		if e != nil {
			return e
		}
		defer previous.Close()
		oldValue, original, e = readStudio(previous)
		if e != nil {
			return e
		}
		if j.protectedMetadata(oldValue) {
			return Denied
		}
		if studioRevision(name, oldValue, p, original) != b.ExpectedRevision {
			return Conflict
		}
		if original.Mode&07000 != 0 || original.Mode&0222 == 0 {
			return Denied
		}
		acl, e = readStudioACL(previous)
		if e != nil {
			return e
		}
	}
	still := func() bool {
		if !studioParentStill(j.root, parent, p) {
			return false
		}
		if b.CreateIfAbsent {
			return true
		}
		// Re-read exact previous bytes on pinned descriptor followed by
		// current-path identity. A noncooperating writer after this last check
		// can still race rename(2); there is no POSIX compare-and-swap rename.
		current, s, err := readStudio(previous)
		return err == nil && current == oldValue && sameStudioFile(original, s) && studioCurrent(dir, base, s)
	}
	if !b.CreateIfAbsent && oldValue == value {
		if !still() {
			return Conflict
		}
		return nil // unchanged bytes and identity: do not replace or touch metadata
	}
	tmp := ".write-" + random()
	f, e := open(dir, tmp, unix.O_RDWR|unix.O_CREAT|unix.O_EXCL, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	defer unix.Unlinkat(fd(dir), tmp, 0)
	n, e := io.WriteString(f, value)
	if e != nil {
		return e
	}
	if n != len(value) {
		return io.ErrShortWrite
	}
	if b.CreateIfAbsent {
		// Explicit private mode even under a restrictive umask/default ACL.
		// Preserve the parent-inherited group; a zero group mask grants no
		// effective access to any inherited named ACL entries.
		if e = unix.Fchmod(fd(f), 0600); e != nil {
			return Denied
		}
	} else {
		if e = applyStudioMetadata(f, original, acl); e != nil {
			return e
		}
	}
	if e = f.Sync(); e != nil {
		return e
	}
	prepared, e := studioStat(f)
	if e != nil {
		return Conflict
	}
	if b.CreateIfAbsent && (!studioRegular(prepared) || prepared.Mode&07777 != 0600 || prepared.Uid != uint32(os.Geteuid())) {
		return Denied
	}
	if !still() || !studioCurrent(dir, tmp, prepared) {
		return Conflict
	}
	if b.CreateIfAbsent {
		e = unix.Renameat2(fd(dir), tmp, fd(dir), base, unix.RENAME_NOREPLACE)
		if errors.Is(e, unix.EEXIST) {
			return Conflict
		}
	} else {
		e = unix.Renameat(fd(dir), tmp, fd(dir), base)
	}
	if e != nil {
		return e
	}
	// A failed directory fsync after commit is an uncertain result: the
	// client must re-read rather than replaying a request automatically.
	return dir.Sync()
}
