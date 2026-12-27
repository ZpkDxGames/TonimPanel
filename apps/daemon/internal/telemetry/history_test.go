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

func TestArchiveRangesAndPersistence(t *testing.T) {
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	db, e := storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	s := &Service{DB: db.DB}
	now := time.Date(2026, 12, 27, 16, 7, 3, 0, time.UTC)
	for _, seconds := range []int{60, 900, 3600} {
		step := time.Duration(seconds) * time.Second
		end := now.Truncate(step)
		for offset, measured := range map[int]float64{-3: 30, -1: 0, 0: 99} {
			b := bucket{end.Add(time.Duration(offset) * step), map[string]*stat{
				"cpu": {sum: 2 * measured, min: measured, max: measured, n: 2},
				"ram": {sum: 1024, min: 1024, max: 1024, n: 1},
				"rx":  {sum: 100, min: 100, max: 100, n: 1},
				"tx":  {sum: 0, min: 0, max: 0, n: 1},
			}}
			if e := s.flush(b, seconds); e != nil {
				t.Fatal(e)
			}
		}
	}
	for _, marker := range []struct{ at, kind string }{{stamp(now.Add(-8 * 24 * time.Hour)), "crash"}, {stamp(now.Add(-10 * time.Minute)), "restart"}, {stamp(now.Add(-9 * time.Minute)), "crash"}} {
		if _, e := db.DB.Exec("INSERT INTO telemetry_markers VALUES(?,?,?)", marker.at, marker.kind, "recorded test marker"); e != nil {
			t.Fatal(e)
		}
	}
	if e = db.DB.Close(); e != nil {
		t.Fatal(e)
	}
	db, e = storage.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	s.DB = db.DB
	for _, tc := range []struct {
		key              string
		buckets, seconds int
	}{{"15m", 15, 60}, {"1h", 60, 60}, {"6h", 360, 60}, {"24h", 96, 900}, {"7d", 168, 3600}} {
		t.Run(tc.key, func(t *testing.T) {
			h, err := s.History(context.Background(), tc.key, now)
			if err != nil || h.Range != tc.key || h.BucketSeconds != uint64(tc.seconds) || len(h.Points) != tc.buckets {
				t.Fatalf("bad range %s: %v", tc.key, err)
			}
			step := time.Duration(tc.seconds) * time.Second
			end := now.Truncate(step)
			for i, p := range h.Points {
				if p.Timestamp != stamp(end.Add(time.Duration(i-tc.buckets)*step)) {
					t.Fatal("timestamp drift or partial window included")
				}
				if i != tc.buckets-3 && i != tc.buckets-1 {
					if p.CpuAvgPercent != nil || p.RamUsedAvgBytes != nil || p.NetRxAvgBps != nil || p.NetTxAvgBps != nil {
						t.Fatal("missing reading converted to a measured value")
					}
					continue
				}
				want := float64(0)
				if i == tc.buckets-3 {
					want = 30
				}
				if p.CpuAvgPercent == nil || *p.CpuAvgPercent != want || *p.CpuMinPercent != want || *p.CpuMaxPercent != want || *p.RamUsedAvgBytes != 1024 || *p.NetRxAvgBps != 100 || *p.NetTxAvgBps != 0 {
					t.Fatal("persisted reading inaccurate")
				}
			}
			if len(h.Markers) != 2 || h.Markers[0].Kind != "restart" || h.Markers[1].Kind != "crash" {
				t.Fatal("incorrect persisted marker scope")
			}
		})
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
