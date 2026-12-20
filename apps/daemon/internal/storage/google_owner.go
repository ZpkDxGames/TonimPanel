package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"time"
)

type OwnerSessionRef [32]byte

// The optional Google extension owns this additive table without changing
// existing user_version: older binaries can safely roll back and ignore it.
func (s *Store) PrepareGoogleIdentity(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS owner_google_identity (
		owner_id INTEGER PRIMARY KEY REFERENCES owner(id) CHECK(owner_id=1),
		subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 255)
	)`)
	return err
}

func (s *Store) GoogleSubject(ctx context.Context) (string, error) {
	var sub string
	err := s.DB.QueryRowContext(ctx, "SELECT subject FROM owner_google_identity WHERE owner_id=1").Scan(&sub)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return sub, err
}

// ConfirmGoogleLink consumes a fresh native TOTP without issuing, extending
// or replacing the current session. No plaintext session token is retained
// in the Google transaction.
func (s *Store) ConfirmGoogleLink(ctx context.Context, rawSession, password, otp string, now time.Time) (OwnerSessionRef, error) {
	session := sha256.Sum256([]byte(rawSession))
	_, step, err := s.verifyLocalOwner(ctx, "", "", password, otp, now, true)
	if err != nil {
		return OwnerSessionRef{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return OwnerSessionRef{}, err
	}
	defer tx.Rollback()
	if err := checkLinkSession(tx, session, now); err != nil {
		return OwnerSessionRef{}, err
	}
	if err := consumeOwnerStep(tx, step); err != nil {
		return OwnerSessionRef{}, err
	}
	return session, tx.Commit()
}

func checkLinkSession(tx *sql.Tx, session OwnerSessionRef, now time.Time) error {
	var found int
	if err := tx.QueryRow("SELECT owner_id FROM sessions WHERE owner_id=1 AND hash=? AND expires>? AND idle>?", session[:], now.Unix(), now.Unix()).Scan(&found); err != nil {
		return ErrAuth
	}
	return nil
}

func (s *Store) PinGoogleSubject(ctx context.Context, session OwnerSessionRef, sub string, now time.Time) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := checkLinkSession(tx, session, now); err != nil {
		return err
	}
	// An already-bound subject must never be overwritten by another sign-in.
	result, err := tx.Exec("INSERT INTO owner_google_identity(owner_id,subject) VALUES (1,?) ON CONFLICT(owner_id) DO NOTHING", sub)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return ErrAuth
	}
	return tx.Commit()
}

// IssueGoogleSession is only called after the panel has verified the
// provider token and matched the configured/pinned subject and owner email.
func (s *Store) IssueGoogleSession(ctx context.Context, now time.Time, agent string) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var owner int
	if err := tx.QueryRow("SELECT id FROM owner WHERE id=1").Scan(&owner); err != nil {
		return "", ErrAuth
	}
	token, err := issueOwnerSession(tx, now, agent)
	if err != nil {
		return "", err
	}
	return token, tx.Commit()
}
