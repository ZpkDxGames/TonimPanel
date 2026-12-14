# AGENTS.md — Architectural Constitution & Engineering Guardrails (Phase 2, v0.2.x)

## 1. Mission & Multi-Agent Contract
This repository contains **TonimPanel**: a full-stack **Minecraft Server Management & VPS Telemetry** platform, a single-owner, self-hosted VPS control plane.

- **UI/UX Authority:** All visual hierarchy, tokens, typography, thresholds, operational states, accessibility, and data-visualization rules are governed by `SKILL.md` (`infra-console-ui`, **v2.0**). Never invent competing styles, ad-hoc colors, or unstyled utility layouts.
- **Architecture Authority:** This `AGENTS.md` governs system boundaries, data contracts, real-time streaming, security, and verification gates. If a task conflicts with a rule in `AGENTS.md`, `SKILL.md`, or an accepted ADR in `DECISIONS.md`, **stop and surface the conflict**. Do not work around it.
- **Execution Discipline:** Work in ordered, end-to-end **vertical slices** defined in `ROADMAP.md` (Phase 1: Slices 1–6, shipped as v0.1.0; Phase 2: Slices 7–10). Never write mock-only frontend features disconnected from real contracts. Never leave stubbed `TODO` security checks in committed code.
- **No Regressions Rule:** Phase 2 is additive. Every Phase 1 boundary in this file remains in force and its tests must keep passing unchanged. A Phase 2 change that requires weakening a Phase 1 rule or test requires an ADR *before* the change, and explicit owner approval.

---

## 2. System Topology & Strict Layer Boundaries

```text
/
├── apps/
│   ├── web/                  # Vite + React + TypeScript + Tailwind SPA (embedded into Go binary)
│   ├── daemon/               # Go supervisor, telemetry collector, scheduler, alerter, SQLite store & HTTP/WS API
│   └── bridge/               # TonimBridge: Paper + Velocity plugin (Slice 10), Gradle/Maven project
├── contracts/
│   ├── README.md             # Golden fixture contract verification & enum rules
│   └── fixtures/             # Canonical JSON payloads validated by both Go and TypeScript tests
├── packages/
│   └── mc-adapter/           # Optional thin Paper/Fabric metrics plugin (Slice 6; additive only)
├── deploy/
│   ├── Caddyfile.example     # Same-origin TLS reverse proxy template
│   ├── mcpanel.service.example
│   └── .env.example          # Runtime environment contract (never commit real .env)
├── AGENTS.md                 # Architectural constitution (this file)
├── SKILL.md                  # Visual & UX engineering playbook (v2.0)
├── PROJECT.md                # System overview & locked stack manifest
├── ROADMAP.md                # Ordered vertical execution slices (Slice 1 -> Slice 10)
├── DECISIONS.md              # Architectural Decision Records (ADRs)
└── .gitignore                # Hardened exclusions for public GitHub safety
```

### Boundary Rules (Non-Negotiable, carried from v0.1.0)
1. **Single Static Binary Delivery:** `apps/web` compiles to static assets via Vite and is embedded into `apps/daemon` via `//go:embed`. Production runs as one Go executable behind Caddy with zero Node.js runtime on the VPS. `CGO_ENABLED=0`, pure-Go SQLite driver. Nothing in Phase 2 may introduce a runtime dependency on the VPS (no JVM tooling, no Python, no Node, no external cron).
2. **Daemon Owns Process Lifecycle & Console:** The daemon supervises every Minecraft instance through the `RuntimeDriver` interface (direct Linux processes via `os/exec` with real pipes). Never rely on an in-game plugin (including `TonimBridge`) to start, stop, force-kill, or stream raw console logs.
3. **Native Protocol First, Plugins Second:** Use the native Minecraft Server Management Protocol for structured player/allowlist/ban/op/gamerule data. `mc-adapter` and `TonimBridge` are strictly **additive**: when absent, stale, or unauthenticated, their fields become `null` and render as `—` "Not collected" per `SKILL.md`. The panel must be fully functional with both plugins uninstalled.
4. **Golden Fixture Contract Parity:** Every REST response, request envelope, and WebSocket frame has a canonical example in `contracts/fixtures/`. Both `apps/daemon` (`go test`) and `apps/web` (Vitest + Zod) MUST validate against those exact files. `apps/bridge` MUST also validate its outbound payloads against `api_bridge_*` fixtures (see §9). Never change a payload field on one side without updating the fixture and passing every suite.
5. **Same-Origin Reverse Proxy:** Caddy terminates TLS and proxies `/`, `/api/*`, `/ws/*` to the daemon bound strictly to `127.0.0.1`. Never bind management HTTP/WS listeners to `0.0.0.0`. Dedicated loopback-only listeners (adapter, bridge) use `tcp4 127.0.0.1`, distinct ports, and are **never reverse-proxied**.
6. **Single-Owner & Single-Node Clarity:** No multi-tenant registration, invites, or RBAC tables. Authentication stays single-owner (Argon2id + mandatory TOTP). Fleet features (Slice 7) operate across *instances on this one node*, not across nodes. Do not render dead/disabled multi-node switchers (`SKILL.md` anti-pattern #16).

---

## 3. Real-Time Telemetry & Console Performance Rules (unchanged)

### Hot Path vs. Cold Path
- **Hot Path:** Sample Linux host metrics (`/proc/stat`, `/proc/meminfo` using `MemAvailable`, never `MemFree`; `/proc/vmstat`; `/proc/net/dev`; disk stats) and per-instance `/proc/<pid>` every `1000ms`. Broadcast compact snapshots over the in-memory pub/sub hub to authenticated, subscribed WebSocket clients only.
- **Cold Path:** Never persist raw 1-second samples. Keep 15 minutes in an in-memory ring buffer; persist `1m`/`15m`/`1h` rollups (`avg`, `min`, `max`) to SQLite (`WAL`) with automated retention pruning.
- **History API:** `/api/vps/telemetry/history` supports `15m`, `1h`, `6h`, `24h`, `7d`; returns explicit `null` buckets across outages (never interpolate zeros) and labeled restart/crash markers.
- **Phase 2 additions to the Hot Path must be free.** Scheduler ticks, alert evaluation, and bridge ingestion MUST NOT perform disk or network I/O on the 1 Hz sampling goroutine. Alert evaluation consumes the already-computed snapshot via a buffered channel and drops (never blocks) when full.

### Frontend Stream Ergonomics
- **No unthrottled React state writes** inside raw WebSocket `onmessage`. Buffer into a mutable queue/ref and flush via `requestAnimationFrame` (or 150–250 ms batches). Pause non-essential chart redraws in hidden tabs.
- **Bounded memory & virtualization:** Console and log-viewer history is capped (console: **10,000 lines**; rotated-log viewer: see §7 caps) and rendered only through `@tanstack/react-virtual`. NEVER use `innerHTML`; parse ANSI and `§` codes into safe React spans. This applies equally to rotated `.log.gz` content, chat messages from `TonimBridge`, player names, and webhook previews.
- **Numeric stability:** All live metrics use `.numeric` (`tabular-nums lining-nums`), fixed precision, unbreakable value+unit groups, `GiB` (binary) vs `GB` (decimal) labeling.
- **One shared WebSocket** with `connecting` / `connected` / `reconnecting` (exponential backoff + jitter) / `disconnected` states and stale detection after 3 missed intervals. Chat (Slice 10) and schedule/job progress events are **new frame types on the same socket**, never new sockets.

---

## 4. Security & Public-Repo Hygiene (Non-Negotiable)

1. **Zero Leaks in Git:** Never commit real VPS IPs, domains, SSH keys, TOTP secrets, session keys, webhook URLs, bot tokens, bridge/adapter credentials, `.env` files, or SQLite databases. Templates in `deploy/` use RFC 2606 domains (`panel.example.com`) and mock paths. Fixtures use obviously fake values (`https://discord.example.com/api/webhooks/...` masked forms, `tonimbridge-test-token`).
2. **Authentication & Session Integrity (see §5 for lifetimes):**
   - Cookies: `HttpOnly`, `Secure`, `SameSite=Strict`, server-side signed/stored, strict idle and absolute expirations.
   - Argon2id owner password; mandatory TOTP at login; aggressive rate limiting on `/api/auth/*`.
   - Never pass tokens in WebSocket URL query parameters. WebSocket upgrades authenticate via same-origin `HttpOnly` cookie + strict `Origin` validation.
   - **Same-origin fetch policy (v0.1.0, unchanged):** passive `GET` requires exactly one same-origin `Sec-Fetch-Site`, optional single exact `Origin`, and a read-only authenticated lookup. Every mutation requires **both** exact headers plus authentication. All Phase 2 routes MUST route through the existing middleware. No new route may implement its own header check, and no Phase 2 route may be exempt.
3. **Closed Action Surface & Path Confinement (v0.1.0 contract):**
   - Never execute shell via string interpolation (`sh -c`). Use `exec.CommandContext` with explicit argument arrays.
   - All file-manager, backup, config-editor, mod/plugin, **and Phase 2 log-reading routes** open files **only** through the existing `openat2`-based jail with `RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS` (and `RESOLVE_NO_MAGICLINKS`), anchored on the instance directory file descriptor. Check-then-open path-string validation (`EvalSymlinks` followed by `os.Open`) is NOT acceptable for new code because it is TOCTOU-racy. Reject `..`, NUL bytes, and symlink escapes with HTTP `403`. If a code path cannot use the jail, it does not ship.
4. **Least-Privilege Runtime:** Never run as `root`. Dedicated unprivileged `mcpanel` user, explicit directory ownership, systemd sandboxing (`NoNewPrivileges=true`, `ProtectSystem=strict`, and the existing hardened set).
5. **Destructive Friction & Audit Logging:** Every power transition, console command (redacted), config edit, ban/op, file deletion — and in Phase 2 **every schedule create/update/delete/run, macro execution, fleet action, maintenance toggle, alert-config change, alert test, and bridge enrollment/rotation** — is recorded in append-only `audit_logs` (`id`, `timestamp`, `instance_id`, `action`, `summary`, `outcome`; outcomes `requested|success|failure`). Summaries MUST NOT contain command bodies, webhook URLs, tokens, config values, or file data. Force-kill requires hold-to-confirm + `"confirm": true`. Deletion/restore requires typed exact name + `"confirm_name"`. **Fleet-wide destructive actions (§6) require a typed confirmation phrase naming the action and instance count**, verified server-side.
6. **Secrets handling is uniform:** a secret is *write-only* through the API. It is accepted on create/update, stored encrypted-at-rest or as a verifier (never plaintext), and is **never** returned, logged, audited, placed in error strings, echoed in test-run output, or kept in `localStorage`/client bundles.

---

## 5. Phase 2 Platform Invariants

### 5.1 Java 25 & Live Kernel Compatibility
1. **PKCS#12 keystores (`provision.go`):** Every generated keystore MUST contain a certificate with a **non-empty X.509 Subject and Issuer DN** of the form `CN=tonimpanel-<instance-id>` (`<instance-id>` limited to `[A-Za-z0-9-]`). Java 25 rejects or mishandles keystores whose certificate carries an empty DN, which breaks the Minecraft management-protocol TLS startup. A Go test MUST parse the generated keystore/cert and assert `Subject.String() != ""`, `Issuer.String() != ""`, and the exact `CN=` prefix. Self-signed means Subject == Issuer; that is fine, but neither may be empty.
2. **systemd hardening and `RestrictSUIDSGID`:** `RestrictSUIDSGID=true` is **intentionally omitted** from `deploy/mcpanel.service.example` and from any generated unit. It was found incompatible with the live target (Ubuntu 24.04 LTS, ARM64, kernel `7.0.0-oracle`) and is recorded in `DECISIONS.md`. Do not add it back, do not "harden" the unit by pattern-matching against generic hardening lists, and keep the explanatory comment in the unit file. Any change to the unit file's sandbox directives requires verification on the live ARM64 host (or an equivalent verified VM), not only reading documentation. A unit-file test asserts the directive is absent and `NoNewPrivileges=true` / `ProtectSystem=strict` are present.
3. **Caddy templates:** `deploy/Caddyfile.example` MUST set `?X-Content-Type-Options "nosniff"` on all responses (via a `header` directive), alongside the existing security headers, and use RFC 2606 placeholder hosts. This is critical because rotated-log downloads, config previews, and uploaded artifacts are served same-origin.
4. **ARM64 is a first-class target.** Everything must cross-build for `linux/arm64` with `CGO_ENABLED=0`. No dependency that needs CGO, SIMD assembly without a pure-Go fallback, or an architecture-specific binary blob.

### 5.2 Session Longevity Rules
1. Session lifetime is **30 days sliding idle** and **90 days absolute**. These are named constants in one config location, never inlined.
2. Only **user-initiated, non-passive** authenticated requests (login, and explicit mutations) may advance `idle`. Passive polling is read-only: `GET` requests and WebSocket ticks/pings/frames **never** refresh `idle`. The session lookup on passive paths is a pure read (no `UPDATE`).
3. `Activity()` MUST be **write-throttled**: persist an idle refresh at most once per fixed window (default 5 minutes) per session, using an in-memory last-persisted timestamp so bursts of mutations do not hammer SQLite. The throttle must never *extend* the effective idle past what an unthrottled refresh would grant by more than one window, and must never cause an idle expiry to be missed.
4. The absolute expiry is fixed at login and is **never** extended by any activity, throttled or not.
5. `TestBoundaries` stays strict and is not weakened to accommodate longer lifetimes. It MUST assert: a passive `GET` and a WebSocket tick leave `idle` unchanged; a mutation advances it (subject to throttle); idle expiry at 30 d + ε rejects; absolute expiry at 90 d + ε rejects even with constant activity. Update only its constants.
6. Cookie `Max-Age`/`Expires` must reflect the new lifetime, remain `HttpOnly; Secure; SameSite=Strict`, and TOTP/password re-verification must still be required for the existing sensitive operations regardless of session age.

---

## 6. Scheduler & Fleet Orchestration Safety (Slice 8)

1. **One active job per instance (hard lock).** The daemon holds a per-instance job lock for the entire duration of any scheduled, manual, macro, or fleet-initiated operation (`start`, `stop`, `restart`, `backup`, `verify`, `restore`, `command`). A second request while locked is **never queued silently or run concurrently**. It is recorded as `skipped` with reason `locked` (scheduled) or rejected with `409` (interactive). Backup + restore, backup + backup, and restart + restart on the same instance MUST be impossible. The lock is acquired and released in one place, and must be released on every exit path (`defer`), including panic and context cancellation. A `-race` test hammers concurrent acquisition.
2. **Maintenance mode** suppresses scheduled jobs, fleet actions that would start instances, and alerts for covered instances, while manual owner actions still work. State is explicit, audited, and visible in the UI per `SKILL.md`.
3. **Disk-space safety floor.** Before creating any scheduled backup, check free space on the backup volume against (a) a configured absolute floor and (b) the estimated archive size of the world plus margin. If either fails, the run is `skipped` with reason `disk_floor`, an alert is raised, and **nothing is partially written**. Failed or aborted backups must clean up their partial files. Retention pruning never deletes the last verified backup of a world.
4. **Graceful stop before fallback.** Scheduled/fleet stop and restart sequence: optional in-game `countdown_seconds` broadcast → management-protocol/`stop` command → wait up to a configured grace timeout → `SIGTERM` → wait → only then `SIGKILL`. A scheduled job may fall back to `SIGKILL` only after both timeouts elapse, and that escalation is audited as such. Scheduled jobs never skip the grace stages. Fleet restarts are **staggered** with a configurable concurrency limit (default 1) so the VPS is never fully stopped and ARM64 RAM is not spiked by simultaneous JVM starts.
5. **Backup-before-restart ordering:** when a schedule chains backup then restart, the restart runs only if the backup succeeded or the owner explicitly set `continue_on_failure`.
6. **Macros are data, not shell.** A macro is an ordered list of typed steps (`command`, `wait`, `broadcast`, `action`) with bounded length (default ≤ 32 steps), bounded per-step length, and bounded `wait` (≤ 300 s). Macros are executed through the same console-command and action paths as manual input (same redaction and audit). No interpolation into shell, no arbitrary file paths, no nested macros that can recurse (reject cycles at save time).
7. **Cron/time semantics:** schedules store an IANA timezone, are evaluated in UTC internally, handle DST gaps/overlaps deterministically (a skipped local time runs at the next valid instant; an overlapped time runs once), and persist `next_run_at`/`last_run`. After a daemon restart, missed runs follow the schedule's `catch_up` policy (`skip` default, or `run_once`), never a flood of replays.
8. **Clean scheduler shutdown.** On daemon exit, the scheduler stops accepting new work, cancels pending timers, lets in-flight jobs reach a safe boundary or marks them `failure` with reason `daemon_shutdown`, releases all locks, and joins every goroutine within a bounded timeout. Goroutine leaks are test failures (`goleak` or an equivalent manual check). In-flight backups write to temp names and are removed on interrupted shutdown. On the next start, reconcile any job rows still `running` to `failure`/`interrupted`.
9. **Observability without secrets:** every run records `started_at`, `finished_at`, `outcome`, and a bounded, redacted `message`. No command bodies.

---

## 7. Rotated Logs & Config Editor Confinement (Slice 9)

### 7.1 Rotated `.log.gz` reader
1. Only files matching the rotated-log naming allowlist inside the instance's `logs/` directory are readable, opened exclusively through the `openat2` jail (§4.3). The user-supplied value is a **basename from a daemon-generated listing**, never a free path.
2. **Streaming decompression only.** Never `io.ReadAll` a gzip stream. Wrap with `io.LimitReader` on **decompressed** bytes and enforce all of: a max decompressed bytes cap (default 8 MiB per request), a max lines cap (default 5,000 per request), and a max single-line length (default 8 KiB; longer lines are truncated and marked). Also cap the *compressed* input size accepted. Exceeding a cap yields a typed `truncated: true` result with `truncated_reason`, not an error and not an OOM. A fixture-driven test feeds a gzip bomb and asserts bounded memory and time. Multistream/concatenated-member gzip is allowed but counts toward the same caps.
3. Pagination is by line offset/cursor against a stable file identity (name + size + mtime check). If the file changed, return `409`.
4. Log text is untrusted: never `innerHTML`; strip/neutralize control characters server-side except ANSI/`§`, which the client parses into spans.
5. Download of rotated logs is same-origin `fetch` with `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment`, and `Content-Type: application/octet-stream` or `text/plain; charset=utf-8`. Never HTML.

### 7.2 Config editor
1. Writes are **atomic**: write to a temp file created with `openat2`/`O_EXCL` **in the same directory** as the target (same filesystem), `fsync` the file, set the original's mode, `rename` over the target, then `fsync` the directory. Never write in place. Clean up temp files on any failure. Preserve comments and key order for `.properties`/YAML where the format allows.
2. **Preview before save:** `config preview` returns a unified diff and validation results without touching disk. `config save` requires the `revision` from the preview/read (optimistic concurrency, `409` on mismatch) and re-validates server-side. The client's validation is advisory only.
3. **Daemon-owned keys are immutable from the editor.** The following are rejected with `403` and a typed `reason: "daemon_owned"`, whether edited, added, removed, reordered into a different value, or smuggled via duplicate keys, alternate casing, or Unicode/whitespace tricks (compare on normalized keys):
   `server-ip`, `server-port`, `management-server-enabled`, `management-server-host`, `management-server-port`, `management-server-secret`, `management-server-tls-enabled`, `management-server-tls-keystore`, `management-server-tls-keystore-password` (i.e. the entire `management-server-*` prefix), `bind` (proxy/listener bind addresses), and `forwarding-secret-file` (and its pointed-to path).
   Hold this list in **one** shared Go constant, mirrored in a fixture-checked TS constant for UI locking.
4. **Secret files are never readable or writable** through the editor: `forwarding.secret`, `*.secret`, `*.jks`/`*.p12`/`*.pfx` keystores, `adapter-*.secret`, `.env`, and anything under the daemon data directory. Reject with `403` before opening. Values of secret-looking keys (`rcon.password`, `*secret*`, `*token*`, `*password*`) are redacted in read/preview/diff output as `"••••"` and can only be *replaced* (write-only), never disclosed.
5. Size and syntax limits: reject files over 1 MiB, non-UTF-8, NUL bytes, or invalid syntax for the declared type (`properties`, `yml`/`yaml`, `toml`, `json`). Only allowlisted file names/extensions per software are editable.
6. Every save is audited (`action: config_save`, summary lists changed **key names only**, never values).

---

## 8. Outbound Webhooks, Alerts & SSRF Guardrails (Slice 9)

1. **SSRF-proof dialer (mandatory).** All outbound alert HTTP (Discord, Telegram, custom webhook) goes through a single shared `http.Client` whose `Transport.DialContext` uses a `net.Dialer` with a **`Control` hook** that inspects the *actual resolved IP at connect time* and refuses to connect to:
   - loopback (`127.0.0.0/8`, `::1`), unspecified (`0.0.0.0`, `::`), link-local (`169.254.0.0/16` including cloud metadata `169.254.169.254`, `fe80::/10`), multicast
   - RFC 1918 (`10/8`, `172.16/12`, `192.168/16`), RFC 6598 CGNAT (`100.64.0.0/10`)
   - IPv6 ULA (`fc00::/7`), IPv4-mapped/compatible IPv6 forms of any of the above, and `fd00:ec2::254`-style metadata addresses
   - the host's own interface addresses and the panel's/adapter's/bridge's loopback ports
   Because the check is in `Control`, it covers DNS rebinding and redirects. Validating only the URL string or a pre-resolve lookup is **not** sufficient. Additionally: disable proxies (`Proxy: nil`), require `https` (custom `http` only if the owner enables an explicit, audited "allow insecure" flag that still obeys the IP block-list), cap redirects at 0 (or re-run the full check on each hop), set connect/TLS/total timeouts (≤ 10 s total), cap response body reads (≤ 64 KiB, discarded), and never follow responses into the log. A table-driven test covers every blocked range, IPv4-mapped IPv6, hostnames resolving to blocked IPs (via an injected resolver), and a rebinding sequence.
2. **Secrets are write-only.** Webhook URLs and bot tokens are stored **encrypted at rest** (AES-256-GCM, key derived from a daemon-held secret outside the DB and outside git) or as write-only values. Every `GET`, the alert history, the audit log, error messages, and `slog` output show only a **masked form** (`scheme://host/…` plus last 4 characters at most, or `"has_secret": true`). Fixtures MUST demonstrate masking (see contracts). Error handling for failed deliveries returns a typed category (`blocked_destination`, `timeout`, `http_4xx`, `http_5xx`, `tls`, `dns`), never the URL, token, response body, or raw `net` error text.
3. **Rate limiting & cooldowns.** Per-channel token bucket and per-event-key cooldown (default 5 min) with **dedup**: a flapping condition produces one alert plus a bounded count in a later summary, never a storm. Global cap on outbound alerts per hour. Alert evaluation reuses the Section 3/`SKILL.md` hysteresis (15 s / 5%) so thresholds don't flap. Sending is **asynchronous** with a bounded queue; when full, drop oldest and count drops. A slow or dead webhook MUST NOT delay telemetry, the scheduler, or the API.
4. **Test sends** (`api_alert_test`) are owner-initiated mutations, rate-limited (e.g., 1 per 10 s per channel), audited, and use the same hardened client. They never reveal the destination.
5. **Message content hygiene:** alert bodies contain instance names, states, and thresholds only. Never log lines, console output, player IPs, paths, or secrets. Sanitize/escape for Discord markdown and Telegram parse modes; cap length. Mentions (`@everyone`, `@here`, role pings) are neutralized unless the owner explicitly configures a mention string.
6. **Retries:** at most 3 attempts, exponential backoff with jitter, no retry on `blocked_destination` or 4xx (except 429, honoring a capped `Retry-After`).

---

## 9. `TonimBridge` Plugin Safety (Slice 10)

`apps/bridge` is one Gradle (or Maven) project producing a Paper plugin and a Velocity plugin that push telemetry and chat to the panel. It is **optional and additive** (§2.3).

1. **Transport:** loopback-only push to the dedicated bridge listener (`tcp4 127.0.0.1`, own port, never reverse-proxied, disabled unless configured, same enrollment model as the adapter: per-instance 256-bit random credential in a `0600` file outside the instance tree, SQLite stores only a SHA-256 verifier, rotation by move-aside-and-re-enroll). The plugin sends `Authorization: Bearer <token>`. The daemon verifies with a constant-time comparison, accepts **no cookies and no `Origin`**, and refuses non-loopback peers. The plugin MUST refuse to send to any non-loopback host (validate on config load). The token is never logged, never in the instance's plugin `config.yml` committed to git, and never sent over any channel other than that header.
2. **Bounded payloads:** requests ≤ 8 KiB (telemetry) and ≤ 2 KiB (chat event); chat messages capped (default 256 chars) and truncated plugin-side; events batched at most once per second for telemetry (1–5 s cadence) and rate-limited for chat (burst cap + sustained cap, drops counted). The daemon enforces the same limits independently (`http.MaxBytesReader`, strict JSON with `DisallowUnknownFields`, numeric range validation) and replies `204`/`400`/`403`/`413`/`429`. Panel→game chat (`api_bridge_chat_send`) is length-limited, rate-limited, audited (without content), and delivered through the bridge's pull/long-poll or WebSocket channel, never by scraping or injecting console commands.
3. **Never block the Minecraft main tick.** This is the central rule for the plugin:
   - No HTTP, DNS, socket, file, or JSON-heavy work on the main server thread (Paper) or the proxy event-loop thread (Velocity). The main thread only does O(1) work: read counters / enqueue an event into a **bounded, lock-free queue** (`ArrayBlockingQueue`/`ConcurrentLinkedQueue` with a size cap, using `offer`, never `put`).
   - All sends run on a dedicated single-thread (or tiny fixed-pool) `ScheduledExecutorService` with daemon threads. Use `java.net.http.HttpClient` (async) with **connect timeout ≤ 1 s and request timeout ≤ 2 s**. Never use `.join()`/`.get()` without a timeout on any server thread.
   - On any failure (connection refused, timeout, non-2xx), apply capped exponential backoff, **drop** (never accumulate) stale data, and log at most once per backoff window. A **panel restart, crash, or network stall must never lag, freeze, or crash Paper/Velocity**, and the plugin must self-heal when the panel returns. Chat/event listeners return immediately.
   - Telemetry gathering on Paper must use thread-safe APIs and avoid world/chunk iteration on the main thread beyond cheap counters (e.g., `Server#getTPS`/tick time and aggregate counts); anything heavier must be sampled sparsely and documented.
   - A shutdown hook flushes nothing blocking: `shutdownNow()` with a short bounded `awaitTermination`.
4. **Trust boundary:** treat all data from the bridge as untrusted display data: player names and chat render only as escaped React text (no `innerHTML`, no markdown/HTML injection, strip control chars, apply `§` parsing through the safe parser). The bridge cannot trigger lifecycle actions, file access, or config changes. Its only capabilities are posting telemetry/chat events and receiving panel-originated chat messages for broadcast.
5. **Staleness:** at ten seconds without a valid sample or on process exit, bridge-derived readings become `null` (`—` "Not collected"), consistent with the adapter.
6. **Build & compatibility:** Pin Java toolchain to the supported LTS target for the plugin bytecode (verified to run under the Java 25 server runtime), pin Paper/Velocity API versions, no shaded heavyweight dependencies (use JDK `java.net.http` and a minimal JSON writer or one small, ADR-approved library), produce reproducible jars, and keep jar size small. No network access at plugin runtime other than the configured loopback endpoint.

---

## 10. Frontend Engineering Standards (Harmonized with `SKILL.md` v2.0)

- **Strict TypeScript:** `"strict": true`, `"noUncheckedIndexedAccess": true`. Zero `any`, zero `@ts-ignore`, zero silent `catch {}`.
- **Data Validation:** Zod schemas for every REST and WebSocket payload, anchored to `contracts/fixtures/` (strict objects; unknown fields are failures, so contract drift is caught).
- **State Separation:** TanStack Query for REST resources (schedules, macros, alert config/history, logs, config previews, audit); one centralized WebSocket store for live streams (telemetry, console, chat, job progress).
- **Charting:** custom lightweight SVG for sparklines (`40–56px`) and radial gauges (`96–128px`); **Recharts** is the single library for multi-series charts (`isAnimationActive={false}` on live updates, tokens from CSS custom properties). No second charting library.
- **Fonts & Icons:** self-hosted Geist Sans/Mono (`font-display: swap`); `lucide-react` exclusively at the `SKILL.md` stroke/size.
- **Zero new heavyweight dependencies without an ADR.** "Heavyweight" means anything adding > 20 KiB gzip to the shipped bundle, pulling transitive dependencies > 5, needing native/CGO/Node-at-runtime, or duplicating an existing capability (date handling, cron parsing, diff rendering, virtualization, charting, state). Before adding any dependency (npm, Go module, Gradle/Maven artifact), check whether the platform, the existing stack, or ~50 lines of code can do it. The ADR must record: purpose, size delta (measured), license, maintenance status, alternatives considered, supply-chain review. Prefer Go stdlib. Cron parsing, unified diff generation, gzip, constant-time compare, and AES-GCM are all available in or trivially built on the stdlib/existing deps. Commit lockfiles; pin versions; run `pnpm audit`/`govulncheck` where available.
- **Phase 2 UI rules from `SKILL.md` v2.0 apply as written:** operational states for jobs (`queued/running/success/failure/skipped`), maintenance banners, masked-secret inputs (write-only fields show "Configured" + Replace/Clear, never the value), diff viewer accessibility, destructive confirmation patterns, and "Not collected" for absent bridge data.
- **Thresholds & hysteresis:** all health thresholds live in the single shared config module (never inline), with the 15 s / 5% hysteresis clearing rule, shared by the UI and mirrored by the daemon's alert evaluator via a fixture-checked constants file.

---

## 11. Automated Verification Gates

Before marking ANY slice, PR, or Codex run complete, run and pass **every** applicable check and report results honestly (PASS/FAIL/N/A with command output summaries):

1. **Daemon (`apps/daemon`):**
   - `go test -race -count=1 ./...` (`-count=1` defeats test caching; must include contract fixture round-trips, auth/session rejection tests, `TestBoundaries`, openat2 path-escape tests, scheduler lock/shutdown tests, SSRF block-list tests, gzip-bomb tests, and config daemon-owned-key tests)
   - `go vet ./...`
2. **Frontend (`apps/web`):** `pnpm typecheck && pnpm lint && pnpm test && pnpm build` (Vitest includes Zod parity against **every** JSON file in `contracts/fixtures/`; the run fails if a fixture has no matching test).
3. **Embedded binary + ARM64 static cross-build:** sync `apps/web/dist` into the embed target, then
   `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags "-s -w" -o /tmp/mcpanel-arm64 ./cmd/mcpanel`
   succeeds with zero warnings and zero missing assets. Verify with `file` that the output is a statically linked ARM aarch64 ELF (no dynamic interpreter). Also build `linux/amd64` for CI parity. Where an ARM64 runner/VM is available, run the test suite there too.
4. **Bridge (`apps/bridge`, Slice 10 and any slice touching it):** `./gradlew build test` (or `mvn -B verify`) must pass: compiles the Paper and Velocity modules, runs unit tests, including a test that serializes each outbound payload and validates it against the matching `api_bridge_*` fixture schema, a test proving no network/IO call occurs on the caller thread (executor injected and asserted), and timeout/backoff tests. Slices without bridge changes mark this N/A.
5. **Deployment-template checks:** assert `deploy/Caddyfile.example` contains `?X-Content-Type-Options "nosniff"`; assert `deploy/mcpanel.service.example` omits `RestrictSUIDSGID` and keeps `NoNewPrivileges=true` and `ProtectSystem=strict`; secret-scan the diff (no tokens, webhook URLs, real IPs/domains).
6. **UI Pre-Flight & Docs Hygiene:** run the Pre-Flight Verification checklist in `SKILL.md` v2.0 and report PASS/FAIL/N/A. Update `ROADMAP.md` slice status only after all gates pass; log every major change (new dependency, relaxed constraint, kernel/Java compatibility finding) in `DECISIONS.md`; never merge directly into `main`.
7. **Regression guard:** all Phase 1 tests run unmodified. If you edited an existing test to make it pass, you MUST explain why in the PR and record it in `DECISIONS.md`. Weakening a security assertion is rejected.

---

## 12. Forbidden Anti-Patterns (Hard Reject List)
- NEVER hardcode fake/mock telemetry or draw flat zero lines across missing samples.
- NEVER leak Go stack traces, raw OS/`net` errors, or absolute VPS paths in HTTP responses, alert deliveries, or schedule run messages.
- NEVER store tokens, TOTP secrets, webhook URLs, bridge credentials, or management secrets in `localStorage`, client bundles, Git, logs, or `audit_logs`.
- NEVER return a stored secret from any `GET`, including masked-but-reversible forms. Mask by truncation only.
- NEVER scrape console regex output for state available via the Management Protocol, `/proc`, or the bridge.
- NEVER use `innerHTML` for log lines, chat, player names, plugin output, diffs, or alert previews.
- NEVER silently swallow WebSocket disconnects or API failures; surface typed errors and explicit retry/reconnect controls.
- NEVER run two jobs on one instance at once; never skip graceful-stop stages in scheduled jobs.
- NEVER make an outbound request from the daemon to a user-supplied URL without the SSRF-guarded client.
- NEVER read a file through a user-supplied path outside the `openat2` jail, and never decompress without caps.
- NEVER call blocking I/O on the Minecraft main/event-loop thread from `TonimBridge`.
- NEVER add `RestrictSUIDSGID=true` back, nor emit a PKCS#12 certificate with an empty DN.
- NEVER let a passive `GET`/WebSocket tick refresh a session's idle timer, or let throttling extend the absolute expiry.
- NEVER add a heavyweight dependency, second charting library, or runtime service without an accepted ADR.

## UI Revamp Guardrails & Non-Regression Contract

Limit writes to SKILL.md, this addendum, apps/web and the compiled apps/daemon/internal/webui/dist. Preserve daemon source, contracts, deployment files and packages. Use local disposable fixtures. Keep production, remotes, tags and deployment outside this work. Add no runtime dependencies. Keep assets same-origin and self-hosted under the existing CSP.

Preserve the shared WebSocket, strict Zod fixture validation, virtualized 10,000-line console with fewer than 100 mounted rows, hold-to-confirm power actions and Ctrl/Cmd+K. Maintain both themes, text contrast of at least 4.5:1 and visible keyboard focus. Prohibit @ts-ignore, as any and lint disables.

After every code phase run pnpm.cmd --dir apps/web with typecheck, lint, test and build in that order. In apps/daemon run go test -race ./... and go vet ./.... Record results and exact platform blockers.
