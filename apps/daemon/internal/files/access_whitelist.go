package files

// This capability is deliberately a fixed-file operation. It does not accept
// paths, follow links, create absent whitelists or modify authentication policy.
import (
	"bytes"
	"errors"
	"io"
	"os"
	"syscall"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const nicknameWhitelistJAR = "plugins/TonimNameWhitelist.jar"
const nicknameWhitelistDirectory = "plugins/tonimnamewhitelist"
const nicknameWhitelistFile = "players.txt"

func (j *PathJail) nicknameWhitelistDir() (*os.File, error) {
	if j.bedrock {
		return nil, Denied
	}
	// Configuring this known capability does not prove the plugin is loaded.
	// A missing, linked or obviously unsafe JAR must nevertheless fail closed.
	jar, err := regular(j.root, nicknameWhitelistJAR)
	if err != nil {
		return nil, err
	}
	jarInfo, err := jar.Stat()
	jar.Close()
	if err != nil || jarInfo.Size() <= 0 || jarInfo.Mode().Perm()&0022 != 0 {
		return nil, Denied
	}
	dir, err := directory(j.root, nicknameWhitelistDirectory)
	if err != nil {
		return nil, err
	}
	info, err := dir.Stat()
	if err != nil || int(info.Sys().(*syscall.Stat_t).Uid) != os.Geteuid() || info.Mode().Perm()&0022 != 0 {
		dir.Close()
		return nil, Denied
	}
	return dir, nil
}

func whitelistPrivate(info os.FileInfo) bool {
	stat := info.Sys().(*syscall.Stat_t)
	return info.Mode().IsRegular() && info.Mode().Perm() == 0600 && info.Mode()&(os.ModeSetuid|os.ModeSetgid|os.ModeSticky) == 0 && stat.Nlink == 1 && int(stat.Uid) == os.Geteuid()
}

func sameWhitelistMetadata(a, b os.FileInfo) bool {
	if !os.SameFile(a, b) || a.Mode() != b.Mode() || a.Size() != b.Size() {
		return false
	}
	x, y := a.Sys().(*syscall.Stat_t), b.Sys().(*syscall.Stat_t)
	return x.Uid == y.Uid && x.Gid == y.Gid && x.Mtim == y.Mtim && x.Ctim == y.Ctim && x.Nlink == y.Nlink
}

func readNicknameWhitelist(dir *os.File) ([]byte, os.FileInfo, error) {
	file, err := regular(dir, nicknameWhitelistFile)
	if err != nil {
		return nil, nil, err
	}
	defer file.Close()
	before, err := file.Stat()
	if err != nil || !whitelistPrivate(before) {
		return nil, nil, Denied
	}
	data, err := io.ReadAll(io.LimitReader(file, TextLimit+1))
	if err != nil || len(data) > TextLimit || !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return nil, nil, Invalid
	}
	after, err := file.Stat()
	if err != nil || !sameWhitelistMetadata(before, after) {
		return nil, nil, Conflict
	}
	return data, after, nil
}

func (j *PathJail) sameNicknameWhitelistDir(pinned *os.File) bool {
	other, err := j.nicknameWhitelistDir()
	if err != nil {
		return false
	}
	defer other.Close()
	a, e := pinned.Stat()
	b, f := other.Stat()
	return e == nil && f == nil && os.SameFile(a, b)
}

func (j *PathJail) ReadNicknameWhitelist() ([]byte, error) {
	dir, err := j.nicknameWhitelistDir()
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	if err = unix.Flock(fd(dir), unix.LOCK_SH|unix.LOCK_NB); err != nil {
		return nil, Conflict
	}
	data, _, err := readNicknameWhitelist(dir)
	if err == nil && !j.sameNicknameWhitelistDir(dir) {
		err = Conflict
	}
	return data, err
}

// TransformNicknameWhitelist executes one compare-and-replace operation inside
// the manager reservation and an advisory parent-directory lock. Other writers
// using this capability serialize, and independent edits detected before rename
// cause a conflict. External tools must not edit concurrently: an uncooperative
// writer can still race POSIX rename. Post-rename verification never blind-retries.
func (j *PathJail) TransformNicknameWhitelist(transform func([]byte) ([]byte, error)) ([]byte, error) {
	dir, err := j.nicknameWhitelistDir()
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	if err = unix.Flock(fd(dir), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		return nil, Conflict
	}
	before, original, err := readNicknameWhitelist(dir)
	if err != nil {
		return nil, err
	}
	candidate, err := transform(bytes.Clone(before))
	if err != nil {
		return nil, err
	}
	if len(candidate) > TextLimit || !utf8.Valid(candidate) || bytes.IndexByte(candidate, 0) >= 0 || bytes.Equal(before, candidate) {
		return nil, Invalid
	}
	tmp := ".write-" + random()
	file, err := open(dir, tmp, unix.O_RDWR|unix.O_CREAT|unix.O_EXCL, 0600)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	defer unix.Unlinkat(fd(dir), tmp, 0)
	// Preserve original permissions and group. No root privilege is requested;
	// a group the daemon cannot preserve causes failure before rename.
	prior := original.Sys().(*syscall.Stat_t)
	current, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if current.Sys().(*syscall.Stat_t).Gid != prior.Gid {
		if err = file.Chown(-1, int(prior.Gid)); err != nil {
			return nil, err
		}
	}
	if err = file.Chmod(original.Mode().Perm()); err != nil {
		return nil, err
	}
	if n, err := file.Write(candidate); err != nil || n != len(candidate) {
		return nil, errors.Join(err, io.ErrShortWrite)
	}
	if err = file.Sync(); err != nil {
		return nil, err
	}
	prepared, err := file.Stat()
	if err != nil || !whitelistPrivate(prepared) || prepared.Sys().(*syscall.Stat_t).Gid != prior.Gid {
		return nil, Denied
	}
	// Ensure the entry to rename still names the prepared descriptor.
	check, err := regular(dir, tmp)
	if err != nil {
		return nil, Conflict
	}
	temporary, err := check.Stat()
	check.Close()
	if err != nil || !sameWhitelistMetadata(prepared, temporary) || !j.sameNicknameWhitelistDir(dir) {
		return nil, Conflict
	}
	// Re-open the old entry through the same secure directory immediately prior
	// to replacement: content AND inode/ownership/mode/timestamps must still match.
	latest, named, err := readNicknameWhitelist(dir)
	if err != nil || !sameWhitelistMetadata(original, named) || !bytes.Equal(before, latest) {
		return nil, Conflict
	}
	if err = unix.Renameat(fd(dir), tmp, fd(dir), nicknameWhitelistFile); err != nil {
		return nil, err
	}
	if err = dir.Sync(); err != nil {
		return nil, Conflict // ambiguous persistence: never send a success/retry automatically
	}
	verified, after, err := readNicknameWhitelist(dir)
	if err != nil || !bytes.Equal(verified, candidate) || !os.SameFile(prepared, after) || after.Sys().(*syscall.Stat_t).Gid != prior.Gid || !j.sameNicknameWhitelistDir(dir) {
		return nil, Conflict
	}
	return verified, nil
}
