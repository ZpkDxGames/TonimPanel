# ROADMAP.md — Vertical Execution Slices

Execute slices strictly in order on scoped feature branches (`slice-1-foundation`, `slice-2-vps-telemetry`, etc.). A slice is complete ONLY when every acceptance criterion, every verification gate in `AGENTS.md`, and the applicable `SKILL.md` pre-flight checklist pass cleanly. Slices 1–6 were verified against `SKILL.md` v1; Slice 7 onward uses v2.0.

| Slice | Theme | Release | Status |
|---|---|---|---|
| 1 | Foundation, auth, embedded shell | `v0.1.0` | `[x] Completed` |
| 2 | Live VPS telemetry | `v0.1.0` | `[x] Completed` |
| 3 | Instance supervisor and console | `v0.1.0` | `[x] Completed` |
| 4 | Management Protocol and players | `v0.1.0` | `[x] Completed` |
| 5 | Files, worlds, backups, plugins | `v0.1.0` | `[x] Completed` |
| 6 | Velocity, measurements, deployment | `v0.1.0` | `[x] Completed` |
| 7 | Hardening, sessions, UI overhaul | `v0.2.0` | `[ ] In review` |
| 8 | Unattended automation | `v0.3.0` | `[ ] Planned` |
| 9 | Alerting, log archive, config editor | `v0.4.0` | `[ ] Planned` |
| 10 | TonimBridge companion plugins | `v1.0.0` | `[ ] Planned` |

---

# Phase 1 — `v0.1.0` (Complete)

## Slice 1 — Foundation, Single-Owner Auth & Embedded Shell
**Status:** `[x] Completed`

### Scope
- Initialize monorepo layout (`apps/daemon`, `apps/web`, `contracts/fixtures`, `deploy`).
- Configure Go binary embedding the Vite output in `apps/daemon/internal/webui/dist` via `//go:embed` with SPA fallback routing and `/api/*` + `/ws/*` handlers bound strictly to `127.0.0.1`.
- Implement SQLite (`WAL` mode) bootstrap and schema migrations (`sessions`, `audit_logs`, `telemetry_rollups`, `instances`, `instance_events`).
- Implement single-owner CLI bootstrap (`mcpanel init-owner`) generating Argon2id password hash + TOTP secret stored outside Git.
- Implement `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` with `HttpOnly` secure session cookies and login rate-limiting.
- Implement golden fixture parity tests in both Go (`go test`) and TypeScript (`vitest` + Zod) covering all initial fixtures in `contracts/fixtures/`.
- Implement the full `SKILL.md` CSS token system (both `[data-theme="dark"]` and `[data-theme="light"]`), self-hosted Geist Sans/Mono fonts, shared health threshold config module, and the authenticated application shell (collapsible grouped sidebar, sticky 56px glass top bar, `Ctrl/⌘+K` command palette foundation, bottom host pill showing hostname and live daemon status from the authenticated health endpoint, and login + TOTP screen). The overview shows host telemetry as “Not collected” until the Slice 2 collector supplies measurements.

### Verification Gate
- `go test -race ./...` (includes unauthorized route rejection + fixture validation).
- From `apps/daemon`, run `go vet ./...` and cross-build the embedded binary with `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" ./cmd/mcpanel`.
- `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
- Full embedded binary compiles and serves the authenticated SPA cleanly.
- `SKILL.md` Section 9 checklist verified at 1440/1024/768/375px in dark and light modes.

---

## Slice 2 — Live VPS Telemetry (Hot Path + Historical Rollups)
**Status:** `[x] Completed`

### Scope
- Implement Linux `/proc` telemetry collector in Go: CPU total + per-core, load averages, RAM based on `MemAvailable` (plus `used_bytes`, `total_bytes`, swap used/total, and active swap-in/out rates from `/proc/vmstat`), disk capacity + read/write throughput, and network RX/TX bytes/sec.
- Implement 1-second hot-path sampler feeding a 15-minute in-memory ring buffer and an authenticated WebSocket pub/sub hub (Same-Origin cookie + `Origin` validation).
- Implement cold-path downsampler persisting `1m`, `15m`, and `1h` rollups preserving `avg`, `min`, and `max` into SQLite with automated retention pruning.
- Add REST endpoint `/api/vps/telemetry/history?range=15m|1h|6h|24h|7d` returning explicit `null` gap buckets and restart/crash event markers (validated against `api_telemetry_history.json`).
- Build the centralized frontend WebSocket manager (single shared connection, exponential backoff + jitter reconnect banner, 3-interval stale detector, hidden-tab pause) and the **VPS Overview** view using lightweight SVG sparklines/donuts and Recharts historical charts with "View as table" accessibility toggles.

### Verification Gate
- Verify direct native Chromium frames over same-origin HTTPS/WSS, zero healthy-stream polling, fallback on an induced outage and switchback.
- Zero race conditions or goroutine leaks under WebSocket churn (`go test -race`).
- Live metrics use `.numeric` (`tabular-nums`), binary `GiB` / decimal `GB` conventions, and threshold hysteresis (15s / 5%).

---

## Slice 3 — Java Edition Only: Instance Supervisor, Crash Diagnostics & Live Console
**Status:** `[x] Completed`

### Scope
- Implement `RuntimeDriver` interface in Go with `LocalProcessDriver` as the default (direct `os/exec` argument arrays, real `stdin`/`stdout`/`stderr` pipes, graceful `stop` + optional player countdown broadcast + SIGTERM fallback + guarded `SIGKILL`).
- Track full server state machine (`offline`, `starting`, `online`, `degraded`, `stopping`, `restarting`, `crashed`), per-instance PID, uptime, CPU%, RSS RAM from `/proc/<pid>`, last crash record (`exit_code`, `signal`, `crashed_at`, last 50 log lines), and append-only `audit_logs`.
- Stream batched console frames (`ws_console_batch.json`) over the shared WebSocket multiplexed by `instance_id`, with server-side ring buffer replay on attach.
- Build **Instance Library** (card grid + dense table toggle, search/filter/sort) and **Instance Dashboard + Full Console** views per `SKILL.md`: control header with state wash, inline confirm / online-player dialog / hold-1.5s Kill (with keyboard + typed fallback), one-click IP copy bar with `aria-live` feedback, crash diagnostic panel, and a 10,000-line virtualized console (`@tanstack/react-virtual`) with level filtering, stack-trace grouping, `×N` repeat collapse, ANSI/`§` safe rendering, and sticky command input with history.
- Render TPS/MSPT KPI slots cleanly using `SKILL.md`'s designed "Not collected" (`—`) state whenever `capabilities.deep_metrics_adapter` is `false`.

### Verification Gate
- Unit tests verify zero `sh -c` usage, forced confirmation on `kill`, crash diagnostic capture, audit log writes, and non-blocking console bursts.
- Console stays responsive with 10,000 lines and high-frequency bursts.

---

## Slice 4 — Native Minecraft Management Protocol & Player Ops
**Status:** `[x] Completed`

### Scope
- Implement Go client for Minecraft's native Server Management Protocol (JSON-RPC 2.0 over localhost WebSocket) with clean degradation when disabled or on older MC versions.
- Sync real-time online players, player count trends, allowlist, operators, bans, and gamerules.
- Expose typed REST endpoints and WebSocket events for player management actions (kick, ban, op/deop, allowlist add/remove) with confirmation friction and audit logging.
- Build the **Players** virtualized table view and live player-count sparkline inside the Instance Dashboard.

### Verification Gate
- Mock JSON-RPC server tests in Go verify reconnects, timeouts, and graceful offline degradation.
- All operator mutations create audit log records and surface typed error feedback on failure.

---

## Slice 5 — Sandboxed File, World, Backup & Mod/Plugin Management
**Status:** `[x] Completed`

### Scope
- Build hardened `PathJail` utility in Go using pinned directory handles and `openat2` to confine all file reads, edits, uploads, deletions, and archives strictly inside each instance's root directory.
- Implement endpoints for: directory listing, safe text editing, structured `server.properties` editing (with diff preview), mod/plugin upload and `.disabled` toggle ("restart required" indicator), and tar/zst world backup snapshots + verification + restore.
- Enforce server-side `"confirm_name"` validation for backup/instance deletion and world restore.
- Build **Worlds & Backups**, **Mods/Plugins** (list + detail drawer), and **Settings** (grouped form, sticky unsaved-changes bar with diff summary, raw mono view) strictly per `SKILL.md`.

### Verification Gate
- Mandatory security unit test suite proving `../`, encoded traversal, null bytes, and symlink escapes outside the instance root are rejected with HTTP `403`.
- Verify protected browser downloads, typed confirmation, checksum and bounded extraction before atomic offline world exchange. Run frozen web checks, Go race, vet, benchmarks, Linux static amd64 and ARM64 builds and HTTPS Chromium regressions.

---

## Slice 6 — Velocity, optional measurements, operator navigation and deployment
**Status:** `[x] Completed (deployed)`

### Scope
- Velocity profile, protected forwarding configuration, public offline-mode warnings and Paper dimension snapshots.
- Optional authenticated push contract and private listener for TPS, mean and p95 MSPT, loaded chunks and entities. Operators supply the sender.
- Build the **Activity (Audit Log)** and **Preferences** pages, plus complete `Ctrl/⌘+K` command palette actions with matching destructive safeguards.
- Ubuntu 24.04 ARM64 templates, offline build instructions and a staged installer.
- Verify protected interfaces, reconnect behavior, keyboard and responsive layouts. Track remaining host and accessibility limitations in the final review.

### Verification Gate
- Clean build from scratch, all Go + TS + fixture + security test suites green, full `SKILL.md` pre-flight checklist passed.

---

# Phase 2 — `v0.2.0` → `v1.0.0`

## Gates common to every Phase 2 slice
- `go test -race ./...`, `go vet ./...` and `CGO_ENABLED=0` builds for Linux arm64 and amd64.
- `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, with the lockfile frozen.
- New API and WebSocket shapes have golden fixtures in `contracts/fixtures/`.
- Every new route rejects unauthenticated requests. Every state-changing route enforces same-origin protection and writes an audit record.
- `SKILL.md` v2.0 pre-flight checklist at 1440/1024/768/375px in dark and light.
- Upgrade from the previous release succeeds on a copy of real state, with a tested rollback.
- Deployed and smoke-tested on the reference ARM64 VPS before the slice is marked complete.

---

## Slice 7 — Production Hardening, 30-Day Sliding Sessions & UI Overhaul
**Status:** `[ ] In review` · **Branch:** `slice-7-hardening-ui` · **Release:** `v0.2.0`

### Scope

**Management certificate fix**
- In `apps/daemon/internal/instances/provision.go`, set `Subject: pkix.Name{CommonName: "tonimpanel-" + c.ID}` on the self-signed certificate inside `management.p12`. For a self-signed certificate this also populates the issuer.
- Detect existing `management.p12` files with an empty issuer and regenerate them while the instance is stopped, updating dependent trust and password settings together. Valid certificates are left untouched.

**Sessions**
- 30-day idle and 90-day absolute lifetime, with the cookie expiry matching server state.
- Refresh on real user interaction only, throttled to at most one write per 5 minutes per session. Passive polls, telemetry and heartbeats never extend a session.
- TOTP stays mandatory on every fresh login.
- Sessions created before the upgrade keep their original limits.
- Session list with revoke-one and revoke-all.

**UI and mobile**
- Redesign every route to `SKILL.md` v2.0, preserving existing behavior and safeguards.
- Mobile remote operations: reachable primary actions, quick drawer foundation, safe-area support, no hover-only controls.
- PWA manifest, icons and a minimal service worker. It caches the static app shell only, never `/api/*`, `/ws/*` or authenticated data. Offline, the app states that it is offline and shows no stale status as live.

**Release pipeline**
- GitHub Actions tests and builds the ARM64 binary, then publishes it with its `.sha256` to a GitHub Release on version tags.
- Update script: download, verify checksum, back up the database and current binary, stop the fleet gracefully, swap atomically, start, health-check, and roll back on failure.

### Verification Gate
- A Go test parses the generated certificate and asserts non-empty subject and issuer. An integration test loads the `.p12` with Java 25 `keytool`.
- All four instances reconnect over the Management Protocol after certificate repair.
- Fake-clock tests cover idle expiry, absolute expiry, throttling, passive traffic, revocation and pre-upgrade sessions.
- The PWA installs on a physical phone; cache inspection shows no authenticated responses.
- A tagged release installs on the VPS with no compiler present; a corrupted artifact is rejected; rollback is exercised.

---

## Slice 8 — Unattended Automation: Scheduler, Retention Backups & Maintenance Mode
**Status:** `[ ] Planned` · **Branch:** `slice-8-automation` · **Release:** `v0.3.0`

### Scope

**Scheduler**
- Go-native cron and interval scheduler persisted in `schedules` and `schedule_runs`, for per-instance and network-wide jobs.
- Each schedule stores an IANA time zone and shows its next run.
- One lifecycle or backup operation per instance at a time, shared with manual actions.
- Missed runs are recorded and skipped by default. Backups may opt into one catch-up run.
- Runs interrupted by a daemon restart are marked failed, never silently resumed.

**Backups and retention**
- Online backups quiesce saves (`save-off`, `save-all flush`, wait for completion) and always attempt `save-on`, including after failure or cancellation. A leftover `save-off` is repaired or flagged on restart.
- Verify each archive before pruning. Keep the last N per schedule.
- Disk-space safety floor: check estimated size before starting and fail rather than cross the floor.
- Never prune the newest verified backup or any manual backup.

**Restarts and commands**
- Graceful restarts with `5m`, `1m` and `10s` in-game announcements, cancelable until shutdown begins.
- Scheduled console commands, validated as a single line.

**Network Operations & Maintenance Mode**
- Start: backends first, Velocity last. Stop: Velocity first, backends last, with player warnings sent *before* Velocity stops.
- Each step waits for a confirmed state with a timeout. No automatic force-kill.
- If a backend fails to start, Velocity starts only when the fallback backend (`lobby` by default) is online, and the result is reported as partial.
- Maintenance toggle: warns players, enables and enforces the whitelist on Paper backends, and records an audit trail. Prior settings are saved and restored on exit. The state survives daemon restarts.
- Lockdown is enforced at the backends in this slice. Rejecting joins at the proxy arrives with TonimBridge in Slice 10.

**Command macros**
- Saved snippets (whitelist player, save-all, spark profiler, broadcast) run in one tap from the console or quick drawer.
- Typed placeholders such as `{player}` are validated; newlines and control characters are rejected. Destructive macros require confirmation.

### Verification Gate
- Fake-clock tests cover cron, intervals, time zone transitions, missed runs, overlap and restart recovery.
- Fault injection (full disk, archive failure, cancellation, process crash mid-backup) leaves saving enabled and older backups intact.
- A scheduled backup from the live fleet is restored to a scratch instance and boots.
- Fleet ordering and partial-failure behavior are tested with fake drivers, then rehearsed on the VPS.
- Entering and leaving Maintenance Mode restores the exact prior whitelist settings.
- A 72-hour unattended run completes all scheduled jobs.

> Until Slice 9, a failed job is visible only in the panel.

---

## Slice 9 — Incident Alerting, Rotated Log Archive & Safe Config Editor
**Status:** `[ ] Planned` · **Branch:** `slice-9-alerts-logs-config` · **Release:** `v0.4.0`

### Scope

**Outbound alerting**
- Destinations: Discord Webhook, Telegram Bot API and generic JSON webhook signed with HMAC-SHA256 over timestamp and body.
- Rules, each with a toggle and cooldown: crash, OOM or unexpected exit; host CPU, RAM or disk threshold breach (with sustain window and hysteresis); scheduled backup failure; failed owner logins (aggregated).
- Recovery notices, bounded retry with backoff, persistent delivery history and a test-send action.
- SSRF protection: HTTPS only; block private, loopback, link-local (including the cloud metadata address), carrier-grade NAT, unspecified and multicast ranges, including IPv4-mapped IPv6. Check the resolved address at dial time. No redirects and no environment proxy.
- Webhook URLs and bot tokens are write-only and redacted everywhere. Discord mentions are disabled.
- Optional dead-man's switch: a periodic HTTPS heartbeat to an external monitor, which raises the alarm if the host or daemon stops reporting.

**Rotated log archive**
- Read-only browsing and search of `logs/*.log.gz`, plus `crash-reports/` and `hs_err_pid*.log`, inside the `openat2` jail.
- Streaming decompression with limits on output size, results and time; cancelable.
- Filter by date and level, with stack traces grouped. Dates come from filenames where lines carry only a time.

**Safe Config Editor**
- Structured editing for `velocity.toml`, `paper-global.yml`, `paper-world-defaults.yml` and plugin YAML, TOML and JSON.
- Syntax validation, inline diff preview, "restart required" badge and raw view.
- Edits preserve comments, ordering and unknown keys.
- Before saving: reject if the file changed since it was opened, write a `.bak` snapshot, then replace atomically. Restore from snapshot with bounded retention.
- Daemon-locked keys cannot be changed. `.secret` files are not readable. Secret values inside otherwise editable files (for example the Velocity forwarding secret in `paper-global.yml`) are masked in views and diffs and preserved on save.

### Verification Gate
- SSRF tests cover each blocked range, DNS rebinding and redirects.
- Tests confirm cooldowns, retry limits and that no token appears in logs, audit records or API responses.
- A killed backend on the VPS delivers a Discord and a Telegram alert within 60 seconds.
- Archive tests cover traversal, symlink escape, corrupt gzip and decompression bombs.
- Config round-trip fixtures show only intended lines changing. Invalid syntax, locked keys and stale saves are rejected without modifying the file.
- Read an overnight crash and fix a config from a phone, without SSH.

---

## Slice 10 — TonimBridge: Deep Telemetry, Live Chat & Proxy Roster
**Status:** `[ ] Planned` · **Branch:** `slice-10-tonimbridge` · **Release:** `v1.0.0`

### Scope

**Plugins and transport**
- Java 25 plugins: `apps/bridge/paper` (Paper 26.3) and `apps/bridge/velocity` (Velocity 4.4.0), with minimal dependencies.
- Authenticate to `127.0.0.1:8081` with the Slice 6 adapter secret contract, one secret per instance.
- Version the contract. Slice 6 push senders keep working. Add a plugin-initiated, bidirectional channel on the same private listener for staff replies and maintenance state.
- Bounded queues, reconnect with backoff, and no blocking work on the tick thread or proxy event loop. A stopped daemon must not affect gameplay.

**Telemetry and roster**
- TPS, mean and p95 MSPT, loaded chunks and entity counts on every Paper dashboard, with history.
- Network-wide Velocity roster and server distribution, replacing `— players`.
- Stale or missing data returns to "Not collected", never to zero.

**Live Remote Chat & Player Inspector (optional, off by default)**
- Read in-game chat per server and reply under a clearly marked staff identity.
- Replies are sent as plain text messages and can never execute commands. They are rate-limited and audited.
- Inspect a player's server, world, dimension and ping. IP addresses are not collected.
- Chat stays in a bounded in-memory buffer and is not persisted by default.

**Proxy maintenance gate**
- The Velocity plugin rejects non-allowlisted joins while Maintenance Mode is on, and keeps the last known state if the daemon is unreachable.

**Delivery**
- CI publishes both JARs with `.sha256` files. The panel shows the installed bridge version and flags incompatibility.

### Verification Gate
- Go, TypeScript and Java tests verify the same fixtures.
- Tests reject bad or cross-instance secrets, oversized frames and non-loopback access.
- Sampling adds under 0.1 ms mean MSPT under a representative load.
- Killing and restarting the daemon leaves players and ticks unaffected, and the bridge reconnects.
- On the live fleet, the roster matches Velocity through joins, server switches and disconnects.

---

## `v1.0.0` Release Gate
- Slices 1–10 complete with all gates green.
- Fresh install and upgrade from `v0.1.0` both succeed on ARM64.
- 7-day unattended soak: scheduled backups and restarts succeed, induced failures alert, and daemon memory shows no sustained growth.
- A backup restore drill and a binary rollback drill pass.
- Idle daemon RSS is measured and recorded against the 20–30 MB target.
- Operator documentation covers install, update, rollback, restore and lost-TOTP recovery.

---

## Deferred — Bedrock Edition runtime

Slice 3 supervises Java Edition instances only. The instance schema retains both edition values. The official Bedrock Dedicated Server has no native Linux ARM64 build for Oracle Ampere. Assess emulation feasibility and design the Bedrock runtime separately under ADR-010. Expose Bedrock controls only when a working runtime supports them.
