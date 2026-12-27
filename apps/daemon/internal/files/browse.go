package files

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"golang.org/x/sys/unix"
	"io"
	"os"
	"path"
	"sort"
	"strings"
	"time"
)

type StudioItem struct {
	Name       string `json:"name"`
	Directory  bool   `json:"directory"`
	Size       uint64 `json:"size"`
	Editable   bool   `json:"editable"`
	ModifiedAt string `json:"modified_at"`
}
type StudioListing struct {
	Entries []StudioItem `json:"entries"`
}

func (j *PathJail) List(name string) (Listing, error) {
	studio, e := j.ListStudio(name)
	out := Listing{Entries: []Item{}}
	if e != nil {
		return out, e
	}
	for _, i := range studio.Entries {
		out.Entries = append(out.Entries, Item{i.Name, i.Directory, i.Size, i.Editable})
	}
	return out, nil
}
func (j *PathJail) ListStudio(name string) (StudioListing, error) {
	result := StudioListing{Entries: []StudioItem{}}
	if name == "" {
		name = "."
	} else if !j.studioSafePath(name) {
		return result, Denied
	}
	dir, e := directory(j.root, name)
	if e != nil {
		return result, e
	}
	defer dir.Close()
	entries, e := dir.ReadDir(10001)
	if e != nil && e != io.EOF || len(entries) > 10000 {
		return result, Invalid
	}
	for _, entry := range entries {
		n := entry.Name()
		if !j.studioSafePath(n) {
			continue
		}
		f, e := open(dir, n, unix.O_RDONLY, 0)
		if e != nil {
			continue
		}
		info, e := f.Stat()
		f.Close()
		if e != nil {
			continue
		}
		result.Entries = append(result.Entries, StudioItem{n, info.IsDir(), uint64(info.Size()), !info.IsDir() && textFile(n) && info.Size() <= TextLimit, info.ModTime().UTC().Format(time.RFC3339Nano)})
	}
	sort.Slice(result.Entries, func(i, k int) bool { return result.Entries[i].Name < result.Entries[k].Name })
	return result, nil
}
func Folder(software string) string {
	switch strings.ToLower(software) {
	case "paper", "velocity":
		return "plugins"
	case "fabric", "neoforge":
		return "mods"
	}
	return ""
}
func (j *PathJail) Upload(folder, name string, r io.Reader) error {
	if !j.safe(name) || path.Base(name) != name || !strings.HasSuffix(name, ".jar") {
		return Denied
	}
	if name != "server.jar" {
		if folder != "plugins" && folder != "mods" {
			return Denied
		}
		if e := unix.Mkdirat(fd(j.root), folder, 0700); e != nil && !errors.Is(e, unix.EEXIST) {
			return e
		}
		name = folder + "/" + name
	}
	return atomic(j.root, name, func(f *os.File) error {
		n, e := io.Copy(f, io.LimitReader(r, JarLimit+1))
		if e != nil || n > JarLimit || n < 4 {
			return Invalid
		}
		var magic [4]byte
		if _, e = f.ReadAt(magic[:], 0); e != nil || string(magic[:]) != "PK\x03\x04" {
			return Invalid
		}
		archive, e := zip.NewReader(f, n)
		if e != nil || len(archive.File) == 0 {
			return Invalid
		}
		return nil
	})
}
func version(f *os.File, size int64) string {
	if size > JarLimit {
		return ""
	}
	z, e := zip.NewReader(f, size)
	if e != nil {
		return ""
	}
	for _, item := range z.File {
		switch item.Name {
		case "plugin.yml", "paper-plugin.yml", "fabric.mod.json", "META-INF/neoforge.mods.toml", "META-INF/MANIFEST.MF":
		default:
			continue
		}
		r, e := item.Open()
		if e != nil {
			continue
		}
		b, e := io.ReadAll(io.LimitReader(r, 65536))
		r.Close()
		if e != nil {
			continue
		}
		var metadata struct{ Version string }
		if json.Unmarshal(b, &metadata) == nil && len(metadata.Version) < 96 && metadata.Version != "" {
			return metadata.Version
		}
		for _, line := range strings.Split(string(b), "\n") {
			for _, prefix := range []string{"version:", "version=", "Implementation-Version:"} {
				if strings.HasPrefix(line, prefix) && len(line) < 96 {
					return strings.Trim(strings.TrimSpace(strings.TrimPrefix(line, prefix)), "\"'")
				}
			}
		}
	}
	return ""
}
func (j *PathJail) Mods(folder string) (Mods, error) {
	v := Mods{Folder: folder, Items: []Mod{}}
	for _, prefix := range []string{"", folder} {
		if prefix == "" && len(v.Items) > 0 {
			continue
		}
		list, e := j.List(prefix)
		if errors.Is(e, unix.ENOENT) {
			continue
		}
		if e != nil {
			return v, e
		}
		for _, item := range list.Entries {
			name := item.Name
			if item.Directory || prefix == "" && name != "server.jar" || !strings.HasSuffix(strings.TrimSuffix(name, ".disabled"), ".jar") {
				continue
			}
			f, e := regular(j.root, path.Join(prefix, name))
			if e != nil {
				return v, e
			}
			label := version(f, int64(item.Size))
			f.Close()
			if j.secret != "" && strings.Contains(label, j.secret) {
				label = ""
			}
			v.Items = append(v.Items, Mod{name, label, strings.HasSuffix(name, ".jar"), item.Size})
		}
		if folder == "" {
			break
		}
	}
	return v, nil
}
func (j *PathJail) Toggle(folder, name string) error {
	if folder == "" || !j.safe(name) || path.Base(name) != name || !strings.HasSuffix(strings.TrimSuffix(name, ".disabled"), ".jar") {
		return Denied
	}
	dir, e := directory(j.root, folder)
	if e != nil {
		return e
	}
	defer dir.Close()
	f, e := regular(dir, name)
	if e != nil {
		return e
	}
	f.Close()
	target := strings.TrimSuffix(name, ".disabled")
	if target == name {
		target += ".disabled"
	}
	return unix.Renameat2(fd(dir), name, fd(dir), target, unix.RENAME_NOREPLACE)
}
