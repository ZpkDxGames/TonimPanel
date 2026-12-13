# PROJECT.md — TonimPanel: Minecraft & VPS Remote Control Plane

## Overview

TonimPanel is a private, self-hosted, single-owner web platform for operating a fleet of Java Edition Minecraft servers and the Linux VPS that hosts them. It supervises server processes, shows live and historical host telemetry, and lets the owner run, repair and observe the network from a phone or laptop.

| | |
|---|---|
| **Current release** | `v0.1.0` (`e1337e4`): Slices 1–6 complete and deployed |
| **Phase 2** | `v0.2.0` → `v1.0.0`: Slices 7–10 |
| **Reference host** | Ubuntu 24.04 ARM64, Oracle Cloud Ampere (4 cores, 23.4 GiB RAM, 200 GB disk), OpenJDK 25 |
| **Reference fleet** | Velocity 4.4.0 + three Paper 26.3 backends (`lobby`, `smp`, `towny`) |

### Phase 2 objective

The owner can be away from the game for days and still:

1. Trust that backups and restarts happen on schedule.
2. Hear about failures without opening the panel.
3. Find out what happened overnight, from a phone.
4. Fix configuration safely, without SSH.
5. See who is online and talk to them without launching Minecraft.

---

## Core Design Goals

- **Zero-Bloat Footprint:** One compiled Go static binary with the Vite/React/TypeScript SPA embedded through `//go:embed`, served behind Caddy on the same origin. Idle RAM target: 20–30 MB.
- **Crash-Resilient Supervision:** The daemon directly owns Minecraft process lifecycles and `stdin`/`stdout`/`stderr` pipes. Console visibility, crash diagnostics (exit code or signal plus the last 50 log lines) and force-kill remain available when a JVM hangs or dies before plugins load.
- **Plugin-Optional Intelligence:** Core operation uses the process supervisor and Minecraft's native Server Management Protocol. `TonimBridge` adds deeper telemetry, the proxy roster and live chat. No core function depends on it.
- **Unattended by Default:** Scheduled work is persisted, auditable, safe to interrupt and explicit about failure.
- **Remote-First Ergonomics:** Every routine and emergency operation is usable one-handed at 375px.
- **High-Craft Infrastructure UI:** `SKILL.md` v2.0 is the authority for visual design across all routes, in dark and light themes.

---

## Locked Architecture

These constraints apply to every slice.

| Area | Invariant |
|---|---|
| **Daemon** | Single static Go binary, `CGO_ENABLED=0`, Linux ARM64 (amd64 also built and tested) |
| **Frontend** | React/TypeScript SPA embedded in the binary |
| **State** | SQLite in WAL mode through `modernc.org/sqlite` |
| **Edge** | Caddy terminates TLS and reverse-proxies to a daemon bound to `127.0.0.1` |
| **Filesystem** | All instance file access goes through the Linux `openat2` PathJail |
| **Processes** | Direct argument arrays; never `sh -c` |
| **Private listener** | Adapter and bridge traffic stays on loopback (`127.0.0.1:8081`) and is never proxied by Caddy |
| **Secrets** | Stored outside Git; never returned to the browser, written to logs or included in audit records |

---

## Technology Stack

- **Backend / Daemon:** Go 1.23+, `net/http` (or `chi`), `coder/websocket` (or `gorilla/websocket`), `modernc.org/sqlite`, `golang.org/x/crypto/argon2`, TOTP (`pquerna/otp`).
- **Phase 2 daemon additions:** a pure-Go cron expression parser, embedded time zone data (`time/tzdata`), and pure-Go TOML and YAML parsers for configuration validation.
- **Frontend SPA:** Vite, React 19, TypeScript (strict), Tailwind CSS with CSS custom property tokens from `SKILL.md`, TanStack Query, `@tanstack/react-virtual`, Recharts, custom lightweight SVG, Zod, `lucide-react`, self-hosted Geist Sans and Geist Mono.
- **Installable web app:** same-origin web app manifest and a minimal service worker.
- **Companion plugins:** Java 25, Paper 26.3 API and Velocity 4.4.0 API (`apps/bridge/paper`, `apps/bridge/velocity`).
- **Reverse proxy and process management:** Caddy (automatic HTTPS) and an unprivileged `systemd` unit.
- **Build and release:** GitHub Actions publishes the ARM64 binary, plugin JARs and `.sha256` files. The VPS needs no compiler.
- **Contracts:** Canonical golden JSON fixtures in `contracts/fixtures/`, verified by Go, TypeScript and, from Slice 10, Java tests.

---

## System Shape

```text
 Phone / Laptop
       │ HTTPS + WSS (same origin)
       ▼
     Caddy
       │ 127.0.0.1
       ▼
 TonimPanel daemon ──── SQLite (WAL)
   ├─ supervisor ────── Velocity + Paper processes (pipes)
   ├─ management ────── Server Management Protocol (localhost)
   ├─ scheduler ─────── backups, restarts, commands
   ├─ alerting ──────── outbound HTTPS webhooks
   ├─ PathJail ──────── files, logs, configs, backups
   └─ 127.0.0.1:8081 ◄─ TonimBridge (Paper / Velocity)
```

Because the daemon owns the server processes and their pipes, **a daemon restart or upgrade is a fleet event**. Upgrades stop the fleet gracefully, replace the binary and start the fleet again.

---

## Security Model

- **Single owner.** Password (Argon2id) plus TOTP on every fresh login.
- **Sessions.** 30-day sliding idle window and 90-day absolute lifetime. Only real user interaction refreshes the idle window. Passive polling, telemetry streams and heartbeats never do.
- **Session control.** The owner can list active sessions, revoke one or revoke all.
- **Destructive actions.** Server-enforced confirmation, typed where data can be lost, always audited. A long-lived session does not weaken these.
- **Outbound traffic.** Webhooks are HTTPS-only and checked against blocked address ranges at dial time.
- **Untrusted content.** Player names, chat, log lines and file contents are rendered as text and never interpreted as markup or commands.

---

## Data Model

Existing tables: `sessions`, `audit_logs`, `telemetry_rollups`, `instances`, `instance_events`.

| Phase 2 table | Slice | Purpose |
|---|---|---|
| `schedules`, `schedule_runs` | 8 | Job definitions and execution history |
| `command_macros` | 8 | Saved quick snippets |
| `maintenance_state` | 8 | Current mode and the settings to restore on exit |
| `alert_destinations`, `alert_rules`, `alert_deliveries` | 9 | Webhook targets, rules, cooldowns and delivery history |

Schema changes use forward migrations. The database is backed up before any migration runs.

---

## Primary Views

1. **Login / 2FA Gate:** Single-owner login with password and 6-digit TOTP.
2. **VPS Host Overview:** Health summary, CPU and per-core load, RAM and swap, disk I/O and capacity, network charts, history (`15m`, `1h`, `6h`, `24h`, `7d`) with gap and restart markers, and the instances table.
3. **Instance Library:** Card grid and dense table with search, filter, sort, status and quick actions.
4. **Instance Workspace:**
   - **Dashboard:** Confirmed Start/Restart/Stop and hold-to-Kill, IP copy bar, KPI sparklines, performance chart, console and player panels.
   - **Full Console:** Virtualized 10,000-line stream with filters, search, command history and the macro drawer.
   - **Players:** Roster, allowlist, operators and bans.
   - **Live Chat & Player Inspector** *(Slice 10, optional):* Read chat, reply as staff, see world, dimension and ping.
   - **Logs** *(Slice 9):* Rotated log archive and crash reports, read-only, with search.
   - **Worlds & Backups:** Snapshots, verification, retention, typed-name restore and delete.
   - **Mods / Plugins, Configuration & Settings:** Jailed browser, uploads, `server.properties` editor and the Safe Config Editor *(Slice 9)*.
5. **Operations** *(Slice 8):* Fleet Start/Stop/Restart, Maintenance Mode, schedules and run history.
6. **Alerts** *(Slice 9):* Destinations, rules, cooldowns, test send and delivery history.
7. **Activity & Preferences:** Audit log, theme, sessions and preferences.

On narrow screens, a quick drawer gives one-tap access to macros and fleet status.

---

## Non-Goals for v1.0.0

- Multi-user accounts, roles or public sign-up.
- Multi-host or cluster management.
- Containers or an external database.
- A general-purpose shell or terminal on the VPS.
- Off-site backup replication. Backups remain on the same disk, so they do not protect against loss of the VPS or its volume.
- Bedrock Edition runtime (see the deferred section of `ROADMAP.md`).
