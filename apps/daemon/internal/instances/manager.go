package instances

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/pelletier/go-toml/v2"
	"golang.org/x/sys/unix"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/mcproto"
)

var ErrState = errors.New("incompatible instance state")

type Crash struct {
	ExitCode *int     `json:"exit_code"`
	Signal   *string  `json:"signal"`
	At       string   `json:"crashed_at"`
	Lines    []string `json:"lines"`
}
type Snapshot struct {
	Status          string
	Metrics         Metrics
	LastCrash       *Crash
	AllocatedMB     int
	HeadroomWarning bool
}
type entry struct {
	footprintStart          uint64
	footprintGeneration     uint64
	deep                    contracts.AdapterMetrics
	heartbeat               time.Time
	statusProbe             proxyStatus
	javaVersion             *string
	details                 contracts.AdapterDetails
	detailsAt               time.Time
	busy, blockStart, dirty bool
	client                  *mcproto.Client
	stopRPC                 context.CancelFunc
	console                 Console
	plugins                 *pluginStartup
	config                  Config
	status                  string
	child                   Child
	crash                   *Crash
	metrics                 Metrics
	done                    chan struct{}
	stop                    chan struct{}
	restart                 bool
	intentional             bool
	desiredRunning          bool
	recoverOnBoot           bool
	recent                  []time.Time
}
type Manager struct {
	diskScan          sync.Mutex
	stagingBedrock    bool
	footprintRevision uint64
	mu                sync.Mutex
	db                *sql.DB
	layout            *Layout
	driver            RuntimeDriver
	items             map[string]*entry
	closed            bool
	recoveryStarted   bool
	termAfter         time.Duration
}

func New(db *sql.DB, layout *Layout, driver RuntimeDriver) (*Manager, error) {
	if err := prepareRecovery(db); err != nil {
		return nil, err
	}
	m := &Manager{db: db, layout: layout, driver: driver, items: map[string]*entry{}, termAfter: 30 * time.Second}
	rows, e := db.Query(`SELECT id,name,edition,software,version,directory,java_path,jar_file,min_ram_mb,max_ram_mb,extra_args,port,exposure,auto_restart,last_crash,directory_dev,directory_ino,mgmt_enabled,coalesce(mgmt_port,0),coalesce(mgmt_secret,''),mgmt_cert,coalesce((SELECT desired_running FROM instance_recovery WHERE instance_id=instances.id),0) FROM instances WHERE directory IS NOT NULL`)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	for rows.Next() {
		var c Config
		var args string
		var crash sql.NullString
		var desired bool
		if e := rows.Scan(&c.ID, &c.Name, &c.Edition, &c.Software, &c.Version, &c.Directory, &c.JavaPath, &c.JarFile, &c.MinRAMMB, &c.MaxRAMMB, &args, &c.Port, &c.Exposure, &c.AutoRestart, &crash, &c.Device, &c.Inode, &c.enabled, &c.managementPort, &c.secret, &c.cert, &desired); e != nil {
			return nil, e
		}
		if e := json.Unmarshal([]byte(args), &c.ExtraArgs); e != nil {
			return nil, e
		}
		en := &entry{config: c, status: "offline", desiredRunning: desired, recoverOnBoot: desired}
		if crash.Valid {
			if e := json.Unmarshal([]byte(crash.String), &en.crash); e != nil {
				return nil, e
			}
		}
		m.items[c.ID] = en
	}
	return m, rows.Err()
}
func configFile(c Config) string {
	if c.Software == "velocity" {
		return "velocity.toml"
	}
	return "server.properties"
}
func bind(c Config) string {
	host := "127.0.0.1"
	if c.Exposure == "public" {
		host = "0.0.0.0"
	}
	return fmt.Sprintf("%s:%d", host, c.Port)
}
func properties(c Config) string {
	if c.Edition == "bedrock" {
		return bedrockBindings(c) + "server-name=Bedrock Server\nallow-list=true\ngamemode=survival\ndifficulty=easy\nmax-players=10\nview-distance=10\ntick-distance=4\nallow-cheats=false\n"
	}
	if c.Software == "velocity" {
		return fmt.Sprintf("bind = %q\nonline-mode = true\nforwarding-secret-file = %q\n", bind(c), "forwarding.secret")
	}
	ip := ""
	if c.Exposure == "private" {
		ip = "127.0.0.1"
	}
	base := fmt.Sprintf("server-port=%d\nserver-ip=%s\n", c.Port, ip)
	if !c.enabled {
		return base
	}
	return base + fmt.Sprintf("management-server-enabled=true\nmanagement-server-host=127.0.0.1\nmanagement-server-port=%d\nmanagement-server-secret=%s\nmanagement-server-tls-enabled=true\nmanagement-server-tls-keystore=management.p12\n", c.managementPort, c.secret)
}
func verifyProperties(dir *os.File, c Config) error {
	f, e := openNoLinks(int(dir.Fd()), configFile(c), unix.O_RDONLY|unix.O_NONBLOCK)
	if e != nil {
		return e
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil || !st.Mode().IsRegular() || st.Sys().(*syscall.Stat_t).Nlink != 1 {
		return errors.New("invalid server properties")
	}
	// Java rewrites the file with defaults. Accept plain key=value syntax only for binding settings.
	b, e := io.ReadAll(io.LimitReader(f, 1<<20))
	if e != nil || len(b) >= 1<<20 {
		return errors.New("invalid properties size")
	}
	b = []byte(strings.ReplaceAll(string(b), "\r\n", "\n"))
	if strings.ContainsRune(string(b), '\r') {
		return errors.New("ambiguous properties")
	}
	if c.Software == "velocity" {
		var cfg map[string]interface{}
		if toml.Unmarshal(b, &cfg) != nil || cfg["bind"] != bind(c) || cfg["forwarding-secret-file"] != "forwarding.secret" {
			return errors.New("invalid proxy configuration")
		}
		return nil
	}
	expected := map[string]string{}
	bindings := properties(c)
	if c.Edition == "bedrock" {
		bindings = bedrockBindings(c)
	}
	for _, line := range strings.Split(strings.TrimSpace(bindings), "\n") {
		key, _, _ := strings.Cut(line, "=")
		expected[key] = line
	}
	if c.enabled {
		if err := checkStore(dir); err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "!") {
			continue
		}
		key, _, ok := strings.Cut(line, "=")
		if !ok || strings.TrimSpace(key) != key || strings.ContainsAny(key, "\\: \t") || strings.HasSuffix(line, "\\") {
			return errors.New("ambiguous properties")
		}
		if c.Edition == "bedrock" && strings.ToLower(key) != key {
			return errors.New("ambiguous Bedrock key")
		}
		if _, managed := expected[key]; !managed {
			if key == "management-server-enabled" && line != "management-server-enabled=false" || key == "management-server-tls-keystore-password" && line != "management-server-tls-keystore-password=" {
				return errors.New("unapproved management setting")
			}
			continue
		}
		if seen[key] || line != expected[key] {
			return errors.New("binding settings changed")
		}
		seen[key] = true
	}
	if len(seen) != len(expected) {
		return errors.New("missing binding settings")
	}
	return nil
}
func (m *Manager) Create(c Config) error {
	var stage string
	if c.Edition == "bedrock" {
		if err := c.validate(); err != nil {
			return err
		}
		if m.layout == nil {
			return ErrBedrock
		}
		m.mu.Lock()
		if m.closed || m.stagingBedrock || m.items[c.ID] != nil || m.portUsed(c) {
			m.mu.Unlock()
			return ErrState
		}
		m.stagingBedrock = true
		m.mu.Unlock()
		defer func() { m.mu.Lock(); m.stagingBedrock = false; m.mu.Unlock() }()
		var err error
		stage, err = m.stageBedrock(c)
		if err != nil {
			return err
		}
		defer os.RemoveAll(stage)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return ErrState
	}
	if e := c.validate(); e != nil {
		return e
	}
	if c.Directory != "" || c.Inode != 0 || c.Device != 0 {
		return errors.New("directory is assigned by daemon")
	}
	if d, ok := m.driver.(LocalProcessDriver); ok && c.Edition == "java" {
		f, e := d.executable(c)
		if e != nil {
			return e
		}
		f.Close()
	}
	if m.items[c.ID] != nil || m.portUsed(c) {
		return errors.New("duplicate instance or port")
	}
	tx, e := m.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	var assigned Config
	if stage != "" {
		info, err := os.Stat(stage)
		if err != nil {
			return err
		}
		st := info.Sys().(*syscall.Stat_t)
		root := int(m.layout.root.Fd())
		e = unix.Renameat2(root, filepath.Base(stage), root, c.ID, unix.RENAME_NOREPLACE)
		assigned = Config{Directory: filepath.Join(m.layout.path, c.ID), Device: uint64(st.Dev), Inode: st.Ino}
	} else {
		assigned, e = m.layout.create(c.ID)
	}
	if e != nil {
		return e
	}
	c.Directory, c.Device, c.Inode = assigned.Directory, assigned.Device, assigned.Inode
	dir, e := m.layout.directory(c)
	if e != nil {
		return e
	}
	defer dir.Close()
	saved := false
	defer func() {
		if !saved {
			if current, err := m.layout.directory(c); err == nil {
				current.Close()
				if c.Edition == "bedrock" {
					root := int(m.layout.root.Fd())
					unix.Renameat2(root, c.ID, root, filepath.Base(stage), unix.RENAME_NOREPLACE)
					return
				}
				unix.Unlinkat(int(dir.Fd()), configFile(c), 0)
				unix.Unlinkat(int(dir.Fd()), keyFile, 0)
				unix.Unlinkat(int(m.layout.root.Fd()), c.ID, unix.AT_REMOVEDIR)
			}
		}
	}()
	if e = m.provision(dir, &c); e != nil {
		return e
	}
	fd, e := unix.Openat(int(dir.Fd()), configFile(c), unix.O_CREAT|unix.O_EXCL|unix.O_WRONLY|unix.O_NOFOLLOW, 0600)
	if e != nil {
		return e
	}
	f := os.NewFile(uintptr(fd), "server.properties")
	_, e = io.WriteString(f, properties(c))
	if e == nil {
		e = f.Sync()
	}
	closeErr := f.Close()
	if e != nil {
		return e
	}
	if closeErr != nil {
		return closeErr
	}
	args, e := json.Marshal(c.ExtraArgs)
	if e != nil {
		return e
	}
	_, e = tx.Exec(`INSERT INTO instances(id,name,edition,software,version,directory,java_path,jar_file,min_ram_mb,max_ram_mb,extra_args,port,exposure,auto_restart,directory_dev,directory_ino) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, c.ID, c.Name, c.Edition, c.Software, c.Version, c.Directory, c.JavaPath, c.JarFile, c.MinRAMMB, c.MaxRAMMB, string(args), c.Port, c.Exposure, c.AutoRestart, c.Device, c.Inode)
	if e != nil {
		return e
	}
	if c.enabled {
		if _, e = tx.Exec("UPDATE instances SET mgmt_enabled=1,mgmt_port=?,mgmt_secret=?,mgmt_cert=? WHERE id=?", c.managementPort, c.secret, c.cert, c.ID); e != nil {
			return e
		}
	}
	if c.Edition == "bedrock" {
		if _, e = tx.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,?)", time.Now().UTC().Format(time.RFC3339Nano), c.ID, "instance.create", "Bedrock instance created", "success"); e != nil {
			return e
		}
	}
	if e = tx.Commit(); e != nil {
		return e
	}
	saved = true
	m.items[c.ID] = &entry{config: c, status: "offline"}
	m.footprintRevision++
	return nil
}
func (m *Manager) audit(id, action, summary, outcome string) error {
	_, e := m.db.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,?)", time.Now().UTC().Format(time.RFC3339Nano), id, action, summary, outcome)
	return e
}

// operationStage correlates only rows written for this invocation. The request row
// is durable before its effect, including if the process dies before the outcome.
func (m *Manager) operationStage(id, action, summary, outcome string, requestID int64) (int64, error) {
	tx, err := m.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	result, err := tx.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,?)", time.Now().UTC().Format(time.RFC3339Nano), id, action, summary, outcome)
	if err != nil {
		return 0, err
	}
	row, err := result.LastInsertId()
	if err != nil {
		return 0, err
	}
	if requestID == 0 {
		requestID = row
	}
	if _, err = tx.Exec("INSERT INTO audit_operation_stages(audit_id,request_id) VALUES(?,?)", row, requestID); err != nil {
		return 0, err
	}
	return requestID, tx.Commit()
}
func (m *Manager) Action(id, action string, confirm bool, countdown int) error {
	return m.ActionConfirmed(id, action, confirm, countdown, nil)
}

// ActionConfirmed checks optional typed confirmation inside the supervisor lock.
// Older clients still use the existing explicit confirmation flag.
func (m *Manager) ActionConfirmed(id, action string, confirm bool, countdown int, confirmName *string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return sql.ErrNoRows
	}
	switch action {
	case "start", "stop", "restart", "kill":
	default:
		return ErrState
	}
	operation, stageErr := m.operationStage(id, "instance."+action, "Owner requested power action", "requested", 0)
	if stageErr != nil {
		return stageErr
	}
	var err error
	switch {
	case m.closed || countdown < 0 || countdown > 300:
		err = ErrState
	case action == "start":
		if en.child != nil {
			err = ErrState
		} else {
			previous := en.desiredRunning
			if err = m.setDesiredRunning(en, true); err == nil {
				en.recent = nil
				err = m.launch(en)
				if err != nil {
					err = errors.Join(err, m.setDesiredRunning(en, previous))
				}
			}
		}
	case en.child == nil:
		// A deliberate stop may cancel pending startup recovery or a
		// previously desired process that crashed/failed to start.
		if action == "stop" && en.config.Edition == "java" && en.desiredRunning {
			err = m.setDesiredRunning(en, false)
			if err == nil {
				en.status = "offline"
			}
		} else {
			err = ErrState
		}
	case action == "kill":
		if !confirm || confirmName != nil && *confirmName != en.config.Name {
			err = errors.New("explicit kill confirmation required")
		} else {
			previous := en.desiredRunning
			if err = m.setDesiredRunning(en, false); err == nil {
				err = en.child.Signal(syscall.SIGKILL)
				if err != nil {
					err = errors.Join(err, m.setDesiredRunning(en, previous))
				}
			}
			if err == nil {
				en.stopManagement()
				en.intentional = true
				en.restart = false
				en.status = "stopping"
				m.cancelStop(en)
			}
		}
	case en.intentional:
		err = ErrState
	default:
		if err = m.setDesiredRunning(en, action == "restart"); err == nil {
			m.scheduleStop(en, action == "restart", countdown)
		}
	}
	outcome := "success"
	if err != nil {
		outcome = "failure"
	}
	_, stageErr = m.operationStage(id, "instance."+action, "Power request processed", outcome, operation)
	return errors.Join(err, stageErr)
}
func (m *Manager) Command(id, text string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return sql.ErrNoRows
	}
	operation, stageErr := m.operationStage(id, "instance.command", "Console submission (contents redacted)", "requested", 0)
	if stageErr != nil {
		return stageErr
	}
	var e error
	cmd := strings.TrimSpace(text)
	if m.closed || en.child == nil || en.status != "online" && en.status != "degraded" || len(cmd) == 0 || len(cmd) > 2048 || strings.IndexFunc(text, func(r rune) bool { return r < 32 || r == 127 }) >= 0 {
		e = ErrState
	} else if powerStopCommand(en.config, cmd) {
		e = errors.New("use the stop action")
	} else {
		e = en.child.Input(cmd)
	}
	outcome := "success"
	if e != nil {
		outcome = "failure"
	}
	_, stageErr = m.operationStage(id, "instance.command", "Console submission (contents redacted)", outcome, operation)
	return errors.Join(e, stageErr)
}
func (m *Manager) cancelStop(en *entry) {
	if en.stop != nil {
		close(en.stop)
		en.stop = nil
	}
}
func (m *Manager) scheduleStop(en *entry, restart bool, seconds int) {
	m.cancelStop(en)
	en.stopManagement()
	en.intentional = true
	en.restart = restart
	en.status = "stopping"
	if restart {
		en.status = "restarting"
	}
	child := en.child
	cancel := make(chan struct{})
	en.stop = cancel
	command := "stop"
	if en.config.Software == "velocity" {
		command = "end"
		seconds = 0
	}
	if seconds > 0 {
		if err := child.Input(fmt.Sprintf("say Server stopping in %d seconds", seconds)); err != nil {
			m.audit(en.config.ID, "instance.countdown", "Countdown could not be delivered", "failure")
		}
	}
	go func() {
		if !delay(cancel, time.Duration(seconds)*time.Second) {
			return
		}
		m.mu.Lock()
		if en.child != child || en.stop != cancel {
			m.mu.Unlock()
			return
		}
		e := child.Input(command)
		m.mu.Unlock()
		if e == nil && !delay(cancel, m.termAfter) {
			return
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if en.child == child && en.stop == cancel {
			err := child.Signal(syscall.SIGTERM)
			outcome := "success"
			if err != nil {
				outcome = "failure"
			}
			m.audit(en.config.ID, "instance.terminate", "Graceful stop escalated to SIGTERM", outcome)
		}
	}()
}
func delay(cancel <-chan struct{}, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-cancel:
		return false
	case <-timer.C:
		return true
	}
}

type tail struct {
	proxy        bool
	secret, pass string
	console      *Console
	plugins      *pluginStartup
	mu           sync.Mutex
	lines        []string
	ready        bool
}

func (t *tail) append(stream, line string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if stream == "stdout" && strings.Contains(line, "Done (") && (t.proxy || strings.Contains(line, "For help, type")) {
		t.ready = true
	}
	if strings.Contains(line, "mcp6_") {
		line = "[sensitive line redacted]"
	}
	if t.secret != "" && (strings.Contains(line, t.secret) || strings.Contains(line, t.pass)) {
		line = "[sensitive line redacted]"
	}
	lo := strings.ToLower(line)
	for _, key := range []string{"password", "token", "secret", "authorization", "credential"} {
		if strings.Contains(lo, key) {
			line = "[sensitive line redacted]"
			break
		}
	}
	if t.console != nil {
		t.console.append(stream, line)
		if t.plugins != nil {
			t.plugins.observe(stream, line, time.Now())
		}
	}
	if len(t.lines) == 50 {
		copy(t.lines, t.lines[1:])
		t.lines = t.lines[:49]
	}
	t.lines = append(t.lines, stream+" "+line)
}

type lineWriter struct {
	tail     *tail
	stream   string
	buf      []byte
	overflow bool
}

func (w *lineWriter) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) > 0 {
		i := bytes.IndexByte(p, '\n')
		chunk := p
		if i >= 0 {
			chunk = p[:i]
		}
		space := 4096 - len(w.buf)
		if len(chunk) > space {
			chunk = chunk[:space]
			w.overflow = true
		}
		w.buf = append(w.buf, chunk...)
		if i < 0 {
			break
		}
		w.flush()
		p = p[i+1:]
	}
	return n, nil
}
func (w *lineWriter) flush() {
	line := strings.TrimSuffix(string(w.buf), "\r")
	if w.overflow {
		line += " [truncated]"
	}
	w.tail.append(w.stream, line)
	w.buf = w.buf[:0]
	w.overflow = false
}
func (m *Manager) launch(en *entry) error {
	if en.blockStart {
		return ErrState
	}
	c := en.config
	dir, e := m.layout.directory(c)
	if e != nil {
		return e
	}
	defer dir.Close()
	if e = verifyProperties(dir, c); e != nil {
		return e
	}
	if e = m.repair(en, dir); e != nil {
		return e
	}
	c = en.config
	ctx, cancel := context.WithCancel(context.Background())
	pluginEvidence := newPluginStartup(c.Software, time.Now())
	logs := &tail{plugins: pluginEvidence, proxy: c.Software == "velocity", console: &en.console, secret: c.secret, pass: password(c.secret)}
	out, er := &lineWriter{tail: logs, stream: "stdout"}, &lineWriter{tail: logs, stream: "stderr"}
	en.footprintGeneration++
	m.footprintRevision++
	child, e := m.driver.Launch(ctx, c, dir, out, er)
	if e != nil {
		cancel()
		return e
	}
	en.dirty = false
	en.status = "starting"
	en.child = child
	en.plugins = pluginEvidence
	// Pin the kernel identity at launch, independently of the existing
	// per-process metrics. Failure leaves only the footprint unavailable.
	en.footprintStart = 0
	if c, err := readProcessCPU(child.PID()); err == nil {
		en.footprintStart = c.start
	}
	en.intentional = false
	en.restart = false
	en.metrics = Metrics{PID: child.PID()}
	en.statusProbe = proxyStatus{}
	en.javaVersion = nil
	en.detailsAt = time.Time{}
	en.details = contracts.AdapterDetails{}
	en.done = make(chan struct{})
	go m.observe(en, child, logs)
	go func() {
		e := child.Wait()
		cancel()
		if len(out.buf) > 0 {
			out.flush()
		}
		if len(er.buf) > 0 {
			er.flush()
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		m.cancelStop(en)
		en.stopManagement()
		en.child = nil
		en.plugins = nil
		en.footprintStart = 0
		en.metrics = Metrics{}
		en.heartbeat = time.Time{}
		en.statusProbe = proxyStatus{}
		en.javaVersion = nil
		en.detailsAt = time.Time{}
		en.details = contracts.AdapterDetails{}
		close(en.done)
		restart := en.restart && !m.closed
		en.status = "offline"
		if !en.intentional {
			en.status = "crashed"
			record := &Crash{At: time.Now().UTC().Format(time.RFC3339Nano)}
			logs.mu.Lock()
			record.Lines = append([]string{}, logs.lines...)
			logs.mu.Unlock()
			var ex *exec.ExitError
			if errors.As(e, &ex) {
				ws := ex.Sys().(syscall.WaitStatus)
				if ws.Signaled() {
					sig := ws.Signal().String()
					record.Signal = &sig
				} else {
					n := ws.ExitStatus()
					record.ExitCode = &n
				}
			} else if e == nil {
				n := 0
				record.ExitCode = &n
			}
			en.crash = record
			b, _ := json.Marshal(record)
			if _, err := m.db.Exec("UPDATE instances SET last_crash=? WHERE id=?", string(b), c.ID); err != nil {
				m.audit(c.ID, "instance.crash", "Crash persistence failed", "failure")
			}
			if c.AutoRestart && !m.closed {
				now := time.Now()
				for len(en.recent) > 0 && now.Sub(en.recent[0]) > 10*time.Minute {
					en.recent = en.recent[1:]
				}
				if len(en.recent) < 3 {
					en.recent = append(en.recent, now)
					restart = true
				}
			}
		}
		if restart {
			en.status = "restarting"
			if err := m.audit(c.ID, "instance.start", "Supervisor restart", "requested"); err != nil {
				en.status = "degraded"
			} else if err = m.launch(en); err != nil {
				en.status = "degraded"
				m.audit(c.ID, "instance.start", "Restart launch failed", "failure")
			}
		}
	}()
	return nil
}
func (m *Manager) observe(en *entry, child Child, logs *tail) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	start := time.Now()
	var meter meter
	hz, _ := clockTicks()
	var lastStatusProbe time.Time
	var checkedJava bool
	for now := range ticker.C {
		m.mu.Lock()
		if en.child != child {
			m.mu.Unlock()
			return
		}
		port := en.config.Port
		isProxy := en.config.Software == "velocity"
		bds := en.config.Edition == "bedrock"
		previous := en.statusProbe
		wasReady := en.status == "online" || en.status == "degraded"
		java := en.config.JavaPath
		m.mu.Unlock()
		metrics, e := meter.sample(child.PID(), now, hz)
		logs.mu.Lock()
		ready := logs.ready
		logs.mu.Unlock()
		reachable := false
		if ready && !bds {
			conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 200*time.Millisecond)
			if err == nil {
				reachable = true
				conn.Close()
			}
		}
		var probed *proxyStatus
		if bds {
			if now.Sub(lastStatusProbe) >= 2*time.Second {
				lastStatusProbe = now
				previous = bedrockPing(port)
				probed = &previous
			}
			reachable = previous.online != nil && time.Since(previous.at) < statusTTL
			ready = reachable || wasReady
		}
		if reachable && isProxy && now.Sub(lastStatusProbe) >= statusInterval {
			lastStatusProbe = now
			if status, err := probeProxy(port); err == nil {
				probed = &status
			}
		}
		var javaVersion *string
		checkJava := !bds && !checkedJava
		if checkJava {
			checkedJava = true
			javaVersion = systemJavaVersion(java)
		}
		m.mu.Lock()
		if en.child != child {
			m.mu.Unlock()
			return
		}
		en.metrics = metrics
		if probed != nil {
			en.statusProbe = *probed
		}
		if checkJava {
			en.javaVersion = javaVersion
		}
		if !en.intentional {
			switch {
			case e != nil:
				en.status = "degraded"
			case ready && reachable:
				en.status = "online"
			case ready || now.Sub(start) > 90*time.Second:
				en.status = "degraded"
			}
		}
		if en.status == "online" && en.config.enabled && en.client == nil {
			cfg := en.config
			ctx, cancel := context.WithCancel(context.Background())
			en.stopRPC = cancel
			en.client = mcproto.New()
			go en.client.Run(ctx, cfg.managementPort, cfg.secret, cfg.cert)
		} else if en.status != "online" {
			en.stopManagement()
		}
		m.mu.Unlock()
	}
}
func (en *entry) stopManagement() {
	if en.stopRPC != nil {
		en.stopRPC()
		en.stopRPC = nil
		en.client = nil
	}
}
func (en *entry) management() mcproto.Snapshot {
	if en.client == nil {
		return mcproto.Empty()
	}
	return en.client.Snapshot()
}
func (m *Manager) Snapshot(id string) (Snapshot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	en := m.items[id]
	if en == nil {
		return Snapshot{}, sql.ErrNoRows
	}
	v := Snapshot{Status: en.status, Metrics: en.metrics}
	if en.crash != nil {
		cr := *en.crash
		cr.Lines = append([]string{}, cr.Lines...)
		v.LastCrash = &cr
	}
	for _, other := range m.items {
		if other.child != nil {
			v.AllocatedMB += other.config.MaxRAMMB
		}
	}
	v.HeadroomWarning = v.AllocatedMB > 21*1024
	return v, nil
}
func (m *Manager) Shutdown(ctx context.Context) error {
	m.mu.Lock()
	m.closed = true
	var waits []chan struct{}
	for _, en := range m.items {
		if en.child != nil {
			m.scheduleStop(en, false, 0)
			waits = append(waits, en.done)
		}
	}
	m.mu.Unlock()
	for _, done := range waits {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-done:
		}
	}
	return nil
}
