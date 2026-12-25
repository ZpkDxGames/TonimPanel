package panel

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/instances"
)

const driveScope = "https://www.googleapis.com/auth/drive.file"
const driveCallback = "/api/drive/callback"
const driveCookieName = "__Secure-mcpanel_drive_tx"
const driveFolder = "TonimPanel Backups"
const maxDriveJobs = 1000

var driveUnavailable = errors.New("Drive unavailable")

type driveTxn struct {
	state, cookie, nonce, verifier, subject string
	session                                 [32]byte
	expires                                 time.Time
}
type driveService struct {
	panel    *Panel
	client   *http.Client
	oauth    oauth2.Config
	aead     cipher.AEAD
	ctx      context.Context
	cancel   context.CancelFunc
	done     chan struct{}
	wake     chan struct{}
	mu       sync.Mutex // serializes consent/disconnect/enqueue/claim
	pending  *driveTxn
	exchange func(context.Context, string, driveTxn) (string, error)
}
type driveRecord struct {
	contracts.DriveJob
	hash, remote string
}

func driveNow() string { return time.Now().UTC().Format(time.RFC3339Nano) }

// ConfigureDrive enables only with an explicit, separate encryption key and
// previously configured HTTPS Google owner authentication.
func (p *Panel) ConfigureDrive(key []byte) error {
	if len(key) != 32 || p.google == nil || !p.secure || !strings.HasPrefix(p.origin, "https://") || p.Instances == nil {
		return driveUnavailable
	}
	block, e := aes.NewCipher(key)
	if e != nil {
		return driveUnavailable
	}
	aead, e := cipher.NewGCM(block)
	if e != nil {
		return driveUnavailable
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.MaxIdleConnsPerHost = 2
	transport.ResponseHeaderTimeout = 45 * time.Second
	client := &http.Client{Transport: transport, Timeout: 60 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	ctx, cancel := context.WithCancel(context.Background())
	d := &driveService{panel: p, client: client, aead: aead, ctx: ctx, cancel: cancel, done: make(chan struct{}), wake: make(chan struct{}, 1), oauth: p.google.oauth}
	d.oauth.RedirectURL = p.origin + driveCallback
	d.oauth.Scopes = []string{oidc.ScopeOpenID, "email", driveScope}
	d.exchange = d.exchangeCode
	_, e = p.db.DB.Exec(`CREATE TABLE IF NOT EXISTS drive_connection (
 owner_id INTEGER PRIMARY KEY CHECK(owner_id=1) REFERENCES owner(id),
 subject TEXT NOT NULL, folder TEXT NOT NULL, refresh BLOB NOT NULL
 );
 CREATE TABLE IF NOT EXISTS drive_jobs (
 instance_id TEXT NOT NULL, archive TEXT NOT NULL, hash TEXT NOT NULL,
 remote TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK(state IN ('queued','uploading','uploaded','failed','interrupted')),
 uploaded_bytes INTEGER NOT NULL, total_bytes INTEGER NOT NULL, error TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY(instance_id,archive)
 );`)
	if e != nil {
		cancel()
		return driveUnavailable
	}
	// A service restart never performs an unexpected external upload. Explicit
	// retry reconciles against the pinned remote ID before transferring bytes.
	_, e = p.db.DB.Exec("UPDATE drive_jobs SET state='interrupted',error=?,updated_at=? WHERE state IN ('queued','uploading')", "Upload interrupted; retry to reconcile the Drive copy.", driveNow())
	if e != nil {
		cancel()
		return driveUnavailable
	}
	p.drive = d
	go d.run()
	return nil
}
func (p *Panel) CloseDrive() {
	if p.drive != nil {
		p.drive.cancel()
		<-p.drive.done
		p.drive.client.CloseIdleConnections()
	}
}

func (d *driveService) seal(subject, token string) ([]byte, error) {
	if len(token) == 0 || len(token) > 8192 {
		return nil, driveUnavailable
	}
	n := make([]byte, d.aead.NonceSize())
	if _, e := rand.Read(n); e != nil {
		return nil, e
	}
	return d.aead.Seal(n, n, []byte(token), []byte("tonimpanel-drive-refresh:"+subject)), nil
}
func (d *driveService) unseal(subject string, b []byte) (string, error) {
	n := d.aead.NonceSize()
	if len(b) < n+d.aead.Overhead() || len(b) > 9000 {
		return "", driveUnavailable
	}
	r, e := d.aead.Open(nil, b[:n], b[n:], []byte("tonimpanel-drive-refresh:"+subject))
	if e != nil {
		return "", driveUnavailable
	}
	return string(r), nil
}
func (d *driveService) connection(ctx context.Context) (subject, folder, refresh string, e error) {
	var blob []byte
	e = d.panel.db.DB.QueryRowContext(ctx, "SELECT subject,folder,refresh FROM drive_connection WHERE owner_id=1").Scan(&subject, &folder, &blob)
	if e != nil {
		return
	}
	sub, err := d.panel.googleOwner(ctx)
	if err != nil || !googleSubject.MatchString(sub) || subtle.ConstantTimeCompare([]byte(subject), []byte(sub)) != 1 || !driveID.MatchString(folder) {
		e = driveUnavailable
		return
	}
	refresh, e = d.unseal(subject, blob)
	return
}
func (d *driveService) active() (int, error) {
	var n int
	e := d.panel.db.DB.QueryRow("SELECT count(*) FROM drive_jobs WHERE state IN ('queued','uploading')").Scan(&n)
	return n, e
}
func (p *Panel) driveStatus(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" || r.URL.RawPath != "" {
		reject(w, 400)
		return
	}
	a := contracts.DriveStatus{Folder: driveFolder, Message: "Google Drive is not configured on this server."}
	if p.drive != nil {
		sub, e := p.googleOwner(r.Context())
		if e == nil && googleSubject.MatchString(sub) {
			a.Available = true
			a.Message = "Connect your linked Google account to authorize Drive backups."
			if _, _, _, e = p.drive.connection(r.Context()); e == nil {
				a.Connected = true
				a.Message = "Drive permission is stored. Uploads verify the private destination before transfer."
			}
		} else {
			a.Message = "Connect your Google account for sign-in first."
		}
	}
	output(w, 200, a)
}

func setDriveCookie(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: driveCookieName, Value: value, Path: driveCallback, Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: age})
}
func (p *Panel) driveConnect(w http.ResponseWriter, r *http.Request, now time.Time, rawSession string) {
	d := p.drive
	if d == nil {
		reject(w, 503)
		return
	}
	if r.URL.RawQuery != "" || r.URL.RawPath != "" {
		reject(w, 400)
		return
	}
	body, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 128))
	if e != nil || len(body) != 0 {
		reject(w, 400)
		return
	}
	sub, e := p.googleOwner(r.Context())
	if e != nil || !googleSubject.MatchString(sub) {
		reject(w, 403)
		return
	}
	if !p.allow(now) {
		reject(w, 429)
		return
	}
	if !d.mu.TryLock() {
		reject(w, 409)
		return
	}
	defer d.mu.Unlock()
	if n, e := d.active(); e != nil || n != 0 {
		reject(w, 409)
		return
	}
	if _, _, _, e := d.connection(r.Context()); e == nil {
		reject(w, 409)
		return
	}
	state, e := freshGoogleValue()
	if e != nil {
		reject(w, 503)
		return
	}
	cookie, e := freshGoogleValue()
	if e != nil {
		reject(w, 503)
		return
	}
	nonce, e := freshGoogleValue()
	if e != nil {
		reject(w, 503)
		return
	}
	tx := driveTxn{state: state, cookie: cookie, nonce: nonce, verifier: oauth2.GenerateVerifier(), subject: sub, session: sha256.Sum256([]byte(rawSession)), expires: now.Add(googleTxnLifetime)}
	d.pending = &tx
	setDriveCookie(w, cookie, int(googleTxnLifetime.Seconds()))
	w.Header().Set("Referrer-Policy", "no-referrer")
	http.Redirect(w, r, d.oauth.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(tx.verifier), oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("prompt", "consent select_account"), oauth2.SetAuthURLParam("login_hint", p.google.config.OwnerEmail)), http.StatusSeeOther)
}
func (p *Panel) driveCallback(w http.ResponseWriter, r *http.Request, now time.Time) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	consumed := false
	fail := func() {
		if consumed {
			p.trace("drive.connect", "failure")
		}
		http.Redirect(w, r, "/?drive=failed#preferences", http.StatusSeeOther)
	}
	d := p.drive
	if d == nil {
		fail()
		return
	}
	if r.URL.RawPath != "" || len(r.URL.RawQuery) > 4096 {
		fail()
		return
	}
	q, e := url.ParseQuery(r.URL.RawQuery)
	c, ce := r.Cookie(driveCookieName)
	if e != nil || ce != nil || len(q["state"]) != 1 || len(q.Get("state")) != 43 {
		fail()
		return
	}
	if !d.mu.TryLock() {
		fail()
		return
	}
	defer d.mu.Unlock()
	tx := d.pending
	if tx == nil || subtle.ConstantTimeCompare([]byte(tx.state), []byte(q.Get("state"))) != 1 || subtle.ConstantTimeCompare([]byte(tx.cookie), []byte(c.Value)) != 1 {
		fail()
		return
	}
	d.pending = nil
	consumed = true
	setDriveCookie(w, "", -1)
	if !now.Before(tx.expires) || q.Has("error") || len(q["code"]) != 1 || len(q.Get("code")) == 0 || len(q.Get("code")) > 2048 {
		fail()
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	valid := func() bool {
		var n int
		current := time.Now().Unix()
		return d.panel.db.DB.QueryRowContext(ctx, "SELECT count(*) FROM sessions WHERE owner_id=1 AND hash=? AND expires>? AND idle>?", tx.session[:], current, current).Scan(&n) == nil && n == 1
	}
	if !valid() {
		fail()
		return
	}
	sub, e := p.googleOwner(ctx)
	if e != nil || sub != tx.subject {
		fail()
		return
	}
	refresh, e := d.exchange(ctx, q.Get("code"), *tx)
	if e != nil {
		fail()
		return
	}
	// Verify folder before retaining credential, and re-check the initiating
	// panel session after provider requests. No login token is replaced.
	var pinned, oldSub string
	e = p.db.DB.QueryRowContext(ctx, "SELECT folder,subject FROM drive_connection WHERE owner_id=1").Scan(&pinned, &oldSub)
	if e != nil && !errors.Is(e, sql.ErrNoRows) || oldSub != "" && oldSub != sub {
		fail()
		return
	}
	tokenSource := d.oauth.TokenSource(oidc.ClientContext(ctx, d.client), &oauth2.Token{RefreshToken: refresh})
	folder, e := d.ensureFolder(ctx, tokenSource, pinned)
	if e != nil || !valid() || !time.Now().Before(tx.expires) {
		fail()
		return
	}
	if token, e := tokenSource.Token(); e != nil {
		fail()
		return
	} else if token.RefreshToken != "" {
		refresh = token.RefreshToken
	}
	encrypted, e := d.seal(sub, refresh)
	if e != nil {
		fail()
		return
	}
	dbtx, e := p.db.DB.BeginTx(ctx, nil)
	if e != nil {
		fail()
		return
	}
	var current int
	ts := time.Now().Unix()
	e = dbtx.QueryRowContext(ctx, "SELECT count(*) FROM sessions WHERE owner_id=1 AND hash=? AND expires>? AND idle>?", tx.session[:], ts, ts).Scan(&current)
	if e != nil || current != 1 {
		dbtx.Rollback()
		fail()
		return
	}
	_, e = dbtx.ExecContext(ctx, `INSERT INTO drive_connection(owner_id,subject,folder,refresh) VALUES(1,?,?,?) ON CONFLICT(owner_id) DO UPDATE SET subject=excluded.subject,folder=excluded.folder,refresh=excluded.refresh`, sub, folder, encrypted)
	if e != nil {
		dbtx.Rollback()
		fail()
		return
	}
	if dbtx.Commit() != nil {
		fail()
		return
	}
	p.trace("drive.connect", "success")
	http.Redirect(w, r, "/?drive=connected#preferences", http.StatusSeeOther)
}
func (d *driveService) exchangeCode(ctx context.Context, code string, tx driveTxn) (string, error) {
	ctx = oidc.ClientContext(ctx, d.client)
	g := d.panel.google
	verifier, e := g.verifierFor(ctx)
	if e != nil {
		return "", driveUnavailable
	}
	token, e := d.oauth.Exchange(ctx, code, oauth2.VerifierOption(tx.verifier))
	if e != nil || token.RefreshToken == "" {
		return "", driveUnavailable
	}
	scopes, ok := token.Extra("scope").(string)
	if !ok || !strings.Contains(" "+scopes+" ", " "+driveScope+" ") {
		return "", driveUnavailable
	}
	raw, ok := token.Extra("id_token").(string)
	if !ok {
		return "", driveUnavailable
	}
	id, e := verifier.Verify(ctx, raw)
	if e != nil {
		return "", driveUnavailable
	}
	var claims googleClaims
	if id.Claims(&claims) != nil || !claims.Verified || !strings.EqualFold(claims.Email, g.config.OwnerEmail) || id.Subject != tx.subject || subtle.ConstantTimeCompare([]byte(claims.Nonce), []byte(tx.nonce)) != 1 || ((len(id.Audience) != 1 || claims.AuthorizedParty != "") && claims.AuthorizedParty != g.config.ClientID) {
		return "", driveUnavailable
	}
	return token.RefreshToken, nil
}
func driveRequest(w http.ResponseWriter, r *http.Request, v interface{}) bool {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if r.URL.RawQuery != "" || r.URL.RawPath != "" || err != nil || media != "application/json" {
		return false
	}
	b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	return e == nil && contracts.Decode(b, v) == nil
}
func (p *Panel) driveDisconnect(w http.ResponseWriter, r *http.Request) {
	d := p.drive
	if d == nil {
		reject(w, 503)
		return
	}
	var req contracts.DriveDisconnectRequest
	if !driveRequest(w, r, &req) {
		reject(w, 400)
		return
	}
	if !d.mu.TryLock() {
		reject(w, 409)
		return
	}
	defer d.mu.Unlock()
	if n, e := d.active(); e != nil || n != 0 {
		reject(w, 409)
		return
	}
	d.pending = nil
	// Keep the immutable folder pin; dropping only the encrypted refresh token
	// cannot revoke the same client's existing Google sign-in authorization.
	if _, e := p.db.DB.Exec("UPDATE drive_connection SET refresh=X'' WHERE owner_id=1"); e != nil {
		reject(w, 500)
		return
	}
	p.trace("drive.disconnect", "success")
	w.WriteHeader(204)
}
func (d *driveService) jobs(ctx context.Context, id string) (contracts.DriveJobs, error) {
	out := contracts.DriveJobs{Jobs: []contracts.DriveJob{}}
	rows, e := d.panel.db.DB.QueryContext(ctx, "SELECT instance_id,archive,state,uploaded_bytes,total_bytes,error,updated_at FROM drive_jobs WHERE instance_id=? ORDER BY updated_at DESC LIMIT 1000", id)
	if e != nil {
		return out, e
	}
	defer rows.Close()
	for rows.Next() {
		var j contracts.DriveJob
		if e = rows.Scan(&j.InstanceID, &j.Archive, &j.State, &j.UploadedBytes, &j.TotalBytes, &j.Error, &j.UpdatedAt); e != nil {
			return out, e
		}
		out.Jobs = append(out.Jobs, j)
	}
	return out, rows.Err()
}
func (p *Panel) driveJobs(w http.ResponseWriter, r *http.Request) {
	q, e := url.ParseQuery(r.URL.RawQuery)
	if e != nil || len(q) != 1 || len(q["instance_id"]) != 1 || !contracts.InstanceID.MatchString(q.Get("instance_id")) || r.URL.RawPath != "" {
		reject(w, 400)
		return
	}
	if p.drive == nil {
		output(w, 200, contracts.DriveJobs{Jobs: []contracts.DriveJob{}})
		return
	}
	jobs, e := p.drive.jobs(r.Context(), q.Get("instance_id"))
	if e != nil {
		reject(w, 503)
		return
	}
	output(w, 200, jobs)
}
func (p *Panel) driveArchive(ctx context.Context, id, archive, world string, create bool) (b files.Backup, f *os.File, e error) {
	if p.Instances == nil {
		return b, nil, driveUnavailable
	}
	action := ""
	if create {
		action = "backups.create"
	}
	e = p.Instances.Access(id, action, func(ws instances.Workspace) error {
		if ws.Proxy || create && !ws.Offline {
			return files.Conflict
		}
		j, closeRoot, e := ws.Jail.WorldRoot()
		if e != nil {
			return e
		}
		defer closeRoot()
		v, e := ws.Vault()
		if e != nil {
			return e
		}
		defer v.Close()
		if create {
			b, e = j.CreateSnapshot(v, world)
			return e
		}
		b, f, e = j.VerifiedSnapshot(ctx, v, archive)
		return e
	})
	if e != nil && f != nil {
		f.Close()
		f = nil
	}
	return
}
func (d *driveService) get(ctx context.Context, id, archive string) (j driveRecord, e error) {
	e = d.panel.db.DB.QueryRowContext(ctx, "SELECT instance_id,archive,state,uploaded_bytes,total_bytes,error,updated_at,hash,remote FROM drive_jobs WHERE instance_id=? AND archive=?", id, archive).Scan(&j.InstanceID, &j.Archive, &j.State, &j.UploadedBytes, &j.TotalBytes, &j.Error, &j.UpdatedAt, &j.hash, &j.remote)
	return
}
func (p *Panel) driveUpload(w http.ResponseWriter, r *http.Request, create bool) {
	d := p.drive
	if d == nil {
		reject(w, 503)
		return
	}
	var id, name, world string
	if create {
		var req contracts.DriveCreateRequest
		if !driveRequest(w, r, &req) {
			reject(w, 400)
			return
		}
		id, world = req.InstanceID, req.World
	} else {
		var req contracts.DriveUploadRequest
		if !driveRequest(w, r, &req) {
			reject(w, 400)
			return
		}
		id, name = req.InstanceID, req.Archive
	}
	// Return the existing job even during the very brief worker claim lock.
	// No new transfer or authorization takes place on this idempotent path.
	if !create {
		if _, _, _, e := d.connection(r.Context()); e != nil {
			reject(w, 409)
			return
		}
		if j, e := d.get(r.Context(), id, name); e == nil && (j.State == "queued" || j.State == "uploading" || j.State == "uploaded") {
			output(w, 202, j.DriveJob)
			return
		}
	}
	if !d.mu.TryLock() {
		reject(w, 409)
		return
	}
	defer d.mu.Unlock()
	if _, _, _, e := d.connection(r.Context()); e != nil {
		reject(w, 409)
		return
	}
	// Bound queued work and serialize create requests; duplicate submissions
	// of an existing archive never allocate a second cloud file.
	if !create {
		if j, e := d.get(r.Context(), id, name); e == nil && (j.State == "queued" || j.State == "uploading" || j.State == "uploaded") {
			output(w, 202, j.DriveJob)
			return
		}
	}
	if n, e := d.active(); e != nil || n >= 4 {
		reject(w, 409)
		return
	}
	var n int
	if e := p.db.DB.QueryRow("SELECT count(*) FROM drive_jobs").Scan(&n); e != nil || n >= maxDriveJobs {
		reject(w, 409)
		return
	}
	b, f, e := p.driveArchive(r.Context(), id, name, world, create)
	if f != nil {
		f.Close()
	}
	if e != nil {
		if errors.Is(e, sql.ErrNoRows) {
			reject(w, 404)
		} else if errors.Is(e, files.Denied) {
			reject(w, 403)
		} else {
			reject(w, 409)
		}
		return
	}
	if b.Size == 0 || b.Size > 17<<30 {
		reject(w, 409)
		return
	}
	// A local create may be slow; the owner session must still authorize the
	// independent external upload. Revocation never removes the local snapshot.
	cookie, e := r.Cookie("mcpanel_session")
	if e != nil {
		reject(w, 401)
		return
	}
	if _, e := p.db.Identity(cookie.Value, time.Now()); e != nil {
		reject(w, 401)
		return
	}
	if r.Context().Err() != nil {
		return
	}

	j, e := d.get(r.Context(), id, b.Name)
	if e == nil && (j.hash != b.SHA || j.TotalBytes != b.Size) {
		reject(w, 409)
		return
	}
	if e != nil && !errors.Is(e, sql.ErrNoRows) {
		reject(w, 503)
		return
	}
	// Once the local snapshot exists, retain it even if Drive cannot queue.
	tx, e := p.db.DB.BeginTx(r.Context(), nil)
	if e != nil {
		reject(w, 503)
		return
	}
	hash := sha256.Sum256([]byte(cookie.Value))
	var existing int
	stamp := time.Now().Unix()
	e = tx.QueryRow("SELECT count(*) FROM sessions WHERE owner_id=1 AND hash=? AND expires>? AND idle>?", hash[:], stamp, stamp).Scan(&existing)
	if e != nil || existing != 1 {
		tx.Rollback()
		reject(w, 401)
		return
	}
	_, e = tx.Exec(`INSERT INTO drive_jobs(instance_id,archive,hash,state,uploaded_bytes,total_bytes,error,updated_at) VALUES(?,?,?,'queued',0,?,'',?) ON CONFLICT(instance_id,archive) DO UPDATE SET state='queued',uploaded_bytes=0,error='',updated_at=excluded.updated_at WHERE drive_jobs.state IN ('failed','interrupted')`, id, b.Name, b.SHA, b.Size, driveNow())
	if e != nil {
		tx.Rollback()
		reject(w, 503)
		return
	}
	if tx.Commit() != nil {
		reject(w, 503)
		return
	}
	j, e = d.get(context.Background(), id, b.Name)
	if e != nil {
		reject(w, 503)
		return
	}
	d.audit(id, "drive.upload.queue", "success")
	select {
	case d.wake <- struct{}{}:
	default:
	}
	output(w, 202, j.DriveJob)
}
func (d *driveService) claim() (j driveRecord, e error) {
	// Do not block service shutdown on an HTTP snapshot creation lock.
	if !d.mu.TryLock() {
		return j, driveUnavailable
	}
	defer d.mu.Unlock()
	e = d.panel.db.DB.QueryRow("SELECT instance_id,archive,state,uploaded_bytes,total_bytes,error,updated_at,hash,remote FROM drive_jobs WHERE state='queued' ORDER BY updated_at LIMIT 1").Scan(&j.InstanceID, &j.Archive, &j.State, &j.UploadedBytes, &j.TotalBytes, &j.Error, &j.UpdatedAt, &j.hash, &j.remote)
	if e != nil {
		return
	}
	_, e = d.panel.db.DB.Exec("UPDATE drive_jobs SET state='uploading',updated_at=? WHERE instance_id=? AND archive=? AND state='queued'", driveNow(), j.InstanceID, j.Archive)
	return
}
func (d *driveService) progress(j driveRecord, n uint64) error {
	_, e := d.panel.db.DB.Exec("UPDATE drive_jobs SET uploaded_bytes=?,updated_at=? WHERE instance_id=? AND archive=? AND state='uploading'", n, driveNow(), j.InstanceID, j.Archive)
	return e
}
func (d *driveService) run() {
	defer close(d.done)
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-d.ctx.Done():
			return
		case <-d.wake:
		case <-ticker.C:
		}
		for d.ctx.Err() == nil {
			j, e := d.claim()
			if e != nil {
				break
			}
			ctx, cancel := context.WithTimeout(d.ctx, 3*time.Hour)
			err := d.upload(ctx, j)
			cancel()
			state, message := "uploaded", ""
			if err != nil {
				state, message = "failed", err.Error()
				if d.ctx.Err() != nil {
					state, message = "interrupted", "Upload interrupted; retry to reconcile the Drive copy."
				}
			}
			_, persistErr := d.panel.db.DB.Exec("UPDATE drive_jobs SET state=?,error=?,updated_at=?,uploaded_bytes=CASE WHEN ?='uploaded' THEN total_bytes ELSE uploaded_bytes END WHERE instance_id=? AND archive=?", state, message, driveNow(), state, j.InstanceID, j.Archive)
			if persistErr != nil {
				continue
			}
			outcome := "failure"
			if state == "uploaded" {
				outcome = "success"
			}
			d.audit(j.InstanceID, "drive.upload", outcome)
		}
	}
}

// lockDriveArchiveOperation prevents a local archive or instance removal from
// racing a queued or active upload. Other instance actions remain unaffected.
func (p *Panel) lockDriveArchiveOperation(instance, archive string) (func(), bool) {
	d := p.drive
	if d == nil {
		return func() {}, true
	}
	if !d.mu.TryLock() {
		return nil, false
	}
	var n int
	e := p.db.DB.QueryRow("SELECT count(*) FROM drive_jobs WHERE instance_id=? AND (?='' OR archive=?) AND state IN ('queued','uploading')", instance, archive, archive).Scan(&n)
	if e != nil || n != 0 {
		d.mu.Unlock()
		return nil, false
	}
	return d.mu.Unlock, true
}

func (d *driveService) audit(id, action, outcome string) {
	// Only the fixed action and instance identifier; no credentials, remote IDs or paths.
	_, _ = d.panel.db.DB.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,?)", driveNow(), id, action, "Google Drive backup", outcome)
}
