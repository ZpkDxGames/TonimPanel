package files

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/klauspost/compress/zstd"
	"golang.org/x/sys/unix"
	"io"
	"os"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

const maxWorld = 16 << 30
const maxEntries = 100000

var job sync.Mutex
var archiveName = regexp.MustCompile(`^[a-f0-9]{32}\.tar\.zst$`)

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func dimension(n string) string {
	if strings.HasSuffix(n, "_nether") {
		return "DIM-1"
	}
	if strings.HasSuffix(n, "_the_end") {
		return "DIM1"
	}
	return ""
}
func (j *PathJail) worldCandidate(name string) bool {
	if !j.safe(name) || path.Base(name) != name {
		return false
	}
	switch strings.ToLower(name) {
	case "plugins", "mods", "logs", "config", "libraries", "versions", "cache":
		return false
	}
	return true
}
func (j *PathJail) world(name string) bool {
	return j.worldCandidate(name) && hasWorldMarker(j.root, name+"/", name)
}
func hasWorldMarker(root *os.File, prefix, worldName string) bool {
	f, e := regular(root, prefix+"level.dat")
	if os.IsNotExist(e) && dimension(worldName) != "" {
		f, e = directory(root, prefix+dimension(worldName))
	}
	if e != nil {
		return false
	}
	f.Close()
	return true
}
func (j *PathJail) record(v *os.File, n string) (Backup, error) {
	var b Backup
	if !archiveName.MatchString(n) {
		return b, Denied
	}
	data, e := read(v, n+".json")
	if e != nil {
		return b, e
	}
	if json.Unmarshal(data, &b) != nil || b.Name != n || !j.safe(b.World) || path.Base(b.World) != b.World {
		return b, Denied
	}
	return b, nil
}
func (j *PathJail) Backups(v *os.File) (Backups, error) {
	out := Backups{[]Backup{}, []string{}}
	l, e := j.List("")
	if e != nil {
		return out, e
	}
	for _, i := range l.Entries {
		if i.Directory && j.world(i.Name) {
			out.Worlds = append(out.Worlds, i.Name)
		}
	}
	names, e := v.Readdirnames(10001)
	if e != nil && e != io.EOF || len(names) > 10000 {
		return out, Invalid
	}
	for _, n := range names {
		if !archiveName.MatchString(n) {
			continue
		}
		b, e := j.record(v, n)
		if e != nil {
			return out, e
		}
		out.Items = append(out.Items, b)
	}
	sort.Slice(out.Items, func(i, k int) bool { return out.Items[i].Timestamp > out.Items[k].Timestamp })
	return out, nil
}

type archiveContextReader struct {
	ctx context.Context
	r   io.Reader
}

func (r archiveContextReader) Read(b []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.r.Read(b)
}
func digest(f *os.File) (string, uint64, error) {
	return digestContext(context.Background(), f)
}
func digestContext(ctx context.Context, f *os.File) (string, uint64, error) {
	h := sha256.New()
	n, e := io.Copy(h, archiveContextReader{ctx, io.LimitReader(f, maxWorld+(1<<30)+1)})
	if e != nil || n > maxWorld+(1<<30) {
		return "", 0, Invalid
	}
	_, e = f.Seek(0, 0)
	return fmt.Sprintf("%x", h.Sum(nil)), uint64(n), e
}
func verified(v *os.File, b Backup) (*os.File, error) {
	return verifiedContext(context.Background(), v, b)
}
func verifiedContext(ctx context.Context, v *os.File, b Backup) (*os.File, error) {
	f, e := regular(v, b.Name)
	if e != nil {
		return nil, e
	}
	hash, n, e := digestContext(ctx, f)
	if e != nil || hash != b.SHA || n != b.Size {
		f.Close()
		return nil, Conflict
	}
	return f, nil
}
func (j *PathJail) Download(v *os.File, name string) (*os.File, error) {
	if !job.TryLock() {
		return nil, Conflict
	}
	defer job.Unlock()
	b, e := j.record(v, name)
	if e != nil {
		return nil, e
	}
	return verified(v, b)
}
func (j *PathJail) permitted(n string) bool { return j.safe(n) && strings.Count(n, "/") < 48 }

// Walk only directory handles. An absent writer preflights a restore destination.
func (j *PathJail) walk(world string, w *tar.Writer) error {
	count := 0
	left := int64(maxWorld)
	buf := make([]byte, 65536+max(5, len(j.secret)))
	var visit func(string) error
	visit = func(prefix string) error {
		dir, e := directory(j.root, world+"/"+prefix)
		if e != nil {
			return e
		}
		defer dir.Close()
		for {
			names, e := dir.Readdirnames(128)
			if e == io.EOF {
				return nil
			}
			if e != nil {
				return e
			}
			for _, name := range names {
				n := prefix + name
				count++
				if count > maxEntries || !j.permitted(n) {
					return Denied
				}
				f, e := open(dir, name, unix.O_RDONLY, 0)
				if e != nil {
					return e
				}
				info, e := f.Stat()
				if e != nil {
					f.Close()
					return e
				}
				if info.IsDir() {
					f.Close()
					if w != nil {
						if e = w.WriteHeader(&tar.Header{Name: n, Typeflag: tar.TypeDir, Mode: 0700}); e != nil {
							return e
						}
					}
					if e = visit(n + "/"); e != nil {
						return e
					}
					continue
				}
				left -= info.Size()
				if left < 0 {
					f.Close()
					return Invalid
				}
				if w != nil {
					e = w.WriteHeader(&tar.Header{Name: n, Typeflag: tar.TypeReg, Mode: 0600, Size: info.Size()})
					remain := info.Size()
					tail := 0
					for e == nil && remain > 0 {
						k := int(min(65536, remain))
						_, e = io.ReadFull(f, buf[tail:tail+k])
						if e != nil {
							break
						}
						if bytes.Contains(buf[:tail+k], []byte("mcp6_")) || j.secret != "" && bytes.Contains(buf[:tail+k], []byte(j.secret)) {
							e = Denied
							break
						}
						_, e = w.Write(buf[tail : tail+k])
						end := tail + k
						tail = min(end, max(5, len(j.secret)))
						copy(buf, buf[end-tail:end])
						remain -= int64(k)
					}
				}
				f.Close()
				if e != nil {
					return e
				}
			}
		}
	}
	return visit("")
}
func (j *PathJail) pack(v *os.File, b *Backup) error {
	h := sha256.New()
	err := atomic(v, b.Name, func(f *os.File) error {
		z, e := zstd.NewWriter(io.MultiWriter(f, h), zstd.WithEncoderConcurrency(1), zstd.WithEncoderLevel(zstd.SpeedFastest))
		if e != nil {
			return e
		}
		t := tar.NewWriter(z)
		e = j.walk(b.World, t)
		te := t.Close()
		ze := z.Close()
		if e != nil {
			return e
		}
		if te != nil {
			return te
		}
		if ze != nil {
			return ze
		}
		i, e := f.Stat()
		if e != nil {
			return e
		}
		b.SHA = fmt.Sprintf("%x", h.Sum(nil))
		b.Size = uint64(i.Size())
		return nil
	})
	return err
}
func (j *PathJail) unpack(stage, f *os.File, world string) error {
	z, e := zstd.NewReader(f, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(64<<20))
	if e != nil {
		return e
	}
	defer z.Close()
	r := &io.LimitedReader{R: z, N: maxWorld + (512 << 20)}
	t := tar.NewReader(r)
	left := int64(maxWorld)
	level := false
	for i := 0; ; i++ {
		h, e := t.Next()
		if e == io.EOF {
			break
		}
		if e != nil || i >= maxEntries || !j.permitted(h.Name) || h.Linkname != "" || h.Size < 0 || h.Size > left {
			return Denied
		}
		left -= h.Size
		switch h.Typeflag {
		case tar.TypeDir:
			if h.Name == dimension(world) {
				level = true
			}
			parent, e := directory(stage, path.Dir(h.Name))
			if e != nil {
				return e
			}
			e = unix.Mkdirat(fd(parent), path.Base(h.Name), 0700)
			parent.Close()
			if e != nil {
				return e
			}
		case tar.TypeReg:
			out, e := open(stage, h.Name, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL, 0600)
			if e != nil {
				return e
			}
			_, e = io.CopyN(out, t, h.Size)
			if e == nil {
				e = out.Sync()
			}
			out.Close()
			if e != nil {
				return e
			}
			if h.Name == "level.dat" {
				level = true
			}
		default:
			return Denied
		}
	}
	if n, e := io.Copy(io.Discard, r); e != nil || n != 0 || !level || r.N == 0 {
		return Invalid
	}
	return stage.Sync()
}
func removeTree(parent *os.File, n string) {
	dir, e := directory(parent, n)
	if e != nil {
		return
	}
	defer dir.Close()
	for {
		names, e := dir.Readdirnames(128)
		if e != nil {
			break
		}
		for _, child := range names {
			if unix.Unlinkat(fd(dir), child, 0) == unix.EISDIR {
				removeTree(dir, child)
			}
		}
	}
	unix.Unlinkat(fd(parent), n, unix.AT_REMOVEDIR)
}
func (j *PathJail) restore(b Backup, f *os.File) error {
	if !j.world(b.World) {
		return Denied
	}
	if e := j.walk(b.World, nil); e != nil {
		return e
	}
	tmp := ".restore-" + random()
	if e := unix.Mkdirat(fd(j.root), tmp, 0700); e != nil {
		return e
	}
	defer removeTree(j.root, tmp)
	stage, e := directory(j.root, tmp)
	if e != nil {
		return e
	}
	defer stage.Close()
	if e = j.unpack(stage, f, b.World); e != nil {
		return e
	}
	return unix.Renameat2(fd(j.root), tmp, fd(j.root), b.World, unix.RENAME_EXCHANGE)
}

// CreateSnapshot produces and verifies exactly one new, immutable archive.
func (j *PathJail) CreateSnapshot(v *os.File, world string) (Backup, error) {
	if !job.TryLock() {
		return Backup{}, Conflict
	}
	defer job.Unlock()
	if !j.world(world) {
		return Backup{}, Denied
	}
	b := Backup{Name: random() + ".tar.zst", World: world, Timestamp: now()}
	if e := j.pack(v, &b); e != nil {
		return Backup{}, e
	}
	f, e := verified(v, b)
	if e != nil {
		unix.Unlinkat(fd(v), b.Name, 0)
		return Backup{}, e
	}
	f.Close()
	b.Verified = now()
	data, e := json.Marshal(b)
	if e == nil {
		e = save(v, b.Name+".json", data)
	}
	if e != nil {
		unix.Unlinkat(fd(v), b.Name, 0)
		return Backup{}, e
	}
	return b, nil
}

// VerifiedSnapshot opens the archive by its jailed identifier and checks its
// recorded digest. The caller owns the returned descriptor.
func (j *PathJail) VerifiedSnapshot(ctx context.Context, v *os.File, name string) (Backup, *os.File, error) {
	if !job.TryLock() {
		return Backup{}, nil, Conflict
	}
	defer job.Unlock()
	b, e := j.record(v, name)
	if e != nil {
		return Backup{}, nil, e
	}
	if b.Verified == "" {
		return Backup{}, nil, Conflict
	}
	f, e := verifiedContext(ctx, v, b)
	return b, f, e
}

func (j *PathJail) Run(v *os.File, a BackupAction, instance string, offline bool) error {
	if a.Operation == "create" {
		_, e := j.CreateSnapshot(v, a.Name)
		return e
	}
	if !job.TryLock() {
		return Conflict
	}
	defer job.Unlock()
	b, e := j.record(v, a.Name)
	if e != nil {
		return e
	}
	switch a.Operation {
	case "delete":
		if a.Confirm != b.Name {
			return Denied
		}
		f, e := regular(v, b.Name)
		if e != nil {
			return e
		}
		f.Close()
		if e = unix.Unlinkat(fd(v), b.Name, 0); e != nil {
			return e
		}
		return unix.Unlinkat(fd(v), b.Name+".json", 0)
	case "restore":
		if a.Confirm != instance {
			return Denied
		}
		if !offline {
			return Conflict
		}
	case "verify":
	default:
		return Invalid
	}
	f, e := verified(v, b)
	if e != nil {
		return e
	}
	defer f.Close()
	if a.Operation == "restore" {
		return j.restore(b, f)
	}
	b.Verified = now()
	labeled, e := withLabel(v, b)
	if e != nil {
		return e
	}
	data, e := json.Marshal(labeled)
	if e == nil {
		e = save(v, b.Name+".json", data)
	}
	return e
}

// Organize preserves opaque archive IDs. Display names never enter filesystem paths.
func (j *PathJail) Organize(v *os.File, a BackupAction, label string) error {
	if !job.TryLock() {
		return Conflict
	}
	defer job.Unlock()
	if (a.Operation != "clone" && a.Operation != "rename") || a.Confirm != a.Name {
		return Denied
	}
	if label == "" || len(label) > 80 || !utf8.ValidString(label) || strings.TrimSpace(label) != label ||
		!j.safe(label) || path.Base(label) != label || strings.Contains(label, "mcp6_") ||
		strings.ContainsFunc(label, unicode.IsControl) {
		return Invalid
	}
	b, e := j.record(v, a.Name)
	if e != nil {
		return e
	}
	src, e := verified(v, b)
	if e != nil {
		return e
	}
	defer src.Close()
	clone := a.Operation == "clone"
	if clone {
		b.Name = random() + ".tar.zst"
		b.Timestamp = now()
		e = atomic(v, b.Name, func(dst *os.File) error {
			n, err := io.CopyN(dst, src, int64(b.Size))
			if err != nil {
				return err
			}
			if uint64(n) != b.Size {
				return Invalid
			}
			if _, err = dst.Seek(0, 0); err != nil {
				return err
			}
			sum, size, err := digest(dst)
			if err != nil || sum != b.SHA || size != b.Size {
				return Conflict
			}
			return nil
		})
		if e != nil {
			return e
		}
	}

	b.Verified = now()
	raw, e := json.Marshal(labeledBackup(b, label))
	if e == nil {
		e = save(v, b.Name+".json", raw)
	}
	if e != nil && clone {
		unix.Unlinkat(fd(v), b.Name, 0)
	}
	return e
}

// V6BackupAction is opt-in; existing consumers still use BackupAction.
type V6BackupAction struct {
	Operation string `json:"operation"`
	Name      string `json:"name"`
	Confirm   string `json:"confirm_name"`
	Label     string `json:"label"`
}
type LabeledBackup struct {
	Name      string `json:"name"`
	World     string `json:"world"`
	SHA       string `json:"sha256"`
	Size      uint64 `json:"size"`
	Timestamp string `json:"timestamp"`
	Verified  string `json:"verified_at"`
	Label     string `json:"label"`
}

func labeledBackup(b Backup, label string) LabeledBackup {
	return LabeledBackup{b.Name, b.World, b.SHA, b.Size, b.Timestamp, b.Verified, label}
}

type Inventory struct {
	Items  []LabeledBackup `json:"items"`
	Worlds []string        `json:"worlds"`
	Vault  string          `json:"vault"`
}

func withLabel(v *os.File, b Backup) (LabeledBackup, error) {
	var meta struct {
		Label string `json:"label"`
	}
	data, e := read(v, b.Name+".json")
	if e != nil {
		return LabeledBackup{}, e
	}
	if e = json.Unmarshal(data, &meta); e != nil {
		return LabeledBackup{}, e
	}
	return labeledBackup(b, meta.Label), nil
}
func (j *PathJail) Inventory(v *os.File) (Inventory, error) {
	list, e := j.Backups(v)
	if e != nil {
		return Inventory{}, e
	}
	out := Inventory{[]LabeledBackup{}, list.Worlds, v.Name()}
	for _, b := range list.Items {
		item, e := withLabel(v, b)
		if e != nil {
			return Inventory{}, e
		}
		out.Items = append(out.Items, item)
	}
	return out, nil
}
