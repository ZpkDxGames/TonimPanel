package mcproto

import (
	"context"
	"github.com/gorilla/websocket"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestReconnect(t *testing.T) {
	secret := strings.Repeat("a", 40)
	var calls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+secret || r.URL.RawQuery != "" {
			t.Error("bad auth")
			return
		}
		ws, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer ws.Close()
		n := calls.Add(1)
		for {
			var req struct {
				ID     int
				Method string
			}
			if ws.ReadJSON(&req) != nil {
				return
			}
			if n == 1 {
				ws.WriteJSON(map[string]interface{}{"jsonrpc": "2.0", "id": req.ID, "error": "broken"})
				return
			}
			if n == 2 {
				time.Sleep(2 * time.Second)
				return
			}
			ws.WriteJSON(map[string]string{"jsonrpc": "2.0", "method": "minecraft:notification/players/joined"})
			var result interface{} = []Player{}
			switch req.Method {
			case "minecraft:players":
				result = []Player{{"00000000-0000-4000-8000-000000000001", "Test"}}
			case "minecraft:serversettings/max_players":
				result = 20
			case "minecraft:allowlist", "minecraft:gamerules", "minecraft:operators", "minecraft:bans":
			default:
				t.Error("unexpected method")
				return
			}
			if ws.WriteJSON(map[string]interface{}{"jsonrpc": "2.0", "id": req.ID, "result": result}) != nil {
				return
			}
		}
	}))
	defer server.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	client := New()
	done := make(chan struct{})
	go func() {
		defer close(done)
		client.Run(ctx, server.Listener.Addr().(*net.TCPAddr).Port, secret, server.Certificate().Raw)
	}()
	limit := time.Now().Add(12 * time.Second)
	for !client.Snapshot().Connected && time.Now().Before(limit) {
		time.Sleep(20 * time.Millisecond)
	}
	if len(client.Snapshot().Online) != 1 || calls.Load() < 3 {
		t.Fatal("no recovery from malformed error and timeout")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("leaked client")
	}
	if client.Snapshot().Connected {
		t.Fatal("stale connection")
	}
}
