package telemetry

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
	"tonimpanel/daemon/internal/storage"
)

func service(t testing.TB) *Service {
	t.Helper()
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.DB.Close() })
	s := &Service{DB: db.DB}
	if e = s.Start(); e != nil {
		t.Fatal(e)
	}
	return s
}
func TestCollection(t *testing.T) {
	dir := t.TempDir()
	write := func(file, v string) {
		if e := os.WriteFile(filepath.Join(dir, file), []byte(v), 0600); e != nil {
			t.Fatal(e)
		}
	}
	write("stat", "cpu 100 0 20 80\ncpu0 100 0 20 80\n")
	write("meminfo", "MemTotal: 100 kB\nMemAvailable: 70 kB\n")
	s := Collector{Root: dir}
	now := time.Now()
	a := s.Sample(now)
	if a.Payload.Cpu.TotalPercent != nil || *a.Payload.Memory.UsedBytes != 30720 || a.Payload.Network.TxBps != nil {
		t.Fatal("first sample")
	}
	write("stat", "cpu 110 0 20 90\n")
	b := s.Sample(now.Add(time.Second))
	if *b.Payload.Cpu.TotalPercent != 50 {
		t.Fatal("CPU delta")
	}
	write("stat", "cpu 1 0 0 2\n")
	if s.Sample(now.Add(2*time.Second)).Payload.Cpu.TotalPercent != nil {
		t.Fatal("counter reset")
	}
}
func TestHistory(t *testing.T) {
	s := service(t)
	now := time.Now().UTC().Truncate(time.Minute)
	b := bucket{now.Add(-time.Minute), map[string]*stat{"cpu": {sum: 60, min: 10, max: 50, n: 2}}}
	if e := s.flush(b, 60); e != nil {
		t.Fatal(e)
	}
	if e := s.Start(); e != nil {
		t.Fatal(e)
	}
	h, e := s.History(context.Background(), "15m", now.Add(time.Minute))
	if e != nil || len(h.Points) != 15 || h.Points[14].CpuAvgPercent != nil || *h.Points[13].CpuAvgPercent != 30 || len(h.Markers) != 1 || h.Markers[0].Kind != "crash" {
		t.Fatal(h, e)
	}
}
func BenchmarkRing(b *testing.B) {
	var r Ring
	var v Sample
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		r.Add(v)
	}
}
func BenchmarkHistory7d(b *testing.B) {
	s := service(b)
	now := time.Now().UTC().Truncate(time.Hour)
	for i := 1; i <= 168; i++ {
		v := bucket{now.Add(-time.Duration(i) * time.Hour), map[string]*stat{}}
		for _, k := range []string{"cpu", "ram", "rx", "tx"} {
			v.metrics[k] = &stat{1, 1, 1, 1}
		}
		if e := s.flush(v, 3600); e != nil {
			b.Fatal(e)
		}
	}
	b.ResetTimer()
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, e := s.History(context.Background(), "7d", now); e != nil {
			b.Fatal(e)
		}
	}
}
