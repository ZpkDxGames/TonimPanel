# PROJECT.md — Minecraft & VPS Control Plane

## Overview
A private, self-hosted, single-owner full-stack web platform for managing multiple Java Minecraft server instances and monitoring live + historical VPS host telemetry. Built from scratch for minimal memory footprint, operational reliability during server crashes/bootups, and modern dark-first dashboard ergonomics governed by `SKILL.md`.

## Core Design Goals
- **Zero-Bloat Footprint:** One compiled Go static binary with the Vite/React/TypeScript SPA embedded directly via `//go:embed`, running behind Caddy on the same origin (~20–30 MB idle RAM).
- **Crash-Resilient Supervision:** The Go daemon directly owns Minecraft process lifecycles and `stdin`/`stdout`/`stderr` pipes—preserving full console visibility, crash diagnostics (exit code/signal + last 50 log lines), and force-kill control even when a JVM hangs or crashes before plugins load.
- **Plugin-Optional Intelligence:** Uses Java Edition's native Server Management Protocol (JSON-RPC 2.0 over localhost WebSocket) for structured player and server operations, with an optional thin Paper/Fabric telemetry adapter only for deeper TPS/MSPT/chunk metrics.
- **High-Craft Infrastructure UI:** Implements `SKILL.md` (`infra-console-ui`) verbatim—obsidian/graphite surfaces, semantic status tokens, self-hosted Geist Sans/Mono with `tabular-nums`, lightweight SVG sparklines/donuts, Recharts time-series, virtualized 10,000-line console, and dark + light theme support.

## Locked Technology Stack
- **Backend / Daemon:** Go 1.23+, standard `net/http` (or `chi`), `coder/websocket` (or `gorilla/websocket`), `modernc.org/sqlite` (pure-Go SQLite in WAL mode, zero CGO), `golang.org/x/crypto/argon2`, TOTP (`pquerna/otp`).
- **Frontend SPA:** Vite, React 19, TypeScript (strict), Tailwind CSS + CSS custom property tokens from `SKILL.md`, TanStack Query, `@tanstack/react-virtual`, Recharts (time-series/stacked charts) + custom lightweight SVG (sparklines & donuts), Zod, `lucide-react`, self-hosted Geist Sans & Geist Mono.
- **Reverse Proxy & Process Management:** Caddy (automatic HTTPS, same-origin proxy) + `systemd` unprivileged unit.
- **Contracts:** Canonical golden JSON fixtures in `contracts/fixtures/` verified by both Go and TypeScript test suites.

## Primary Views
1. **Login / 2FA Gate:** Minimal dark-first single-owner login (Password + 6-digit TOTP).
2. **VPS Host Overview:** Health summary, live host CPU/load + per-core breakdown, RAM (available-based) & swap radial gauges, disk I/O + capacity bars, network ingress/egress charts, historical charts (`15m`, `1h`, `6h`, `24h`, `7d`) with gap & restart markers, and aggregate instances table with row sparklines.
3. **Instance Library:** Responsive card grid (plus dense table view above 8 instances) with search, state filter, sort, status pills, memory bars, and quick actions.
4. **Instance Workspace:**
   - **Dashboard:** Control header with status wash and confirmed Start/Restart/Stop + hold-to-Kill, one-click IP copy bar, KPI sparkline row (Players, Memory, CPU/Uptime, and TPS/MSPT showing real data or designed "Not collected" state), performance chart + resource rings, and live console + players/recent events panel.
   - **Full Console:** Full-height virtualized 10,000-line log stream, level filters, collapsible stack traces, repeat collapsing (`×N`), search, pause-autoscroll, ANSI/`§` safe parsing, and sticky command input with history.
   - **Players:** Virtualized roster, allowlist, operators, bans (via native Management Protocol).
   - **Worlds & Backups:** Snapshot triggers, backup archive list, verification metadata, typed-name restore/delete.
   - **Mods / Plugins & Settings:** Path-jailed browser, toggle/upload with "restart required" badge, grouped `server.properties` editor with sticky unsaved-changes diff bar and raw mono view.
   - **Activity (Audit Log) & Preferences:** Append-only operational history, theme toggle (dark/light), and preferences.
