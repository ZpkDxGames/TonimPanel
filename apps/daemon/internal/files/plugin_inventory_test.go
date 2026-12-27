package files

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type jarEntry struct{ name, body string }

func inventoryJar(t *testing.T, j *PathJail, filename string, entries ...jarEntry) string {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for _, entry := range entries {
		f, e := w.Create(entry.name)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = f.Write([]byte(entry.body)); e != nil {
			t.Fatal(e)
		}
	}
	if e := w.Close(); e != nil {
		t.Fatal(e)
	}
	name := filepath.Join(j.root.Name(), filepath.FromSlash(filename))
	if e := os.MkdirAll(filepath.Dir(name), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(name, b.Bytes(), 0600); e != nil {
		t.Fatal(e)
	}
	h := sha256.Sum256(b.Bytes())
	return hex.EncodeToString(h[:])
}
func TestPluginInventoryExactMetadata(t *testing.T) {
	j := fixture(t)
	hash := inventoryJar(t, j, "plugins/another-name.jar", jarEntry{"plugin.yml", "name: ExactPlugin\nversion: '2.1.0-SNAPSHOT+custom'\ndepend: [Vault, WorldEdit]\nsoftdepend:\n - PlaceholderAPI\n"})
	inventoryJar(t, j, "plugins/b.jar.disabled", jarEntry{"velocity-plugin.json", `{"id":"proxy","name":"Proxy Label","version":"4.0","dependencies":[{"id":"option","optional":true},{"id":"hard"}]}`})
	inventoryJar(t, j, "plugins/c.jar", jarEntry{"paper-plugin.yml", "name: PaperPlugin\nversion: '26.4.1'\ndependencies:\n  server:\n    Required:\n      load: BEFORE\n    Option:\n      required: false\n"}, jarEntry{"plugin.yml", "name: PaperPlugin\nversion: '26.4.1'\n"})
	inventoryJar(t, j, "server.jar", jarEntry{"plugin.yml", "name: NotTheLauncher\nversion: 2"})
	inventoryJar(t, j, "plugins/unknown.jar", jarEntry{"META-INF/MANIFEST.MF", "Implementation-Version: not-a-plugin"})
	inventoryJar(t, j, "mods/fabric.jar", jarEntry{"fabric.mod.json", `{"id":"fabricid","name":"Fabric label","version":"1.2.3","depends":{"minecraft":"26.4.1"},"recommends":{"renderer":"*"}}`})
	inventoryJar(t, j, "mods/neo.jar", jarEntry{"META-INF/neoforge.mods.toml", "[[mods]]\nmodId='neoid'\nversion='1.2.3'\n[[dependencies.neoid]]\nmodId='minecraft'\ntype='required'\n"})
	inv, e := j.PluginInventory("plugins")
	if e != nil || !inv.Complete || len(inv.Items) != 5 {
		t.Fatalf("%#v %v", inv, e)
	}
	a := inv.Items[1]
	if a.Name != "ExactPlugin" || a.Version != "2.1.0-SNAPSHOT+custom" || a.SHA256 != hash || a.Format != "bukkit" || a.MetadataStatus != "read" || a.DiskState != "installed" || a.Provenance != "local-unverified" || len(a.Dependencies) != 3 || a.Dependencies[0].Required || !a.Dependencies[1].Required || a.ModifiedAt == "" {
		t.Fatalf("%#v", a)
	}
	if inv.Items[0].Format != "launcher" || inv.Items[0].Name != "" || inv.Items[0].Version != "" {
		t.Fatalf("%#v", inv.Items[0])
	}
	b := inv.Items[2]
	if b.DiskState != "disabled" || b.Format != "velocity" || b.Name != "proxy" || !b.Dependencies[0].Required || b.Dependencies[1].Required {
		t.Fatalf("%#v", b)
	}
	c := inv.Items[3]
	if c.Name != "PaperPlugin" || c.Format != "paper" || len(c.Dependencies) != 2 || c.Dependencies[0].Required || !c.Dependencies[1].Required {
		t.Fatalf("%#v", c)
	}
	u := inv.Items[4]
	if u.MetadataStatus != "unknown" || u.Format != "unknown" || u.Version != "" || u.SHA256 == "" {
		t.Fatalf("%#v", u)
	}
	target, e := j.InspectPluginArtifact("plugins", "another-name.jar")
	if e != nil || target.SHA256 != hash {
		t.Fatalf("%#v %v", target, e)
	}
	if _, e = j.InspectPluginArtifact("plugins", "server.jar"); e != Denied {
		t.Fatal("launcher advice target")
	}
	if _, e = j.InspectPluginArtifact("plugins", "../server.jar"); e != Denied {
		t.Fatal("traversal")
	}
	mods, e := j.PluginInventory("mods")
	if e != nil || len(mods.Items) != 3 {
		t.Fatalf("%#v %v", mods, e)
	}
	if mods.Items[1].Name != "fabricid" || mods.Items[1].Version != "1.2.3" || len(mods.Items[1].Dependencies) != 2 || mods.Items[2].Name != "neoid" || mods.Items[2].Version != "1.2.3" || len(mods.Items[2].Dependencies) != 1 {
		t.Fatalf("%#v", mods)
	}
}

func TestPluginInventoryRejectsUnsafeArchives(t *testing.T) {
	j := fixture(t)
	normal := jarEntry{"plugin.yml", "name: Safe\nversion: '1.2'\n"}
	fixtures := map[string][]jarEntry{
		"duplicate.jar":      {normal, normal},
		"traversal.jar":      {normal, {"../escape", "unsafe"}},
		"absolute.jar":       {normal, {"/escape", "unsafe"}},
		"zip-bomb.jar":       {{"plugin.yml", strings.Repeat("x", pluginDescriptorLimit+1)}},
		"yaml-alias.jar":     {{"plugin.yml", "name: &ref Safe\nversion: *ref"}},
		"yaml-duplicate.jar": {{"plugin.yml", "name: Safe\nname: Other\nversion: '1.2'"}},
		"json-duplicate.jar": {{"velocity-plugin.json", `{"id":"safe","id":"other","version":"1"}`}},
		"private.jar":        {{"plugin.yml", "name: fixture-private-value\nversion: '1.2'"}},
		"escaped-private-name.jar": {{"plugin.yml", `name: "fixture-\u0070rivate-value"
version: 1.2`}},
		"escaped-private-version.jar": {{"velocity-plugin.json", `{"id":"safe","version":"fixture-\u0070rivate-value"}`}},
		"escaped-private-dependency.jar": {{"plugin.yml", `name: Safe
version: 1.2
depend: ["fixture-\u0070rivate-value"]`}},
		"escaped-adapter.jar": {{"velocity-plugin.json", `{"id":"safe","version":"\u006dcp6_fixture-adapter-token"}`}},
		"ambiguous.jar":       {normal, {"fabric.mod.json", `{"id":"some","version":"1"}`}},
	}
	for name, entries := range fixtures {
		inventoryJar(t, j, "plugins/"+name, entries...)
	}
	huge := filepath.Join(j.root.Name(), "plugins", "huge.jar")
	file, e := os.Create(huge)
	if e != nil {
		t.Fatal(e)
	}
	if e = file.Truncate(JarLimit + 1); e != nil {
		t.Fatal(e)
	}
	file.Close()
	outside := filepath.Join(t.TempDir(), "outside.jar")
	if e = os.WriteFile(outside, []byte("private-content"), 0600); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(outside, filepath.Join(j.root.Name(), "plugins", "linked.jar")); e != nil {
		t.Fatal(e)
	}
	inv, e := j.PluginInventory("plugins")
	if e != nil || inv.Complete || len(inv.Items) != len(fixtures)+2 {
		t.Fatalf("%#v %v", inv, e)
	}
	for _, a := range inv.Items {
		if a.MetadataStatus != "invalid" || a.Name != "" || a.SHA256 != "" || a.Reason == "" {
			t.Fatalf("%#v", a)
		}
	}
	if _, e = j.InspectPluginArtifact("plugins", "linked.jar"); e != Denied {
		t.Fatal("symlink target allowed")
	}
}

func TestPluginInventoryProtectedFilenames(t *testing.T) {
	j := fixture(t)
	pass := sha256.Sum256([]byte("keystore:" + j.secret))
	for _, name := range []string{j.secret + ".jar", "MCP6_fixture-token.jar", hex.EncodeToString(pass[:]) + ".jar", "misleading-\u202e.jar"} {
		inventoryJar(t, j, "plugins/"+name, jarEntry{"plugin.yml", "name: Safe\nversion: 1.0\n"})
		if _, err := j.InspectPluginArtifact("plugins", name); err != Denied {
			t.Fatal("protected path allowed")
		}
	}
	inventoryJar(t, j, "plugins/derived.jar", jarEntry{"plugin.yml", "name: Safe\nversion: " + hex.EncodeToString(pass[:])})
	inv, err := j.PluginInventory("plugins")
	if err != nil || inv.Complete || len(inv.Items) != 1 || inv.Items[0].Filename != "derived.jar" || inv.Items[0].MetadataStatus != "invalid" || inv.Items[0].SHA256 != "" {
		t.Fatal("protected filename or descriptor was exposed")
	}
}

func TestPluginInventoryCanonicalJSONFields(t *testing.T) {
	j := fixture(t)
	valid := inventoryJar(t, j, "plugins/canonical.jar", jarEntry{"velocity-plugin.json", `{"id":"safe","version":"1.2","dependencies":[{"id":"hard"},{"id":"soft","optional":true}],"customThing":1,"CUSTOMTHING":2}`})
	a, err := j.InspectPluginArtifact("plugins", "canonical.jar")
	if err != nil || a.MetadataStatus != "read" || a.Name != "safe" || a.Version != "1.2" || a.SHA256 != valid || len(a.Dependencies) != 2 || !a.Dependencies[0].Required || a.Dependencies[1].Required {
		t.Fatal("canonical descriptor not read exactly")
	}
	for _, tc := range []struct{ format, descriptor string }{
		{"velocity-plugin.json", `{"ID":"safe","version":"1.2"}`},
		{"velocity-plugin.json", `{"id":"safe","ID":"other","version":"1.2"}`},
		{"velocity-plugin.json", `{"id":"safe","VERSION":"1.2"}`},
		{"velocity-plugin.json", `{"id":"safe","version":"1.2","dependencies":[{"ID":"dep"}]}`},
		{"velocity-plugin.json", `{"id":"safe","version":"1.2","dependencies":[{"id":"dep","optional":false,"Optional":true}]}`},
		{"fabric.mod.json", `{"id":"safe","version":"1.2","Depends":{"minecraft":"26.4.1"}}`},
	} {
		inventoryJar(t, j, "mods/rejected.jar", jarEntry{tc.format, tc.descriptor})
		a, err = j.InspectPluginArtifact("mods", "rejected.jar")
		if err != nil || a.MetadataStatus != "invalid" || a.Name != "" || a.Version != "" || a.SHA256 != "" || len(a.Dependencies) != 0 {
			t.Fatal("noncanonical metadata was interpreted")
		}
	}
}

func TestPluginInventoryBoundedHashAndScan(t *testing.T) {
	j := fixture(t)
	inventoryJar(t, j, "plugins/one.jar", jarEntry{"plugin.yml", "name: Plugin\nversion: 1.0\n"})
	a := PluginArtifact{Dependencies: []PluginDependency{}}
	var budget int64
	j.inspectPlugin("plugins/one.jar", &a, &budget)
	if a.MetadataStatus != "read" || a.Version != "1.0" || a.SHA256 != "" || !strings.Contains(a.Reason, "budget") {
		t.Fatalf("%#v", a)
	}
}
