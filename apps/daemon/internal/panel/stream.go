package panel

import (
	"github.com/gorilla/websocket"
	"net/http"
	"time"
	"tonimpanel/daemon/internal/contracts"
)

// ConsoleSource supplies encoded frames for one selected instance.
type ConsoleSource interface {
	SubscribeConsole(id string) (<-chan []byte, func())
}

func (p *Panel) stream(w http.ResponseWriter, r *http.Request, token string) {
	up := websocket.Upgrader{HandshakeTimeout: 5 * time.Second, CheckOrigin: func(req *http.Request) bool { return req.Header.Get("Origin") == p.origin }}
	conn, e := up.Upgrade(w, r, nil)
	if e != nil {
		return
	}
	defer conn.Close()
	conn.SetReadLimit(512)
	gone := make(chan struct{})
	updates := make(chan contracts.ConsoleSubscription, 1)
	done := make(chan struct{})
	defer close(done)
	go func() {
		defer close(gone)
		for {
			kind, data, err := conn.ReadMessage()
			if err != nil {
				return
			}
			var sub contracts.ConsoleSubscription
			if kind != websocket.TextMessage || contracts.Decode(data, &sub) != nil {
				conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(1008, "invalid subscription"), time.Now().Add(time.Second))
				return
			}
			select {
			case updates <- sub:
			case <-done:
				return
			}
		}
	}()
	samples, unsubscribe := p.Hub.Subscribe()
	defer unsubscribe()
	var console <-chan []byte
	var detach func()
	var selected string
	release := func() {
		if detach != nil {
			detach()
			detach = nil
		}
		console = nil
		selected = ""
	}
	defer release()
	heartbeat := time.NewTicker(5 * time.Second)
	defer heartbeat.Stop()
	for {
		var msg []byte
		select {
		case <-gone:
			return
		case <-r.Context().Done():
			return
		case update := <-updates:
			if update.Type == "subscribe" && selected != update.InstanceID {
				release()
				if p.Console != nil {
					console, detach = p.Console.SubscribeConsole(update.InstanceID)
					selected = update.InstanceID
				}
			} else if update.Type == "unsubscribe" && selected == update.InstanceID {
				release()
			}
			continue
		case <-heartbeat.C:
			if _, e = p.db.Identity(token, time.Now()); e != nil {
				conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(1008, "session expired"), time.Now().Add(time.Second))
				return
			}
			continue
		case frame, ok := <-console:
			if !ok {
				release()
				continue
			}
			msg = frame
		case msg = <-samples:
		}
		if msg != nil {
			conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
			if conn.WriteMessage(websocket.TextMessage, msg) != nil {
				return
			}
		}
	}
}
