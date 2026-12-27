package panel

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
)

func TestFilePolicy(t *testing.T) {
	dir, root := t.TempDir(), t.TempDir()
	os.Chmod(dir, 0700)
	os.Chmod(root, 0700)
	store, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer store.DB.Close()
	layout, e := instances.OpenLayout(root)
	if e != nil {
		t.Fatal(e)
	}
	defer layout.Close()
	manager, e := instances.New(store.DB, layout, nil)
	if e != nil {
		t.Fatal(e)
	}
	if e = manager.Create(instances.Config{ID: "demo", Name: "Demo", Edition: "java", Version: "26.1", Software: "paper", Port: 25565, JarFile: "server.jar", MinRAMMB: 64, MaxRAMMB: 256, Exposure: "private"}); e != nil {
		t.Fatal(e)
	}
	if _, e = store.DB.Exec("INSERT INTO owner VALUES(1,'demo',x'00',x'00',x'00',-1)"); e != nil {
		t.Fatal(e)
	}
	sum := sha256.Sum256([]byte("local-only"))
	exp := time.Now().Add(time.Hour).Unix()
	if _, e = store.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", sum[:], exp, exp); e != nil {
		t.Fatal(e)
	}
	p, e := New(store, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	p.Instances = manager
	internal := httptest.NewRecorder()
	p.ServeHTTP(internal, httptest.NewRequest("POST", "/api/internal/adapter/metrics", nil))
	if internal.Code != 404 {
		t.Fatal("internal route exposed")
	}
	check := func(method, route, body string, expect int) string {
		t.Helper()
		r := httptest.NewRequest(method, "/api/instances/demo/"+route, strings.NewReader(body))
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		if method != "GET" {
			r.Header.Set("Origin", p.origin)
		}
		r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "local-only"})
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != expect {
			t.Fatalf("%s %s: %d", method, route, w.Code)
		}
		return w.Body.String()
	}
	// Read-only plugin surfaces retain session and origin policy. Uploading a launcher now
	// requires the distinct, explicit stopped-instance flow.
	check("POST", "upload?path=server.jar", "bad", 403)
	check("GET", "plugins?extra=x", "", 400)
	check("GET", "plugin-runtime", "", 200)
	check("GET", "plugin-advice?filename=server.jar&sha256="+strings.Repeat("0", 64), "", 403)
	blocked := httptest.NewRequest("GET", "/api/instances/demo/plugins", nil)
	blocked.Header.Set("Sec-Fetch-Site", "cross-site")
	blocked.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "local-only"})
	bw := httptest.NewRecorder()
	p.ServeHTTP(bw, blocked)
	if bw.Code != 403 {
		t.Fatal(bw.Code)
	}
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	desc, e := writer.Create("plugin.yml")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = desc.Write([]byte("name: FixturePlugin\nversion: 1.2.3\ndepend: [FixtureDependency]\n")); e != nil {
		t.Fatal(e)
	}
	if e = writer.Close(); e != nil {
		t.Fatal(e)
	}
	// Recovery evidence routes are read-only and never create archive directories.
	var recovery files.RecoveryCatalog
	if e = json.Unmarshal([]byte(check("GET", "recovery", "", 200)), &recovery); e != nil || !recovery.Complete || len(recovery.Items) != 0 {
		t.Fatal("empty registered scope", e, recovery)
	}
	var maint files.MaintenanceInventory
	if e = json.Unmarshal([]byte(check("GET", "maintenance", "", 200)), &maint); e != nil || maint.InstanceID != "demo" || maint.Basis != "apparent-file-bytes" {
		t.Fatal("maintenance evidence", e)
	}
	entries, readErr := os.ReadDir(root)
	if readErr != nil {
		t.Fatal(readErr)
	}
	for _, ent := range entries {
		if strings.HasPrefix(ent.Name(), ".backups-") {
			t.Fatal("read created backup vault")
		}
	}
	check("GET", "recovery?path=../../etc", "", 400)
	check("GET", "maintenance?path=/", "", 400)
	check("POST", "maintenance", "{}", 405)
	reqExternal := httptest.NewRequest("GET", "/api/recovery/catalogue", nil)
	reqExternal.Header.Set("Sec-Fetch-Site", "same-origin")
	reqExternal.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "local-only"})
	ew := httptest.NewRecorder()
	p.ServeHTTP(ew, reqExternal)
	if ew.Code != 200 || !strings.Contains(ew.Body.String(), `"enabled":false`) {
		t.Fatal("default disabled catalogue", ew.Code)
	}
	anonymous := httptest.NewRecorder()
	p.ServeHTTP(anonymous, httptest.NewRequest("GET", "/api/recovery/catalogue", nil))
	if anonymous.Code != 401 {
		t.Fatal("anonymous catalogue", anonymous.Code)
	}
	base := filepath.Join(root, "demo")
	if e = os.MkdirAll(filepath.Join(base, "plugins"), 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(base, "plugins", "fixture.jar"), archive.Bytes(), 0600); e != nil {
		t.Fatal(e)
	}
	var inv pluginReviewInventory
	if e = json.Unmarshal([]byte(check("GET", "plugins", "", 200)), &inv); e != nil {
		t.Fatal(e)
	}
	if len(inv.Items) == 0 || !inv.Complete {
		t.Fatal("inventory incomplete", inv.Reason)
	}
	digest := sha256.Sum256(archive.Bytes())
	fingerprint := hex.EncodeToString(digest[:])
	found := false
	for _, a := range inv.Items {
		if a.Filename == "fixture.jar" {
			found = a.Name == "FixturePlugin" && a.Version == "1.2.3" && a.SHA256 == fingerprint && a.Policy.Status == "disabled"
		}
	}
	if !found {
		t.Fatal("missing exact artifact and disabled policy")
	}
	check("GET", "plugin-advice?filename=fixture.jar&sha256="+strings.Repeat("0", 64), "", 409)
	if out := check("GET", "plugin-advice?filename=fixture.jar&sha256="+fingerprint, "", 200); !strings.Contains(out, "disabled") {
		t.Fatal("unexpected provider advice")
	}
	if e = os.Remove(filepath.Join(base, "plugins", "fixture.jar")); e != nil {
		t.Fatal(e)
	}
	target := filepath.Join(base, "management.p12")
	if e = os.Symlink(target, filepath.Join(base, "alias.txt")); e != nil {
		t.Fatal(e)
	}
	if e = os.Link(target, filepath.Join(base, "other.txt")); e != nil {
		t.Fatal(e)
	}
	for _, path := range []string{"../outside.txt", "%2e%2e%2foutside.txt", "%252e%252e%252foutside.txt", "%00.txt", "/abs.txt", "management.p12", "server.properties", "alias.txt", "other.txt"} {
		check("GET", "text?path="+path, "", 403)
		check("GET", "files?path="+path, "", 403)
		check("GET", "download?path="+path, "", 403)
	}
	for _, name := range []string{"management.p12", "server.properties", "other.txt", "alias.txt"} {
		check("PUT", "text", `{"path":"`+name+`","content":"no"}`, 403)
		check("DELETE", "text", `{"path":"`+name+`","confirm":true}`, 403)
		check("POST", "upload?path="+url.QueryEscape(name), "bad", 403)
		check("POST", "toggle", `{"name":"`+name+`"}`, 403)
		for _, op := range []string{"create", "delete", "restore", "verify"} {
			check("POST", "backups", `{"name":"`+name+`","operation":"`+op+`","confirm_name":"Demo"}`, 403)
		}
	}
	for _, key := range []string{"server-port", "server-ip", "management-server-host", "management-server-secret", "management-server-tls-enabled", "management-server-unknown"} {
		check("PATCH", "settings", `{"revision":"x","changes":[{"key":"`+key+`","value":"x"}]}`, 403)
	}
	if e = manager.Access("demo", "", func(ws instances.Workspace) error {
		if !ws.Offline {
			t.Fatal("not offline")
		}
		check("POST", "action", `{"action":"start","confirm":true,"confirm_name":null,"countdown_seconds":0,"reason":"test"}`, 409)
		return nil
	}); e != nil {
		t.Fatal(e)
	}
	// V6 backup organization uses the same authenticated and jailed route,
	// keeps the legacy wire shape, and never treats the label as a path.
	if e := os.Mkdir(filepath.Join(base, "world"), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(base, "world", "level.dat"), []byte("test-world"), 0600); e != nil {
		t.Fatal(e)
	}
	const vaultRoute = "backups?view=v6"
	for _, origin := range []string{"", "https://elsewhere.example"} {
		r := httptest.NewRequest("POST", "/api/instances/demo/"+vaultRoute, strings.NewReader(`{"operation":"create","name":"world","confirm_name":"","label":""}`))
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.Header.Set("Origin", origin)
		r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "local-only"})
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatalf("v6 cross-origin backup: %d", w.Code)
		}
	}
	r := httptest.NewRequest("GET", "/api/instances/demo/"+vaultRoute, nil)
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatalf("v6 backup inventory without session: %d", w.Code)
	}
	action := func(operation, name, confirm, label string, status int) {
		t.Helper()
		body, e := json.Marshal(files.V6BackupAction{Operation: operation, Name: name, Confirm: confirm, Label: label})
		if e != nil {
			t.Fatal(e)
		}
		check("POST", vaultRoute, string(body), status)
	}
	list := func() files.Inventory {
		t.Helper()
		var result files.Inventory
		if e := contracts.Decode([]byte(check("GET", vaultRoute, "", 200)), &result); e != nil {
			t.Fatal(e)
		}
		return result
	}
	action("create", "../world", "", "", 403)
	action("create", "world", "", "", 204)
	first := list()
	if len(first.Items) != 1 || len(first.Worlds) != 1 || first.Items[0].Label != "" {
		t.Fatal("unexpected initial inventory")
	}
	id := first.Items[0].Name
	action("rename", id, "", "New label", 403)
	action("rename", id, id, "../bad", 400)
	action("rename", id, id, "New label", 204)
	action("verify", id, "", "", 204)
	action("clone", id, id, "Review copy", 204)
	clones := list()
	if len(clones.Items) != 2 {
		t.Fatal("missing clone")
	}
	for _, b := range clones.Items {
		if b.SHA != first.Items[0].SHA || b.Size != first.Items[0].Size {
			t.Fatal("clone content metadata changed")
		}
		if b.Name == id {
			if b.Label != "New label" {
				t.Fatal("rename lost after verify")
			}
		} else {
			if b.Label != "Review copy" {
				t.Fatal("invalid clone label")
			}
			action("delete", b.Name, id, "", 403)
			action("delete", b.Name, b.Name, "", 204)
		}
	}
	var legacy files.Backups
	if e := contracts.Decode([]byte(check("GET", "backups", "", 200)), &legacy); e != nil || len(legacy.Items) != 1 || legacy.Items[0].Name != id {
		t.Fatal("legacy backup contract changed", e)
	}
	var secret string
	if e = store.DB.QueryRow("SELECT mgmt_secret FROM instances WHERE id='demo'").Scan(&secret); e != nil || len(secret) != 40 {
		t.Fatal("secret missing")
	}
	for _, route := range []string{"settings", "files", "mods"} {
		if strings.Contains(check("GET", route, "", 200), secret) {
			t.Fatal("secret disclosed")
		}
	}
}
func TestAuditReads(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	s, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer s.DB.Close()
	p, e := New(s, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	hash := sha256.Sum256([]byte("lab"))
	expiry := time.Now().Add(time.Hour).Unix()
	if _, e = s.DB.Exec("INSERT INTO owner VALUES(1,'lab',x'00',x'00',x'00',-1); INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", hash[:], expiry, expiry); e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 22; i++ {
		if _, e = s.DB.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,'test','instance.stop','Bearer example','requested')", time.Now().UTC().Format(time.RFC3339Nano)); e != nil {
			t.Fatal(e)
		}
	}
	read := func(q, site string, status int) contracts.AuditPage {
		r := httptest.NewRequest("GET", "/api/audit"+q, nil)
		r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "lab"})
		r.Header.Set("Sec-Fetch-Site", site)
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		var out contracts.AuditPage
		if w.Code != status || status == 200 && (contracts.Decode(w.Body.Bytes(), &out) != nil || strings.Contains(w.Body.String(), "Bearer")) {
			t.Fatal(w.Code)
		}
		return out
	}
	read("", "cross-site", 403)
	read("?before=-2", "same-origin", 400)
	read("?view=unknown", "same-origin", 400)
	if _, e = s.DB.Exec("INSERT INTO audit_operation_stages VALUES(22,22)"); e != nil {
		t.Fatal(e)
	}
	raw, grouped := read("", "same-origin", 200), read("?view=operations", "same-origin", 200)
	if raw.Items[0].OperationId != nil || grouped.Items[0].OperationId == nil || *grouped.Items[0].OperationId != 22 || grouped.Items[1].OperationId != nil {
		t.Fatal("unexpected operation correlation or changed raw view")
	}
	a := read("?instance_id=test&action=instance.stop&outcome=requested", "same-origin", 200)
	b := read("?before=3", "same-origin", 200)
	if !a.More || len(a.Items) != 20 || a.Items[0].Id != 22 || len(b.Items) != 2 || b.More || len(read("?outcome=success", "same-origin", 200).Items) != 0 {
		t.Fatal("pagination")
	}
}
