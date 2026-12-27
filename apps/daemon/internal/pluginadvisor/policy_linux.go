//go:build linux

package pluginadvisor

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

var policyDenied = errors.New("operator policy boundary unavailable")

func policyWithin(name, root string) bool {
	return name == root || strings.HasPrefix(name, strings.TrimSuffix(root, "/")+"/")
}
func policyAbsolute(s string) bool {
	if !filepath.IsAbs(s) || filepath.Clean(s) != s || len(s) > 4096 || !utf8.ValidString(s) || s == "/" {
		return false
	}
	parts := strings.Split(strings.TrimPrefix(s, "/"), "/")
	if len(parts) > 64 {
		return false
	}
	for _, part := range parts {
		if part == "" || len(part) > 255 {
			return false
		}
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return false
		}
	}
	return true
}
func policyStat(f *os.File) (unix.Stat_t, error) {
	var s unix.Stat_t
	e := unix.Fstat(int(f.Fd()), &s)
	return s, e
}
func policySame(a, b unix.Stat_t) bool {
	return a.Dev == b.Dev && a.Ino == b.Ino && a.Mode == b.Mode && a.Nlink == b.Nlink && a.Uid == b.Uid && a.Gid == b.Gid && a.Size == b.Size && a.Mtim == b.Mtim && a.Ctim == b.Ctim
}
func policyDir(s unix.Stat_t) bool {
	return s.Mode&unix.S_IFMT == unix.S_IFDIR && s.Mode&0022 == 0 && (s.Uid == 0 || s.Uid == uint32(os.Geteuid()))
}
func policyRegular(s unix.Stat_t) bool {
	return s.Mode&unix.S_IFMT == unix.S_IFREG && s.Mode&07777 == 0600 && s.Uid == uint32(os.Geteuid()) && s.Nlink == 1 && s.Size > 0 && s.Size <= maxConfig
}
func policyOpen(root *os.File, name string, flags int, noMount bool) (*os.File, error) {
	resolve := uint64(unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS)
	if noMount {
		resolve |= unix.RESOLVE_NO_XDEV
	}
	// openat2 rejects O_PATH combined with O_NONBLOCK. Metadata-only handles
	// never open a FIFO's contents; the later readable open stays nonblocking.
	if flags&unix.O_PATH == 0 {
		flags |= unix.O_NONBLOCK
	}
	fd, e := unix.Openat2(int(root.Fd()), name, &unix.OpenHow{Flags: uint64(flags | unix.O_CLOEXEC), Resolve: resolve})
	if e != nil {
		return nil, e
	}
	return os.NewFile(uintptr(fd), "operator-policy descriptor"), nil
}
func readOperatorPolicy(configPath, managedRoot string) ([]byte, error) {
	base, e := os.Open("/")
	if e != nil {
		return nil, policyDenied
	}
	defer base.Close()
	return readPolicyAt(base, "/", configPath, managedRoot)
}

// Pin an anchor, the managed root, and every trusted config parent.
// Tests may use a private fixture anchor, never an HTTP request.
func readPolicyAt(base *os.File, anchor, configPath, managedRoot string) ([]byte, error) {
	if !policyAbsolute(configPath) || !policyAbsolute(managedRoot) || policyWithin(configPath, managedRoot) || !policyWithin(configPath, anchor) || !policyWithin(managedRoot, anchor) {
		return nil, policyDenied
	}
	rootStat, e := policyStat(base)
	if e != nil || !policyDir(rootStat) {
		return nil, policyDenied
	}
	rel := func(p string) string {
		v := strings.TrimPrefix(p, strings.TrimSuffix(anchor, "/")+"/")
		if p == anchor {
			return "."
		}
		return v
	}
	managed, e := policyOpen(base, rel(managedRoot), unix.O_PATH|unix.O_DIRECTORY, false)
	if e != nil {
		return nil, policyDenied
	}
	defer managed.Close()
	managedStat, e := policyStat(managed)
	if e != nil {
		return nil, policyDenied
	}
	// Config parent chain must be controlled by root/the daemon, with no
	// group/world write permission (including the POSIX ACL effective mask).
	dir := base
	for _, part := range strings.Split(rel(filepath.Dir(configPath)), "/") {
		if part == "." {
			continue
		}
		next, err := policyOpen(dir, part, unix.O_PATH|unix.O_DIRECTORY, false)
		if err != nil {
			if errors.Is(err, unix.ENOENT) {
				return nil, os.ErrNotExist
			}
			return nil, policyDenied
		}
		defer next.Close()
		s, err := policyStat(next)
		if err != nil || !policyDir(s) {
			return nil, policyDenied
		}
		dir = next
	}
	name := filepath.Base(configPath)
	node, e := policyOpen(dir, name, unix.O_PATH, false)
	if e != nil {
		if errors.Is(e, unix.ENOENT) {
			return nil, os.ErrNotExist
		}
		return nil, policyDenied
	}
	defer node.Close()
	before, e := policyStat(node)
	if e != nil || !policyRegular(before) {
		return nil, policyDenied
	}
	// Different devices cannot be aliases editable through the managed
	// jail (which forbids mount crossings). On a shared device, verify
	// both paths from their common pinned ancestor with NO_XDEV, rejecting
	// possible same-device bind-mount aliases without forbidding legitimate
	// separately mounted configuration/instance filesystems.
	if before.Dev == managedStat.Dev {
		common := filepath.Dir(configPath)
		for !policyWithin(managedRoot, common) {
			common = filepath.Dir(common)
		}
		commonDir, e := policyOpen(base, rel(common), unix.O_PATH|unix.O_DIRECTORY, false)
		if e != nil {
			return nil, policyDenied
		}
		defer commonDir.Close()
		cfgRel, e1 := filepath.Rel(common, configPath)
		managedRel, e2 := filepath.Rel(common, managedRoot)
		if e1 != nil || e2 != nil {
			return nil, policyDenied
		}
		cfgCheck, e := policyOpen(commonDir, cfgRel, unix.O_PATH, true)
		if e != nil {
			return nil, policyDenied
		}
		c, e := policyStat(cfgCheck)
		cfgCheck.Close()
		if e != nil || !policySame(before, c) {
			return nil, policyDenied
		}
		rootCheck, e := policyOpen(commonDir, managedRel, unix.O_PATH|unix.O_DIRECTORY, true)
		if e != nil {
			return nil, policyDenied
		}
		m, e := policyStat(rootCheck)
		rootCheck.Close()
		if e != nil || m.Dev != managedStat.Dev || m.Ino != managedStat.Ino {
			return nil, policyDenied
		}
	}
	f, e := policyOpen(dir, name, unix.O_RDONLY, false)
	if e != nil {
		return nil, policyDenied
	}
	defer f.Close()
	actual, e := policyStat(f)
	if e != nil || !policySame(before, actual) {
		return nil, policyDenied
	}
	data, e := io.ReadAll(io.LimitReader(f, maxConfig+1))
	if e != nil || len(data) > maxConfig || int64(len(data)) != before.Size || !utf8.Valid(data) {
		return nil, policyDenied
	}
	after, e := policyStat(f)
	if e != nil || !policySame(before, after) {
		return nil, policyDenied
	}
	// Resolve exact configured path again on the original pinned root.
	current, e := policyOpen(base, rel(configPath), unix.O_PATH, false)
	if e != nil {
		return nil, policyDenied
	}
	defer current.Close()
	end, e := policyStat(current)
	if e != nil || !policySame(after, end) {
		return nil, policyDenied
	}
	finalManaged, e := policyOpen(base, rel(managedRoot), unix.O_PATH|unix.O_DIRECTORY, false)
	if e != nil {
		return nil, policyDenied
	}
	defer finalManaged.Close()
	m, e := policyStat(finalManaged)
	if e != nil || m.Dev != managedStat.Dev || m.Ino != managedStat.Ino {
		return nil, policyDenied
	}
	return data, nil
}
