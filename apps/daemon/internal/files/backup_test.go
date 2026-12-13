package files

import (
	"archive/tar"
	"github.com/klauspost/compress/zstd"
	"os"
	"strings"
	"testing"
)

func TestWorldLifecycle(t *testing.T) {
	root := t.TempDir()
	vault := t.TempDir()
	r, e := os.Open(root)
	if e != nil {
		t.Fatal(e)
	}
	defer r.Close()
	v, e := os.Open(vault)
	if e != nil {
		t.Fatal(e)
	}
	defer v.Close()
	j := New(r, "fixture-secret")
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	world := root + "/world"
	must(os.MkdirAll(world+"/region", 0700))
	must(os.WriteFile(world+"/level.dat", []byte("one"), 0600))
	path := world + "/region/a"
	write := func(s string) { must(os.WriteFile(path, []byte(s), 0600)) }
	assert := func(s string) {
		t.Helper()
		b, e := os.ReadFile(path)
		must(e)
		if string(b) != s {
			t.Fatal("world changed")
		}
	}
	create := BackupAction{"create", "world", ""}
	write(strings.Repeat("x", 65532) + j.secret)
	if j.Run(v, create, "Demo", true) != Denied {
		t.Fatal("secret")
	}
	write("first")
	for _, n := range []string{"management.p12", "server.properties", "../world/.hidden"} {
		must(os.WriteFile(world+"/"+n, nil, 0600))
		if j.Run(v, create, "Demo", true) != Denied {
			t.Fatal(n)
		}
		must(os.Remove(world + "/" + n))
	}
	must(os.Symlink(root, world+"/alias"))
	if j.Run(v, create, "Demo", true) != Denied {
		t.Fatal("link")
	}
	must(os.Remove(world + "/alias"))
	must(os.Link(path, world+"/alias"))
	if j.Run(v, create, "Demo", true) != Denied {
		t.Fatal("hardlink")
	}
	must(os.Remove(world + "/alias"))
	job.Lock()
	e = j.Run(v, create, "Demo", true)
	job.Unlock()
	if e != Conflict {
		t.Fatal("concurrency")
	}
	must(j.Run(v, create, "Demo", true))
	l, e := j.Backups(v)
	must(e)
	if len(l.Items) != 1 || l.Items[0].Verified == "" {
		t.Fatal(l)
	}
	n := l.Items[0].Name
	must(j.Run(v, BackupAction{"verify", n, ""}, "Demo", true))
	write("changed")
	restore := BackupAction{"restore", n, "Demo"}
	if j.Run(v, restore, "Demo", false) != Conflict || j.Run(v, restore, "Different", true) != Denied {
		t.Fatal("restore authorization")
	}
	assert("changed")
	must(j.Run(v, restore, "Demo", true))
	assert("first")
	must(os.WriteFile(vault+"/"+n, []byte("bad"), 0600))
	write("keep")
	if j.Run(v, restore, "Demo", true) != Conflict {
		t.Fatal("digest")
	}
	assert("keep")
	if j.Run(v, BackupAction{"delete", n, ""}, "Demo", true) != Denied {
		t.Fatal("delete confirmation")
	}
	must(j.Run(v, BackupAction{"delete", n, n}, "Demo", true))
	for _, header := range []*tar.Header{{Name: "../outside"}, {Name: "management.p12"}, {Name: "link", Typeflag: tar.TypeSymlink, Linkname: "level.dat"}, {Name: "link", Typeflag: tar.TypeLink, Linkname: "level.dat"}, {Name: "level.dat"}} {
		f, e := os.CreateTemp(vault, "fixture")
		must(e)
		z, e := zstd.NewWriter(f, zstd.WithEncoderConcurrency(1))
		must(e)
		tw := tar.NewWriter(z)
		must(tw.WriteHeader(&tar.Header{Name: "level.dat"}))
		must(tw.WriteHeader(header))
		must(tw.Close())
		must(z.Close())
		_, e = f.Seek(0, 0)
		must(e)
		if j.restore(Backup{World: "world"}, f) == nil {
			t.Fatal("unsafe extraction")
		}
		f.Close()
		assert("keep")
	}
}
