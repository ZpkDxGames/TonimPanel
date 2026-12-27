package files

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/pelletier/go-toml/v2"
	"golang.org/x/sys/unix"
	"gopkg.in/yaml.v3"
)

const (
	pluginInventoryLimit        = 256
	pluginHashBudget      int64 = 1 << 30
	pluginDescriptorLimit       = 64 << 10
	pluginCentralLimit          = 32 << 20
)

type PluginDependency struct {
	Name     string `json:"name"`
	Required bool   `json:"required"`
}
type PluginArtifact struct {
	Filename       string             `json:"filename"`
	Name           string             `json:"name"`
	Version        string             `json:"version"`
	Format         string             `json:"format"`
	DiskState      string             `json:"disk_state"`
	Bytes          uint64             `json:"bytes"`
	ModifiedAt     string             `json:"modified_at"`
	SHA256         string             `json:"sha256"`
	Provenance     string             `json:"provenance"`
	MetadataStatus string             `json:"metadata_status"`
	Reason         string             `json:"reason"`
	Dependencies   []PluginDependency `json:"dependencies"`
}
type PluginInventory struct {
	Folder    string           `json:"folder"`
	ScannedAt string           `json:"scanned_at"`
	Items     []PluginArtifact `json:"items"`
	Complete  bool             `json:"complete"`
	Reason    string           `json:"reason"`
}

func (j *PathJail) PluginInventory(folder string) (PluginInventory, error) {
	out := PluginInventory{Folder: folder, Complete: true, Items: []PluginArtifact{}, ScannedAt: time.Now().UTC().Format(time.RFC3339Nano)}
	if j.bedrock || (folder != "" && folder != "plugins" && folder != "mods") {
		return out, Denied
	}
	remaining := pluginHashBudget
	dirs := []string{""}
	if folder != "" {
		dirs = append(dirs, folder)
	}
	for _, prefix := range dirs {
		dirName := prefix
		if prefix == "" {
			dirName = "."
		}
		dir, e := directory(j.root, dirName)
		if errors.Is(e, unix.ENOENT) && prefix != "" {
			continue
		}
		if e != nil {
			return out, e
		}
		names, e := dir.ReadDir(10001)
		dir.Close()
		if e != nil && e != io.EOF {
			return out, e
		}
		if len(names) > 10000 {
			out.Complete = false
			out.Reason = "Directory entry limit reached"
			continue
		}
		sort.Slice(names, func(i, k int) bool { return names[i].Name() < names[k].Name() })
		for _, entry := range names {
			name := entry.Name()
			if entry.IsDir() || !strings.HasSuffix(strings.TrimSuffix(name, ".disabled"), ".jar") || (prefix == "" && name != "server.jar") {
				continue
			}
			if !j.safe(name) || !validMetadata(name, 255) || j.protectedPluginMetadata(name) {
				out.Complete = false
				out.Reason = "Some artifact filenames could not be inspected safely"
				continue
			}
			if len(out.Items) >= pluginInventoryLimit {
				out.Complete = false
				out.Reason = "Artifact count limit reached"
				out.ScannedAt = time.Now().UTC().Format(time.RFC3339Nano)
				return out, nil
			}
			full := path.Join(prefix, name)
			a := PluginArtifact{Filename: name, Format: "unknown", DiskState: "installed", Provenance: "local-unverified", MetadataStatus: "unknown", Dependencies: []PluginDependency{}}
			if prefix == "" {
				a.Format = "launcher"
			}
			if strings.HasSuffix(name, ".disabled") {
				a.DiskState = "disabled"
			}
			j.inspectPlugin(full, &a, &remaining)
			if a.ModifiedAt == "" {
				out.Complete = false
				out.Reason = "Some artifact paths could not be inspected safely"
			}
			if a.MetadataStatus != "invalid" && a.SHA256 == "" {
				out.Complete = false
				if out.Reason == "" {
					out.Reason = "Digest scan byte budget reached"
				}
			}
			out.Items = append(out.Items, a)
		}
	}
	out.ScannedAt = time.Now().UTC().Format(time.RFC3339Nano)
	return out, nil
}

// Check the EOCD before asking archive/zip to allocate or parse the central
// directory. ZIP64 and oversized directory indexes are deliberately unsupported.
func pluginZip(f *os.File, size int64) (*zip.Reader, error) {
	if size < 22 || size > JarLimit {
		return nil, Invalid
	}
	n := min(size, int64(65535+22))
	b := make([]byte, int(n))
	if _, err := f.ReadAt(b, size-n); err != nil {
		return nil, Invalid
	}
	for i := len(b) - 22; i >= 0; i-- {
		x := b[i:]
		if !bytes.Equal(x[:4], []byte("PK\x05\x06")) || i+22+int(binary.LittleEndian.Uint16(x[20:22])) != len(b) {
			continue
		}
		disk, centralDisk := binary.LittleEndian.Uint16(x[4:6]), binary.LittleEndian.Uint16(x[6:8])
		onDisk, total := binary.LittleEndian.Uint16(x[8:10]), binary.LittleEndian.Uint16(x[10:12])
		centralSize, centralOff := binary.LittleEndian.Uint32(x[12:16]), binary.LittleEndian.Uint32(x[16:20])
		if disk != 0 || centralDisk != 0 || onDisk != total || total == 0 || total == 65535 || centralSize > pluginCentralLimit || int64(centralSize)+int64(centralOff) != size-n+int64(i) {
			return nil, Invalid
		}
		z, err := zip.NewReader(f, size)
		if err != nil || len(z.File) != int(total) {
			return nil, Invalid
		}
		return z, nil
	}
	return nil, Invalid
}
func safeArchiveName(n string) bool {
	if n == "" || len(n) > 2048 || !utf8.ValidString(n) || strings.HasPrefix(n, "/") || strings.ContainsAny(n, "\\:\x00\r\n") {
		return false
	}
	n = strings.TrimSuffix(n, "/")
	for _, part := range strings.Split(n, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	return true
}
func pluginDescriptor(z *zip.File) ([]byte, error) {
	if z.UncompressedSize64 > pluginDescriptorLimit || z.Mode()&os.ModeType != 0 {
		return nil, Invalid
	}
	r, e := z.Open()
	if e != nil {
		return nil, e
	}
	defer r.Close()
	b, e := io.ReadAll(io.LimitReader(r, pluginDescriptorLimit+1))
	if e != nil || len(b) > pluginDescriptorLimit || !utf8.Valid(b) {
		return nil, Invalid
	}
	return b, nil
}
func validMetadata(s string, limit int) bool {
	if len(s) == 0 || len(s) > limit || !utf8.ValidString(s) || strings.TrimSpace(s) != s || strings.Contains(strings.ToLower(s), "mcp6_") || strings.Contains(s, "${") {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return false
		}
	}
	return true
}

// Check both raw and decoded descriptor strings: YAML/JSON/TOML escapes may
// conceal a protected value until parsing. The keystore passphrase uses the
// same derivation as instance provisioning; no value is returned to the UI.
func (j *PathJail) protectedPluginMetadata(s string) bool {
	if strings.Contains(strings.ToLower(s), "mcp6_") {
		return true
	}
	if j.secret == "" {
		return false
	}
	password := sha256.Sum256([]byte("keystore:" + j.secret))
	return strings.Contains(s, j.secret) || strings.Contains(strings.ToLower(s), hex.EncodeToString(password[:]))
}
func yamlFields(n *yaml.Node) map[string]*yaml.Node {
	v := map[string]*yaml.Node{}
	if n == nil || n.Kind != yaml.MappingNode {
		return v
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		v[n.Content[i].Value] = n.Content[i+1]
	}
	return v
}
func yamlScalar(n *yaml.Node) string {
	if n != nil && n.Kind == yaml.ScalarNode && n.Tag != "!!null" {
		return n.Value
	}
	return ""
}
func safeYAML(n *yaml.Node, depth int, count *int) bool {
	*count++
	if depth > 32 || *count > 10000 || n.Kind == yaml.AliasNode || n.Anchor != "" {
		return false
	}
	if n.Kind == yaml.MappingNode {
		seen := map[string]bool{}
		for i := 0; i+1 < len(n.Content); i += 2 {
			k := n.Content[i]
			if k.Kind != yaml.ScalarNode || k.Value == "<<" || seen[k.Value] {
				return false
			}
			seen[k.Value] = true
		}
	}
	for _, c := range n.Content {
		if !safeYAML(c, depth+1, count) {
			return false
		}
	}
	return true
}
func addDep(deps map[string]bool, name string, required bool) bool {
	if !validMetadata(name, 128) || len(deps) >= 256 {
		return false
	}
	deps[name] = deps[name] || required
	return true
}
func parseYamlMetadata(b []byte, paper bool, deps map[string]bool) (string, string, bool) {
	var n yaml.Node
	dec := yaml.NewDecoder(bytes.NewReader(b))
	if dec.Decode(&n) != nil || len(n.Content) != 1 || n.Content[0].Kind != yaml.MappingNode {
		return "", "", false
	}
	var more yaml.Node
	if dec.Decode(&more) != io.EOF {
		return "", "", false
	}
	count := 0
	if !safeYAML(&n, 0, &count) {
		return "", "", false
	}
	m := yamlFields(n.Content[0])
	for _, k := range []string{"depend", "softdepend", "loadbefore"} {
		if k == "loadbefore" {
			continue
		} // order does not imply dependency
		n := m[k]
		if n == nil || n.Tag == "!!null" {
			continue
		}
		if n.Kind != yaml.SequenceNode {
			return "", "", false
		}
		for _, c := range n.Content {
			if !addDep(deps, yamlScalar(c), k == "depend") {
				return "", "", false
			}
		}
	}
	if paper {
		if m["dependencies"] != nil && m["dependencies"].Tag != "!!null" && m["dependencies"].Kind != yaml.MappingNode {
			return "", "", false
		}
		for _, section := range yamlFields(m["dependencies"]) {
			if section.Kind != yaml.MappingNode {
				return "", "", false
			}
			for name, def := range yamlFields(section) {
				// Paper defaults required to true. Explicit false is optional.
				if def.Kind != yaml.MappingNode {
					return "", "", false
				}
				d := yamlFields(def)
				required := yamlScalar(d["required"])
				if required != "" && required != "true" && required != "false" {
					return "", "", false
				}
				if !addDep(deps, name, required != "false") {
					return "", "", false
				}
			}
		}
	}
	return yamlScalar(m["name"]), yamlScalar(m["version"]), true
}

// Loader metadata keys are exact lowercase JSON names. encoding/json struct
// matching is case-insensitive, so decode explicitly by canonical names.
// Only recognized field names are protected from case collisions; arbitrary
// unrelated custom fields may retain their original case.
func exactJSONFields(raw json.RawMessage, targets map[string]any) bool {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return false
	}
	for k, value := range fields {
		if target, found := targets[k]; found {
			if json.Unmarshal(value, target) != nil {
				return false
			}
		} else if _, collision := targets[strings.ToLower(k)]; collision {
			return false
		}
	}
	return true
}

func parseJSONMetadata(b []byte, format string, deps map[string]bool) (string, string, bool) {
	// Reject duplicate keys throughout the bounded document rather than silently
	// accepting encoding/json's last-key-wins behavior.
	check := json.NewDecoder(bytes.NewReader(b))
	var visit func(int) bool
	visit = func(depth int) bool {
		if depth > 32 {
			return false
		}
		t, e := check.Token()
		if e != nil {
			return false
		}
		switch t {
		case json.Delim('{'):
			seen := map[string]bool{}
			for check.More() {
				k, e := check.Token()
				s, ok := k.(string)
				if e != nil || !ok || seen[s] {
					return false
				}
				seen[s] = true
				if !visit(depth + 1) {
					return false
				}
			}
			t, e = check.Token()
			return e == nil && t == json.Delim('}')
		case json.Delim('['):
			for check.More() {
				if !visit(depth + 1) {
					return false
				}
			}
			t, e = check.Token()
			return e == nil && t == json.Delim(']')
		default:
			return true
		}
	}
	if !visit(0) {
		return "", "", false
	}
	if _, e := check.Token(); e != io.EOF {
		return "", "", false
	}
	var m struct {
		ID, Name, Version             string
		Dependencies                  json.RawMessage
		Depends, Recommends, Suggests map[string]json.RawMessage
	}
	if !exactJSONFields(b, map[string]any{"id": &m.ID, "name": &m.Name, "version": &m.Version, "dependencies": &m.Dependencies, "depends": &m.Depends, "recommends": &m.Recommends, "suggests": &m.Suggests}) || m.ID == "" {
		return "", "", false
	}
	// Loader IDs, not optional marketing display labels, are used for Fabric/Velocity.
	if format == "velocity" && len(m.Dependencies) > 0 {
		var rows []json.RawMessage
		if json.Unmarshal(m.Dependencies, &rows) != nil {
			return "", "", false
		}
		for _, row := range rows {
			var id string
			var optional bool
			if !exactJSONFields(row, map[string]any{"id": &id, "optional": &optional}) || !addDep(deps, id, !optional) {
				return "", "", false
			}
		}
	}
	if format == "fabric" {
		for i, set := range []map[string]json.RawMessage{m.Depends, m.Recommends, m.Suggests} {
			for id := range set {
				if !addDep(deps, id, i == 0) {
					return "", "", false
				}
			}
		}
	}
	return m.ID, m.Version, true
}
func parseNeoMetadata(b []byte, deps map[string]bool) (string, string, bool) {
	var m struct {
		Mods []struct {
			ID      string `toml:"modId"`
			Version string `toml:"version"`
		}
		Dependencies map[string][]struct {
			ID        string `toml:"modId"`
			Type      string `toml:"type"`
			Mandatory *bool  `toml:"mandatory"`
		}
	}
	if toml.Unmarshal(b, &m) != nil || len(m.Mods) != 1 {
		return "", "", false
	}
	for _, d := range m.Dependencies[m.Mods[0].ID] {
		if d.Type != "required" && d.Type != "optional" && d.Type != "" {
			continue
		} // incompatible/discouraged is not dependency
		if !addDep(deps, d.ID, d.Type == "required" || (d.Type == "" && (d.Mandatory == nil || *d.Mandatory))) {
			return "", "", false
		}
	}
	return m.Mods[0].ID, m.Mods[0].Version, true
}
func (j *PathJail) inspectPlugin(full string, a *PluginArtifact, budget *int64) {
	fail := func(reason string) {
		a.MetadataStatus = "invalid"
		a.Reason = reason
		a.Name = ""
		a.Version = ""
		a.Dependencies = []PluginDependency{}
	}
	f, e := regular(j.root, full)
	if e != nil {
		fail("Artifact could not be opened safely")
		return
	}
	defer f.Close()
	before, e := f.Stat()
	if e != nil {
		fail("Artifact could not be measured")
		return
	}
	a.Bytes = uint64(before.Size())
	a.ModifiedAt = before.ModTime().UTC().Format(time.RFC3339Nano)
	if before.Size() > JarLimit {
		fail("Artifact exceeds inspection size limit")
		return
	}
	z, e := pluginZip(f, before.Size())
	if e != nil {
		fail("Unsupported or invalid JAR index")
		return
	}
	descriptors := map[string]*zip.File{}
	seen := map[string]bool{}
	for _, item := range z.File {
		if !safeArchiveName(item.Name) || seen[item.Name] || item.Mode()&os.ModeType != 0 && !item.Mode().IsDir() {
			fail("Unsafe or duplicate archive entry")
			return
		}
		seen[item.Name] = true
		switch item.Name {
		case "plugin.yml", "paper-plugin.yml", "velocity-plugin.json", "fabric.mod.json", "META-INF/neoforge.mods.toml":
			descriptors[item.Name] = item
		}
	}
	if a.Format == "launcher" {
		a.Reason = "Launcher version is not inferred from its filename or bundled plugins"
	} else {
		desc := ""
		for _, d := range []struct{ file, format string }{{"paper-plugin.yml", "paper"}, {"plugin.yml", "bukkit"}, {"velocity-plugin.json", "velocity"}, {"fabric.mod.json", "fabric"}, {"META-INF/neoforge.mods.toml", "neoforge"}} {
			if descriptors[d.file] == nil {
				continue
			}
			if desc == "paper-plugin.yml" && d.file == "plugin.yml" {
				continue
			} // supported dual Paper/Bukkit descriptor
			if desc != "" {
				fail("Ambiguous loader descriptors")
				return
			}
			desc, a.Format = d.file, d.format
		}
		if desc == "" {
			a.Reason = "No recognized loader descriptor"
		} else {
			b, err := pluginDescriptor(descriptors[desc])
			if err != nil {
				fail("Unreadable or oversized loader descriptor")
				return
			}
			if j.protectedPluginMetadata(string(b)) {
				fail("Protected metadata omitted")
				return
			}
			deps := map[string]bool{}
			var name, version string
			var ok bool
			switch a.Format {
			case "paper", "bukkit":
				name, version, ok = parseYamlMetadata(b, a.Format == "paper", deps)
			case "velocity", "fabric":
				name, version, ok = parseJSONMetadata(b, a.Format, deps)
			case "neoforge":
				name, version, ok = parseNeoMetadata(b, deps)
			}
			if j.protectedPluginMetadata(name) || j.protectedPluginMetadata(version) {
				fail("Protected metadata omitted")
				return
			}
			for dep := range deps {
				if j.protectedPluginMetadata(dep) {
					fail("Protected metadata omitted")
					return
				}
			}
			if !ok || !validMetadata(name, 128) {
				fail("Malformed, ambiguous or unsupported loader metadata")
				return
			}
			a.Name = name
			for n, required := range deps {
				a.Dependencies = append(a.Dependencies, PluginDependency{Name: n, Required: required})
			}
			sort.Slice(a.Dependencies, func(i, k int) bool { return a.Dependencies[i].Name < a.Dependencies[k].Name })
			if validMetadata(version, 128) {
				a.Version = version
				a.MetadataStatus = "read"
			} else {
				a.Reason = "Exact version was not declared"
			}
		}
	}
	if before.Size() <= *budget {
		*budget -= before.Size()
		h := sha256.New()
		n, e := io.Copy(h, io.LimitReader(f, before.Size()+1))
		if e != nil || n != before.Size() {
			fail("Artifact changed or could not be hashed")
			return
		}
		a.SHA256 = hex.EncodeToString(h.Sum(nil))
	} else {
		if a.Reason != "" {
			a.Reason += "; "
		}
		a.Reason += "Digest not measured: scan byte budget"
	}
	after, e := f.Stat()
	current, openErr := regular(j.root, full)
	if openErr != nil || e != nil {
		if current != nil {
			current.Close()
		}
		a.SHA256 = ""
		fail("Artifact changed during scan")
		return
	}
	match, err := current.Stat()
	current.Close()
	if err != nil || !os.SameFile(after, match) || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) || after.Size() != match.Size() || !after.ModTime().Equal(match.ModTime()) {
		a.SHA256 = ""
		fail("Artifact changed during scan")
	}
}

func (j *PathJail) InspectPluginArtifact(folder, filename string) (PluginArtifact, error) {
	if j.bedrock || (folder != "plugins" && folder != "mods") || !j.safe(filename) || !validMetadata(filename, 255) || j.protectedPluginMetadata(filename) || path.Base(filename) != filename || !strings.HasSuffix(strings.TrimSuffix(filename, ".disabled"), ".jar") || filename == "server.jar" || filename == "server.jar.disabled" {
		return PluginArtifact{}, Denied
	}
	a := PluginArtifact{Filename: filename, Format: "unknown", DiskState: "installed", Provenance: "local-unverified", MetadataStatus: "unknown", Dependencies: []PluginDependency{}}
	if strings.HasSuffix(filename, ".disabled") {
		a.DiskState = "disabled"
	}
	budget := int64(JarLimit)
	j.inspectPlugin(path.Join(folder, filename), &a, &budget)
	if a.ModifiedAt == "" {
		return a, Denied
	}
	return a, nil
}
