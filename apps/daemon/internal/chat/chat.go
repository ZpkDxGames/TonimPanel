package chat

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

const (
	historyLimit = 100
	bridgeTTL    = 7 * time.Second
	commandTTL   = 12 * time.Second
	bodyLimit    = 256 * 1024
	maxSegments  = 64
	retryTTL     = 15 * time.Minute
	maxRetries   = 3
)

var instancePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,62}$`)
var namePattern = regexp.MustCompile(`^[A-Za-z0-9_]{1,16}$`)
var idPattern = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
var colorPattern = regexp.MustCompile(`^#[0-9a-f]{6}$`)
var tokenPattern = regexp.MustCompile(`^tpchat_[a-f0-9]{64}$`)

type Segment struct {
	Text          string  `json:"text"`
	Color         *string `json:"color"`
	Bold          bool    `json:"bold"`
	Italic        bool    `json:"italic"`
	Underlined    bool    `json:"underlined"`
	Strikethrough bool    `json:"strikethrough"`
}
type Delivery string

const (
	Received     Delivery = "received"
	Queued       Delivery = "queued"
	Sending      Delivery = "sending"
	Delivered    Delivery = "delivered"
	NoRecipients Delivery = "no_recipients"
	Unavailable  Delivery = "unavailable"
	Denied       Delivery = "denied"
	Unknown      Delivery = "unknown"
	Partial      Delivery = "partial"
)

type Destination struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Status Delivery `json:"status"`
}
type Message struct {
	Channel      *string       `json:"channel"`
	ID           string        `json:"id"`
	At           string        `json:"at"`
	Kind         string        `json:"kind"`
	Author       string        `json:"author"`
	PlayerUUID   *string       `json:"player_uuid"`
	ServerID     *string       `json:"server_id"`
	ServerName   *string       `json:"server_name"`
	Target       *string       `json:"target"`
	Segments     []Segment     `json:"segments"`
	Delivery     Delivery      `json:"delivery"`
	Destinations []Destination `json:"destinations"`
	Retryable    bool          `json:"retryable"`
}
type Target struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Connected bool   `json:"connected"`
}
type View struct {
	Available   bool      `json:"available"`
	CanSend     bool      `json:"can_send"`
	CanAnnounce bool      `json:"can_announce"`
	Targets     []Target  `json:"targets"`
	Messages    []Message `json:"messages"`
}
type Send struct {
	Target  string `json:"target"`
	Kind    string `json:"kind"`
	Message string `json:"message"`
}
type PeerConfig struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Token    string `json:"token"`
	Send     bool   `json:"send"`
	Announce bool   `json:"announce"`
}
type Config struct {
	Targets []PeerConfig `json:"targets"`
	Avatars bool         `json:"avatars"`
}
type BridgeEvent struct {
	Channel  string    `json:"channel"`
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	UUID     string    `json:"uuid"`
	Segments []Segment `json:"segments"`
}
type Receipt struct {
	ID        string    `json:"id"`
	Status    Delivery  `json:"status"`
	Delivered *bool     `json:"delivered"`
	Segments  []Segment `json:"segments"`
}
type syncInput struct {
	Events   []BridgeEvent `json:"events"`
	Receipts []Receipt     `json:"receipts"`
}
type bridgeCommand struct {
	Target string `json:"target"`
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Author string `json:"author"`
	Source string `json:"source"`
}
type syncOutput struct {
	Commands []bridgeCommand `json:"commands"`
}
type peer struct {
	target         Target
	auth           [32]byte
	send, announce bool
	seen           time.Time
	limit          limiter
	dedup          map[string]time.Time
}
type limiter struct {
	times []time.Time
}

func (l *limiter) take(now time.Time, n, cap int, window time.Duration) bool {
	for len(l.times) > 0 && now.Sub(l.times[0]) >= window {
		l.times = l.times[1:]
	}
	if len(l.times)+n > cap {
		return false
	}
	for range n {
		l.times = append(l.times, now)
	}
	return true
}

type destinationState struct {
	status  Delivery
	attempt string
}
type item struct {
	msg                 Message
	source              string
	expires, retryUntil time.Time
	session             [32]byte
	retries             int
	hidden              bool
	status              map[string]destinationState
}
type Service struct {
	mu       sync.Mutex
	peers    map[string]*peer
	messages []item
	seq      uint64
	sends    limiter
	avatars  bool
	skins    *skinCache
}

func validText(s string, n int) bool {
	if !utf8.ValidString(s) || strings.TrimSpace(s) == "" || utf8.RuneCountInString(s) > n {
		return false
	}
	return strings.IndexFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) < 0
}
func validSegments(s []Segment) bool {
	if len(s) == 0 || len(s) > maxSegments {
		return false
	}
	var total int
	hasVisible := false
	for _, r := range s {
		count := utf8.RuneCountInString(r.Text)
		total += count
		if count == 0 || total > 400 || !utf8.ValidString(r.Text) || strings.IndexFunc(r.Text, func(v rune) bool { return unicode.IsControl(v) || unicode.Is(unicode.Cf, v) }) >= 0 || (r.Color != nil && !colorPattern.MatchString(*r.Color)) {
			return false
		}
		hasVisible = hasVisible || strings.TrimSpace(r.Text) != ""
	}
	return hasVisible
}
func decode(r io.Reader, v any) error {
	d := json.NewDecoder(r)
	d.DisallowUnknownFields()
	if e := d.Decode(v); e != nil {
		return e
	}
	var tail any
	if e := d.Decode(&tail); e != io.EOF {
		return errors.New("invalid trailing JSON")
	}
	return nil
}
func LoadConfig(filename string) (Config, error) {
	var cfg Config
	fd, e := unix.Open(filename, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if e != nil {
		return cfg, e
	}
	file := os.NewFile(uintptr(fd), "chat integration configuration")
	defer file.Close()
	i, e := file.Stat()
	if e != nil || !i.Mode().IsRegular() || i.Mode().Perm()&0027 != 0 {
		return cfg, errors.New("chat configuration permissions are not private")
	}
	raw, e := io.ReadAll(io.LimitReader(file, 8193))
	if e != nil || len(raw) > 8192 {
		return cfg, errors.New("chat configuration exceeds size limit")
	}
	e = decode(bytes.NewReader(raw), &cfg)
	return cfg, e
}
func New(cfg Config) (*Service, error) {
	if len(cfg.Targets) == 0 || len(cfg.Targets) > 16 {
		return nil, errors.New("between 1 and 16 chat targets required")
	}
	out := &Service{peers: make(map[string]*peer), avatars: cfg.Avatars, skins: newSkinCache()}
	var seed [8]byte
	_, _ = rand.Read(seed[:])
	out.seq = binary.BigEndian.Uint64(seed[:]) & ((1 << 60) - 1)
	used := map[[32]byte]bool{}
	for _, p := range cfg.Targets {
		sum := sha256.Sum256([]byte(p.Token))
		if !instancePattern.MatchString(p.ID) || p.ID == "universal" || !validText(p.Name, 64) || !tokenPattern.MatchString(p.Token) || out.peers[p.ID] != nil || used[sum] {
			return nil, errors.New("invalid or duplicate chat target")
		}
		used[sum] = true
		out.peers[p.ID] = &peer{target: Target{ID: p.ID, Name: p.Name}, auth: sum, send: p.Send, announce: p.Announce, dedup: make(map[string]time.Time)}
	}
	return out, nil
}
func (s *Service) nextCommand() string { s.seq++; return fmt.Sprintf("%d", s.seq) }
func (s *Service) add(v item) {
	if len(s.messages) >= historyLimit {
		for i, old := range s.messages {
			if active(old.status) {
				continue
			}
			copy(s.messages[i:], s.messages[i+1:])
			s.messages[len(s.messages)-1] = item{}
			s.messages = s.messages[:len(s.messages)-1]
			break
		}
	}
	if len(s.messages) < historyLimit {
		s.messages = append(s.messages, v)
	}
}
func (s *Service) expire(now time.Time) {
	for i := range s.messages {
		m := &s.messages[i]
		if !now.Before(m.retryUntil) && !active(m.status) {
			m.source = ""
			m.session = [32]byte{}
		}
		if now.Before(m.expires) {
			continue
		}
		for id, state := range m.status {
			switch state.status {
			case Queued:
				m.status[id] = destinationState{status: Unavailable}
			case Sending:
				m.status[id] = destinationState{status: Unknown}
			}
		}
	}
	s.pruneHidden()
}
func (s *Service) pruneHidden() {
	before := s.messages
	s.messages = s.messages[:0]
	for _, m := range before {
		if !m.hidden || active(m.status) {
			s.messages = append(s.messages, m)
		}
	}
	clear(before[len(s.messages):])
}
func (s *Service) Clear(now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(now)
	count := 0
	for i := range s.messages {
		m := &s.messages[i]
		if !m.hidden {
			count++
			m.hidden = true
			// Preserve the bounded outbox, but forget the owner's retry authorization immediately.
			m.session = [32]byte{}
			m.retryUntil = time.Time{}
		}
	}
	s.pruneHidden()
	return count
}
func active(states map[string]destinationState) bool {
	for _, state := range states {
		if state.status == Queued || state.status == Sending {
			return true
		}
	}
	return false
}
func delivery(states map[string]destinationState) Delivery {
	if len(states) == 0 {
		return Received
	}
	count := make(map[Delivery]int)
	for _, state := range states {
		count[state.status]++
	}
	switch {
	case count[Sending] > 0:
		return Sending
	case count[Queued] > 0:
		return Queued
	case count[Delivered] > 0:
		if count[Unknown]+count[Denied]+count[Unavailable] > 0 {
			return Partial
		}
		return Delivered
	case count[Unknown] > 0:
		return Unknown
	case count[Denied] > 0:
		return Denied
	case count[Unavailable] > 0:
		return Unavailable
	default:
		return NoRecipients
	}
}
func supports(p *peer, kind string) bool {
	return p != nil && ((kind == "announcement" && p.announce) || (kind == "dashboard" && p.send))
}
func (s *Service) candidates(m *item, session [32]byte, now time.Time) []string {
	if m.hidden || session == ([32]byte{}) || m.session != session || !now.Before(m.retryUntil) || m.retries >= maxRetries || active(m.status) {
		return nil
	}
	var ids []string
	for id, entry := range m.status {
		p := s.peers[id]
		if ((entry.status == NoRecipients && *m.msg.Target != "universal") || entry.status == Denied || entry.status == Unavailable) &&
			supports(p, m.msg.Kind) && connected(p, now) {
			ids = append(ids, id)
		}
	}
	return ids
}
func (s *Service) describe(m *item, session [32]byte, now time.Time) Message {
	msg := m.msg
	msg.Delivery = delivery(m.status)
	msg.Destinations = make([]Destination, 0, len(m.status))
	for id, state := range m.status {
		msg.Destinations = append(msg.Destinations, Destination{ID: id, Name: s.peers[id].target.Name, Status: state.status})
	}
	sort.Slice(msg.Destinations, func(i, j int) bool { return msg.Destinations[i].ID < msg.Destinations[j].ID })
	msg.Retryable = len(s.candidates(m, session, now)) > 0
	return msg
}
func (s *Service) Retry(id string, session [32]byte, now time.Time) (Message, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(now)
	for i := range s.messages {
		m := &s.messages[i]
		if m.msg.ID != id || session == ([32]byte{}) || m.session != session {
			continue
		}
		ids := s.candidates(m, session, now)
		if len(ids) == 0 {
			return Message{}, 409
		}
		if !s.sends.take(now, 1, 8, 10*time.Second) {
			return Message{}, 429
		}
		for _, peerID := range ids {
			m.status[peerID] = destinationState{status: Queued}
		}
		m.expires = now.Add(commandTTL)
		m.retries++
		return s.describe(m, session, now), 202
	}
	return Message{}, 404
}
func connected(p *peer, now time.Time) bool { return !p.seen.IsZero() && now.Sub(p.seen) < bridgeTTL }
func EmptyView() View                       { return View{Targets: []Target{}, Messages: []Message{}} }
func (s *Service) View(now time.Time, session [32]byte) View {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(now)
	v := EmptyView()
	v.Available = true
	for _, p := range s.peers {
		t := p.target
		t.Connected = connected(p, now)
		v.Targets = append(v.Targets, t)
		v.CanSend = v.CanSend || p.send
		v.CanAnnounce = v.CanAnnounce || p.announce
	}
	sort.Slice(v.Targets, func(i, j int) bool { return v.Targets[i].ID < v.Targets[j].ID })
	for i := range s.messages {
		if !s.messages[i].hidden {
			v.Messages = append(v.Messages, s.describe(&s.messages[i], session, now))
		}
	}
	return v
}
func (s *Service) Send(owner string, session [32]byte, in Send, now time.Time) (Message, int) {
	if !validText(owner, 80) || !validText(in.Message, 400) || (in.Kind != "chat" && in.Kind != "announcement") || (in.Target != "universal" && !instancePattern.MatchString(in.Target)) {
		return Message{}, 400
	}
	segments := []Segment{{Text: in.Message}}
	if preview := ParseMini(in.Message); validSegments(preview) {
		segments = preview
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expire(now)
	if in.Target != "universal" && s.peers[in.Target] == nil {
		return Message{}, 404
	}
	kind, author := "dashboard", owner
	if in.Kind == "announcement" {
		kind, author = "announcement", "System"
	}
	route := make(map[string]destinationState)
	for id, p := range s.peers {
		if in.Target != "universal" && id != in.Target {
			continue
		}
		if !supports(p, kind) {
			continue
		}
		status := Unavailable
		if connected(p, now) {
			status = Queued
		}
		route[id] = destinationState{status: status}
	}
	if len(route) == 0 {
		return Message{}, 403
	}
	if !s.sends.take(now, 1, 8, 10*time.Second) {
		return Message{}, 429
	}
	msg := Message{ID: rand.Text(), At: now.UTC().Format(time.RFC3339Nano), Kind: kind, Author: author, Target: &in.Target, Segments: segments}
	record := item{msg: msg, source: in.Message, session: session, expires: now.Add(commandTTL), retryUntil: now.Add(retryTTL), status: route}
	s.add(record)
	return s.describe(&record, session, now), 202
}
func (s *Service) sync(id string, token string, request syncInput, now time.Time) (syncOutput, int) {
	out := syncOutput{Commands: []bridgeCommand{}}
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.peers[id]
	sum := sha256.Sum256([]byte(token))
	if p == nil || subtle.ConstantTimeCompare(sum[:], p.auth[:]) != 1 {
		return out, 403
	}
	if len(request.Events) > 12 || len(request.Receipts) > 12 {
		return out, 400
	}
	for _, event := range request.Events {
		if !idPattern.MatchString(event.ID) || !namePattern.MatchString(event.Name) || !idPattern.MatchString(event.UUID) || (event.Channel != "global" && event.Channel != "universal") || !validSegments(event.Segments) {
			return out, 400
		}
	}
	for _, r := range request.Receipts {
		if r.ID == "" || len(r.ID) > 20 || r.Delivered == nil ||
			(r.Status != "" && r.Status != NoRecipients && r.Status != Denied && r.Status != Delivered && r.Status != Unknown) ||
			(r.Status != "" && *r.Delivered != (r.Status == Delivered)) ||
			(r.Segments != nil && (!*r.Delivered || !validSegments(r.Segments))) {
			return out, 400
		}
	}
	if !p.limit.take(now, len(request.Events)+1, 60, 10*time.Second) {
		return out, 429
	}
	s.expire(now)
	p.seen = now
	for _, r := range request.Receipts {
		for i := range s.messages {
			m := &s.messages[i]
			state := m.status[id]
			if state.status != Sending || state.attempt != r.ID {
				continue
			}
			status := r.Status
			if status == "" {
				// During rolling updates a legacy negative response cannot identify reliable retry scope.
				status = Unknown
				if *r.Delivered {
					status = Delivered
				}
			}
			if status == Delivered && r.Segments != nil {
				confirmed := false
				for _, existing := range m.status {
					if existing.status == Delivered {
						confirmed = true
						break
					}
				}
				if !confirmed {
					m.msg.Segments = r.Segments
				}
			}
			m.status[id] = destinationState{status: status}
			break
		}
	}
	for event, at := range p.dedup {
		if now.Sub(at) >= time.Minute {
			delete(p.dedup, event)
		}
	}
	for _, event := range request.Events {
		if _, ok := p.dedup[event.ID]; ok {
			continue
		}
		if len(p.dedup) >= 360 {
			continue
		}
		p.dedup[event.ID] = now
		server, serverName := p.target.ID, p.target.Name
		s.add(item{msg: Message{ID: rand.Text(), At: now.UTC().Format(time.RFC3339Nano), Kind: "player", Channel: &event.Channel, Author: event.Name, PlayerUUID: &event.UUID, ServerID: &server, ServerName: &serverName, Segments: event.Segments, Delivery: "received"}})
	}
	for i := range s.messages {
		m := &s.messages[i]
		if m.status[id].status != Queued {
			continue
		}
		attempt := s.nextCommand()
		m.status[id] = destinationState{status: Sending, attempt: attempt}
		out.Commands = append(out.Commands, bridgeCommand{ID: attempt, Target: *m.msg.Target, Kind: m.msg.Kind, Author: m.msg.Author, Source: m.source})
		if len(out.Commands) >= 12 {
			break
		}
	}
	return out, 200
}
func (s *Service) BrowserSend(r io.Reader, owner string, session [32]byte, now time.Time) (Message, int) {
	var request Send
	if e := decode(r, &request); e != nil {
		return Message{}, 400
	}
	return s.Send(owner, session, request, now)
}
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodPost || r.URL.RequestURI() != "/v1/chat/sync" {
		w.WriteHeader(404)
		return
	}
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	auth := r.Header.Values("Authorization")
	peer := r.Header.Values("X-Chat-Instance")
	if host != "127.0.0.1" || len(r.Header.Values("Origin")) != 0 || len(auth) != 1 || len(peer) != 1 || !instancePattern.MatchString(peer[0]) || !strings.HasPrefix(auth[0], "Bearer ") || !tokenPattern.MatchString(strings.TrimPrefix(auth[0], "Bearer ")) {
		w.WriteHeader(403)
		return
	}
	if r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(400)
		return
	}
	var in syncInput
	if e := decode(http.MaxBytesReader(w, r.Body, bodyLimit), &in); e != nil {
		w.WriteHeader(400)
		return
	}
	out, status := s.sync(peer[0], strings.TrimPrefix(auth[0], "Bearer "), in, time.Now())
	if status != 200 {
		w.WriteHeader(status)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(out)
}
func (s *Service) Listen(port string) (*http.Server, error) {
	var n int
	if _, e := fmt.Sscan(port, &n); e != nil || n < 1024 || n > 65535 || fmt.Sprint(n) != port {
		return nil, errors.New("invalid chat loopback port")
	}
	l, e := net.Listen("tcp4", "127.0.0.1:"+port)
	if e != nil {
		return nil, e
	}
	server := &http.Server{Handler: s, ReadTimeout: 4 * time.Second, WriteTimeout: 4 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 4096}
	go server.Serve(l)
	return server, nil
}
