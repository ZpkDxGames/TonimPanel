package telemetry

import (
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSlowAndConcurrentClients(t *testing.T) {
	var h Hub
	slow, stop := h.Subscribe()
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, release := h.Subscribe()
			for j := 0; j < 100; j++ {
				h.Publish(Sample{})
			}
			release()
		}()
	}
	wg.Wait()
	h.Publish(Sample{Timestamp: "latest"})
	if len(slow) != 1 || !strings.Contains(string(<-slow), "latest") {
		t.Fatal("stale backlog")
	}
	stop()
	if len(h.clients) != 0 {
		t.Fatal("subscription leak")
	}
	if testing.AllocsPerRun(100, func() { h.Publish(Sample{}) }) != 0 {
		t.Fatal("allocated with zero subscribers")
	}
}
func BenchmarkFanout16(b *testing.B) {
	var h Hub
	for i := 0; i < 16; i++ {
		h.Subscribe()
	}
	v := new(Collector).Sample(time.Now())
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		h.Publish(v)
	}
}
