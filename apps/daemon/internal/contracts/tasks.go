package contracts

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
)

const TaskRowLimit = 512
const TaskHistoryLimit = 24

var TaskID = regexp.MustCompile(`^(process:[1-9][0-9]{0,9}:[0-9]{1,16}|instance:[a-z0-9][a-z0-9_-]{0,62}|service:[a-z0-9][a-z0-9_.-]{0,62})$`)

type TaskHost struct {
	CPUHostPercent   *float64 `json:"cpu_host_percent"`
	CoreCount        uint64   `json:"core_count"`
	MemoryUsedBytes  *uint64  `json:"memory_used_bytes"`
	MemoryTotalBytes *uint64  `json:"memory_total_bytes"`
	ReadBPS          *uint64  `json:"read_bps"`
	WriteBPS         *uint64  `json:"write_bps"`
}

type TaskRow struct {
	ID                        string   `json:"task_id"`
	Kind                      string   `json:"kind"`
	Label                     string   `json:"label"`
	PID                       *uint64  `json:"pid"`
	StartTicks                *uint64  `json:"start_ticks"`
	InstanceID                *string  `json:"instance_id"`
	ServiceID                 *string  `json:"service_id"`
	ParentID                  *string  `json:"parent_id"`
	State                     string   `json:"state"`
	CPUHostPercent            *float64 `json:"cpu_host_percent"`
	RSSBytes                  *uint64  `json:"rss_bytes"`
	MemoryBytes               *uint64  `json:"memory_bytes"`
	MemoryLimitBytes          *uint64  `json:"memory_limit_bytes"`
	ReadBPS                   *uint64  `json:"read_bps"`
	WriteBPS                  *uint64  `json:"write_bps"`
	Threads                   *uint64  `json:"threads"`
	UptimeSeconds             *uint64  `json:"uptime_seconds"`
	RestartCount              *uint64  `json:"restart_count"`
	Edition                   *string  `json:"edition"`
	Software                  *string  `json:"software"`
	Version                   *string  `json:"version"`
	PlayersOnline             *uint64  `json:"players_online"`
	PlayersMax                *uint64  `json:"players_max"`
	TPS                       *float64 `json:"tps"`
	MSPT                      *float64 `json:"mspt"`
	LatencyMS                 *float64 `json:"latency_ms"`
	ObservedAt                *string  `json:"observed_at"`
	ResourceScope             string   `json:"resource_scope"`
	CountsTowardProcessTotals bool     `json:"counts_toward_process_totals"`
	AvailabilityReason        *string  `json:"availability_reason"`
}

type TaskSnapshot struct {
	SampledAt           *string   `json:"sampled_at"`
	SampleIntervalMS    uint64    `json:"sample_interval_ms"`
	VisibilityScope     string    `json:"visibility_scope"`
	CoverageComplete    bool      `json:"coverage_complete"`
	EnumerationComplete bool      `json:"enumeration_complete"`
	TruncatedCount      uint64    `json:"truncated_count"`
	OmittedCount        uint64    `json:"omitted_count"`
	IOUnavailableCount  uint64    `json:"io_unavailable_count"`
	StaleAgeMS          *uint64   `json:"stale_age_ms"`
	Stale               bool      `json:"stale"`
	ProcessCount        uint64    `json:"process_count"`
	InstanceCount       uint64    `json:"instance_count"`
	ServiceCount        uint64    `json:"service_count"`
	ServicesAvailable   bool      `json:"services_available"`
	Host                TaskHost  `json:"host"`
	Rows                []TaskRow `json:"rows"`
}

type TaskHistoryPoint struct {
	ObservedAt     string   `json:"observed_at"`
	PID            *uint64  `json:"pid"`
	StartTicks     *uint64  `json:"start_ticks"`
	CPUHostPercent *float64 `json:"cpu_host_percent"`
	RSSBytes       *uint64  `json:"rss_bytes"`
	MemoryBytes    *uint64  `json:"memory_bytes"`
	ReadBPS        *uint64  `json:"read_bps"`
	WriteBPS       *uint64  `json:"write_bps"`
}

type TaskHistory struct {
	TaskID           string             `json:"task_id"`
	SampleIntervalMS uint64             `json:"sample_interval_ms"`
	WindowSeconds    uint64             `json:"window_seconds"`
	State            string             `json:"state"`
	Tracking         bool               `json:"tracking"`
	Stale            bool               `json:"stale"`
	Points           []TaskHistoryPoint `json:"points"`
}

func taskCPU(v *float64) bool {
	return v == nil || (!math.IsNaN(*v) && !math.IsInf(*v, 0) && *v >= 0 && *v <= 100)
}
func taskChoice(v string, choices string) bool {
	for _, c := range strings.Fields(choices) {
		if c == v {
			return true
		}
	}
	return false
}
func validTaskLabel(v string) bool {
	if len(v) == 0 || len(v) > 80 {
		return false
	}
	for _, r := range v {
		if r < 32 || r > 126 || strings.ContainsRune("/\\<>", r) {
			return false
		}
	}
	return true
}
func validTaskRow(r TaskRow) bool {
	if !TaskID.MatchString(r.ID) || !validTaskLabel(r.Label) || !strings.HasPrefix(r.ID, r.Kind+":") ||
		!taskChoice(r.Kind, "process instance service") ||
		!taskChoice(r.State, "running sleeping waiting stopped zombie idle unknown offline starting online degraded stopping restarting crashed active inactive activating deactivating failed reloading maintenance") ||
		!taskChoice(r.ResourceScope, "process instance_primary_process container cgroup metadata_only unavailable") ||
		!taskCPU(r.CPUHostPercent) || (r.PID == nil) != (r.StartTicks == nil) ||
		r.CountsTowardProcessTotals != (r.Kind == "process") {
		return false
	}
	if r.PID != nil && *r.PID == 0 {
		return false
	}
	if r.Kind == "process" && (r.PID == nil || r.ResourceScope != "process" || r.ID != fmt.Sprintf("process:%d:%d", *r.PID, *r.StartTicks)) {
		return false
	}
	for _, id := range []*string{r.ParentID} {
		if id != nil && !TaskID.MatchString(*id) {
			return false
		}
	}
	if r.InstanceID != nil && !InstanceID.MatchString(*r.InstanceID) {
		return false
	}
	if r.Kind == "instance" && (r.InstanceID == nil || r.ID != "instance:"+*r.InstanceID || r.Edition == nil) {
		return false
	}
	if r.Kind == "service" && (r.ServiceID == nil || r.ID != "service:"+*r.ServiceID) {
		return false
	}
	if r.ServiceID != nil && !TaskID.MatchString("service:"+*r.ServiceID) {
		return false
	}
	if r.AvailabilityReason != nil && !taskChoice(*r.AvailabilityReason, "first_sample io_unavailable counter_reset partial_metrics unavailable process_not_visible process_not_running service_membership_only service_metrics_unavailable independent_container stale_feed") {
		return false
	}
	return true
}

func validateTaskSnapshot(s *TaskSnapshot) error {
	fail := errors.New("invalid task snapshot")
	if len(s.Rows) > TaskRowLimit || s.SampleIntervalMS < 2400 || s.SampleIntervalMS > 5000 || s.VisibilityScope != "observable_proc" ||
		!taskCPU(s.Host.CPUHostPercent) || (s.SampledAt == nil) != (s.StaleAgeMS == nil) {
		return fail
	}
	seen := map[string]bool{}
	var processes, instances, services uint64
	for _, r := range s.Rows {
		if seen[r.ID] || !validTaskRow(r) {
			return fail
		}
		seen[r.ID] = true
		switch r.Kind {
		case "process":
			processes++
		case "instance":
			instances++
		case "service":
			services++
		}
	}
	for _, r := range s.Rows {
		if r.ParentID != nil && (!seen[*r.ParentID] || *r.ParentID == r.ID) {
			return fail
		}
	}
	if processes != s.ProcessCount || instances != s.InstanceCount || services != s.ServiceCount {
		return fail
	}
	return nil
}

func validateTaskHistory(h *TaskHistory) error {
	if !TaskID.MatchString(h.TaskID) || len(h.Points) > TaskHistoryLimit || h.SampleIntervalMS < 2400 || h.SampleIntervalMS > 5000 ||
		h.WindowSeconds != 60 || !taskChoice(h.State, "tracked exited not_visible unavailable") {
		return errors.New("invalid task history")
	}
	for _, p := range h.Points {
		if !taskCPU(p.CPUHostPercent) || (p.PID == nil) != (p.StartTicks == nil) {
			return errors.New("invalid history point")
		}
	}
	return nil
}
