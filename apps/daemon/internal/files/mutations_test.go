package files

import (
	"archive/zip"
	"bytes"
	"os"
	"strings"
	"testing"
)

func TestRevisionAndStaging(t *testing.T) {
	j := fixture(t)
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	locked := "management-server-secret=" + j.secret + "\nserver-port=25565\nserver-ip=127.0.0.1\n"
	must(save(j.root, "server.properties", []byte(locked+"motd=first\n")))
	s, e := j.Settings()
	must(e)
	p := Patch{s.Revision, []Property{{"motd", "second"}}}
	must(j.Update(p))
	if j.Update(p) != Conflict {
		t.Fatal("stale")
	}
	b, e := read(j.root, "server.properties")
	must(e)
	if string(b) != locked+"motd=second\n" {
		t.Fatal("changed controls")
	}
	if j.WriteTextStudio(TextWrite{Path: "huge.txt", Content: strings.Repeat("x", TextLimit+1), CreateIfAbsent: true}) != Invalid {
		t.Fatal("text cap")
	}
	if j.Upload("mods", "x.jar", strings.NewReader("PK\x03\x04bad")) != Invalid {
		t.Fatal("invalid JAR")
	}
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	f, e := w.Create("fabric.mod.json")
	must(e)
	_, e = f.Write([]byte(`{"version":"1.2"}`))
	must(e)
	must(w.Close())
	must(j.Upload("mods", "x.jar", &buf))
	must(j.Toggle("mods", "x.jar"))
	l, e := j.Mods("mods")
	must(e)
	if len(l.Items) != 1 || l.Items[0].Enabled || l.Items[0].Version != "1.2" {
		t.Fatal("mod state")
	}
	must(j.Toggle("mods", "x.jar.disabled"))
	i, e := os.Stat(j.root.Name() + "/mods/x.jar")
	must(e)
	if i.Mode().Perm() != 0600 {
		t.Fatal("JAR mode")
	}
}
