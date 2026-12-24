package panel

import (
	"net/http"
	"net/url"
	"time"
	"tonimpanel/daemon/internal/contracts"
)

// One bounded token bucket for the single-owner task read surface. This is
// independent of login throttling and never extends the owner's session.
func (p *Panel) allowTaskRead(now time.Time) bool {
	p.taskRateMu.Lock()
	defer p.taskRateMu.Unlock()
	const burst = 12.0
	if p.taskRateAt.IsZero() {
		p.taskRateTokens = burst
	}
	if now.After(p.taskRateAt) && !p.taskRateAt.IsZero() {
		p.taskRateTokens = min(burst, p.taskRateTokens+now.Sub(p.taskRateAt).Seconds()*4)
	}
	p.taskRateAt = now
	if p.taskRateTokens < 1 {
		return false
	}
	p.taskRateTokens--
	return true
}

func (p *Panel) tasks(w http.ResponseWriter, r *http.Request, now time.Time) {
	// ServeHTTP already enforces owner identity and exact same-origin reads.
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if r.URL.RawPath != "" || len(r.URL.RawQuery) > 256 {
		reject(w, 400)
		return
	}
	if p.Tasks == nil {
		reject(w, 503)
		return
	}
	if !p.allowTaskRead(now) {
		w.Header().Set("Retry-After", "1")
		reject(w, 429)
		return
	}
	if r.URL.Path == "/api/vps/tasks/latest" {
		if r.URL.RawQuery != "" {
			reject(w, 400)
			return
		}
		output(w, 200, p.Tasks.View(now))
		return
	}
	q, e := url.ParseQuery(r.URL.RawQuery)
	if e != nil || len(q) != 1 || len(q["task_id"]) != 1 || !contracts.TaskID.MatchString(q.Get("task_id")) {
		reject(w, 400)
		return
	}
	output(w, 200, p.Tasks.History(q.Get("task_id"), now))
}
