package panel

import (
	"crypto/rand"
	"crypto/sha256"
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
	"tonimpanel/daemon/internal/chat"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/pilot"
	"tonimpanel/daemon/internal/pluginadvisor"
	"tonimpanel/daemon/internal/storage"
	"tonimpanel/daemon/internal/telemetry"
)

// ReleaseVersion identifies the shipped panel, not game or plugin versions.
const ReleaseVersion = "11.0.0-rc.1"

type Panel struct {
	WhitelistInstanceID     string
	WhitelistProtectedNames []string
	LuckPerms               *LuckPermsBridge
	Pilot                   pilot.Reader
	PilotPublisher          bool
	BedrockInspector        pilot.InspectorReader
	BedrockList             capabilityCommand
	Chat                    *chat.Service
	CPUFootprint            *instances.CPUFootprintSampler
	Instances               *instances.Manager
	Storage                 *instances.StorageSampler
	PluginAdvisor           *pluginadvisor.Advisor
	pluginScan              sync.Mutex
	RecoveryManifest        string
	ManagedInstanceRoot     string
	recoveryRead            sync.Mutex
	recoveryRegistered      sync.Mutex
	JavaPath                string
	Console                 ConsoleSource
	Hub                     telemetry.Hub
	Telemetry               *telemetry.Service
	Tasks                   *telemetry.TaskSampler
	taskRateMu              sync.Mutex
	taskRateAt              time.Time
	taskRateTokens          float64
	db                      *storage.Store
	origin                  string
	secure                  bool
	hostname                string
	start                   time.Time
	mu                      sync.Mutex
	attempts                []time.Time
	google                  *googleAuth
	drive                   *driveService
	googleAlias             string
	static                  http.Handler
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
	token, username, err := p.db.LoginOwner(r.Context(), in.Username, p.googleAlias, in.Password, in.Totp, now, r.UserAgent())
	if err != nil {
		p.trace("auth.login", "failure")
		reject(w, 401)
		return
	}
	p.trace("auth.login", "success")
	p.cookie(w, token, int(storage.Lifetime.Seconds()), now.Add(storage.Lifetime))
	output(w, 200, contracts.ApiAuthMe{Username: username})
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
	if path == "/api/chat" || strings.HasPrefix(path, "/api/chat/") {
		deadlinePath = "/api/auth/me"
	}
	if strings.HasPrefix(path, "/api/auth/google/") {
		deadlinePath = "/api/auth/login"
	}
	if strings.HasPrefix(path, "/api/drive/") {
		deadlinePath = "/api/auth/me"
		if path == "/api/drive/callback" || path == "/api/drive/upload" || path == "/api/drive/create" {
			deadlinePath = ""
			ctl := http.NewResponseController(w)
			ctl.SetReadDeadline(time.Now().Add(30 * time.Minute))
			ctl.SetWriteDeadline(time.Now().Add(30 * time.Minute))
			defer ctl.SetReadDeadline(time.Time{})
			defer ctl.SetWriteDeadline(time.Time{})
		}
	}
	if strings.HasPrefix(path, "/api/auth/sessions") || strings.HasPrefix(path, "/api/access/") {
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
	case "/api/bedrock/status", "/api/bedrock/console", "/api/bedrock/telemetry", "/api/bedrock/commands", "/api/instance-profiles", googleAvatarPath, "/api/instances", "/api/auth/login", "/api/auth/logout", "/api/auth/me", "/api/shell/health", "/api/auth/activity", "/api/vps/telemetry/history", "/api/vps/telemetry/latest", "/api/vps/telemetry/cpu-trend", "/api/vps/instances/runtime", "/api/vps/instances/storage", "/api/vps/instances/cpu-footprint", "/api/vps/tasks/latest", "/api/vps/tasks/history":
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
	switch {
	case path == "/api/auth/options" && r.Method == http.MethodGet:
		if !p.passiveGoogleOrigin(r) {
			reject(w, http.StatusForbidden)
			return
		}
		p.googleOptions(w, r)
		return
	case path == "/api/auth/google/start" && r.Method == http.MethodGet:
		if !p.passiveGoogleOrigin(r) {
			reject(w, http.StatusForbidden)
			return
		}
		p.googleStart(w, r, now, nil)
		return
	case path == driveCallback && r.Method == http.MethodGet:
		p.driveCallback(w, r, now)
		return
	case path == googleCallback && r.Method == http.MethodGet:
		p.googleFinish(w, r, now)
		return
	case path == "/api/auth/google/link" && r.Method == http.MethodPost:
		p.beginGoogleLink(w, r, now)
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

	if strings.HasPrefix(path, "/api/access/") {
		if p.PilotPublisher || r.URL.RawPath != "" {
			reject(w, 404)
			return
		}
		if mutating && p.db.Activity(c.Value, now) != nil {
			reject(w, 500)
			return
		}
		switch path {
		case "/api/access/capabilities":
			p.accessCapabilities(w, r)
		case "/api/access/whitelist":
			p.accessWhitelist(w, r)
		case "/api/access/permissions":
			p.permissions(w, r)
		default:
			reject(w, 404)
		}
		return
	}
	switch {
	case path == "/api/recovery/catalogue":
		p.recoveryExternal(w, r)
	case path == "/api/drive/status" && r.Method == http.MethodGet:
		p.driveStatus(w, r)
	case path == "/api/drive/connect" && r.Method == http.MethodPost:
		p.driveConnect(w, r, now, c.Value)
	case path == "/api/drive/disconnect" && r.Method == http.MethodPost:
		p.driveDisconnect(w, r)
	case path == "/api/drive/jobs" && r.Method == http.MethodGet:
		p.driveJobs(w, r)
	case path == "/api/drive/upload" && r.Method == http.MethodPost:
		p.driveUpload(w, r, false)
	case path == "/api/drive/create" && r.Method == http.MethodPost:
		p.driveUpload(w, r, true)
	case path == "/api/bedrock/console" && r.Method == http.MethodGet:
		p.bedrockInspection(w, r, true)
	case path == "/api/bedrock/telemetry" && r.Method == http.MethodGet:
		p.bedrockInspection(w, r, false)
	case path == "/api/bedrock/commands" && r.Method == http.MethodPost:
		p.bedrockCommand(w, r)
	case path == "/api/bedrock/status":
		if r.Method != http.MethodGet || r.URL.RawQuery != "" || r.URL.RawPath != "" {
			reject(w, 404)
			return
		}
		if p.Pilot == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		sample, err := p.Pilot(r.Context())
		if err != nil {
			reject(w, 503)
			return
		}
		output(w, 200, sample)
	case path == "/api/instance-profiles" && r.Method == "GET" && p.Instances != nil:
		output(w, 200, p.Instances.Profiles())
	case path == "/api/vps/instances/runtime" && r.Method == "GET" && p.Instances != nil:
		output(w, 200, p.Instances.RuntimeTelemetry(now))
	case (path == "/api/vps/tasks/latest" || path == "/api/vps/tasks/history") && r.Method == http.MethodGet:
		p.tasks(w, r, now)
	case path == "/api/vps/instances/cpu-footprint" && r.Method == http.MethodGet:
		if p.CPUFootprint == nil {
			reject(w, 503)
			return
		}
		output(w, 200, p.CPUFootprint.View(time.Now()))
	case path == "/api/vps/instances/storage" && r.Method == "GET":
		if p.Storage == nil {
			reject(w, 503)
			return
		}
		output(w, 200, p.Storage.View(time.Now()))
	case path == "/api/chat" && r.Method == http.MethodGet:
		if p.Chat == nil {
			output(w, 200, chat.EmptyView())
		} else {
			output(w, 200, p.Chat.View(now, sha256.Sum256([]byte(c.Value))))
		}
	case path == "/api/chat" && r.Method == http.MethodPost:
		if p.Chat == nil {
			reject(w, 503)
			return
		}
		if r.Header.Get("Content-Type") != "application/json" {
			reject(w, 400)
			return
		}
		message, status := p.Chat.BrowserSend(http.MaxBytesReader(w, r.Body, 8192), username, sha256.Sum256([]byte(c.Value)), now)
		if status != 202 {
			reject(w, status)
			return
		}
		output(w, status, message)
	case path == "/api/chat/history" && r.Method == http.MethodDelete:
		if p.Chat == nil {
			reject(w, 503)
			return
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128))
		decoder.DisallowUnknownFields()
		var request struct {
			Confirm bool `json:"confirm"`
		}
		if r.Header.Get("Content-Type") != "application/json" || r.URL.RawPath != "" || r.URL.RawQuery != "" ||
			decoder.Decode(&request) != nil || decoder.Decode(new(any)) != io.EOF || !request.Confirm {
			reject(w, 400)
			return
		}
		cleared := p.Chat.Clear(now)
		if _, err := p.db.DB.Exec("INSERT INTO audit_logs(timestamp,action,summary,outcome) VALUES(?,?,?,?)", now.UTC().Format(time.RFC3339Nano), "chat.history.clear", "Cleared dashboard chat history", "success"); err != nil {
			log.Print("chat history audit write failed")
		}
		output(w, 200, struct {
			Cleared int `json:"cleared"`
		}{Cleared: cleared})
	case strings.HasPrefix(path, "/api/chat/") && strings.HasSuffix(path, "/retry") && r.Method == http.MethodPost:
		if p.Chat == nil {
			reject(w, 503)
			return
		}
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/api/chat/"), "/retry")
		body, bodyErr := io.ReadAll(http.MaxBytesReader(w, r.Body, 1))
		if len(id) != 26 || strings.Contains(id, "/") || r.URL.RawPath != "" || r.URL.RawQuery != "" || len(body) != 0 || bodyErr != nil {
			reject(w, 400)
			return
		}
		message, status := p.Chat.Retry(id, sha256.Sum256([]byte(c.Value)), now)
		if status != 202 {
			reject(w, status)
			return
		}
		// Only opaque operation metadata; the source and owner/session details are never logged.
		if _, err := p.db.DB.Exec("INSERT INTO audit_logs(timestamp,action,summary,outcome) VALUES(?,?,?,?)", now.UTC().Format(time.RFC3339Nano), "chat.retry", "Requested retry for chat message "+id, "accepted"); err != nil {
			log.Print("chat retry audit write failed")
		}
		output(w, status, message)
	case strings.HasPrefix(path, "/api/chat/avatar/") && r.Method == http.MethodGet:
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if p.Chat == nil || r.URL.RawQuery != "" || r.URL.RawPath != "" {
			reject(w, 404)
			return
		}
		data, err := p.Chat.Skin(r.Context(), strings.TrimPrefix(path, "/api/chat/avatar/"), now)
		if err != nil {
			reject(w, 404)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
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
	case path == googleAvatarPath && r.Method == http.MethodGet:
		p.ownerAvatar(w, r)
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
		output(w, 200, contracts.ApiShellHealth{Status: "running", Hostname: p.hostname, Version: ReleaseVersion, UptimeSeconds: uint64(now.Sub(p.start).Seconds())})
	default:
		reject(w, 404)
	}
}
