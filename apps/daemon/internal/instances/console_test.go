package instances

import (
	"encoding/json"
	"testing"
	"time"
)

func TestStalledConsole(t *testing.T) {
	en := new(entry)
	m := Manager{items: map[string]*entry{"test": en}}
	ch, cancel := m.SubscribeConsole("test")
	defer cancel()
	done := make(chan struct{})
	go func() {
		for i := 0; i < 21000; i++ {
			en.console.append("stdout", "[12:00:00] [Server/WARN]: test")
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("blocked writer")
	}
	var cursor uint64
	for cursor < 21000 {
		frame, end := en.console.batch("test", cursor)
		if cursor == 0 && frame.Payload.DroppedCount != 11000 {
			t.Fatal("loss accounting")
		}
		for _, row := range frame.Payload.Lines {
			if row.Level != "WARN" || row.Message != "test" {
				t.Fatal(row)
			}
		}
		cursor = end
	}
	select {
	case data := <-ch:
		if !json.Valid(data) {
			t.Fatal("invalid frame")
		}
	case <-time.After(time.Second):
		t.Fatal("missing replay")
	}
}
func BenchmarkConsoleBatch(b *testing.B) {
	var ring Console
	for i := 0; i < b.N; i++ {
		for j := 0; j < 256; j++ {
			ring.append("stdout", "[12:00:00] [Server/INFO]: test")
		}
		frame, _ := ring.batch("test", ring.seq-256)
		if _, err := json.Marshal(frame); err != nil {
			b.Fatal(err)
		}
	}
}
