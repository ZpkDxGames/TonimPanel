# PROJECT.md — Minecraft & VPS Control Plane

## Overview
A private, self-hosted, single-owner full-stack web platform for managing multiple Java and supported Bedrock Minecraft server instances and monitoring live + historical VPS host telemetry. Built from scratch for minimal memory footprint, operational reliability during server crashes/bootups, and modern dark-first dashboard ergonomics governed by `SKILL.md`.

## Core Design Goals
- **Zero-Bloat Footprint:** One compiled Go static binary with the Vite/React/TypeScript SPA embedded directly via `//go:embed`, running behind Caddy on the same origin (~20–30 MB idle RAM).
- **Crash-Resilient Supervision:** The Go daemon directly owns Minecraft process lifecycles and `stdin`/`stdout`/`stderr` pipes—preserving full console visibility, crash diagnostics (exit code/signal + last 50 log lines), and force-kill control even when a JVM hangs or crashes before plugins load.
- **Plugin-Optional Intelligence:** Uses Java Edition's native Server Management Protocol (JSON-RPC 2.0 over localhost WebSocket) for structured player and server operations, with an optional thin Paper/Fabric telemetry adapter only for deeper TPS/MSPT/chunk metrics.
- **High-Craft Infrastructure UI:** Uses the evolved `SKILL.md` (`infra-console-ui`): restrained surfaces, semantic status tokens, Inter/Manrope and JetBrains Mono with tabular numerals, custom SVG charts, virtualized console, and dark/light themes.

## Locked Technology Stack
- **Backend / Daemon:** Go 1.23+, standard `net/http` (or `chi`), `coder/websocket` (or `gorilla/websocket`), `modernc.org/sqlite` (pure-Go SQLite in WAL mode, zero CGO), `golang.org/x/crypto/argon2`, TOTP (`pquerna/otp`).
- **Frontend SPA:** Vite, React 19, TypeScript (strict), CSS custom property tokens in the shipped design system, TanStack Query, `@tanstack/react-virtual`, custom SVG charts and mathematical helpers, Zod, Radix dropdown menus, local SVG icons, self-hosted Inter/Manrope/JetBrains Mono.
- **Reverse Proxy & Process Management:** Caddy (automatic HTTPS, same-origin proxy) + `systemd` unprivileged unit.
- **Contracts:** Canonical golden JSON fixtures in `contracts/fixtures/` verified by both Go and TypeScript test suites.

## Primary Views
1. **Login / 2FA Gate:** Single-owner login (password + 6-digit TOTP, linked Google identity when configured).
2. **VPS Host Overview:** Health summary, live host CPU/load + per-core breakdown, RAM (available-based) & swap radial gauges, disk I/O + capacity bars, network ingress/egress charts, historical charts (`15m`, `1h`, `6h`, `24h`, `7d`) with gap & restart markers, and aggregate instances table with row sparklines.
3. **Instance Library:** Responsive card grid (plus dense table view above 8 instances) with search, state filter, sort, status pills, memory bars, and quick actions.
4. **Instance Workspace:**
   - **Dashboard:** Control header with status wash and confirmed Start/Restart/Stop + hold-to-Kill, one-click IP copy bar, KPI sparkline row (Players, Memory, CPU/Uptime, and TPS/MSPT showing real data or designed "Not collected" state), performance chart + resource rings, and live console + players/recent events panel.
   - **Full Console:** Full-height virtualized 10,000-line log stream, level filters, collapsible stack traces, repeat collapsing (`×N`), search, pause-autoscroll, ANSI/`§` safe parsing, and sticky command input with history.
   - **Players:** Virtualized roster, allowlist, operators, bans (via native Management Protocol).
   - **Worlds & Backups:** Snapshot triggers, backup archive list, verification metadata, typed-name restore/delete.
   - **Mods / Plugins & Settings:** Path-jailed browser, toggle/upload with "restart required" badge, grouped `server.properties` editor with sticky unsaved-changes diff bar and raw mono view.
   - **Activity & Preferences:** v7 read-only host Task View; persisted audit history is in Notifications and per-instance Events. Includes appearance preferences and owner sessions.
   - **Chat:** Configured Java chat bridge targets, delivery receipts and announcements. Independent Bedrock is not a chat destination.

## Release state
V6 is published; V7 Activity Task View, overlays and optional Drive support have been deployed in the existing installation. Real owner Drive consent and archive-copy acceptance are separate from the V8 rollout. V8.5 consolidates V8.1–V8.4 with release identification, verification and upgrade guidance. It is a review candidate until owner approval, controlled production activation and post-deploy verification. The private Bedrock worker remains independent and read-only, excluded from managed totals and Java chat. See ROADMAP.md, DECISIONS.md and docs/V8_5_RELEASE.md.
