package mcproto

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/gorilla/websocket"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

var ErrUnavailable = errors.New("management unavailable")
var ErrRejected = errors.New("management request rejected")

type Player struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type Rule struct {
	Key   string `json:"key"`
	Type  string `json:"type"`
	Value string `json:"value"`
}
type Point struct {
	Timestamp string `json:"timestamp"`
	Count     uint64 `json:"count"`
}
type Roster struct {
	Connected bool     `json:"connected"`
	Online    []Player `json:"online"`
	Allowlist []Player `json:"allowlist"`
	Operators []Player `json:"operators"`
	Bans      []Player `json:"bans"`
	History   []Point  `json:"history"`
}
type Rules struct {
	Connected bool   `json:"connected"`
	Rules     []Rule `json:"rules"`
}
type Action struct {
	Action  string `json:"action"`
	Player  Player `json:"player"`
	Confirm bool   `json:"confirm"`
}
type Change struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}
type Snapshot struct {
	Roster
	Settings Rules
	Max      uint64
}

func Empty() Snapshot {
	return Snapshot{Roster: Roster{Online: []Player{}, Allowlist: []Player{}, Operators: []Player{}, Bans: []Player{}, History: []Point{}}, Settings: Rules{Rules: []Rule{}}}
}

type Client struct {
	mu       sync.RWMutex
	state    Snapshot
	updated  time.Time
	requests chan operation
}
type operation struct {
	ctx    context.Context
	action *Action
	change *Change
	done   chan error
}

func New() *Client { return &Client{state: Empty(), requests: make(chan operation)} }
func (c *Client) Snapshot() Snapshot {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if time.Since(c.updated) > 6*time.Second {
		return Empty()
	}
	return c.state
}
func (c *Client) Mutate(ctx context.Context, a *Action, g *Change) error {
	if !c.Snapshot().Connected {
		return ErrUnavailable
	}
	op := operation{ctx, a, g, make(chan error, 1)}
	select {
	case c.requests <- op:
	case <-ctx.Done():
		return ErrUnavailable
	}
	select {
	case err := <-op.done:
		return err
	case <-ctx.Done():
		return ErrUnavailable
	}
}
func (c *Client) Run(ctx context.Context, port int, secret string, cert []byte) {
	leaf, err := x509.ParseCertificate(cert)
	if err != nil || len(secret) != 40 {
		return
	}
	roots := x509.NewCertPool()
	roots.AddCert(leaf)
	d := websocket.Dialer{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}, HandshakeTimeout: 2 * time.Second}
	delay := time.Second
	var points []Point
	for ctx.Err() == nil {
		conn, resp, e := d.DialContext(ctx, fmt.Sprintf("wss://127.0.0.1:%d/", port), http.Header{"Authorization": {"Bearer " + secret}})
		if resp != nil {
			resp.Body.Close()
		}
		if e == nil {
			conn.SetReadLimit(4 << 20)
			closeStream := sync.OnceFunc(func() {
				conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(300*time.Millisecond))
				conn.Close()
			})
			stop := context.AfterFunc(ctx, closeStream)
			c.serve(ctx, &wire{conn: conn, secret: secret}, &points)
			stop()
			closeStream()
			c.mu.Lock()
			if c.state.Connected {
				delay = time.Second
			}
			c.state = Empty()
			c.mu.Unlock()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		delay = min(30*time.Second, delay*2)
	}
}

type wire struct {
	secret   string
	conn     *websocket.Conn
	id       int
	deadline time.Time
}

func (w *wire) call(method string, params []interface{}, out interface{}) error {
	w.id++
	deadline := time.Now().Add(1500 * time.Millisecond)
	if w.deadline.Before(deadline) {
		deadline = w.deadline
	}
	w.conn.SetWriteDeadline(deadline)
	if params == nil {
		params = []interface{}{}
	}
	if w.conn.WriteJSON(map[string]interface{}{"jsonrpc": "2.0", "id": w.id, "method": "minecraft:" + method, "params": params}) != nil {
		return ErrUnavailable
	}
	w.conn.SetReadDeadline(deadline)
	for {
		var msg struct {
			JSONRPC string
			ID      *int
			Method  string
			Result  json.RawMessage
			Error   json.RawMessage
		}
		kind, b, e := w.conn.ReadMessage()
		if e != nil || kind != websocket.TextMessage || json.Unmarshal(b, &msg) != nil || msg.JSONRPC != "2.0" {
			return ErrUnavailable
		}
		// Notifications may interleave with replies. Full reconciliation follows every second.
		if msg.ID == nil && strings.HasPrefix(msg.Method, "minecraft:notification/") && msg.Error == nil && msg.Result == nil {
			continue
		}
		if msg.ID == nil || *msg.ID != w.id || msg.Method != "" {
			return ErrUnavailable
		}
		if msg.Error != nil {
			var rpcErr struct {
				Code    *int
				Message *string
			}
			if msg.Result != nil || json.Unmarshal(msg.Error, &rpcErr) != nil || rpcErr.Code == nil || rpcErr.Message == nil {
				return ErrUnavailable
			}
			return ErrRejected
		}
		if string(msg.Result) == "null" || json.Unmarshal(msg.Result, out) != nil {
			return ErrUnavailable
		}
		return nil
	}
}

var uuid = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")
var username = regexp.MustCompile("^[A-Za-z0-9_]{1,16}$")
var ruleKey = regexp.MustCompile("^[a-zA-Z0-9_:.]{1,100}$")

func ValidPlayer(p Player) bool { return uuid.MatchString(p.ID) && username.MatchString(p.Name) }
func ValidKey(k string) bool    { return ruleKey.MatchString(k) }
func value(typ, s string) (interface{}, bool) {
	if typ == "boolean" {
		return s == "true", s == "true" || s == "false"
	}
	n, e := strconv.ParseInt(s, 10, 32)
	return n, typ == "integer" && e == nil && strconv.FormatInt(n, 10) == s
}

type wrapped struct {
	Player Player `json:"player"`
}
type typed struct {
	Key   string
	Type  string
	Value json.RawMessage
}

func (w *wire) read() (Snapshot, error) {
	s := Empty()
	w.deadline = time.Now().Add(3 * time.Second)
	var ops, bans []wrapped
	var rules []typed
	for _, query := range []struct {
		name string
		dst  interface{}
	}{
		{"players", &s.Online}, {"allowlist", &s.Allowlist}, {"operators", &ops}, {"bans", &bans}, {"gamerules", &rules}, {"serversettings/max_players", &s.Max},
	} {
		if err := w.call(query.name, nil, query.dst); err != nil {
			return Empty(), err
		}
	}
	for _, p := range ops {
		s.Operators = append(s.Operators, p.Player)
	}
	for _, p := range bans {
		s.Bans = append(s.Bans, p.Player)
	}
	for _, list := range [][]Player{s.Online, s.Allowlist, s.Operators, s.Bans} {
		for _, p := range list {
			if !ValidPlayer(p) {
				return Empty(), ErrUnavailable
			}
		}
	}
	for _, r := range rules {
		if _, ok := value(r.Type, string(r.Value)); !ok || !ValidKey(r.Key) || w.secret != "" && strings.Contains(r.Key, w.secret) {
			return Empty(), ErrUnavailable
		}
		s.Settings.Rules = append(s.Settings.Rules, Rule{r.Key, r.Type, string(r.Value)})
	}
	s.Connected = true
	s.Settings.Connected = true
	return s, nil
}

var methods = map[string]string{"kick": "players/kick", "ban": "bans/add", "unban": "bans/remove", "op": "operators/add", "deop": "operators/remove", "allowlist_add": "allowlist/add", "allowlist_remove": "allowlist/remove"}

func ValidAction(a Action) bool {
	return methods[a.Action] != "" && ValidPlayer(a.Player) && (a.Confirm || a.Action != "ban" && a.Action != "deop" && a.Action != "allowlist_remove")
}
func (w *wire) apply(s Snapshot, op operation) error {
	if op.ctx.Err() != nil {
		return ErrUnavailable
	}
	w.deadline = time.Now().Add(2 * time.Second)
	if a := op.action; a != nil {
		if !ValidAction(*a) {
			return ErrRejected
		}
		lists := [][]Player{s.Online, s.Operators, s.Allowlist, s.Bans}
		switch a.Action {
		case "kick":
			lists = [][]Player{s.Online}
		case "deop":
			lists = [][]Player{s.Operators}
		case "unban":
			lists = [][]Player{s.Bans}
		case "allowlist_remove":
			lists = [][]Player{s.Allowlist}
		}
		found := false
		for _, list := range lists {
			for _, p := range list {
				if p == a.Player {
					found = true
				}
			}
		}
		if !found && a.Action != "allowlist_add" {
			return ErrRejected
		}
		var arg interface{} = []Player{a.Player}
		if a.Action == "kick" || a.Action == "ban" || a.Action == "op" {
			arg = []wrapped{{a.Player}}
		}
		var result []json.RawMessage
		if err := w.call(methods[a.Action], []interface{}{arg}, &result); err != nil {
			return err
		}
		present := false
		for _, raw := range result {
			var p Player
			if a.Action == "ban" || a.Action == "unban" || a.Action == "op" || a.Action == "deop" {
				var item wrapped
				if json.Unmarshal(raw, &item) != nil {
					return ErrUnavailable
				}
				p = item.Player
			} else if json.Unmarshal(raw, &p) != nil {
				return ErrUnavailable
			}
			if !ValidPlayer(p) {
				return ErrUnavailable
			}
			present = present || p.ID == a.Player.ID
		}
		removal := a.Action == "unban" || a.Action == "deop" || a.Action == "allowlist_remove"
		if present == removal {
			return ErrRejected
		}
		return nil
	}
	if g := op.change; g != nil {
		for _, rule := range s.Settings.Rules {
			if rule.Key != g.Key {
				continue
			}
			v, ok := value(rule.Type, g.Value)
			if !ok {
				return ErrRejected
			}
			var result typed
			if err := w.call("gamerules/update", []interface{}{map[string]interface{}{"key": g.Key, "value": v}}, &result); err != nil {
				return err
			}
			if result.Key == g.Key && result.Type == rule.Type && string(result.Value) == g.Value {
				return nil
			}
			return ErrRejected
		}
	}
	return ErrRejected
}
func (c *Client) serve(ctx context.Context, w *wire, points *[]Point) {
	for ctx.Err() == nil {
		s, e := w.read()
		if e != nil {
			return
		}
		now := time.Now().UTC()
		*points = append(*points, Point{now.Format(time.RFC3339Nano), uint64(len(s.Online))})
		for len(*points) > 900 || (*points)[0].Timestamp[:19] < now.Add(-15*time.Minute).Format("2006-01-02T15:04:05") {
			*points = (*points)[1:]
		}
		s.History = append([]Point(nil), (*points)...)
		c.mu.Lock()
		c.state = s
		c.updated = now
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		case op := <-c.requests:
			err := w.apply(s, op)
			op.done <- err
			if err == ErrUnavailable {
				return
			}
		}
	}
}
