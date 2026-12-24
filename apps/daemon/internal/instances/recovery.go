package instances

import (
	"context"
	"database/sql"
	"fmt"
	"net"
	"sort"
	"strings"
	"time"
)

// Recovery state is additive to schema 6. It is initialized from accepted owner
// actions only, and a later owner action made by an older binary supersedes it.
// Delete records prevent a retired instance's audit history resurrecting its ID.
func prepareRecovery(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`CREATE TABLE IF NOT EXISTS instance_recovery (
		instance_id TEXT PRIMARY KEY REFERENCES instances(id) ON DELETE CASCADE,
		desired_running INTEGER NOT NULL CHECK(desired_running IN (0,1)),
		audit_watermark INTEGER NOT NULL
	)`); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO instance_recovery(instance_id,desired_running,audit_watermark)
		SELECT i.id,CASE WHEN a.action IN ('instance.start','instance.restart') THEN 1 ELSE 0 END,coalesce(a.id,0)
		FROM instances i LEFT JOIN audit_logs a ON a.id=(
			SELECT max(id) FROM audit_logs WHERE instance_id=i.id AND outcome='success' AND
			((summary='Power request processed' AND action IN ('instance.start','instance.restart','instance.stop','instance.kill'))
			OR action='instance.delete'))
		WHERE i.edition='java' AND i.directory IS NOT NULL
		ON CONFLICT(instance_id) DO UPDATE SET desired_running=excluded.desired_running,audit_watermark=excluded.audit_watermark
		WHERE excluded.audit_watermark > instance_recovery.audit_watermark`); err != nil {
		return err
	}
	return tx.Commit()
}

// setDesiredRunning is called under the manager lock before an accepted owner
// power action changes the child. A failed initial launch restores the old
// intent. FULL durability is scoped to these infrequent writes, not telemetry.
// The prior audit watermark lets a rollback to an older binary remain safe.
func (m *Manager) setDesiredRunning(en *entry, running bool) error {
	if en.config.Edition != "java" {
		return nil
	}
	ctx := context.Background()
	conn, err := m.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	var previous int
	if err = conn.QueryRowContext(ctx, "PRAGMA synchronous").Scan(&previous); err != nil {
		return err
	}
	if previous < 2 {
		if _, err = conn.ExecContext(ctx, "PRAGMA synchronous=FULL"); err != nil {
			return err
		}
		defer conn.ExecContext(ctx, fmt.Sprintf("PRAGMA synchronous=%d", previous))
	}
	_, err = conn.ExecContext(ctx, `INSERT INTO instance_recovery(instance_id,desired_running,audit_watermark)
		VALUES(?,?,(SELECT coalesce(max(id),0) FROM audit_logs WHERE instance_id=?))
		ON CONFLICT(instance_id) DO UPDATE SET desired_running=excluded.desired_running,audit_watermark=excluded.audit_watermark`,
		en.config.ID, running, en.config.ID)
	if err == nil {
		en.desiredRunning = running
		en.recoverOnBoot = false
	}
	return err
}

const recoverySpacing = 5 * time.Second

// RestoreJava is run once after the server binds and its adapters initialize.
// It uses the regular launch path, never starts independent/untracked processes,
// and has no recurring timer or unbounded restart loop. Backend starts precede
// Velocity; a failed attempt is audited, not retried during this daemon run.
func (m *Manager) RestoreJava(ctx context.Context) {
	m.restoreJava(ctx, recoverySpacing)
}

func (m *Manager) restoreJava(ctx context.Context, spacing time.Duration) {
	m.mu.Lock()
	if m.recoveryStarted || m.closed {
		m.mu.Unlock()
		return
	}
	m.recoveryStarted = true
	var candidates []*entry
	for _, en := range m.items {
		if en.config.Edition == "java" && en.recoverOnBoot {
			candidates = append(candidates, en)
		}
	}
	sort.Slice(candidates, func(i, j int) bool {
		a, b := candidates[i].config, candidates[j].config
		if (a.Software == "velocity") != (b.Software == "velocity") {
			return a.Software != "velocity"
		}
		return a.ID < b.ID
	})
	m.mu.Unlock()

	for i, en := range candidates {
		if i > 0 && !delay(ctx.Done(), spacing) {
			return
		}
		m.mu.Lock()
		if m.closed || ctx.Err() != nil {
			m.mu.Unlock()
			return
		}
		id := en.config.ID
		if m.items[id] != en || !en.recoverOnBoot || !en.desiredRunning || en.child != nil {
			m.mu.Unlock()
			continue
		}
		en.recoverOnBoot = false
		if err := m.audit(id, "instance.recover", "Desired Java state restored after daemon startup", "requested"); err != nil {
			m.mu.Unlock()
			continue
		}
		// Guard against an old listener or a foreign process already occupying
		// the game port after an unclean shutdown. Never kill it or adopt it.
		l, err := net.Listen("tcp", bind(en.config))
		if err == nil {
			err = l.Close()
		}
		if err == nil {
			err = m.launch(en)
		}
		if err != nil {
			m.audit(id, "instance.recover", "Recovery launch failed; manual inspection required", "failure")
		} else {
			m.audit(id, "instance.recover", "Recovery launch accepted", "success")
		}
		m.mu.Unlock()
	}
}

// Route intentional shutdowns through the power API so recovery intent is
// persisted even for a Velocity proxy, whose native stop command is "end".
func powerStopCommand(c Config, command string) bool {
	fields := strings.Fields(command)
	if len(fields) == 0 {
		return false
	}
	name := strings.TrimPrefix(fields[0], "/")
	return strings.EqualFold(name, "stop") || (c.Software == "velocity" && strings.EqualFold(name, "end"))
}
