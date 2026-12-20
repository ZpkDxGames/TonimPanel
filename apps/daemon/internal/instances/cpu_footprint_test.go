package instances

import (
	"math"
	"strings"
	"testing"
	"time"
)

func footprintWindow() []cpuFootprintSample {
	a, b := &entry{}, &entry{}
	start := time.Unix(1_800_000_000, 0)
	out := make([]cpuFootprintSample, 0, 5)
	for i := range uint64(5) {
		out = append(out, cpuFootprintSample{
			at:       start.Add(time.Duration(i) * 2 * time.Second),
			host:     hostCPUCounters{10_000 + 200*i, 0, 3_000 + 120*i, 32_000 + 480*i},
			revision: 42,
			stable:   true,
			readings: map[string]cpuFootprintReading{
				"world":   {target: cpuFootprintTarget{identity: a, pid: 123, generation: 1}, proc: processCPUCounters{start: 2, ticks: 1_000 + 80*i}, known: true},
				"offline": {target: cpuFootprintTarget{identity: b}, known: true},
			},
		})
	}
	return out
}
func near(t *testing.T, value *float64, want float64) {
	t.Helper()
	if value == nil || math.Abs(*value-want) > 1e-10 {
		t.Fatalf("CPU value %v, want %f", value, want)
	}
}
func TestCPUFootprintWholeHostNormalization(t *testing.T) {
	r := calculateCPUFootprint(footprintWindow())
	if !r.Complete || r.SampledAt == nil || r.Instances[0].InstanceID != "offline" || r.Instances[1].InstanceID != "world" {
		t.Fatal("complete coherent rows missing")
	}
	near(t, r.WindowSeconds, 8)
	near(t, r.HostPercent, 40)
	near(t, r.Instances[0].CPUPercent, 0)
	near(t, r.Instances[1].CPUPercent, 10)
	near(t, r.UntrackedPercent, 30)
	// One process used exactly 17 jiffies in the same total host delta
	// of 3200; retain sub-percent precision in the wire model.
	w := footprintWindow()
	for i := range w {
		v := w[i].readings["world"]
		v.proc.ticks = 1000 + uint64(4*i)
		if i == len(w)-1 {
			v.proc.ticks++
		}
		w[i].readings["world"] = v
	}
	precise := calculateCPUFootprint(w)
	near(t, precise.Instances[1].CPUPercent, 100*17.0/3200)
	near(t, precise.UntrackedPercent, 40-100*17.0/3200)
}
func TestCPUFootprintUnknownAndChurn(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func([]cpuFootprintSample)
	}{
		{"gap in process read", func(w []cpuFootprintSample) { v := w[2].readings["world"]; v.known = false; w[2].readings["world"] = v }},
		{"same PID recycled", func(w []cpuFootprintSample) { v := w[4].readings["world"]; v.proc.start++; w[4].readings["world"] = v }},
		{"internal process counter reset", func(w []cpuFootprintSample) {
			v := w[2].readings["world"]
			v.proc.ticks = 900
			w[2].readings["world"] = v
		}},
		{"instance launched in window", func(w []cpuFootprintSample) {
			v := w[4].readings["world"]
			v.target.generation++
			w[4].readings["world"] = v
			w[4].revision++
		}},
		{"instance disappears between samples", func(w []cpuFootprintSample) { delete(w[2].readings, "world") }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := footprintWindow()
			tc.change(w)
			r := calculateCPUFootprint(w)
			near(t, r.HostPercent, 40)
			near(t, r.Instances[0].CPUPercent, 0)
			if r.Complete || r.UntrackedPercent != nil || r.Instances[1].CPUPercent != nil {
				t.Fatal("unknown interval reported as complete")
			}
		})
	}
	w := footprintWindow()
	w[3].revision++
	r := calculateCPUFootprint(w)
	near(t, r.Instances[1].CPUPercent, 10)
	if r.Complete || r.UntrackedPercent != nil {
		t.Fatal("between-snapshot inventory churn became residual CPU")
	}
}
func TestCPUFootprintResetAndImpossibleResidual(t *testing.T) {
	w := footprintWindow()
	w[2].host[1] = 1000 // intermediate reset, even though aggregate all-window deltas remain nonnegative
	if r := calculateCPUFootprint(w); r.HostPercent != nil || r.WindowSeconds != nil || r.SampledAt != nil || r.Complete {
		t.Fatal("host counter reset produced a report")
	}
	w = footprintWindow()
	for i := range w {
		v := w[i].readings["world"]
		v.proc.ticks = 1000 + uint64(400*i)
		w[i].readings["world"] = v
	}
	r := calculateCPUFootprint(w)
	near(t, r.HostPercent, 40)
	near(t, r.Instances[1].CPUPercent, 50)
	if r.Complete || r.UntrackedPercent != nil {
		t.Fatal("negative untracked usage was invented")
	}
	if r := calculateCPUFootprint(footprintWindow()[:3]); r.SampledAt != nil || r.HostPercent != nil {
		t.Fatal("short window produced precision")
	}
	w = footprintWindow()
	w[3].at = w[2].at
	if r := calculateCPUFootprint(w); r.HostPercent != nil {
		t.Fatal("duplicate sampling boundary accepted")
	}
}
func TestCPUFootprintProcParsing(t *testing.T) {
	v, e := parseHostCPU("cpu 9000 200 300 4000 200 50 40 10 800 200\n")
	if e != nil || v[7] != 10 {
		t.Fatal("guest fields or host aggregate parsing")
	}
	if _, e := parseHostCPU("cpu0 9000 200 300 4000 200 50 40 10"); e == nil {
		t.Fatal("individual core accepted as aggregate")
	}
	fields := strings.Split("S 0 0 0 0 0 0 0 0 0 0 123 27 0 0 0 0 0 0 456", " ")
	raw := func() string { return "123 (name with ) and ( punctuation) " + strings.Join(fields, " ") + "\n" }
	got, e := parseProcessCPU(raw(), 123)
	if e != nil || got.start != 456 || got.ticks != 150 {
		t.Fatal("incorrect kernel PID/stime fields", e)
	}
	if _, e := parseProcessCPU(raw(), 555); e == nil {
		t.Fatal("wrong PID accepted")
	}
	fields[0] = "Z"
	if _, e := parseProcessCPU(raw(), 123); e == nil {
		t.Fatal("zombie PID accepted")
	}
	fields[0] = "S"
	fields[11] = "18446744073709551615"
	if _, e := parseProcessCPU(raw(), 123); e == nil {
		t.Fatal("process tick overflow accepted")
	}
	if _, _, ok := deltaHostCPU(hostCPUCounters{}, hostCPUCounters{^uint64(0), 1}); ok {
		t.Fatal("host tick overflow accepted")
	}
	t0 := hostCPUCounters{100, 0, 30, 50}
	t1 := hostCPUCounters{105, 0, 34, 51}
	mid, ok := midpointHostCPU(t0, t1)
	if !ok || mid[0] != 102 || mid[2] != 32 || mid[3] != 50 {
		t.Fatal("boundary midpoint malformed")
	}
}
func TestCPUFootprintCacheExpiresAndInvalidatesChangedSupervisor(t *testing.T) {
	window := footprintWindow()
	report := calculateCPUFootprint(window)
	latest := window[len(window)-1]
	m := &Manager{items: map[string]*entry{"world": latest.readings["world"].target.identity, "offline": latest.readings["offline"].target.identity}, footprintRevision: 42}
	// There are no proc reads in View; this fake supervisor's child disappeared
	// after this cached sample, so retain known offline and clear changed rows.
	s := CPUFootprintSampler{manager: m, out: report, sample: latest}
	view := s.View(latest.at)
	near(t, view.HostPercent, 40)
	near(t, view.Instances[0].CPUPercent, 0)
	if view.Instances[1].CPUPercent != nil || view.Complete || view.UntrackedPercent != nil {
		t.Fatal("cache was still authoritative for a changed process")
	}
	if old := s.View(latest.at.Add(cpuFootprintTTL)); old.SampledAt != nil || old.HostPercent != nil || old.Instances[0].CPUPercent != nil {
		t.Fatal("expired cache contained old reports")
	}
}
