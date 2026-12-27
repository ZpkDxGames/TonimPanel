//go:build linux

package pluginadvisor

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOperatorPolicyBoundary(t *testing.T) {
	root := t.TempDir()
	if e := os.Chmod(root, 0700); e != nil {
		t.Fatal(e)
	}
	anchor, e := os.Open(root)
	if e != nil {
		t.Fatal(e)
	}
	defer anchor.Close()
	managed := filepath.Join(root, "managed")
	trusted := filepath.Join(root, "operator")
	for _, dir := range []string{managed, trusted} {
		if e = os.Mkdir(dir, 0700); e != nil {
			t.Fatal(e)
		}
	}
	config := filepath.Join(trusted, "advisor.json")
	b := standard()
	data, e := json.Marshal(configuration{true, []Binding{b}})
	if e != nil {
		t.Fatal(e)
	}
	save := func(name string) {
		t.Helper()
		if err := os.WriteFile(name, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	read := func(name, serverRoot string) ([]byte, error) { return readPolicyAt(anchor, root, name, serverRoot) }
	deny := func(label, name, serverRoot string) {
		t.Helper()
		if d, e := read(name, serverRoot); e == nil || len(d) != 0 {
			t.Fatalf("%s accepted", label)
		}
	}
	save(config)
	got, e := read(config, managed)
	if e != nil || string(got) != string(data) {
		t.Fatalf("trusted policy rejected: %v", e)
	}
	a := newAdvisor().loadPolicy(got)
	if r := a.Policy(b.SHA256, b.Platform, b.Minecraft); r.Status != "ready" {
		t.Fatal(r)
	}
	inside := filepath.Join(managed, "advisor.json")
	save(inside)
	deny("managed config", inside, managed)
	if r := New(inside, managed).Check(context.Background(), b.SHA256, b.Platform, b.Minecraft); r.Status != "unavailable" {
		t.Fatal(r)
	}
	if r := New(config).Policy(b.SHA256, b.Platform, b.Minecraft); r.Status != "unavailable" {
		t.Fatal("boundary unspecified", r)
	}
	if r := New("").Policy(b.SHA256, b.Platform, b.Minecraft); r.Status != "disabled" {
		t.Fatal(r)
	}
	deny("relative", "operator/advisor.json", managed)
	deny("unknown managed root", config, "")
	deny("nonexistent managed root", config, filepath.Join(root, "absent"))
	badAlias := filepath.Join(root, "managed-alias")
	if e = os.Symlink(managed, badAlias); e != nil {
		t.Fatal(e)
	}
	deny("managed through symlink", filepath.Join(badAlias, "advisor.json"), managed)
	deny("unverifiable managed root", config, badAlias)
	alias := filepath.Join(root, "trusted-alias")
	if e = os.Symlink(trusted, alias); e != nil {
		t.Fatal(e)
	}
	deny("trusted symlink parent", filepath.Join(alias, "advisor.json"), managed)
	link := filepath.Join(trusted, "linked.json")
	if e = os.Symlink(config, link); e != nil {
		t.Fatal(e)
	}
	deny("final symlink", link, managed)
	hard := filepath.Join(trusted, "hard.json")
	if e = os.Link(config, hard); e != nil {
		t.Fatal(e)
	}
	deny("hardlink", config, managed)
	if e = os.Remove(hard); e != nil {
		t.Fatal(e)
	}
	if e = os.Chmod(config, 0640); e != nil {
		t.Fatal(e)
	}
	deny("wrong mode", config, managed)
	if e = os.Chmod(config, 0600); e != nil {
		t.Fatal(e)
	}
	if e = os.Chmod(trusted, 0770); e != nil {
		t.Fatal(e)
	}
	deny("writable parent", config, managed)
	if e = os.Chmod(trusted, 0700); e != nil {
		t.Fatal(e)
	}
	if d, e := read(filepath.Join(trusted, "missing.json"), managed); !errors.Is(e, os.ErrNotExist) || len(d) != 0 {
		t.Fatalf("missing policy: %v", e)
	}
	if e = os.WriteFile(config, []byte(strings.Repeat(" ", maxConfig+1)), 0600); e != nil {
		t.Fatal(e)
	}
	deny("oversized", config, managed)
	if os.Geteuid() == 0 {
		save(config)
		if e = os.Chown(config, 12345, -1); e != nil {
			t.Fatal(e)
		}
		deny("wrong owner", config, managed)
	}
}
