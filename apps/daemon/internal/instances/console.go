package instances

import (
	"encoding/json"
	"regexp"
	"strings"
	"sync"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

const consoleLimit = 10000

type Console struct {
	mu   sync.Mutex
	rows []c.WsConsoleBatchPayloadLinesItem
	seq  uint64
}

var prefix = regexp.MustCompile(`^\[(?:\d{4}-\d\d-\d\d )?\d\d:\d\d:\d\d(?:[.,]\d+)?\]\s*`)
var severity = regexp.MustCompile(`^\[([^\]/]{1,80})/(DEBUG|INFO|WARN|ERROR|FATAL)\](?::\s*|\s*)`)

func (r *Console) append(stream, text string) {
	text = prefix.ReplaceAllString(text, "")
	source := "Java"
	level := "INFO"
	if stream == "stderr" {
		level = "ERROR"
	}
	if m := severity.FindStringSubmatch(text); m != nil {
		source, level = m[1], m[2]
		text = strings.TrimPrefix(text, m[0])
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.rows == nil {
		r.rows = make([]c.WsConsoleBatchPayloadLinesItem, consoleLimit)
	}
	r.seq++
	r.rows[(r.seq-1)%consoleLimit] = c.WsConsoleBatchPayloadLinesItem{Seq: r.seq, Timestamp: time.Now().UTC().Format(time.RFC3339Nano), Stream: stream, Level: level, Source: source, Message: text}
}
func (r *Console) batch(id string, after uint64) (c.WsConsoleBatch, uint64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var frame c.WsConsoleBatch
	if r.seq == after {
		return frame, after
	}
	first := after + 1
	var lost uint64
	if r.seq-first >= consoleLimit {
		lost = r.seq - first - consoleLimit + 1
		first += lost
	}
	end := min(r.seq, first+255)
	rows := make([]c.WsConsoleBatchPayloadLinesItem, end-first+1)
	for i := range rows {
		rows[i] = r.rows[(first+uint64(i)-1)%consoleLimit]
	}
	frame.Type = "instance.console.batch"
	frame.Timestamp = time.Now().UTC().Format(time.RFC3339Nano)
	frame.Payload = c.WsConsoleBatchPayload{InstanceId: id, DroppedCount: lost, Lines: rows}
	return frame, end
}
func (m *Manager) SubscribeConsole(id string) (<-chan []byte, func()) {
	m.mu.Lock()
	en := m.items[id]
	m.mu.Unlock()
	if en == nil {
		return nil, func() {}
	}
	data := make(chan []byte)
	done := make(chan struct{})
	var once sync.Once
	go func() {
		defer close(data)
		tick := time.NewTicker(16 * time.Millisecond)
		defer tick.Stop()
		var after uint64
		for {
			select {
			case <-done:
				return
			case <-tick.C:
				frame, last := en.console.batch(id, after)
				if after == last {
					continue
				}
				b, e := json.Marshal(frame)
				if e != nil {
					return
				}
				select {
				case <-done:
					return
				case data <- b:
					after = last
				}
			}
		}
	}()
	return data, func() { once.Do(func() { close(done) }) }
}
