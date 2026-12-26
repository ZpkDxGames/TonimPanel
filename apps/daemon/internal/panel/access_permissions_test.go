package panel

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
	c "tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/storage"
)

const fixturePermissionSecret = "fixture_test_token_only_1234567890123456789"

func permissionFixture(t *testing.T) c.PermissionsView {
	t.Helper()
	raw, e := os.ReadFile("../../../../contracts/fixtures/api_permissions_view.json")
	if e != nil {
		t.Fatal(e)
	}
	var view c.PermissionsView
	if e = c.DecodePermissions(raw, &view); e != nil {
		t.Fatal(e)
	}
	return view
}
func permissionPeer(t *testing.T, reply interface{}, drop bool) (*LuckPermsBridge, <-chan permissionWireRequest) {
	t.Helper()
	listener, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { listener.Close() })
	requests := make(chan permissionWireRequest, 1)
	bridge, e := NewLuckPermsBridge("fixture-towny", listener.Addr().(*net.TCPAddr).Port, fixturePermissionSecret)
	if e != nil {
		t.Fatal(e)
	}
	go func() {
		defer close(requests)
		conn, e := listener.Accept()
		if e != nil {
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(time.Second))
		var size uint32
		if binary.Read(conn, binary.BigEndian, &size) != nil || size > permissionMaxRequest || size == 0 {
			return
		}
		raw := make([]byte, size)
		if _, e = io.ReadFull(conn, raw); e != nil {
			return
		}
		var request permissionWireRequest
		if json.Unmarshal(raw, &request) != nil {
			return
		}
		requests <- request
		if drop {
			return
		}
		payload, e := json.Marshal(reply)
		if e != nil {
			return
		}
		_ = binary.Write(conn, binary.BigEndian, uint32(len(payload)))
		_, _ = conn.Write(payload)
	}()
	return bridge, requests
}
func TestPermissionBridgeWireIdentityAndLostReply(t *testing.T) {
	view := permissionFixture(t)
	bridge, requests := permissionPeer(t, view, false)
	got, e := bridge.read(context.Background(), view.Identity())
	if e != nil || got.UUID != view.UUID {
		t.Fatal(e)
	}
	r := <-requests
	if r.Token != fixturePermissionSecret || r.Operation != "read" || r.Version != 1 || r.Confirm || r.Revision != nil {
		t.Fatal("incorrect read envelope")
	}
	wrong := view
	wrong.UUID = "00000000-0000-4000-8000-000000000002"
	wrongBridge, _ := permissionPeer(t, wrong, false)
	if _, e = wrongBridge.read(context.Background(), view.Identity()); e == nil {
		t.Fatal("mismatched identity accepted")
	}
	m := c.PermissionsMutation{InstanceID: view.InstanceID, UUID: view.UUID, Name: view.Name, Revision: *view.Revision, Role: "friend", Confirm: true}
	lost, reads := permissionPeer(t, nil, true)
	result := lost.change(context.Background(), m)
	if result.Outcome != "uncertain" || result.View != nil {
		t.Fatalf("wrong lost acknowledgement outcome: %+v", result)
	}
	sent := <-reads
	if sent.Operation != "change" || sent.Revision == nil || *sent.Revision != m.Revision || !sent.Confirm {
		t.Fatal("incorrect change envelope")
	}
	select {
	case _, ok := <-reads:
		if ok {
			t.Fatal("mutation replayed")
		}
	case <-time.After(time.Second):
		t.Fatal("request not bounded")
	}
}
func TestPermissionBridgeRejectsUnverifiedRole(t *testing.T) {
	view := permissionFixture(t)
	m := c.PermissionsMutation{InstanceID: view.InstanceID, UUID: view.UUID, Name: view.Name, Revision: *view.Revision, Role: "bestfriend", Confirm: true}
	bridge, _ := permissionPeer(t, c.PermissionsResult{Outcome: "applied", Message: "Saved", View: &view}, false)
	if got := bridge.change(context.Background(), m); got.Outcome != "uncertain" || got.View != nil {
		t.Fatal("wrong role treated as success")
	}
	for _, test := range []struct {
		id     string
		port   int
		secret string
	}{{"../towny", 8093, fixturePermissionSecret}, {"towny", 22, fixturePermissionSecret}, {"towny", 8093, "weak"}, {"towny", 8093, "token with spaces and invalid characters________"}} {
		if b, e := NewLuckPermsBridge(test.id, test.port, test.secret); e == nil || b != nil {
			t.Fatal("unsafe config accepted")
		}
	}
}
func TestPermissionRouteAuthAndDisabledMutationAudit(t *testing.T) {
	dir := t.TempDir()
	_ = os.Chmod(dir, 0700)
	db, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	p, e := New(db, "https://panel.example.com", false, true, nil)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.DB.Exec("INSERT INTO owner VALUES(1,'fixture',x'00',x'00',x'00',-1)"); e != nil {
		t.Fatal(e)
	}
	hash := sha256.Sum256([]byte("fixture-permissions-session"))
	expiry := time.Now().Add(time.Hour).Unix()
	if _, e = db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", hash[:], expiry, expiry); e != nil {
		t.Fatal(e)
	}
	view := permissionFixture(t)
	m := c.PermissionsMutation{InstanceID: view.InstanceID, UUID: view.UUID, Name: view.Name, Revision: *view.Revision, Role: "bestfriend", Confirm: true}
	data, _ := json.Marshal(m)
	send := func(method, path, origin, site, body string, authenticated bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		if authenticated {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: "fixture-permissions-session"})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w
	}
	path := "/api/access/permissions"
	query := path + "?instance_id=" + view.InstanceID + "&uuid=" + view.UUID + "&name=" + view.Name
	if w := send("GET", query, "", "", "", false); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := send("POST", path, "https://elsewhere.example", "cross-site", string(data), true); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if w := send("POST", path, p.origin, "same-origin", string(data), false); w.Code != 401 {
		t.Fatal(w.Code)
	}
	if w := send("GET", query+"&name=Other", p.origin, "same-origin", "", true); w.Code != 400 {
		t.Fatal(w.Code)
	}
	w := send("GET", query, p.origin, "same-origin", "", true)
	var result c.PermissionsView
	if w.Code != 200 || c.DecodePermissions(w.Body.Bytes(), &result) != nil || result.Status != "unsupported" {
		t.Fatalf("disabled read %d %s", w.Code, w.Body)
	}
	w = send("POST", path, p.origin, "same-origin", string(data), true)
	var change c.PermissionsResult
	if w.Code != 200 || c.DecodePermissions(w.Body.Bytes(), &change) != nil || change.Outcome != "unavailable" {
		t.Fatalf("disabled write %d %s", w.Code, w.Body)
	}
	var requested, failed int
	if e = db.DB.QueryRow("SELECT count(*) FROM audit_logs WHERE action='player.permissions.role' AND outcome='requested'").Scan(&requested); e != nil || requested != 1 {
		t.Fatal("missing intent audit", e)
	}
	if e = db.DB.QueryRow("SELECT count(*) FROM audit_logs WHERE action='player.permissions.role' AND outcome='failure'").Scan(&failed); e != nil || failed != 1 {
		t.Fatal("missing outcome audit", e)
	}
}
