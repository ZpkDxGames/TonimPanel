package instances

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
	"tonimpanel/daemon/internal/mcproto"
)

func (m *Manager) Management(id string) (mcproto.Snapshot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return mcproto.Empty(), sql.ErrNoRows
	}
	return en.management(), nil
}

// Audit intent before sending. Never retry a write with an uncertain outcome.
func (m *Manager) Operate(ctx context.Context, id string, a *mcproto.Action, g *mcproto.Change) error {
	m.mu.Lock()
	en := m.items[id]
	if en == nil {
		m.mu.Unlock()
		return sql.ErrNoRows
	}
	client := en.client
	secret := en.config.secret
	m.mu.Unlock()
	action, target := "management.invalid", "Invalid target"
	valid := false
	if a != nil && mcproto.ValidPlayer(a.Player) {
		target = a.Player.ID + " " + a.Player.Name
		candidate := *a
		candidate.Confirm = true
		if mcproto.ValidAction(candidate) {
			action = "player." + a.Action
			valid = mcproto.ValidAction(*a)
		}
	} else if g != nil && mcproto.ValidKey(g.Key) && (secret == "" || !strings.Contains(g.Key, secret)) {
		action = "gamerule.update"
		target = g.Key
		valid = true
	}
	if !valid {
		return errors.Join(mcproto.ErrRejected, m.audit(id, action, target, "failure"))
	}
	if e := m.audit(id, action, target, "requested"); e != nil {
		return e
	}
	err := mcproto.ErrUnavailable
	if client != nil {
		bounded, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		err = client.Mutate(bounded, a, g)
	}
	outcome := "success"
	if err != nil {
		outcome = "failure"
	}
	return errors.Join(err, m.audit(id, action, target, outcome))
}
