package chat

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

const fakeUUID = "123e4567-e89b-12d3-a456-426614174000"
const fakeEvent = "123e4567-e89b-12d3-a456-426614174001"

var labA = "tpchat_" + strings.Repeat("a", 64)
var labB = "tpchat_" + strings.Repeat("b", 64)

func labChat(t *testing.T) *Service {
	t.Helper()
	s, e := New(Config{Targets: []PeerConfig{
		{ID: "survival", Name: "Survival", Token: labA, Send: true, Announce: true},
		{ID: "towny", Name: "Towny", Token: labB, Send: true, Announce: false},
	}})
	if e != nil {
		t.Fatal(e)
	}
	return s
}

var labSession = [32]byte{1}

func TestDashboardChatTransport(t *testing.T) {
	s := labChat(t)
	now := time.Now()
	if _, status := s.sync("towny", labA, syncInput{}, now); status != 403 {
		t.Fatal("accepted another peer's token")
	}
	player := BridgeEvent{ID: fakeEvent, UUID: fakeUUID, Channel: "universal", Name: "AvatarLab", Segments: []Segment{{Text: "hello "}, {Text: "player", Bold: true}}}
	input := syncInput{Events: []BridgeEvent{player}}
	if _, status := s.sync("survival", labA, input, now); status != 200 {
		t.Fatal(status)
	}
	if _, status := s.sync("survival", labA, input, now); status != 200 {
		t.Fatal(status)
	}
	r := s.View(now, labSession)
	if len(r.Messages) != 1 || r.Messages[0].Author != "AvatarLab" || r.Messages[0].ServerName == nil || *r.Messages[0].ServerName != "Survival" || r.Messages[0].Delivery != "received" || r.Messages[0].Channel == nil || *r.Messages[0].Channel != "universal" {
		t.Fatal("wrong player identity or mirroring")
	}
	if _, status := s.Send("Tonim", labSession, Send{Target: "towny", Kind: "announcement", Message: "event"}, now); status != 403 {
		t.Fatal("incorrect announcement authorization")
	}
	m, status := s.Send("Tonim", labSession, Send{Target: "universal", Kind: "chat", Message: "<green>Hello</green>"}, now)
	if status != 202 || m.Kind != "dashboard" || m.Author != "Tonim" || m.Delivery != "queued" {
		t.Fatal("dashboard message incorrect")
	}
	response, status := s.sync("survival", labA, syncInput{}, now)
	if status != 200 || len(response.Commands) != 1 || response.Commands[0].ID == m.ID || response.Commands[0].Source != "<green>Hello</green>" {
		t.Fatal("wrong bridge command")
	}
	if replay, _ := s.sync("survival", labA, syncInput{}, now); len(replay.Commands) != 0 {
		t.Fatal("claimed command re-sent")
	}
	success := true
	gameColor := "#123456"
	s.sync("survival", labA, syncInput{Receipts: []Receipt{{ID: response.Commands[0].ID, Status: Delivered, Delivered: &success, Segments: []Segment{{Text: "Hello", Color: &gameColor}}}}}, now)
	if out := s.View(now, labSession); out.Messages[1].Delivery != "partial" || *out.Messages[1].Segments[0].Color != gameColor {
		t.Fatal("universal offline peer must be partial")
	}
	announcement, status := s.Send("Tonim", labSession, Send{Target: "survival", Kind: "announcement", Message: "news"}, now)
	if status != 202 || announcement.Author != "System" {
		t.Fatal("not rendered as System")
	}
	if out := s.View(now.Add(commandTTL+time.Second), labSession); out.Messages[2].Delivery != Unavailable {
		t.Fatal("missing acknowledgement falsely labeled delivered")
	}
}
func TestBridgeHTTPBoundary(t *testing.T) {
	s := labChat(t)
	payload := `{"events":[],"receipts":[]}`
	for _, tc := range []struct {
		host, token, origin, body string
		status                    int
	}{
		{"198.51.100.4", labA, "", payload, 403},
		{"127.0.0.1", labA, "https://other.example", payload, 403},
		{"127.0.0.1", labB, "", payload, 403},
		{"127.0.0.1", labA, "", `{"events":[],"receipts":[],"private":"not a bridge feature"}`, 400},
		{"127.0.0.1", labA, "", payload, 200},
	} {
		req := httptest.NewRequest(http.MethodPost, "/v1/chat/sync", strings.NewReader(tc.body))
		req.RemoteAddr = tc.host + ":4567"
		req.Header.Set("Authorization", "Bearer "+tc.token)
		req.Header.Set("X-Chat-Instance", "survival")
		req.Header.Set("Content-Type", "application/json")
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		if w.Code != tc.status {
			t.Fatal("wrong bridge admission", w.Code, tc.status)
		}
	}
}
func TestMiniMessageIsDisplayOnly(t *testing.T) {
	m := ParseMini("<#123456><bold>ok</bold></#123456><click:run_command:/op>literal")
	if len(m) != 2 || m[0].Text != "ok" || !m[0].Bold || *m[0].Color != "#123456" || m[1].Text != "<click:run_command:/op>literal" || m[1].Color != nil {
		t.Fatal("did not preserve safe styling and literal unsafe text", m)
	}
	cfg := Config{Targets: []PeerConfig{{ID: "survival", Name: "Survival", Token: labA}}}
	raw, e := json.Marshal(cfg)
	if e != nil {
		t.Fatal(e)
	}
	filename := t.TempDir() + "/private"
	if e = os.WriteFile(filename, raw, 0600); e != nil {
		t.Fatal(e)
	}
	loaded, e := LoadConfig(filename)
	if e != nil || len(loaded.Targets) != 1 || loaded.Targets[0].ID != "survival" {
		t.Fatal(e)
	}
}
func TestChatAvatarNoOutboundOnDisabledOrInvalidID(t *testing.T) {
	s := labChat(t)
	if img, e := s.Skin(t.Context(), "AvatarLab", time.Now()); e == nil || len(img) != 0 {
		t.Fatal("avatar called with integration disabled")
	}
	s.avatars = true
	if img, e := s.Skin(t.Context(), "../../other", time.Now()); e == nil || len(img) != 0 {
		t.Fatal("unvalidated avatar")
	}
	var out bytes.Buffer
	if e := json.NewEncoder(&out).Encode(s.View(time.Now(), labSession)); e != nil || strings.Contains(out.String(), labA) {
		t.Fatal("token leak")
	}
}

func TestRetryIsBoundToOwnerSessionAndPreviouslyUnsentPeers(t *testing.T) {
	s := labChat(t)
	now := time.Now()
	heartbeat := func(id, token string) { s.sync(id, token, syncInput{}, now) }
	heartbeat("survival", labA)
	heartbeat("towny", labB)
	m, st := s.Send("Tonim", labSession, Send{Target: "universal", Kind: "chat", Message: "<red>Original</red>"}, now)
	if st != 202 {
		t.Fatal(st)
	}
	a, _ := s.sync("survival", labA, syncInput{}, now)
	b, _ := s.sync("towny", labB, syncInput{}, now)
	ok, no := true, false
	s.sync("survival", labA, syncInput{Receipts: []Receipt{{ID: a.Commands[0].ID, Status: Delivered, Delivered: &ok}}}, now)
	if out := s.View(now, labSession).Messages[0]; out.Delivery != Sending || out.Retryable {
		t.Fatal(out)
	}
	s.sync("towny", labB, syncInput{Receipts: []Receipt{{ID: b.Commands[0].ID, Status: Denied, Delivered: &no}}}, now)
	if out := s.View(now, labSession).Messages[0]; out.Delivery != Partial || !out.Retryable || out.Destinations[1].Status != Denied {
		t.Fatal(out)
	}
	if st := func() int { _, st := s.Retry(m.ID, [32]byte{2}, now); return st }(); st != 404 {
		t.Fatal(st)
	}
	retry, st := s.Retry(m.ID, labSession, now)
	if st != 202 || retry.ID != m.ID || retry.Author != m.Author || retry.Delivery != Queued || retry.Retryable {
		t.Fatal(st, retry)
	}
	if _, st = s.Retry(m.ID, labSession, now); st != 409 {
		t.Fatal("duplicate request scheduled", st)
	}
	only, _ := s.sync("towny", labB, syncInput{}, now)
	if len(only.Commands) != 1 || only.Commands[0].ID == b.Commands[0].ID || only.Commands[0].Source != "<red>Original</red>" || only.Commands[0].Author != "Tonim" || only.Commands[0].Target != "universal" {
		t.Fatal(only)
	}
	if excluded, _ := s.sync("survival", labA, syncInput{}, now); len(excluded.Commands) != 0 {
		t.Fatal("redelivered successful peer")
	}
	// A previously dispatched attempt can never acknowledge a different retry.
	s.sync("towny", labB, syncInput{Receipts: []Receipt{{ID: b.Commands[0].ID, Status: Delivered, Delivered: &ok}}}, now)
	if out := s.View(now, labSession).Messages[0]; out.Delivery != Sending {
		t.Fatal(out)
	}
	now = now.Add(commandTTL + time.Second)
	heartbeat("towny", labB)
	if out := s.View(now, labSession).Messages[0]; out.Delivery != Partial || out.Retryable || out.Destinations[1].Status != Unknown {
		t.Fatal(out)
	}
	if _, st = s.Retry(m.ID, labSession, now); st != 409 {
		t.Fatal("unknown must not retry", st)
	}
}
func TestEmptyAndUnavailablePeersAreDifferent(t *testing.T) {
	s := labChat(t)
	now := time.Now()
	m, st := s.Send("Tonim", labSession, Send{Target: "survival", Kind: "chat", Message: "offline"}, now)
	if st != 202 || m.Delivery != Unavailable || m.Retryable {
		t.Fatal(st, m)
	}
	s.sync("survival", labA, syncInput{}, now)
	s.sync("towny", labB, syncInput{}, now)
	if out := s.View(now, labSession).Messages[0]; !out.Retryable {
		t.Fatal(out)
	}
	retried, st := s.Retry(m.ID, labSession, now)
	if st != 202 || retried.Delivery != Queued {
		t.Fatal(st, retried)
	}
	s.sync("towny", labB, syncInput{}, now)
	direct, _ := s.sync("survival", labA, syncInput{}, now)
	no, yes := false, true
	s.sync("survival", labA, syncInput{Receipts: []Receipt{{ID: direct.Commands[0].ID, Status: NoRecipients, Delivered: &no}}}, now)
	if out := s.View(now, labSession).Messages[0]; out.Delivery != NoRecipients || !out.Retryable {
		t.Fatal(out)
	}
	_, st = s.Send("Tonim", labSession, Send{Target: "universal", Kind: "chat", Message: "everyone"}, now)
	if st != 202 {
		t.Fatal(st)
	}
	a, _ := s.sync("survival", labA, syncInput{}, now)
	b, _ := s.sync("towny", labB, syncInput{}, now)
	s.sync("survival", labA, syncInput{Receipts: []Receipt{{ID: a.Commands[0].ID, Status: Delivered, Delivered: &yes}}}, now)
	s.sync("towny", labB, syncInput{Receipts: []Receipt{{ID: b.Commands[0].ID, Status: NoRecipients, Delivered: &no}}}, now)
	if out := s.View(now, labSession).Messages[1]; out.Delivery != Delivered || out.Retryable || out.Destinations[1].Status != NoRecipients {
		t.Fatal(out)
	}
}

func TestChatClearRetiresTranscriptButKeepsPendingOutboxAndPeerState(t *testing.T) {
	s := labChat(t)
	now := time.Now()
	player := BridgeEvent{ID: fakeEvent, UUID: fakeUUID, Channel: "global", Name: "AvatarLab", Segments: []Segment{{Text: "old"}}}
	s.sync("survival", labA, syncInput{Events: []BridgeEvent{player}}, now)
	first, st := s.Send("Tonim", labSession, Send{Target: "survival", Kind: "chat", Message: "already in progress"}, now)
	if st != 202 {
		t.Fatal(st)
	}
	inFlight, _ := s.sync("survival", labA, syncInput{}, now)
	queued, st := s.Send("Tonim", labSession, Send{Target: "survival", Kind: "chat", Message: "still queued"}, now)
	if st != 202 {
		t.Fatal(st)
	}
	if got := s.Clear(now); got != 3 {
		t.Fatal(got)
	}
	if _, got := s.Retry(first.ID, labSession, now); got != 404 {
		t.Fatal(got)
	}
	if _, got := s.Retry(queued.ID, labSession, now); got != 404 {
		t.Fatal(got)
	}
	if out := s.View(now, labSession); len(out.Messages) != 0 || !out.Targets[0].Connected {
		t.Fatal(out)
	}
	yes := true
	// Replayed bridge event must still be deduplicated; the old in-flight receipt may not reveal it.
	replies, st := s.sync("survival", labA, syncInput{
		Events:   []BridgeEvent{player},
		Receipts: []Receipt{{ID: inFlight.Commands[0].ID, Status: Delivered, Delivered: &yes}},
	}, now)
	if st != 200 || len(replies.Commands) != 1 || replies.Commands[0].Source != "still queued" {
		t.Fatal(st, replies)
	}
	if out := s.View(now, labSession); len(out.Messages) != 0 {
		t.Fatal(out)
	}
	player.ID = "845e4567-e89b-12d3-a456-426614174000"
	player.Segments = []Segment{{Text: "new"}}
	s.sync("survival", labA, syncInput{Events: []BridgeEvent{player}}, now)
	if out := s.View(now, labSession); len(out.Messages) != 1 || out.Messages[0].Segments[0].Text != "new" {
		t.Fatal(out)
	}
}
func TestChatGoldenContract(t *testing.T) {
	file := func(name string) []byte {
		value, err := os.ReadFile("../../../../contracts/fixtures/" + name)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	var view View
	if err := decode(bytes.NewReader(file("api_chat.json")), &view); err != nil {
		t.Fatal(err)
	}
	if len(view.Messages) != 1 || len(view.Messages[0].Destinations) != 2 ||
		view.Messages[0].Delivery != Delivered || view.Messages[0].Destinations[1].Status != NoRecipients ||
		view.Messages[0].Retryable || !validSegments(view.Messages[0].Segments) {
		t.Fatal(view)
	}
	reencoded, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	var source, result any
	if json.Unmarshal(file("api_chat.json"), &source) != nil || json.Unmarshal(reencoded, &result) != nil || !reflect.DeepEqual(source, result) {
		t.Fatal("chat view does not match the golden wire shape")
	}
	var outgoing Send
	if e := decode(bytes.NewReader(file("api_chat_send.json")), &outgoing); e != nil || outgoing.Target != "survival" || outgoing.Kind != "chat" || outgoing.Message == "" {
		t.Fatal(e, outgoing)
	}
}
