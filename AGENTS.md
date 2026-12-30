# AGENTS.md — Architectural Constitution & Engineering Guardrails

## 1. Mission & Multi-Agent Contract
This repository contains a full-stack **Minecraft Server Management & VPS Telemetry** platform built from scratch as a single-owner, self-hosted VPS control plane.

- **UI/UX Authority:** All visual hierarchy, tokens, typography, thresholds, operational states, accessibility, and data-visualization rules are governed by `SKILL.md` (`infra-console-ui`). Never invent competing styles, ad-hoc colors, or unstyled utility layouts that violate `SKILL.md`.
- **Architecture Authority:** This `AGENTS.md` governs system boundaries, data contracts, real-time streaming, security, and verification gates. If a task conflicts with a rule in either `AGENTS.md` or `SKILL.md`, stop and surface the conflict rather than working around it.
- **Execution Discipline:** Work strictly in ordered, end-to-end **vertical slices** defined in `ROADMAP.md`. Never write mock-only frontend features disconnected from real contracts, and never leave stubbed `TODO` security checks in committed code.

---

## 2. System Topology & Strict Layer Boundaries

```text
/
├── apps/
│   ├── web/                  # Vite + React + TypeScript + tokenized CSS SPA (embedded into Go binary)
│   └── daemon/               # Go VPS supervisor, telemetry collector, SQLite store & HTTP/WS API
├── contracts/
│   ├── README.md             # Golden fixture contract verification & enum rules
│   └── fixtures/             # Canonical JSON payloads validated by both Go and TypeScript tests
├── packages/
│   └── mc-adapter/           # Optional thin Paper/Fabric plugin ONLY for deep TPS/MSPT/chunk metrics
├── deploy/
│   ├── Caddyfile.example     # Same-origin TLS reverse proxy template
│   ├── mcpanel.service.example
│   └── .env.example          # Runtime environment contract (never commit real .env)
├── AGENTS.md                 # Architectural constitution (this file)
├── SKILL.md                  # Visual & UX engineering playbook (Nightfall design direction)
├── PROJECT.md                # System overview & locked stack manifest
├── ROADMAP.md                # Ordered vertical execution slices (Slice 1 -> Slice 6)
├── DECISIONS.md              # Architectural Decision Records (ADRs)
└── .gitignore                # Hardened exclusions for public GitHub safety
```

### Boundary Rules (Non-Negotiable)
1. **Single Static Binary Delivery:** `apps/web` compiles to static assets via Vite and is embedded directly into `apps/daemon` via Go `//go:embed`. Production runs as one Go executable behind Caddy with zero Node.js runtime on the VPS.
2. **Daemon Owns Process Lifecycle & Console:** The Go daemon directly supervises every Minecraft instance through a clean `RuntimeDriver` interface (defaulting to direct Linux OS processes via `os/exec` with real `stdin`/`stdout`/`stderr` pipes; extensible to rootless Docker without refactoring callers). Never rely on an in-game plugin to start, stop, force-kill, or stream raw console logs.
3. **Native Protocol First, Plugin Second:** Use the native Minecraft Server Management Protocol (JSON-RPC 2.0 over localhost WebSocket configured in `server.properties`) for structured player lists, allowlists, bans, operators, gamerules, and live settings. The optional `mc-adapter` plugin must remain strictly additive (TPS/MSPT histograms, chunk/entity counts) and degrade gracefully (`null` -> `—` "Not collected" state per `SKILL.md`) when absent.
4. **Golden Fixture Contract Parity:** Every REST response, request envelope, and WebSocket message frame has a canonical example in `contracts/fixtures/`. Both `apps/daemon` (`go test`) and `apps/web` (Vitest + Zod) MUST validate against these exact fixture files. Never modify a payload field on one side without updating the fixture and passing both test suites.
5. **Same-Origin Reverse Proxy:** Caddy terminates TLS and proxies `/` (embedded SPA) plus `/api/*` and `/ws/*` to the Go daemon bound strictly to `127.0.0.1`. Never bind management HTTP/WS listeners to `0.0.0.0`.
6. **Single-Owner & Single-Node Clarity:** Do not build multi-tenant user registration, invites, or RBAC tables. Keep authentication strictly single-owner (Argon2id password hash + mandatory TOTP 2FA initialized on the VPS). In single-VPS mode, provide a persistent, explicit Host workspace in the navigation without rendering dead/disabled multi-node switcher buttons (per `SKILL.md` anti-pattern #16). Keep the existing authority boundary.

---

## 3. Real-Time Telemetry & Console Performance Rules

AI-generated infrastructure dashboards commonly freeze browsers or bloat VPS disks under live server load. Enforce these hard constraints:

### Hot Path vs. Cold Path Separation
- **Hot Path (Live Stream):** The daemon samples Linux host metrics (`/proc/stat`, `/proc/meminfo` using `MemAvailable`—never `MemFree`, `/proc/vmstat` swap-in/out activity, `/proc/net/dev`, disk stats) and per-instance `/proc/<pid>` usage every `1000ms`. Broadcast compact snapshots over an in-memory pub/sub hub only to authenticated, actively subscribed WebSocket clients.
- **Cold Path (Historical Rollups):** Never persist raw 1-second samples permanently to disk. Keep the last 15 minutes of 1-second samples in an in-memory ring buffer (for immediate sparkline hydration on page load), and persist downsampled rollups (`1m`, `15m`, `1h` preserving `avg`, `min`, and `max` so spikes survive per `SKILL.md`) into local SQLite (`WAL` mode) with automated retention pruning.
- **Historical API Ranges & Gaps:** `/api/vps/telemetry/history` MUST support `15m`, `1h`, `6h`, `24h`, and `7d`, return explicit `null` buckets across collection outages (never interpolate fake zeros), and return labeled restart/crash event markers so charts shade outages accurately.

### Frontend Stream Ergonomics
- **No Unthrottled React State Writes:** Never invoke React state setters directly inside a raw WebSocket `onmessage` handler for high-frequency console output. Buffer incoming log lines in a mutable queue/ref and flush to UI state via `requestAnimationFrame` (or `150ms–250ms` batches). Pause non-essential chart redraws in hidden browser tabs.
- **Bounded Memory & Virtualization:** Cap client-side console history to a fixed ring buffer of **`10,000` lines** (reporting dropped older lines per `SKILL.md`) and render logs exclusively via `@tanstack/react-virtual`. Never mount thousands of unvirtualized DOM rows, and NEVER render log text via `innerHTML` (parse ANSI and Minecraft `§` formatting codes into safe React spans).
- **Numeric Stability:** Every live metric (CPU%, RAM, TPS, MSPT, player counts, uptime, network I/O) must use `.numeric` (`font-variant-numeric: tabular-nums lining-nums`), fixed precision, unbreakable value+unit groups, and binary `GiB` vs decimal `GB` labeling per `SKILL.md`.
- **Explicit Connection State Machine:** Maintain a single shared WebSocket client supporting `connecting`, `connected`, `reconnecting` (exponential backoff with jitter), and `disconnected` states, plus stale-data detection after 3 missed intervals. Never open separate WebSocket connections per card or widget.

---

## 4. Security & Public-Repo Hygiene (Non-Negotiable)

This application is a remote control plane for live VPS infrastructure, and the source repository may remain public on GitHub.

1. **Zero Leaks in Git:** Never commit real VPS IPs, domains, SSH keys, TOTP secrets, session signing keys, `.env` files, or SQLite databases. All templates in `deploy/` must use RFC 2606 placeholder domains (`panel.example.com`) and mock paths.
2. **Authentication & Session Integrity:**
   - Use `HttpOnly`, `Secure`, `SameSite=Strict` (or `Lax` where required for top-level navigation) session cookies signed/stored server-side with strict idle and absolute expirations.
   - Hash the owner password with Argon2id; require TOTP verification during login; rate-limit `/api/auth/*` aggressively.
   - Never pass session tokens or secrets in WebSocket URL query parameters (`?token=...`). Authenticate WebSocket upgrades via Same-Origin `HttpOnly` session cookies and strict `Origin` header validation.
3. **Closed Action Surface & Path Jailing:**
   - Never execute shell commands via string interpolation (`sh -c "..."`). Always invoke Java/process binaries with explicit argument arrays (`exec.CommandContext`).
   - For all file manager, world backup, config editor, and mod/plugin routes, resolve the final path with `filepath.EvalSymlinks` (or canonical parent resolution for new files) and assert it stays strictly within the target instance's sandbox directory. Reject `..`, null bytes, and symlink escapes with HTTP `403`.
4. **Least-Privilege Runtime:**
   - Never run the daemon or Minecraft servers as `root`. Run under a dedicated unprivileged user (`mcpanel`) with explicit directory ownership and systemd sandboxing (`NoNewPrivileges=true`, `ProtectSystem=strict`).
5. **Destructive Friction & Audit Logging:**
   - Record every power transition (`start`, `stop`, `restart`, `kill`), console command (redacting any command containing secrets/passwords before persistence), config edit, player ban/op, and file deletion in an append-only SQLite `audit_logs` table (`id`, `timestamp`, `instance_id`, `action`, `summary`, `outcome`).
   - Force-kill (`SIGKILL`) requires hold-to-confirm (with keyboard + typed fallback) in UI and `"confirm": true` in the API payload. World/backup/instance deletion and world restore require typing the exact resource name in UI and `"confirm_name": "<exact_name>"` verified server-side. Stop/restart supports optional `countdown_seconds` broadcast when players are online.

---

## 5. Frontend Engineering Standards (Harmonized with `SKILL.md`)

- **Strict TypeScript:** Enable `"strict": true` and `"noUncheckedIndexedAccess": true`. Zero `any`, zero `@ts-ignore`, zero silent `catch {}` blocks.
- **Data Validation:** Validate incoming REST and WebSocket payloads with Zod schemas anchored to `contracts/fixtures/`.
- **State Separation:** Use TanStack Query for REST resources (instances, historical telemetry, files, audit logs) and one centralized WebSocket store (`useSyncExternalStore` or Zustand) for live streams.
- **Charting & Visualization Standard (Reconciled with `SKILL.md`):**
  - Use **custom lightweight SVG components** for KPI sparklines (`40–56px`) and bounded radial/donut gauges (`96–128px`) so live updates stay featherweight and pixel-accurate.
  - Use the shipped **custom SVG telemetry charts** and existing chart math for live and historical plots. Bind strokes, fills, grids and tooltips to the shared tokens; preserve gaps and keyboard access. Do not introduce Recharts, ECharts, Chart.js or another chart dependency without an approved ADR.
- **Fonts & Icons:** Preserve the shipped self-hosted **Inter, Manrope and JetBrains Mono** (`font-display: swap`) and the single local SVG Icon set. Use consistent icon dimensions/strokes; do not introduce parallel icon or font dependencies.
- **Thresholds & Hysteresis:** Define all health thresholds from `SKILL.md` Section 2 in a single shared config module (never inline inside components), including the 15-second / 5% hysteresis clearing rule.

---

## 6. Automated Verification Gates

Before marking ANY vertical slice, PR, or Codex run complete, run and pass every applicable check:

1. **Daemon Tests & Race Detector (`apps/daemon`):**
   - `go test -race ./...` (must include contract fixture parsing tests, auth/session rejection tests, and path-traversal escape tests).
   - `go vet ./...`
2. **Frontend Checks (`apps/web`):**
   - `pnpm typecheck` (`tsc --noEmit`)
   - `pnpm lint`
   - `pnpm test` (Vitest, including Zod parity tests against every JSON file in `contracts/fixtures/`)
   - `pnpm build` (clean Vite production bundle)
3. **Full Embedded Binary Build:**
   - Copy/sync `apps/web/dist` into the daemon's embed target and verify `go build ./cmd/mcpanel` succeeds with zero warnings or missing assets.
4. **UI Pre-Flight & Docs Hygiene:**
   - Run the Section 9 Pre-Flight Verification checklist in `SKILL.md` and report PASS/FAIL/N/A honestly.
   - Update `ROADMAP.md` slice status only after all gates pass; log any major change in `DECISIONS.md`; never merge directly into `main`.

---

## 7. Forbidden Anti-Patterns (Hard Reject List)
- NEVER hardcode fake/mock telemetry numbers or draw flat zero lines across missing samples.
- NEVER leak Go stack traces, raw OS errors, or absolute VPS filesystem paths in HTTP error responses.
- NEVER store tokens, TOTP secrets, or Minecraft management secrets in `localStorage`, client bundles, or Git commits.
- NEVER scrape Minecraft console regex output for player lists or server state available via the native Management Protocol or Linux `/proc`.
- NEVER use `innerHTML` for log lines, player names, or plugin output.
- NEVER silently swallow WebSocket disconnects or API failures—surface typed error states and explicit retry/reconnect controls.

### ADR-024 limited V9.3 access integration (owner approved)
Boundary Rule 3 remains authoritative. The only additional exceptions are the
fixed, explicitly configured Velocity TonimNameWhitelist file capability and
separate, disabled-by-default `packages/luckperms-bridge` role API described in
ADR-024. These must not reuse the metrics adapter for writes, expose arbitrary
commands or SQL, bind publicly, bypass authentication, change backend allowlists,
or grant/remove Owner/operator privilege. The owner-only same-origin API,
exact identity, explicit confirmation, audit, revision and verification gates
apply to each mutation. Optional integration remains unavailable if its trusted
configuration/provider is not verified. Keep the Bedrock runtime unchanged.
