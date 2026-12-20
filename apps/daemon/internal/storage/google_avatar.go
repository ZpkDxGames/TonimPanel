package storage

import (
	"context"
	"time"
)

const AvatarMaxBytes = 300 * 1024
const AvatarMaxAge = 30 * 24 * time.Hour

// This optional singleton cache never stores a provider token, URL, or email.
// Old binaries ignore the additive table during rollback.
func (s *Store) PrepareGoogleAvatar(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS owner_google_avatar (
		owner_id INTEGER PRIMARY KEY REFERENCES owner(id) CHECK(owner_id=1),
		subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
		png BLOB NOT NULL CHECK(length(png) BETWEEN 1 AND 307200),
		cached_at INTEGER NOT NULL
	)`)
	return err
}

func (s *Store) SetGoogleAvatar(ctx context.Context, subject string, png []byte, now time.Time) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO owner_google_avatar(owner_id, subject, png, cached_at)
		VALUES (1, ?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET subject=excluded.subject,
		png=excluded.png, cached_at=excluded.cached_at`, subject, png, now.Unix())
	return err
}

func (s *Store) ClearGoogleAvatar(ctx context.Context, subject string) error {
	_, err := s.DB.ExecContext(ctx, "DELETE FROM owner_google_avatar WHERE owner_id=1 AND subject=?", subject)
	return err
}

func (s *Store) GoogleAvatar(ctx context.Context, subject string, now time.Time) ([]byte, error) {
	var png []byte
	err := s.DB.QueryRowContext(ctx, `SELECT png FROM owner_google_avatar WHERE owner_id=1 AND subject=?
		AND cached_at<=? AND cached_at>? AND length(png) BETWEEN 1 AND ?`,
		subject, now.Unix(), now.Add(-AvatarMaxAge).Unix(), AvatarMaxBytes).Scan(&png)
	return png, err
}
