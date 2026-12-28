package storage

import (
	"context"
	"database/sql"
	"encoding/base32"
	"os"
	"sync"
	"testing"
	"time"
)

func TestReplayAndSettings(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	open := func() *Store {
		db, err := Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		return db
	}
	db := open()
	for k, want := range map[string]string{"journal_mode": "wal", "foreign_keys": "1", "synchronous": "1", "busy_timeout": "5000"} {
		var got string
		if err := db.DB.QueryRow("PRAGMA " + k).Scan(&got); err != nil || got != want {
			t.Fatalf("%s=%s %v", k, got, err)
		}
	}
	seed := []byte("unit-test-only-seed!")
	name, pw := "owner", "fixture only password"
	setup := func() error {
		return db.CreateOwner(name, []byte(pw), base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(seed))
	}
	if err := setup(); err != nil {
		t.Fatal(err)
	}
	if setup() == nil {
		t.Fatal("owner overwritten")
	}
	now := time.Unix(1800000000, 0)
	login := func() (string, error) {
		token, _, err := db.LoginOwner(context.Background(), name, "", pw, code(seed, now.Unix()/30), now, "")
		return token, err
	}
	var wg sync.WaitGroup
	tokens := make(chan string, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			token, err := login()
			if err == nil {
				tokens <- token
			}
		}()
	}
	wg.Wait()
	close(tokens)
	if len(tokens) != 1 {
		t.Fatal("concurrent replay result", len(tokens))
	}
	token := <-tokens
	if got, err := db.Identity(token, now); got != name || err != nil {
		t.Fatal(err)
	}
	if err := db.Logout(token); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Identity(token, now); err == nil {
		t.Fatal("revoked session")
	}
	db.DB.Close()
	db = open()
	defer db.DB.Close()
	if _, err := login(); err == nil {
		t.Fatal("replayed after restart")
	}
	now = now.Add(time.Minute)
	token, err := login()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Identity(token, now.Add(Idle)); err == nil {
		t.Fatal("idle expiry")
	}
}

func TestUpgradeV1(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO owner VALUES(1,'owner',x'01',x'02',x'03',44); INSERT INTO telemetry_rollups VALUES('start',60,'cpu',1,0,2)"); err != nil {
		t.Fatal(err)
	}
	if err = migrate(db); err != nil {
		t.Fatal(err)
	}
	var step, minimum, version int
	if err = db.QueryRow("SELECT last_step,min FROM owner,telemetry_rollups").Scan(&step, &minimum); err != nil || step != 44 || minimum != 0 {
		t.Fatal(step, minimum, err)
	}
	if err = db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 6 {
		t.Fatal(version, err)
	}
}

func TestAuditCorrelationSurvivesReopen(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	open := func() *Store {
		t.Helper()
		s, err := Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := open()
	// The database at V9.5 had schema 6 but no correlation table.
	if _, err := s.DB.Exec(`DROP TABLE audit_operation_stages;
INSERT INTO audit_logs VALUES(1,'2026-12-27T10:00:00Z','legacy','instance.start','preserve me','success');`); err != nil {
		t.Fatal(err)
	}
	if err := s.DB.Close(); err != nil {
		t.Fatal(err)
	}
	s = open()
	if _, err := s.DB.Exec(`INSERT INTO audit_logs VALUES(2,'2026-12-27T10:01:00Z','test','instance.command','redacted','requested'),(3,'2026-12-27T10:01:01Z','test','instance.command','redacted','success'); INSERT INTO audit_operation_stages VALUES(2,2),(3,2);`); err != nil {
		t.Fatal(err)
	}
	if err := s.DB.Close(); err != nil {
		t.Fatal(err)
	}
	s = open()
	defer s.DB.Close()
	var version, correlated int
	var legacy string
	if err := s.DB.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 6 {
		t.Fatal(version, err)
	}
	if err := s.DB.QueryRow("SELECT summary FROM audit_logs WHERE id=1 AND outcome='success'").Scan(&legacy); err != nil || legacy != "preserve me" {
		t.Fatal(legacy, err)
	}
	if err := s.DB.QueryRow("SELECT count(*) FROM audit_operation_stages WHERE request_id=2 AND audit_id IN (2,3)").Scan(&correlated); err != nil || correlated != 2 {
		t.Fatal(correlated, err)
	}
}

func TestUpgradeV3(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE sessions(hash BLOB PRIMARY KEY,owner_id INTEGER,expires INTEGER,idle INTEGER); CREATE TABLE instances(id TEXT PRIMARY KEY); INSERT INTO instances VALUES('legacy'); PRAGMA user_version=3"); err != nil {
		t.Fatal(err)
	}
	if err = migrate(db); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM instances WHERE id='legacy' AND mgmt_enabled=0 AND mgmt_port IS NULL AND mgmt_secret IS NULL").Scan(&n); err != nil || n != 1 {
		t.Fatal("legacy config", n, err)
	}
	if _, err = db.Exec("INSERT INTO instances(id,mgmt_port) VALUES('a',30000),('b',30000)"); err == nil {
		t.Fatal("duplicate management port")
	}
}
func TestV5Sliding(t *testing.T) {
	db, e := sql.Open("sqlite", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	now := time.Unix(1800000000, 0)
	if _, e = db.Exec(schema+"PRAGMA user_version=5;INSERT INTO owner VALUES(1,'owner',x'01',x'02',x'03',44);INSERT INTO sessions VALUES(?,1,?,?)", hash("legacy"), now.Unix()+43200, now.Unix()+1800); e != nil {
		t.Fatal(e)
	}
	if e = migrate(db); e != nil {
		t.Fatal(e)
	}
	s := Store{DB: db}
	list, e := s.Sessions("legacy", now)
	if e != nil || len(list.Sessions) != 1 || !list.Sessions[0].Current || list.Sessions[0].Idle != now.Add(30*time.Minute).UTC().Format(time.RFC3339) || list.Sessions[0].Expires != now.Add(12*time.Hour).UTC().Format(time.RFC3339) {
		t.Fatal("legacy")
	}
	if s.Revoke(list.Sessions[0].ID) != nil {
		t.Fatal("revoke")
	}
	if _, e = s.Identity("legacy", now); e == nil {
		t.Fatal("revoked")
	}
	if _, e = db.Exec("INSERT INTO sessions VALUES(?,1,?,?,lower(hex(randomblob(16))),'2027-01-15T08:00:00Z','2027-01-15T08:00:00Z','')", hash("active"), now.Add(90*24*time.Hour).Unix(), now.Add(30*24*time.Hour).Unix()); e != nil {
		t.Fatal(e)
	}
	if _, e = s.Identity("active", now.Add(30*24*time.Hour+time.Second)); e == nil {
		t.Fatal("idle")
	}
	for _, d := range []int{1, 299, 300, 301} {
		if e = s.Activity("active", now.Add(time.Duration(d)*time.Second)); e != nil {
			t.Fatal(e)
		}
		var idle int64
		db.QueryRow("SELECT idle FROM sessions").Scan(&idle)
		want := 1
		if d == 301 {
			want = d
		}
		if idle != now.Add(Idle).Unix()+int64(want) {
			t.Fatal("throttle", d)
		}
	}
	for day := 1; day < 90; day++ {
		at := now.Add(time.Duration(day) * 24 * time.Hour)
		if _, e = s.Identity("active", at); e != nil || s.Activity("active", at) != nil {
			t.Fatal(day)
		}
	}
	if _, e = s.Identity("active", now.Add(90*24*time.Hour+time.Second)); e == nil {
		t.Fatal("absolute")
	}
}

func TestRevocationAudit(t *testing.T) {
	db, e := sql.Open("sqlite", ":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if _, e = db.Exec(schema+"INSERT INTO owner VALUES(1,'owner',x'01',x'02',x'03',44); INSERT INTO sessions VALUES(?,1,2000000000,1999999900),(?,1,2000000000,1999999900)", hash("one"), hash("two")); e != nil {
		t.Fatal(e)
	}
	if e = migrate(db); e != nil {
		t.Fatal(e)
	}
	now := time.Unix(1999999800, 0)
	s := Store{DB: db}
	if e = s.Activity("one", now); e != nil {
		t.Fatal(e)
	}
	l, e := s.Sessions("one", now)
	if e != nil || len(l.Sessions) != 2 {
		t.Fatal(e)
	}
	for _, x := range l.Sessions {
		if x.Idle != time.Unix(1999999900, 0).UTC().Format(time.RFC3339) {
			t.Fatal("legacy extended")
		}
		if !x.Current && s.Revoke(x.ID) != nil {
			t.Fatal("single")
		}
	}
	if _, e = s.Identity("one", now); e != nil {
		t.Fatal(e)
	}
	if _, e = s.Identity("two", now); e == nil {
		t.Fatal("revoked")
	}
	if s.Revoke("*") != nil {
		t.Fatal("all")
	}
	var n int
	if e = db.QueryRow("SELECT count(*) FROM audit_logs WHERE action='auth.revoke' AND outcome='success'").Scan(&n); e != nil || n != 2 {
		t.Fatal(n, e)
	}
	if _, e = s.Identity("one", now); e == nil {
		t.Fatal("revoked")
	}
}
