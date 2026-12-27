// Package files operates on directory handles pinned by the supervisor.
package files

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"golang.org/x/sys/unix"
	"io"
	"os"
	"path"
	"strings"
	"syscall"
	"unicode/utf8"
)

var Denied = errors.New("protected path or setting")
var Invalid = errors.New("invalid content")
var Conflict = errors.New("stale or busy")

const TextLimit = 1 << 20
const JarLimit = 256 << 20

type PathJail struct {
	root    *os.File
	secret  string
	bedrock bool
}

func New(root *os.File, secret string) *PathJail { return &PathJail{root: root, secret: secret} }
func NewBedrock(root *os.File) *PathJail         { return &PathJail{root: root, bedrock: true} }
func (j *PathJail) WorldRoot() (*PathJail, func(), error) {
	if !j.bedrock {
		return j, func() {}, nil
	}
	f, e := directory(j.root, "worlds")
	if e != nil {
		return nil, nil, e
	}
	return New(f, ""), func() { f.Close() }, nil
}
func random() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func valid(name string) bool {
	if name == "" || len(name) > 2048 || !utf8.ValidString(name) || strings.ContainsAny(name, "\\%\x00\r\n:") || strings.Contains(name, "..") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || part[0] == '.' || len(part) > 255 || part != strings.TrimSpace(part) {
			return false
		}
		lower := strings.ToLower(part)
		if strings.Contains(lower, "forwarding.secret") || strings.HasPrefix(lower, "velocity.toml") || strings.HasSuffix(lower, ".secret") || strings.Contains(lower, "management.p12") || strings.HasPrefix(lower, "server.properties") || lower == "eula.txt" || strings.HasSuffix(lower, ".p12") || strings.HasSuffix(lower, ".pem") || strings.HasSuffix(lower, ".key") {
			return false
		}
	}
	return true
}
func fd(f *os.File) int { return int(f.Fd()) }
func open(dir *os.File, name string, flags int, mode uint64) (*os.File, error) {
	n, err := unix.Openat2(fd(dir), name, &unix.OpenHow{Flags: uint64(flags | unix.O_CLOEXEC | unix.O_NONBLOCK), Mode: mode, Resolve: unix.RESOLVE_BENEATH | unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS | unix.RESOLVE_NO_XDEV})
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return nil, err
		}
		return nil, Denied
	}
	f := os.NewFile(uintptr(n), name)
	i, err := f.Stat()
	if err != nil || !i.IsDir() && (!i.Mode().IsRegular() || i.Sys().(*syscall.Stat_t).Nlink != 1) {
		f.Close()
		return nil, Denied
	}
	return f, nil
}
func directory(root *os.File, name string) (*os.File, error) {
	return open(root, name, unix.O_RDONLY|unix.O_DIRECTORY, 0)
}
func regular(root *os.File, name string) (*os.File, error) {
	f, err := open(root, name, unix.O_RDONLY, 0)
	if err != nil {
		return nil, err
	}
	i, err := f.Stat()
	if err != nil || !i.Mode().IsRegular() {
		f.Close()
		return nil, Denied
	}
	return f, nil
}
func read(root *os.File, name string) ([]byte, error) {
	f, err := regular(root, name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, TextLimit+1))
	if err != nil || len(b) > TextLimit || !utf8.Valid(b) || strings.IndexByte(string(b), 0) >= 0 {
		return nil, Invalid
	}
	return b, nil
}

// Only internal callers may supply a protected basename. Resolve the parent once.
func atomic(root *os.File, name string, write func(*os.File) error) error {
	dir, err := directory(root, path.Dir(name))
	if err != nil {
		return err
	}
	defer dir.Close()
	base := path.Base(name)
	prev, err := regular(dir, base)
	if err == nil {
		prev.Close()
	} else if !errors.Is(err, unix.ENOENT) {
		return err
	}
	tmp := ".write-" + random()
	f, err := open(dir, tmp, unix.O_RDWR|unix.O_CREAT|unix.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer unix.Unlinkat(fd(dir), tmp, 0)
	defer f.Close()
	if err = write(f); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	return unix.Renameat(fd(dir), tmp, fd(dir), base)
}
func save(root *os.File, name string, data []byte) error {
	return atomic(root, name, func(f *os.File) error { _, err := f.Write(data); return err })
}
func (j *PathJail) safe(name string) bool {
	return valid(name) && (j.secret == "" || !strings.Contains(name, j.secret))
}
func (j *PathJail) Text(name string) (string, error) {
	// Keep the legacy response shape, but share the same protected text/path
	// policy and pinned observation as the revisioned read.
	v, err := j.ReadTextStudio(name)
	return v.Content, err
}
func textFile(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".txt", ".log", ".json", ".toml", ".yml", ".yaml", ".cfg", ".conf", ".properties", ".md":
		return true
	}
	return false
}
func (j *PathJail) Write(name, value string) error {
	if j.bedrock && strings.HasPrefix(name, "worlds/") || !j.safe(name) || !textFile(name) {
		return Denied
	}
	if len(value) > TextLimit || !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
		return Invalid
	}
	return j.WriteTextStudio(TextWrite{Path: name, Content: value, CreateIfAbsent: true})
}
func (j *PathJail) Delete(name string, confirm bool) error {
	if j.bedrock && strings.HasPrefix(name, "worlds/") || !confirm || !j.studioSafePath(name) || !textFile(name) {
		return Denied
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
	f, e := regular(dir, base)
	if e != nil {
		return e
	}
	defer f.Close()
	value, stat, e := readStudio(f)
	if e != nil {
		return e
	}
	if j.protectedMetadata(value) {
		return Denied
	}
	if !studioParentStill(j.root, parent, p) || !studioCurrent(dir, base, stat) {
		return Conflict
	}
	// Legacy confirmed delete has no client revision or atomic CAS unlink.
	// As with update, an uncooperative writer can race the final path check.
	return unix.Unlinkat(fd(dir), base, 0)
}
