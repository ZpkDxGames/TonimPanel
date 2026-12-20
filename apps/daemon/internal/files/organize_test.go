package files

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOrganize(t *testing.T) {
	root := t.TempDir()
	vault := t.TempDir()
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	must(os.Mkdir(root+"/world", 0700))
	must(os.WriteFile(root+"/world/level.dat", []byte("world data"), 0600))
	r, e := os.Open(root)
	must(e)
	defer r.Close()
	v, e := os.Open(vault)
	must(e)
	defer v.Close()
	j := New(r, "")
	must(j.Run(v, BackupAction{"create", "world", ""}, "Demo", true))
	list, e := j.Inventory(v)
	must(e)
	original := list.Items[0]
	id := original.Name
	if j.Organize(v, BackupAction{"rename", id, ""}, "oops") != Denied {
		t.Fatal("confirmation")
	}
	if j.Organize(v, BackupAction{"rename", id, id}, "../oops") != Invalid {
		t.Fatal("invalid label")
	}
	must(j.Organize(v, BackupAction{"rename", id, id}, "Morning"))
	must(j.Organize(v, BackupAction{"clone", id, id}, "Copy"))
	must(j.Run(v, BackupAction{"verify", id, ""}, "Demo", true))
	v2, e := os.Open(vault)
	must(e)
	defer v2.Close()
	list, e = j.Inventory(v2)
	must(e)
	if len(list.Items) != 2 {
		t.Fatal(list)
	}
	for _, b := range list.Items {
		if b.SHA != original.SHA || b.Size != original.Size || b.World != "world" {
			t.Fatal(b)
		}
		if b.Name == id {
			if b.Label != "Morning" {
				t.Fatal(b)
			}
			continue
		}
		if b.Label != "Copy" {
			t.Fatal(b)
		}
		must(j.Run(v, BackupAction{"delete", b.Name, b.Name}, "Demo", true))
		for _, suffix := range []string{"", ".json"} {
			if _, err := os.Stat(filepath.Join(vault, b.Name+suffix)); !os.IsNotExist(err) {
				t.Fatal("clone remains")
			}
		}
	}
	must(j.Run(v, BackupAction{"verify", id, ""}, "Demo", true))
	must(os.WriteFile(vault+"/"+id, []byte("damaged"), 0600))
	if j.Organize(v, BackupAction{"clone", id, id}, "Invalid") != Conflict {
		t.Fatal("unverified source")
	}
}
