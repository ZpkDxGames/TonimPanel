package storage

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"sync"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"unicode"

	"golang.org/x/crypto/argon2"
	_ "modernc.org/sqlite"
)

type Store struct {
	DB      *sql.DB
	mu      sync.Mutex
	touched map[[32]byte]time.Time
}

var ErrAuth = errors.New("authentication failed")

const schema = `
CREATE TABLE owner(id INTEGER PRIMARY KEY CHECK(id=1),username TEXT UNIQUE NOT NULL,salt BLOB NOT NULL,digest BLOB NOT NULL,seed BLOB NOT NULL,last_step INTEGER NOT NULL DEFAULT -1);
CREATE TABLE sessions(hash BLOB PRIMARY KEY,owner_id INTEGER NOT NULL REFERENCES owner(id),expires INTEGER NOT NULL,idle INTEGER NOT NULL);
CREATE TABLE audit_logs(id INTEGER PRIMARY KEY,timestamp TEXT NOT NULL,instance_id TEXT,action TEXT NOT NULL,summary TEXT NOT NULL,outcome TEXT NOT NULL);
CREATE TABLE telemetry_rollups(bucket_start TEXT NOT NULL,bucket_seconds INTEGER NOT NULL,metric TEXT NOT NULL,avg REAL,min REAL,max REAL,PRIMARY KEY(bucket_start,bucket_seconds,metric));
CREATE TABLE instances(id TEXT PRIMARY KEY,name TEXT NOT NULL,edition TEXT NOT NULL CHECK(edition IN ('java','bedrock')));
CREATE TABLE instance_events(id INTEGER PRIMARY KEY,instance_id TEXT NOT NULL REFERENCES instances(id),timestamp TEXT NOT NULL,kind TEXT NOT NULL,summary TEXT NOT NULL);
PRAGMA user_version=1;`

func Open(dir string) (*Store, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(abs, 0700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(abs)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("data directory must be private")
	}
	path := filepath.Join(abs, "panel.db")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	f.Close()
	info, err = os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("database must be private")
	}
	uri := url.URL{Scheme: "file", Path: path}
	q := uri.Query()
	for _, v := range []string{"busy_timeout(5000)", "journal_mode(WAL)", "foreign_keys(ON)", "synchronous(NORMAL)"} {
		q.Add("_pragma", v)
	}
	q.Set("_txlock", "immediate")
	uri.RawQuery = q.Encode()
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	err = migrate(db)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &Store{DB: db}, nil
}
func migrate(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	switch version {
	case 0:
		if _, err = tx.Exec(schema); err != nil {
			return err
		}
		fallthrough
	case 1:
		_, err = tx.Exec(`ALTER TABLE telemetry_rollups RENAME TO telemetry_v1;
 CREATE TABLE telemetry_rollups(bucket_seconds INTEGER NOT NULL,bucket_start TEXT NOT NULL,metric TEXT NOT NULL,avg REAL,min REAL,max REAL,PRIMARY KEY(bucket_seconds,bucket_start,metric)) WITHOUT ROWID;
 INSERT INTO telemetry_rollups SELECT bucket_seconds,bucket_start,metric,avg,min,max FROM telemetry_v1;
 DROP TABLE telemetry_v1; PRAGMA user_version=2;`)
		if err != nil {
			return err
		}
		fallthrough
	case 2:
		_, err = tx.Exec(`CREATE TABLE IF NOT EXISTS daemon_runs(id INTEGER PRIMARY KEY,started TEXT,clean INTEGER DEFAULT 0);CREATE TABLE IF NOT EXISTS telemetry_markers(timestamp TEXT,kind TEXT,label TEXT);CREATE TABLE IF NOT EXISTS telemetry_counts(bucket_seconds INTEGER,bucket_start TEXT,metric TEXT,n INTEGER,PRIMARY KEY(bucket_seconds,bucket_start,metric)) WITHOUT ROWID;
ALTER TABLE instances ADD COLUMN software TEXT;
ALTER TABLE instances ADD COLUMN version TEXT;
ALTER TABLE instances ADD COLUMN directory TEXT;
ALTER TABLE instances ADD COLUMN java_path TEXT;
ALTER TABLE instances ADD COLUMN jar_file TEXT;
ALTER TABLE instances ADD COLUMN min_ram_mb INTEGER;
ALTER TABLE instances ADD COLUMN max_ram_mb INTEGER;
ALTER TABLE instances ADD COLUMN extra_args TEXT NOT NULL DEFAULT '[]';
ALTER TABLE instances ADD COLUMN port INTEGER;
ALTER TABLE instances ADD COLUMN exposure TEXT NOT NULL DEFAULT 'private';
ALTER TABLE instances ADD COLUMN auto_restart INTEGER NOT NULL DEFAULT 0;
ALTER TABLE instances ADD COLUMN last_crash TEXT;
ALTER TABLE instances ADD COLUMN directory_dev INTEGER;
ALTER TABLE instances ADD COLUMN directory_ino INTEGER;
PRAGMA user_version=3;`)
		if err != nil {
			return err
		}
		fallthrough
	case 3:
		_, err = tx.Exec(`ALTER TABLE instances ADD COLUMN mgmt_enabled INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE instances ADD COLUMN mgmt_port INTEGER;
 ALTER TABLE instances ADD COLUMN mgmt_secret TEXT;
 ALTER TABLE instances ADD COLUMN mgmt_cert BLOB;
 CREATE UNIQUE INDEX management_ports ON instances(mgmt_port);
 PRAGMA user_version=4;`)
		if err != nil {
			return err
		}
		fallthrough
	case 4:
		if _, err = tx.Exec(`ALTER TABLE instances ADD COLUMN adapter_hash BLOB; PRAGMA user_version=5;`); err != nil {
			return err
		}
		fallthrough
	case 5:
		_, err = tx.Exec(`ALTER TABLE sessions ADD COLUMN id TEXT;
ALTER TABLE sessions ADD COLUMN created_at TEXT;
ALTER TABLE sessions ADD COLUMN last_active_at TEXT;
ALTER TABLE sessions ADD COLUMN user_agent TEXT;
UPDATE sessions SET id=lower(hex(randomblob(16))),created_at=strftime('%Y-%m-%dT%H:%M:%SZ',expires-43200,'unixepoch'),last_active_at=strftime('%Y-%m-%dT%H:%M:%SZ',max(expires-43200,idle-1800),'unixepoch'),user_agent='Unknown (legacy)';
CREATE UNIQUE INDEX session_public_id ON sessions(id); PRAGMA user_version=6;`)
		if err != nil {
			return err
		}
	case 6:
	default:
		return errors.New("unsupported schema version")
	}
	// Additive metadata only. V9 binaries ignore it; existing audit rows never change.
	if _, err = tx.Exec("CREATE TABLE IF NOT EXISTS audit_operation_stages(audit_id INTEGER PRIMARY KEY REFERENCES audit_logs(id) ON DELETE CASCADE,request_id INTEGER NOT NULL)"); err != nil {
		return err
	}
	return tx.Commit()
}
func digest(password, salt []byte) []byte {
	key := argon2.IDKey(password, salt, 3, 64*1024, 1, 32)
	// Owner authentication is infrequent; return its large transient allocation promptly.
	debug.FreeOSMemory()
	return key
}
func (s *Store) CreateOwner(name string, password []byte, seed string) error {
	secret, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(seed))
	if err != nil || len(secret) < 20 || len(password) < 12 || len(password) > 1024 || name == "" || len(name) > 128 {
		return errors.New("invalid owner details")
	}
	salt := make([]byte, 16)
	if _, err = rand.Read(salt); err != nil {
		return err
	}
	_, err = s.DB.Exec("INSERT INTO owner(id,username,salt,digest,seed) VALUES(1,?,?,?,?)", name, salt, digest(password, salt), secret)
	if err != nil {
		return errors.New("owner creation failed")
	}
	return nil
}
func code(seed []byte, step int64) string {
	var counter [8]byte
	binary.BigEndian.PutUint64(counter[:], uint64(step))
	h := hmac.New(sha1.New, seed)
	h.Write(counter[:])
	sum := h.Sum(nil)
	i := sum[len(sum)-1] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(sum[i:i+4])&0x7fffffff)%1000000)
}

const Lifetime = 90 * 24 * time.Hour
const Idle = 30 * 24 * time.Hour

func hash(token string) []byte { x := sha256.Sum256([]byte(token)); return x[:] }
func (s *Store) Login(ctx context.Context, name, password, otp string, now time.Time, agents ...string) (string, error) {
	agent := ""
	if len(agents) > 0 {
		agent = agents[0]
	}
	token, _, err := s.LoginOwner(ctx, name, "", password, otp, now, agent)
	return token, err
}

func (s *Store) verifyLocalOwner(ctx context.Context, name, alias, password, otp string, now time.Time, sessionBound bool) (string, int64, error) {
	var username string
	var salt, stored, seed []byte
	err := s.DB.QueryRowContext(ctx, "SELECT username,salt,digest,seed FROM owner WHERE id=1").Scan(&username, &salt, &stored, &seed)
	if err != nil {
		return "", 0, ErrAuth
	}
	valid := subtle.ConstantTimeCompare(digest([]byte(password), salt), stored)
	if valid != 1 || (!sessionBound && name != username && (alias == "" || !strings.EqualFold(strings.TrimSpace(name), alias))) {
		return "", 0, ErrAuth
	}
	step := now.Unix() / 30
	for _, offset := range []int64{0, -1, 1} {
		n := step + offset
		if hmac.Equal([]byte(code(seed, n)), []byte(otp)) {
			return username, n, nil
		}
	}
	return "", 0, ErrAuth
}

// LoginOwner optionally accepts the configured email alias but always returns
// the established internal operator username, never the submitted identifier.
func (s *Store) LoginOwner(ctx context.Context, name, alias, password, otp string, now time.Time, agent string) (string, string, error) {
	username, step, err := s.verifyLocalOwner(ctx, name, alias, password, otp, now, false)
	if err != nil {
		return "", "", err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback()
	if err = consumeOwnerStep(tx, step); err != nil {
		return "", "", err
	}
	token, err := issueOwnerSession(tx, now, agent)
	if err != nil {
		return "", "", err
	}
	return token, username, tx.Commit()
}

func consumeOwnerStep(tx *sql.Tx, step int64) error {
	r, err := tx.Exec("UPDATE owner SET last_step=? WHERE id=1 AND last_step<?", step, step)
	if err != nil {
		return err
	}
	count, err := r.RowsAffected()
	if err != nil || count != 1 {
		return ErrAuth
	}
	return nil
}

func issueOwnerSession(tx *sql.Tx, now time.Time, agent string) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	token := hex.EncodeToString(raw)
	if _, err := tx.Exec("DELETE FROM sessions WHERE expires<=? OR idle<=?", now.Unix(), now.Unix()); err != nil {
		return "", err
	}
	ua := ""
	if agent != "" {
		ua = strings.Map(func(r rune) rune {
			if !unicode.IsPrint(r) {
				return -1
			}
			return r
		}, agent)
		if u := []rune(ua); len(u) > 160 {
			ua = string(u[:160])
		}
	}
	stamp := now.UTC().Format(time.RFC3339)
	if _, err := tx.Exec("INSERT INTO sessions VALUES(?,1,?,?,lower(hex(randomblob(16))),?,?,?)", hash(token), now.Add(Lifetime).Unix(), now.Add(Idle).Unix(), stamp, stamp, ua); err != nil {
		return "", err
	}
	return token, nil
}
func (s *Store) Identity(token string, now time.Time) (string, error) {
	var name string
	err := s.DB.QueryRow("SELECT username FROM sessions JOIN owner ON owner.id=sessions.owner_id WHERE hash=? AND expires>? AND idle>?", hash(token), now.Unix(), now.Unix()).Scan(&name)
	return name, err
}
func (s *Store) Logout(token string) error {
	_, err := s.DB.Exec("DELETE FROM sessions WHERE hash=?", hash(token))
	return err
}
func (s *Store) Trace(action, outcome string) error {
	_, err := s.DB.Exec("INSERT INTO audit_logs(timestamp,action,summary,outcome) VALUES(?,?,?,?)", time.Now().UTC().Format(time.RFC3339Nano), action, "Owner authentication", outcome)
	return err
}

func (s *Store) Activity(token string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := sha256.Sum256([]byte(token))
	if s.touched == nil {
		s.touched = make(map[[32]byte]time.Time)
	}
	for key, t := range s.touched {
		if now.Sub(t) >= 5*time.Minute {
			delete(s.touched, key)
		}
	}
	if _, ok := s.touched[k]; ok {
		return nil
	}
	res, err := s.DB.Exec("UPDATE sessions SET idle=min(expires,?),last_active_at=? WHERE hash=? AND idle>? AND expires>? AND expires-unixepoch(created_at)>43200 AND (last_active_at=created_at OR unixepoch(last_active_at)<=?)", now.Add(Idle).Unix(), now.UTC().Format(time.RFC3339Nano), hash(token), now.Unix(), now.Unix(), now.Add(-5*time.Minute).Unix())
	if err == nil {
		if n, _ := res.RowsAffected(); n > 0 {
			s.touched[k] = now
		}
	}
	return err
}
func (s *Store) Sessions(token string, now time.Time) (contracts.Sessions, error) {
	out := contracts.Sessions{Sessions: []contracts.Session{}}
	rows, e := s.DB.Query("SELECT id,hash=?,created_at,last_active_at,expires,idle,user_agent FROM sessions WHERE expires>? AND idle>? ORDER BY last_active_at DESC", hash(token), now.Unix(), now.Unix())
	if e != nil {
		return out, e
	}
	defer rows.Close()
	for rows.Next() {
		var a contracts.Session
		var x, y int64
		if e = rows.Scan(&a.ID, &a.Current, &a.Created, &a.Active, &x, &y, &a.Agent); e != nil {
			return out, e
		}
		a.Expires = time.Unix(x, 0).UTC().Format(time.RFC3339)
		a.Idle = time.Unix(y, 0).UTC().Format(time.RFC3339)
		out.Sessions = append(out.Sessions, a)
	}
	return out, rows.Err()
}
func (s *Store) Revoke(id string) error {
	tx, e := s.DB.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	r, e := tx.Exec("DELETE FROM sessions WHERE id=? OR ?='*'", id, id)
	if e != nil {
		return e
	}
	n, e := r.RowsAffected()
	if e != nil {
		return e
	}
	outcome := "success"
	if n == 0 {
		outcome = "failure"
	}
	if _, e = tx.Exec("INSERT INTO audit_logs(timestamp,action,summary,outcome) VALUES(?,?,?,?)", time.Now().UTC().Format(time.RFC3339Nano), "auth.revoke", "Session "+id, outcome); e != nil {
		return e
	}
	if e = tx.Commit(); e != nil {
		return e
	}
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
