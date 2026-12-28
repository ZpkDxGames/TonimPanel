package files

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func fixture(t *testing.T) *PathJail {
	root := t.TempDir()
	f, e := os.Open(root)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { f.Close() })
	return New(f, "fixture-private-value")
}
func TestJail(t *testing.T) {
	j := fixture(t)
	external := filepath.Join(t.TempDir(), "outside.txt")
	if e := os.WriteFile(external, []byte("safe"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := os.Link(external, filepath.Join(j.root.Name(), "hard.txt")); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(external, filepath.Join(j.root.Name(), "link.txt")); e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"../outside.txt", "%2e%2e/outside.txt", "/outside.txt", "test\x00.txt", "link.txt", "hard.txt", "management.p12", "server.properties", "eula.txt", "a//b.txt", "a/./b.txt"} {
		_, e := j.Text(name)
		if !errors.Is(e, Denied) || !errors.Is(j.WriteTextStudio(TextWrite{Path: name, Content: "bad", CreateIfAbsent: true}), Denied) || !errors.Is(j.Delete(name, true), Denied) {
			t.Fatal(name)
		}
	}
	if b, e := os.ReadFile(external); e != nil || string(b) != "safe" {
		t.Fatal("escaped jail")
	}
	if e := j.WriteTextStudio(TextWrite{Path: "test.txt", Content: "hello", CreateIfAbsent: true}); e != nil {
		t.Fatal(e)
	}
	if e := j.Delete("test.txt", false); !errors.Is(e, Denied) {
		t.Fatal("missing confirmation")
	}
}
func TestVelocityForwardingSecret(t *testing.T) {
	j := fixture(t)
	for _, n := range []string{"forwarding.secret", "velocity.toml", "forwarding.secret.txt"} {
		if _, e := j.Text(n); e != Denied || j.WriteTextStudio(TextWrite{Path: n, Content: "x", CreateIfAbsent: true}) != Denied || j.Delete(n, true) != Denied {
			t.Fatal(n)
		}
	}
	if Folder("velocity") != "plugins" {
		t.Fatal("plugins")
	}
	if validate("online-mode", "false") != nil || validate("online-mode", "1") == nil || defaults["online-mode"] != "true" {
		t.Fatal("online mode")
	}
}
func TestDimensions(t *testing.T) {
	for n, d := range map[string]string{"world_nether": "DIM-1", "world_the_end": "DIM1"} {
		j := fixture(t)
		v, e := os.Open(t.TempDir())
		if e != nil {
			t.Fatal(e)
		}
		defer v.Close()
		base := filepath.Join(j.root.Name(), n, d)
		if e = os.MkdirAll(base, 0700); e != nil {
			t.Fatal(e)
		}
		target := filepath.Join(base, "forwarding.secret")
		if e = os.WriteFile(target, nil, 0600); e != nil {
			t.Fatal(e)
		}
		act := BackupAction{"create", n, ""}
		if j.Run(v, act, "test", true) != Denied {
			t.Fatal("secret")
		}
		if e = os.Remove(target); e != nil {
			t.Fatal(e)
		}
		if e = j.Run(v, act, "test", true); e != nil {
			t.Fatal(e)
		}
		l, e := j.Backups(v)
		if e != nil || len(l.Items) != 1 {
			t.Fatal(e)
		}
		if e = j.Run(v, BackupAction{"restore", l.Items[0].Name, "test"}, "test", true); e != nil {
			t.Fatal(e)
		}
	}
}
