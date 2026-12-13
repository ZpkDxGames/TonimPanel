package telemetry

import (
	"encoding/json"
	"sync"
)

type Hub struct {
	mu      sync.Mutex
	clients map[chan []byte]struct{}
}

func (h *Hub) Subscribe() (chan []byte, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.clients == nil {
		h.clients = make(map[chan []byte]struct{})
	}
	ch := make(chan []byte, 1)
	h.clients[ch] = struct{}{}
	return ch, func() { h.mu.Lock(); defer h.mu.Unlock(); delete(h.clients, ch) }
}
func (h *Hub) Publish(v Sample) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) == 0 {
		return
	}
	msg, e := json.Marshal(v)
	if e != nil {
		return
	}
	for ch := range h.clients {
		select {
		case ch <- msg:
		default:
			select {
			case <-ch:
			default:
			}
			ch <- msg
		}
	}
}
