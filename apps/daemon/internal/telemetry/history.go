package telemetry

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"sync"
	"time"
	c "tonimpanel/daemon/internal/contracts"
)

type Ring struct {
	mu        sync.RWMutex
	data      [900]Sample
	pos, size int
}

func (r *Ring) Add(v Sample) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.data[r.pos] = v
	r.pos = (r.pos + 1) % len(r.data)
	if r.size < len(r.data) {
		r.size++
	}
}
func (r *Ring) Latest() (Sample, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if r.size == 0 {
		return Sample{}, false
	}
	return r.data[(r.pos+len(r.data)-1)%len(r.data)], true
}
func (r *Ring) Snapshot() []Sample {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]Sample, r.size)
	for i := range out {
		out[i] = r.data[(r.pos-r.size+i+900)%900]
	}
	return out
}

type Service struct {
	DB        *sql.DB
	Ring      Ring
	Collector Collector
	Publish   func(Sample)
	Instances func() *c.WsVpsTelemetryPayloadInstancesSummary
}
type stat struct {
	sum, min, max float64
	n             int
}

func (s *stat) add(v float64) {
	if s.n == 0 || v < s.min {
		s.min = v
	}
	if s.n == 0 || v > s.max {
		s.max = v
	}
	s.sum += v
	s.n++
}

type bucket struct {
	start   time.Time
	metrics map[string]*stat
}

func (b *bucket) add(p c.WsVpsTelemetryPayload) {
	put := func(k string, v float64) {
		if b.metrics[k] == nil {
			b.metrics[k] = new(stat)
		}
		b.metrics[k].add(v)
	}
	if p.Cpu.TotalPercent != nil {
		put("cpu", *p.Cpu.TotalPercent)
	}
	for k, v := range map[string]*uint64{"ram": p.Memory.UsedBytes, "rx": p.Network.RxBps, "tx": p.Network.TxBps, "disk_read": p.Disk.ReadBps, "disk_write": p.Disk.WriteBps, "swap_in": p.Memory.SwapInBps, "swap_out": p.Memory.SwapOutBps} {
		if v != nil {
			put(k, float64(*v))
		}
	}
}
func stamp(t time.Time) string { return t.UTC().Format(time.RFC3339) }
func (s *Service) flush(b bucket, sec int) error {
	if len(b.metrics) == 0 {
		return nil
	}
	tx, e := s.DB.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	for k, v := range b.metrics {
		_, e = tx.Exec(`INSERT INTO telemetry_counts VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET n=n+excluded.n`, sec, stamp(b.start), k, v.n)
		if e != nil {
			return e
		}
		_, e = tx.Exec(`INSERT INTO telemetry_rollups(bucket_seconds,bucket_start,metric,avg,min,max) VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET min=min(min,excluded.min),max=max(max,excluded.max),avg=avg+(excluded.avg-avg)*?/(SELECT n FROM telemetry_counts WHERE bucket_seconds=? AND bucket_start=? AND metric=?)`, sec, stamp(b.start), k, v.sum/float64(v.n), v.min, v.max, v.n, sec, stamp(b.start), k)
		if e != nil {
			return e
		}
	}
	return tx.Commit()
}
func (s *Service) Start() error {
	tx, e := s.DB.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	var clean int
	e = tx.QueryRow("SELECT clean FROM daemon_runs ORDER BY id DESC LIMIT 1").Scan(&clean)
	now := stamp(time.Now())
	if e == nil {
		kind, label := "restart", "Daemon restarted after clean shutdown"
		if clean == 0 {
			kind, label = "crash", "Unclean daemon exit inferred at startup"
		}
		if _, e = tx.Exec("INSERT INTO telemetry_markers VALUES(?,?,?)", now, kind, label); e != nil {
			return e
		}
	} else if !errors.Is(e, sql.ErrNoRows) {
		return e
	}
	if _, e = tx.Exec("DELETE FROM daemon_runs"); e != nil {
		return e
	}
	if _, e = tx.Exec("INSERT INTO daemon_runs(started) VALUES(?)", now); e != nil {
		return e
	}
	return tx.Commit()
}

type timedSample struct {
	now    time.Time
	sample Sample
}

func (s *Service) Run(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	queue := make(chan timedSample, 60)
	finished := make(chan struct{})
	go func() { defer close(finished); s.persist(queue) }()
	defer func() { close(queue); <-finished }()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			sample := s.Collector.Sample(now)
			if s.Instances != nil {
				sample.Payload.InstancesSummary = s.Instances()
			}
			s.Ring.Add(sample)
			if s.Publish != nil {
				s.Publish(sample)
			}
			select {
			case queue <- timedSample{now, sample}:
			default:
				log.Print("historical sample dropped: persistence queue full")
			}
		}
	}
}
func (s *Service) persist(queue <-chan timedSample) {
	buckets := map[int]bucket{}
	var prune time.Time
	for item := range queue {
		now, v := item.now, item.sample
		for _, sec := range []int{60, 900, 3600} {
			start := now.UTC().Truncate(time.Duration(sec) * time.Second)
			b := buckets[sec]
			if b.start != start {
				if e := s.flush(b, sec); e != nil {
					log.Print("rollup persistence failed")
				}
				b = bucket{start, map[string]*stat{}}
			}
			b.add(v.Payload)
			buckets[sec] = b
		}
		if now.After(prune) {
			cut := stamp(now.Add(-8 * 24 * time.Hour))
			for _, q := range []string{"DELETE FROM telemetry_counts WHERE bucket_start<?", "DELETE FROM telemetry_rollups WHERE bucket_start<?", "DELETE FROM telemetry_markers WHERE timestamp<?"} {
				if _, e := s.DB.Exec(q, cut); e != nil {
					log.Print("telemetry pruning failed")
				}
			}
			prune = now.Add(time.Hour)
		}
	}
	for sec, b := range buckets {
		if e := s.flush(b, sec); e != nil {
			log.Print("rollup flush failed")
			return
		}
	}
	if _, e := s.DB.Exec("UPDATE daemon_runs SET clean=1"); e != nil {
		log.Print("shutdown marker failed")
	}
}

var ranges = map[string][2]int{"15m": {900, 60}, "1h": {3600, 60}, "6h": {21600, 60}, "24h": {86400, 900}, "7d": {604800, 3600}}

func (s *Service) History(ctx context.Context, key string, now time.Time) (c.ApiTelemetryHistory, error) {
	r, ok := ranges[key]
	var h c.ApiTelemetryHistory
	if !ok {
		return h, errors.New("invalid range")
	}
	n := r[0] / r[1]
	step := time.Duration(r[1]) * time.Second
	end := now.UTC().Truncate(step)
	start := end.Add(-time.Duration(n) * step)
	h.Range = key
	h.BucketSeconds = uint64(r[1])
	h.Points = make([]c.ApiTelemetryHistoryPointsItem, n)
	h.Markers = []c.ApiTelemetryHistoryMarkersItem{}
	for i := range h.Points {
		h.Points[i].Timestamp = stamp(start.Add(time.Duration(i) * step))
	}
	rows, e := s.DB.QueryContext(ctx, "SELECT bucket_start,metric,avg,min,max FROM telemetry_rollups WHERE bucket_seconds=? AND bucket_start>=? AND bucket_start<? AND metric IN ('cpu','ram','rx','tx')", r[1], stamp(start), stamp(end))
	if e != nil {
		return h, e
	}
	defer rows.Close()
	for rows.Next() {
		var ts, k string
		var avg, lo, hi float64
		if e = rows.Scan(&ts, &k, &avg, &lo, &hi); e != nil {
			return h, e
		}
		t, e := time.Parse(time.RFC3339, ts)
		if e != nil {
			return h, e
		}
		i := int(t.Sub(start) / step)
		if i < 0 || i >= n {
			continue
		}
		p := &h.Points[i]
		switch k {
		case "cpu":
			p.CpuAvgPercent = &avg
			p.CpuMinPercent = &lo
			p.CpuMaxPercent = &hi
		case "ram":
			p.RamUsedAvgBytes = ptr(uint64(avg))
			p.RamUsedMaxBytes = ptr(uint64(hi))
		case "rx":
			p.NetRxAvgBps = ptr(uint64(avg))
		case "tx":
			p.NetTxAvgBps = ptr(uint64(avg))
		}
	}
	if e = rows.Err(); e != nil {
		return h, e
	}
	rows.Close()
	markers, e := s.DB.QueryContext(ctx, "SELECT timestamp,kind,label FROM telemetry_markers WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp", stamp(start), stamp(now))
	if e != nil {
		return h, e
	}
	defer markers.Close()
	for markers.Next() {
		var m c.ApiTelemetryHistoryMarkersItem
		if e = markers.Scan(&m.Timestamp, &m.Kind, &m.Label); e != nil {
			return h, e
		}
		h.Markers = append(h.Markers, m)
	}
	return h, markers.Err()
}
