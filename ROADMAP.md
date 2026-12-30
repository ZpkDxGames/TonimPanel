# ROADMAP.md — Vertical Execution Slices

Execute slices strictly in order on scoped feature branches (`slice-1-foundation`, `slice-2-vps-telemetry`, etc.). A slice is complete ONLY when every acceptance criterion, every verification gate in `AGENTS.md`, and the `SKILL.md` Section 9 Pre-Flight Checklist pass cleanly.

---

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
**Status:** `[x] Completed` (superseded in production by v6/v7 releases)

### Scope
- Velocity profile, protected forwarding configuration, public offline-mode warnings and Paper dimension snapshots.
- Optional authenticated push contract and private listener for TPS, mean and p95 MSPT, loaded chunks and entities. Operators supply the sender.
- Build the **Activity (Audit Log)** and **Preferences** pages, plus complete `Ctrl/⌘+K` command palette actions with matching destructive safeguards.
- Ubuntu 24.04 ARM64 templates, offline build instructions and a staged installer.
- Verify protected interfaces, reconnect behavior, keyboard and responsive layouts. Track remaining host and accessibility limitations in the final review.

### Verification Gate
- Clean build from scratch, all Go + TS + fixture + security test suites green, full `SKILL.md` pre-flight checklist passed.

## Bedrock instances — staging candidate after v6.0.0

The unified create flow, local supervisor, UDP discovery, console, settings, files and offline world vault passed disposable process checks. See ADR-019 and [Bedrock staging](docs/v6/BEDROCK_INSTANCES.md). Pending release gates include a real licensed build on the target ARM64 host, actual game joins, two simultaneous worlds, resource checks and restore validation before production activation.

## Unified Bedrock staging revision 2

Local checks cover runtime ownership and installation rejection, Java fallback and offline recovery inspection. The production hold remains in place. Positive browser runs with system-managed fixtures, an approved private ARM64 lab, actual BDS and Box64, client joins, world restore validation and performance measurements are pending.


## v7 — Activity Task View

**Status:** `[x] Deployed`. Read-only bounded host process/service/instance observation, in-memory history, notifications event history, owner-only contracts. The separate Drive + desktop overlay integration was merged and deployed; real owner consent and upload acceptance remain separate.

## V8.1 — Data trust and safety

**Status:** `[x] Candidate verified`. Scope-aware managed inventory and independent pilot, host CPU normalization with aligned reconciliation, separate memory accounting, one-decimal MSPT and reporting Paper TPS, explicitly unavailable/stale samples, player-aware confirmation and hold-to-kill alternative. Contract payloads unchanged unless an identified data gap requires a fixture change.

## V8.2 — Desktop density

**Status:** `[x] V8.2 candidate verified`. Preserve navigation choices; expand shared desktop width up to 1600px, refine existing density preference and inspector layout. All five configured instances visible at 1920×959 in compact/default layout.

## V8.3 — Mobile layout

**Status:** `[x] V8.3 candidate verified`. Task rows become mobile cards and preserve sorting, search and detail. Dock and chat composer respect safe-area and keyboard; no page-level overflow or touch tooltip artifacts.

## V8.4 — Charts, Chat and polish

**Status:** `[x] V8.4 candidate verified`. Full-scale default and optional labelled zoom, truthful gaps and extrema, accessible table summaries, Chat date separators and deduplicated reporting-aware roster, notification date grouping, and incoming-only route transitions. Preserve delivery safeguards and audit data.

All V8 slices use scoped branches and require AGENTS verification gates, SKILL §9 and explicit review before merging.

## V8.5 — Consolidated release candidate

**Status:** `[x] Deployed` (superseded by the next release only after controlled activation). Preserve all four verified slices and the deployed V7 functionality. Version the authenticated shell health response, consolidate documentation and verify the exact static ARM64 artifact. No additional privileges, service/instance configuration, schema changes or runtime upgrades. Native target-host smoke, owner review/approval, occupancy check, protected rollback and controlled activation are separate release gates. See [V8.5 release checklist](docs/V8_5_RELEASE.md).

## V9 — Adaptive operations workspace

**Status:** [V9 design and release plan](docs/V9_DESIGN_AND_PLAYER_ROADMAP.md).
V9.1 approved for isolated development, no production changes.

- V9.1: design foundation, color scheme, resource alignment and stable loading/route geometry.
- V9.2: unified read-only Players directory and inspector.
- V9.3: optional Towny LuckPerms and centrally authoritative network access actions (separate architecture and security review).
- V9.4: conversation-first Chat and native-feeling read-only Activity.
- V9.5: consolidate and verify the full release; merge and deployment require separate approval.

Each slice must maintain the full verification gates in AGENTS.md and SKILL.md.

### V9.2 — Players workspace candidate
Stack on the verified V9.1 branch. Add a searchable Java directory with
coverage and stale-aware presence, avatar fallback, adaptive read-only
inspector, context menu and bounded shared native roster reads. Preserve
instance-specific player routes and V9.1 theme/geometry. Verify exact UUID
deduplication, nickname conflicts, switching-server ambiguity, optional
fresh Paper detail, offline/partial/failed rosters, mobile and long lists,
shared cache and session expiry. No LuckPerms or central whitelist writes.

### V9.3 — Optional player access candidate

Owner approved the scoped ADR-024 exception to the existing protocol boundary.
Add optional Velocity nickname access and Towny LuckPerms rank management to the
Players workspace. Keep role changes separate from nickname admission, protect
owner/operators, validate exact existing identity, require confirmation and
revision, audit and verify. Direct/inherited nodes with contexts and expiry are
read-only in this slice. Deployment and activation require a separate reviewed
runbook and exact target-host checks; both integrations default disabled.

### V9.4 — Chat and Activity workbench candidate

Owner approved the conversation-first Chat and Activity Monitor-inspired
resource surface. Preserve existing contracts and operations while grouping
messages, giving destination context and protecting drafts/receipts; use native
UUID handoff to Players. Resource modes and task scope use only available
telemetry, and the process view remains read-only. Preserve session-only view
state, keyboard/touch interaction, mobile composer/dock and task virtualization.
Verify V9.3 access safeguards and full inherited browser/CI gates before review.


## V9.5 — Consolidated release candidate

**Status:** `[x] Consolidated candidate verification` (controlled activation still pending). Consolidate V9.1–V9.4 and report
9.5.0 in authenticated shell health. The default installation retains
existing behavior and both optional access capabilities are disabled. Exact
candidate CI, native ARM64 smoke, provider acceptance, and owner-approved
maintenance are distinct gates; see [V9.5 release checklist](docs/V9_5_RELEASE.md).

## V10.1 — operational studio (private candidate)

Overview detects sustained, observed pressure; Metrics accesses five existing archive windows; notification stage grouping retains raw evidence. [Review, QA and release gates](docs/V10.1-REVIEW.md). No deployment or public release has been performed.

## V10.2 — plugin lifecycle (private candidate)

Bounded local inventory, explicit startup evidence, peer comparison and read-only reviewed metadata advisor are implemented. Staged update/rollback execution remains a future separately reviewed workflow. [Review and release gates](docs/V10.2-REVIEW.md). No publication or deployment.

## V10.3 — Recovery and maintenance centre (private candidate)

Registered world catalogue, external manifest evidence, recorded Drive state, bounded maintenance inventory and retention preview implemented. Automatic scheduling, cleanup, restore, external import and real upload remain separate future workflows. [Verification and rollout gates](docs/V10.3-REVIEW.md). No publication/deployment.


## V10.4 - File Studio and player identity evidence (private candidate)

Jailed Finder-style editor, bounded syntax and diff, session drafts and revision-guarded atomic save/create; separate exact observed live player evidence from backend access records without widening mutations. [Review and rollout gates](docs/V10.4-REVIEW.md), [wire and concurrency policy](docs/FILE-STUDIO-CONTROL.md). No publication/deployment.


## V10.5 - consolidated stable source

Consolidate the four stacked V10 slices and address integrated release blockers without new major features. Stable version 10.5.0 promoted from the verified 10.5.0-rc.1 candidate, one embedded daemon/SPA, exact source and QA. [Release and rollback gates](docs/V10.5-RELEASE.md). Native ARM64 smoke, CI, production readiness and separate deployment approval remain independent gates.

## V11.0.0 - Network Atlas stable source

Consolidate the V10.6 audit and five approved Atlas design checkpoints without new major features. Review complete UI, evidence and operation boundaries, measure the exact build, test synthetic V10.5 upgrade/rollback, and record [release gates](docs/V11.0-RELEASE.md). Stable source is promoted from the verified RC; exact CI/native ARM64 smoke, merge, actual rollout and publication remain distinct gates.


## Nightfall — V11 visual workspace candidate

**Status:** `[ ] In progress; unverified`. Owner approved an isolated,
server-first navigation and visual identity replacement. Recompose Network,
Host, instance Summary/Console and contextual navigation while preserving
all V11 capabilities and security/data contracts. Existing paths remain valid;
keep old stable source and verified rollback. Worktree, frozen frontend checks,
Go fixture/race/vet, exact embedded ARM64 artifact, browser parity and guarded
production rollout are separate gates. No automatic inference of release
completion, production readiness or version promotion. Refer to
[workspace mapping and QA checklist](docs/NIGHTFALL_WORKSPACE.md).
