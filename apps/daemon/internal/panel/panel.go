package panel

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"github.com/gorilla/websocket"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/storage"
	"tonimpanel/daemon/internal/telemetry"
)

type Panel struct {
	Instances *instances.Manager
	JavaPath  string
	Console   ConsoleSource
	Hub       telemetry.Hub
	Telemetry *telemetry.Service
	db        *storage.Store
	origin    string
	secure    bool
	hostname  string
	start     time.Time
	mu        sync.Mutex
	attempts  []time.Time
	static    http.Handler
}

func New(db *storage.Store, origin string, local, secure bool, static http.Handler) (*Panel, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || origin != u.Scheme+"://"+u.Host {
		return nil, errors.New("invalid public origin")
	}
	localHTTP := local && u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1")
	if !secure && !localHTTP {
		return nil, errors.New("insecure cookies require local loopback HTTP development")
	}
	if u.Scheme != "https" && !localHTTP {
		return nil, errors.New("HTTPS origin required")
	}
	host, err := os.Hostname()
	if err != nil {
		return nil, err
	}
	return &Panel{db: db, origin: origin, secure: secure, hostname: host, start: time.Now(), static: static}, nil
}
func output(w http.ResponseWriter, status int, value interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}
func reject(w http.ResponseWriter, status int) {
	id := make([]byte, 12)
	rand.Read(id)
	output(w, status, contracts.ApiError{Error: contracts.ApiErrorError{Code: http.StatusText(status), Message: http.StatusText(status), RequestId: hex.EncodeToString(id)}})
}
func (p *Panel) trace(action, outcome string) {
	if err := p.db.Trace(action, outcome); err != nil {
		log.Print("authentication audit write failed")
	}
}
func (p *Panel) allow(now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for len(p.attempts) > 0 && now.Sub(p.attempts[0]) >= time.Minute {
		p.attempts = p.attempts[1:]
	}
	if len(p.attempts) >= 5 {
		return false
	}
	p.attempts = append(p.attempts, now)
	return true
}
func (p *Panel) cookie(w http.ResponseWriter, value string, age int, expires time.Time) {
	http.SetCookie(w, &http.Cookie{Name: "mcpanel_session", Value: value, Path: "/", HttpOnly: true, Secure: p.secure, SameSite: http.SameSiteStrictMode, MaxAge: age, Expires: expires})
}
func (p *Panel) login(w http.ResponseWriter, r *http.Request, now time.Time) {
	if !p.allow(now) {
		w.Header().Set("Retry-After", "60")
		reject(w, 429)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	var in contracts.ApiAuthLoginRequest
	if err != nil || contracts.Decode(body, &in) != nil {
		reject(w, 400)
		return
	}
	token, err := p.db.Login(r.Context(), in.Username, in.Password, in.Totp, now, r.UserAgent())
	if err != nil {
		p.trace("auth.login", "failure")
		reject(w, 401)
		return
	}
	p.trace("auth.login", "success")
	p.cookie(w, token, int(storage.Lifetime.Seconds()), now.Add(storage.Lifetime))
	output(w, 200, contracts.ApiAuthMe{Username: in.Username})
}
func (p *Panel) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	path := r.URL.Path
	if strings.HasPrefix(path, "/api/internal/") {
		reject(w, 404)
		return
	}
	ws := path == "/ws" || strings.HasPrefix(path, "/ws/")
	mutating := r.Method != "GET" && r.Method != "HEAD" && r.Method != "OPTIONS"
	if ws || mutating {
		sites := r.Header.Values("Sec-Fetch-Site")
		sameSite := len(sites) == 1 && sites[0] == "same-origin"
		upgrade := strings.HasPrefix(path, "/ws/") && r.Method == http.MethodGet && websocket.IsWebSocketUpgrade(r)
		if len(r.Header.Values("Origin")) != 1 || r.Header.Get("Origin") != p.origin || !(sameSite || (upgrade && len(sites) == 0)) {
			reject(w, 403)
			return
		}
	}
	instancePath := path == "/api/instances" || strings.HasPrefix(path, "/api/instances/")
	deadlinePath := path
	if strings.HasPrefix(path, "/api/auth/sessions") {
		deadlinePath = "/api/auth/me"
	}
	if instancePath {
		deadlinePath = "/api/instances"
		if longTransfer(r) {
			deadlinePath = ""
			ctl := http.NewResponseController(w)
			ctl.SetReadDeadline(time.Now().Add(30 * time.Minute))
			ctl.SetWriteDeadline(time.Now().Add(30 * time.Minute))
			defer ctl.SetReadDeadline(time.Time{})
			defer ctl.SetWriteDeadline(time.Time{})
		}
	}
	switch deadlinePath {
	case "/api/instances", "/api/auth/login", "/api/auth/logout", "/api/auth/me", "/api/shell/health", "/api/auth/activity", "/api/vps/telemetry/history", "/api/vps/telemetry/latest", "/api/vps/telemetry/cpu-trend":
		ctl := http.NewResponseController(w)
		ctl.SetReadDeadline(time.Now().Add(15 * time.Second))
		ctl.SetWriteDeadline(time.Now().Add(20 * time.Second))
		defer ctl.SetReadDeadline(time.Time{})
		defer ctl.SetWriteDeadline(time.Time{})
	}
	now := time.Now()
	if path == "/api/auth/login" && r.Method == "POST" {
		p.login(w, r, now)
		return
	}
	api := path == "/api" || strings.HasPrefix(path, "/api/")
	if !api && !ws {
		if p.static != nil && (r.Method == "GET" || r.Method == "HEAD") {
			p.static.ServeHTTP(w, r)
			return
		}
		reject(w, 404)
		return
	}
	c, err := r.Cookie("mcpanel_session")
	if err != nil {
		reject(w, 401)
		return
	}
	username, err := p.db.Identity(c.Value, now)
	if err != nil {
		reject(w, 401)
		return
	}
	if api && r.Method == "GET" {
		origins := r.Header.Values("Origin")
		sites := r.Header.Values("Sec-Fetch-Site")
		if len(sites) != 1 || sites[0] != "same-origin" || (len(origins) != 0 && (len(origins) != 1 || origins[0] != p.origin)) {
			reject(w, 403)
			return
		}
	}
	if instancePath {
		if r.URL.RawPath != "" {
			reject(w, 400)
			return
		}
		if mutating && p.db.Activity(c.Value, now) != nil {
			reject(w, 500)
			return
		}
		p.instances(w, r)
		return
	}

	switch {
	case path == "/api/audit" && r.Method == "GET":
		p.audit(w, r)
	case path == "/api/vps/telemetry/cpu-trend" && r.Method == "GET" && p.Telemetry != nil:
		data := p.Telemetry.Ring.Snapshot()
		trend := contracts.CpuTrend{Points: make([]contracts.CpuPoint, len(data))}
		for i, v := range data {
			trend.Points[i] = contracts.CpuPoint{Timestamp: v.Timestamp, Percent: v.Payload.Cpu.TotalPercent}
		}
		output(w, 200, trend)
	case path == "/api/vps/telemetry/latest" && r.Method == "GET" && p.Telemetry != nil:
		if len(r.Header.Values("Sec-Fetch-Site")) != 1 || r.Header.Get("Sec-Fetch-Site") != "same-origin" {
			reject(w, 403)
			return
		}
		sample, ok := p.Telemetry.Ring.Latest()
		if !ok {
			w.WriteHeader(204)
			return
		}
		output(w, 200, sample)
	case path == "/ws/telemetry" && r.Method == "GET" && p.Telemetry != nil:
		p.stream(w, r, c.Value)
	case path == "/api/vps/telemetry/history" && r.Method == "GET" && p.Telemetry != nil:
		key := r.URL.Query().Get("range")
		switch key {
		case "15m", "1h", "6h", "24h", "7d":
		default:
			reject(w, 400)
			return
		}
		h, err := p.Telemetry.History(r.Context(), key, now)
		if err != nil {
			reject(w, 500)
			return
		}
		output(w, 200, h)
	case path == "/api/auth/activity" && r.Method == "POST":
		if p.db.Activity(c.Value, now) != nil {
			reject(w, 500)
			return
		}
		w.WriteHeader(204)
	case path == "/api/auth/sessions" && r.Method == "GET":
		list, e := p.db.Sessions(c.Value, now)
		if e != nil {
			reject(w, 500)
			return
		}
		output(w, 200, list)
	case path == "/api/auth/sessions/revoke-all" && r.Method == "POST", strings.HasPrefix(path, "/api/auth/sessions/") && r.Method == "DELETE":
		id := strings.TrimPrefix(path, "/api/auth/sessions/")
		if r.Method == "POST" {
			id = "*"
		} else if len(id) != 32 || strings.Trim(id, "0123456789abcdef") != "" {
			reject(w, 400)
			return
		}
		if e := p.db.Revoke(id); e != nil {
			if e == sql.ErrNoRows {
				reject(w, 404)
			} else {
				reject(w, 500)
			}
			return
		}
		if _, e := p.db.Identity(c.Value, now); e != nil {
			p.cookie(w, "", -1, time.Unix(1, 0))
		} else if p.db.Activity(c.Value, now) != nil {
			reject(w, 500)
			return
		}
		w.WriteHeader(204)
	case path == "/api/auth/me" && r.Method == "GET":
		output(w, 200, contracts.ApiAuthMe{Username: username})
	case path == "/api/auth/logout" && r.Method == "POST":
		if err := p.db.Logout(c.Value); err != nil {
			reject(w, 500)
			return
		}
		p.trace("auth.logout", "success")
		p.cookie(w, "", -1, time.Unix(1, 0))
		w.WriteHeader(204)
	case path == "/api/shell/health" && r.Method == "GET":
		output(w, 200, contracts.ApiShellHealth{Status: "running", Hostname: p.hostname, Version: "0.2.0", UptimeSeconds: uint64(now.Sub(p.start).Seconds())})
	default:
		reject(w, 404)
	}
}
