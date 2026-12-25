package panel

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	jose "github.com/go-jose/go-jose/v4"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
)

const fakeFolder = "folder_fixture_private"
const fakeRemote = "remote_fixture_archive"
const fakeRefresh = "fixture-refresh-never-plaintext"
const fakeAccess = "fixture-access-never-persisted"

func driveLab(t *testing.T) (*Panel, *http.Cookie) {
	t.Helper()
	p := googleLab(t, googleLabSubject, true)
	root := t.TempDir()
	if e := os.Chmod(root, 0700); e != nil {
		t.Fatal(e)
	}
	layout, e := instances.OpenLayout(root)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { layout.Close() })
	manager, e := instances.New(p.db.DB, layout, nil)
	if e != nil {
		t.Fatal(e)
	}
	p.Instances = manager
	if e = manager.Create(instances.Config{ID: "example", Name: "Example", Edition: "java", Version: "26.1", Software: "paper", Port: 25565, JarFile: "server.jar", MinRAMMB: 64, MaxRAMMB: 256, Exposure: "private"}); e != nil {
		t.Fatal(e)
	}
	world := filepath.Join(root, "example", "world")
	if e = os.Mkdir(world, 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(world, "level.dat"), []byte("disposable level"), 0600); e != nil {
		t.Fatal(e)
	}
	// Incompressible fixture exercises multiple resumable chunks.
	data := make([]byte, 2<<20)
	if _, e = rand.Read(data); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(world, "region.dat"), data, 0600); e != nil {
		t.Fatal(e)
	}
	key := bytes.Repeat([]byte{0x4c}, 32)
	if e = p.ConfigureDrive(key); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(p.CloseDrive)
	// Network is denied until each test installs a fixture transport.
	p.drive.client.Transport = googleRoundTrip(func(*http.Request) (*http.Response, error) { return nil, fmt.Errorf("unexpected external request") })
	token, e := p.db.IssueGoogleSession(context.Background(), time.Now(), "test")
	if e != nil {
		t.Fatal(e)
	}
	return p, &http.Cookie{Name: "mcpanel_session", Value: token}
}
func driveHTTP(p *Panel, method, path, body, site string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if site != "" {
		r.Header.Set("Sec-Fetch-Site", site)
	}
	if method == "POST" {
		r.Header.Set("Origin", p.origin)
		if body != "" {
			r.Header.Set("Content-Type", "application/json")
		}
	}
	for _, c := range cookies {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	return w
}
func driveResponse(r *http.Request, status int, data any) *http.Response {
	raw, _ := json.Marshal(data)
	return &http.Response{StatusCode: status, Status: fmt.Sprintf("%d %s", status, http.StatusText(status)), Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(bytes.NewReader(raw)), Request: r}
}

type driveFake struct {
	mu                              sync.Mutex
	t                               *testing.T
	rsa                             *rsa.PrivateKey
	p                               *Panel
	tx                              driveTxn
	subject                         string
	folder, shared                  bool
	badChecksum, revoked, ambiguous bool
	generated, started, queries     int
	meta                            map[string]any
	content                         []byte
	size                            uint64
	committed                       bool
}

func newDriveFake(t *testing.T, p *Panel, tx driveTxn) *driveFake {
	k, e := rsa.GenerateKey(rand.Reader, 2048)
	if e != nil {
		t.Fatal(e)
	}
	f := &driveFake{t: t, rsa: k, p: p, tx: tx, subject: googleLabSubject}
	p.drive.client.Transport = googleRoundTrip(f.handle)
	return f
}
func (f *driveFake) folderJSON() map[string]any {
	return map[string]any{"id": fakeFolder, "name": driveFolder, "mimeType": driveFolderMime, "ownedByMe": true, "shared": f.shared, "trashed": false, "parents": []string{"root"}, "appProperties": map[string]string{"tonimpanelRoot": "v1"}}
}
func (f *driveFake) fileJSON() map[string]any {
	hash := sha256.Sum256(f.content)
	digest := hex.EncodeToString(hash[:])
	if f.badChecksum {
		digest = strings.Repeat("0", 64)
	}
	return map[string]any{"id": fakeRemote, "name": f.meta["name"], "mimeType": "application/zstd", "ownedByMe": true, "shared": false, "trashed": false, "parents": []string{fakeFolder}, "size": strconv.Itoa(len(f.content)), "sha256Checksum": digest}
}
func (f *driveFake) handle(r *http.Request) (*http.Response, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	switch r.URL.String() {
	case googleIssuer + "/.well-known/openid-configuration":
		return driveResponse(r, 200, map[string]any{"issuer": googleIssuer, "authorization_endpoint": googleIssuer + "/o/oauth2/v2/auth", "token_endpoint": "https://oauth2.googleapis.com/token", "jwks_uri": "https://www.googleapis.com/oauth2/v3/certs", "id_token_signing_alg_values_supported": []string{"RS256"}}), nil
	case "https://www.googleapis.com/oauth2/v3/certs":
		return driveResponse(r, 200, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &f.rsa.PublicKey, Algorithm: "RS256", Use: "sig"}}}), nil
	case "https://oauth2.googleapis.com/token":
		if e := r.ParseForm(); e != nil {
			return nil, e
		}
		if r.Form.Get("grant_type") == "refresh_token" {
			if r.Form.Get("refresh_token") != fakeRefresh {
				return nil, fmt.Errorf("wrong refresh")
			}
			if f.revoked {
				return driveResponse(r, 400, map[string]any{"error": "invalid_grant"}), nil
			}
			return driveResponse(r, 200, map[string]any{"access_token": fakeAccess, "token_type": "Bearer", "expires_in": 3600}), nil
		}
		if r.Form.Get("code_verifier") != f.tx.verifier || r.Form.Get("redirect_uri") != f.p.origin+driveCallback || r.Form.Get("code") != "fixture-code" {
			return nil, fmt.Errorf("wrong drive exchange binding")
		}
		signer, e := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: f.rsa}, (&jose.SignerOptions{}).WithType("JWT"))
		if e != nil {
			return nil, e
		}
		now := time.Now()
		payload, _ := json.Marshal(map[string]any{"iss": googleIssuer, "sub": f.subject, "aud": f.p.google.config.ClientID, "iat": now.Unix(), "exp": now.Add(time.Minute).Unix(), "nonce": f.tx.nonce, "email": googleLabEmail, "email_verified": true})
		signed, e := signer.Sign(payload)
		if e != nil {
			return nil, e
		}
		token, e := signed.CompactSerialize()
		if e != nil {
			return nil, e
		}
		return driveResponse(r, 200, map[string]any{"access_token": fakeAccess, "refresh_token": fakeRefresh, "id_token": token, "token_type": "Bearer", "expires_in": 3600, "scope": "openid email " + driveScope}), nil
	}
	if r.Header.Get("Authorization") != "Bearer "+fakeAccess || r.URL.Scheme != "https" || r.URL.Host != "www.googleapis.com" {
		return nil, fmt.Errorf("unexpected Drive target or credential")
	}
	switch r.URL.Path {
	case "/drive/v3/files/" + fakeFolder:
		if !f.folder {
			return driveResponse(r, 404, nil), nil
		}
		return driveResponse(r, 200, f.folderJSON()), nil
	case "/drive/v3/files/" + fakeRemote:
		if !f.committed {
			return driveResponse(r, 404, nil), nil
		}
		return driveResponse(r, 200, f.fileJSON()), nil
	case "/drive/v3/files/generateIds":
		f.generated++
		return driveResponse(r, 200, map[string]any{"ids": []string{fakeRemote}}), nil
	case "/drive/v3/files":
		if r.Method == http.MethodGet {
			files := []any{}
			if f.folder {
				files = append(files, f.folderJSON())
			}
			return driveResponse(r, 200, map[string]any{"files": files}), nil
		}
		var meta map[string]any
		if e := json.NewDecoder(r.Body).Decode(&meta); e != nil {
			return nil, e
		}
		if meta["name"] != driveFolder || meta["mimeType"] != driveFolderMime {
			return nil, fmt.Errorf("unexpected folder")
		}
		f.folder = true
		return driveResponse(r, 200, f.folderJSON()), nil
	case "/upload/drive/v3/files":
		if r.Method == http.MethodPost {
			if f.committed {
				return driveResponse(r, 409, nil), nil
			}
			var meta map[string]any
			if e := json.NewDecoder(r.Body).Decode(&meta); e != nil {
				return nil, e
			}
			if meta["id"] != fakeRemote {
				return nil, fmt.Errorf("unstable remote ID")
			}
			f.meta = meta
			f.content = nil
			f.started++
			f.size, _ = strconv.ParseUint(r.Header.Get("X-Upload-Content-Length"), 10, 64)
			res := driveResponse(r, 200, nil)
			res.Header.Set("Location", googleDriveUpload+"?uploadType=resumable&upload_id=fixture")
			return res, nil
		}
		if r.URL.Query().Get("upload_id") != "fixture" {
			return nil, fmt.Errorf("unexpected session")
		}
		span := r.Header.Get("Content-Range")
		if strings.HasPrefix(span, "bytes */") {
			f.queries++
			if f.committed {
				return driveResponse(r, 200, f.fileJSON()), nil
			}
			res := driveResponse(r, 308, nil)
			if len(f.content) > 0 {
				res.Header.Set("Range", fmt.Sprintf("bytes=0-%d", len(f.content)-1))
			}
			return res, nil
		}
		b, e := io.ReadAll(r.Body)
		if e != nil {
			return nil, e
		}
		var start, end, total uint64
		if _, e = fmt.Sscanf(span, "bytes %d-%d/%d", &start, &end, &total); e != nil || start != uint64(len(f.content)) || end-start+1 != uint64(len(b)) || total != f.size {
			return nil, fmt.Errorf("unexpected chunk")
		}
		f.content = append(f.content, b...)
		if uint64(len(f.content)) == f.size {
			f.committed = true
			return driveResponse(r, 200, f.fileJSON()), nil
		}
		if f.ambiguous {
			f.ambiguous = false
			return nil, fmt.Errorf("simulated lost response")
		}
		res := driveResponse(r, 308, nil)
		res.Header.Set("Range", fmt.Sprintf("bytes=0-%d", len(f.content)-1))
		return res, nil
	}
	return nil, fmt.Errorf("unexpected fixture endpoint")
}
func getDriveJob(t *testing.T, p *Panel, c *http.Cookie, archive, state string) contracts.DriveJob {
	t.Helper()
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		w := driveHTTP(p, "GET", "/api/drive/jobs?instance_id=example", "", "same-origin", c)
		var jobs contracts.DriveJobs
		if w.Code != 200 || contracts.Decode(w.Body.Bytes(), &jobs) != nil {
			t.Fatal("invalid job history", w.Code, w.Body.String())
		}
		for _, j := range jobs.Jobs {
			if j.Archive == archive && j.State == state {
				return j
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("job not %s", state)
	return contracts.DriveJob{}
}
func startDrive(t *testing.T, p *Panel, c *http.Cookie) (*http.Cookie, driveTxn) {
	t.Helper()
	w := driveHTTP(p, "POST", "/api/drive/connect", "", "same-origin", c)
	cookie := cookieNamed(w, driveCookieName)
	if w.Code != 303 || cookie == nil || !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteLaxMode || cookie.Path != driveCallback {
		t.Fatal("invalid consent redirect", w.Code)
	}
	target, e := url.Parse(w.Header().Get("Location"))
	if e != nil || target.Host != "accounts.google.com" {
		t.Fatal("unexpected consent page")
	}
	q := target.Query()
	tx := *p.drive.pending
	challenge := sha256.Sum256([]byte(tx.verifier))
	if q.Get("state") != tx.state || q.Get("nonce") != tx.nonce || q.Get("code_challenge") != base64.RawURLEncoding.EncodeToString(challenge[:]) || q.Get("redirect_uri") != p.origin+driveCallback || q.Get("access_type") != "offline" || q.Get("scope") != "openid email "+driveScope {
		t.Fatal("missing consent proof")
	}
	return cookie, tx
}
func finishDrive(p *Panel, c *http.Cookie, tx driveTxn) *httptest.ResponseRecorder {
	return driveHTTP(p, "GET", driveCallback+"?code=fixture-code&state="+tx.state, "", "cross-site", c)
}

func TestDriveConsentUploadAndReconcile(t *testing.T) {
	p, c := driveLab(t)
	if w := driveHTTP(p, "GET", "/api/drive/status", "", "same-origin"); w.Code != 401 {
		t.Fatal("anonymous status allowed")
	}
	if w := driveHTTP(p, "POST", "/api/drive/connect", "", "cross-site", c); w.Code != 403 {
		t.Fatal("cross-site consent allowed")
	}
	cookie, tx := startDrive(t, p, c)
	fake := newDriveFake(t, p, tx)
	if w := finishDrive(p, &http.Cookie{Name: driveCookieName, Value: "another-browser"}, tx); w.Header().Get("Location") != "/?drive=failed#preferences" {
		t.Fatal("unbound callback")
	}
	if w := finishDrive(p, cookie, tx); w.Header().Get("Location") != "/?drive=connected#preferences" || cookieNamed(w, "mcpanel_session") != nil {
		t.Fatal("connection failed", w.Code, w.Header().Get("Location"))
	}
	if w := finishDrive(p, cookie, tx); w.Header().Get("Location") != "/?drive=failed#preferences" {
		t.Fatal("replayed callback")
	}
	var cipherText []byte
	if e := p.db.DB.QueryRow("SELECT refresh FROM drive_connection WHERE owner_id=1").Scan(&cipherText); e != nil || bytes.Contains(cipherText, []byte(fakeRefresh)) {
		t.Fatal("unprotected stored credential")
	}
	status := driveHTTP(p, "GET", "/api/drive/status", "", "same-origin", c)
	if strings.Contains(status.Body.String(), fakeRefresh) || strings.Contains(status.Body.String(), fakeFolder) || !strings.Contains(status.Body.String(), `"connected":true`) {
		t.Fatal("invalid status")
	}
	fake.mu.Lock()
	fake.badChecksum = true
	fake.ambiguous = true
	fake.mu.Unlock()
	w := driveHTTP(p, "POST", "/api/drive/create", `{"instance_id":"example","world":"world"}`, "same-origin", c)
	var job contracts.DriveJob
	if w.Code != 202 || contracts.Decode(w.Body.Bytes(), &job) != nil {
		t.Fatal("snapshot not queued", w.Code, w.Body.String())
	}
	body := fmt.Sprintf(`{"instance_id":"example","archive":%q}`, job.Archive)
	if w := driveHTTP(p, "POST", "/api/drive/upload", body, "same-origin", c); w.Code != 202 {
		t.Fatal("duplicate request not idempotent", w.Code)
	}
	// Active archive cannot be deleted. No user-facing credential or URL.
	deleteBody := fmt.Sprintf(`{"operation":"delete","name":%q,"confirm_name":%q,"label":""}`, job.Archive, job.Archive)
	if w := driveHTTP(p, "POST", "/api/instances/example/backups?view=v6", deleteBody, "same-origin", c); w.Code != 409 {
		t.Fatal("active archive deletion allowed", w.Code)
	}
	failed := getDriveJob(t, p, c, job.Archive, "failed")
	if strings.Contains(failed.Error, fakeRemote) || failed.Error != errDriveVerify.Error() {
		t.Fatal("bad digest not surfaced safely", failed)
	}
	fake.mu.Lock()
	if fake.generated != 1 || fake.started != 1 || fake.queries != 1 {
		t.Fatal("unexpected transfer counts", fake.generated, fake.started, fake.queries)
	}
	fake.badChecksum = false
	fake.mu.Unlock()
	if w := driveHTTP(p, "POST", "/api/drive/upload", body, "same-origin", c); w.Code != 202 {
		t.Fatal("retry not queued", w.Code)
	}
	uploaded := getDriveJob(t, p, c, job.Archive, "uploaded")
	if uploaded.UploadedBytes != uploaded.TotalBytes {
		t.Fatal("verified job not complete")
	}
	fake.mu.Lock()
	if fake.generated != 1 || fake.started != 1 {
		t.Fatal("retry created duplicate")
	}
	fake.mu.Unlock()
	b, f, e := p.driveArchive(context.Background(), "example", job.Archive, "", false)
	if e != nil || b.Size != uploaded.TotalBytes {
		t.Fatal("local archive lost", e)
	}
	f.Close()
	if w := driveHTTP(p, "POST", "/api/drive/disconnect", `{"confirm":true}`, "same-origin", c); w.Code != 204 {
		t.Fatal("disconnect failed", w.Code)
	}
	if status := driveHTTP(p, "GET", "/api/drive/status", "", "same-origin", c); !strings.Contains(status.Body.String(), `"connected":false`) {
		t.Fatal("still connected")
	}
	getDriveJob(t, p, c, job.Archive, "uploaded")
	var folder string
	if e := p.db.DB.QueryRow("SELECT folder,refresh FROM drive_connection WHERE owner_id=1").Scan(&folder, &cipherText); e != nil || folder != fakeFolder || len(cipherText) != 0 {
		t.Fatal("disconnect lost pin or retained refresh")
	}
}
func TestDriveWrongSubjectAndRevokedSession(t *testing.T) {
	p, c := driveLab(t)
	cookie, tx := startDrive(t, p, c)
	fake := newDriveFake(t, p, tx)
	fake.subject = "different-subject"
	if w := finishDrive(p, cookie, tx); w.Header().Get("Location") != "/?drive=failed#preferences" {
		t.Fatal("wrong subject connected")
	}
	cookie, tx = startDrive(t, p, c)
	fake.tx = tx
	fake.subject = googleLabSubject
	hash := sha256.Sum256([]byte(c.Value))
	if _, e := p.db.DB.Exec("DELETE FROM sessions WHERE hash=?", hash[:]); e != nil {
		t.Fatal(e)
	}
	if w := finishDrive(p, cookie, tx); w.Header().Get("Location") != "/?drive=failed#preferences" {
		t.Fatal("revoked session connected")
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.folder {
		t.Fatal("wrong account or revoked session caused folder creation")
	}
}
func TestDriveLocationAndPrivateFolder(t *testing.T) {
	for _, raw := range []string{"http://www.googleapis.com/upload/drive/v3/files?upload_id=abc", "https://www.googleapis.com.evil.test/upload/drive/v3/files?upload_id=abc", "https://www.googleapis.com@evil.test/upload/drive/v3/files?upload_id=abc", "https://www.googleapis.com:443/upload/drive/v3/files?upload_id=abc", "https://www.googleapis.com/drive/v3/files?upload_id=abc", googleDriveUpload, googleDriveUpload + "?upload_id=abc#bad"} {
		if validUploadLocation(raw) {
			t.Fatal("untrusted upload URL accepted")
		}
	}
	if !validUploadLocation(googleDriveUpload + "?upload_protocol=resumable&upload_id=test") {
		t.Fatal("valid upload location rejected")
	}
	yes, no := true, false
	folder := driveFile{ID: fakeFolder, Name: driveFolder, MimeType: driveFolderMime, Owned: &yes, Shared: &no, Trashed: &no, AppProperties: map[string]string{"tonimpanelRoot": "v1"}}
	if !pinnedFolder(folder, fakeFolder) {
		t.Fatal("valid private folder")
	}
	folder.Shared = &yes
	if pinnedFolder(folder, fakeFolder) {
		t.Fatal("shared folder accepted")
	}
}

func TestDriveSharedFolderRevokedGrantAndRestart(t *testing.T) {
	p, c := driveLab(t)
	cookie, tx := startDrive(t, p, c)
	fake := newDriveFake(t, p, tx)
	if w := finishDrive(p, cookie, tx); w.Header().Get("Location") != "/?drive=connected#preferences" {
		t.Fatal("connect failed")
	}
	fake.mu.Lock()
	fake.shared = true
	fake.mu.Unlock()
	w := driveHTTP(p, "POST", "/api/drive/create", `{"instance_id":"example","world":"world"}`, "same-origin", c)
	var job contracts.DriveJob
	if w.Code != 202 || contracts.Decode(w.Body.Bytes(), &job) != nil {
		t.Fatal("local snapshot failed", w.Code)
	}
	if j := getDriveJob(t, p, c, job.Archive, "failed"); j.Error != errDriveDestination.Error() {
		t.Fatal("shared folder not rejected")
	}
	fake.mu.Lock()
	if fake.generated != 0 || fake.started != 0 {
		t.Fatal("shared destination received content")
	}
	fake.shared = false
	fake.revoked = true
	fake.mu.Unlock()
	body := fmt.Sprintf(`{"instance_id":"example","archive":%q}`, job.Archive)
	if w := driveHTTP(p, "POST", "/api/drive/upload", body, "same-origin", c); w.Code != 202 {
		t.Fatal("retry not queued", w.Code)
	}
	getDriveJob(t, p, c, job.Archive, "failed")
	if w := driveHTTP(p, "GET", "/api/drive/status", "", "same-origin", c); !strings.Contains(w.Body.String(), `"connected":false`) {
		t.Fatal("revoked credential reported connected", w.Body.String())
	}
	// Simulate a prior abrupt daemon exit, already stopped worker first.
	p.CloseDrive()
	if _, e := p.db.DB.Exec("UPDATE drive_jobs SET state='uploading',uploaded_bytes=1 WHERE instance_id='example' AND archive=?", job.Archive); e != nil {
		t.Fatal(e)
	}
	p.drive = nil
	if e := p.ConfigureDrive(bytes.Repeat([]byte{0x4c}, 32)); e != nil {
		t.Fatal(e)
	}
	p.drive.client.Transport = googleRoundTrip(func(*http.Request) (*http.Response, error) {
		t.Error("unexpected remote request on restart")
		return nil, fmt.Errorf("forbidden provider request")
	})
	interrupted := getDriveJob(t, p, c, job.Archive, "interrupted")
	if interrupted.UploadedBytes != 1 {
		t.Fatal("restart lost progress")
	}
}
