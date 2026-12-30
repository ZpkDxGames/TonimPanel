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

## Primary Views — Nightfall workspace candidate

1. **Login / 2FA Gate:** Single-owner login (password + 6-digit TOTP, linked Google identity when configured).
2. **Network:** Server-first fixed sidebar, instance comparison, scoped Java roster, measured host/player trends and recent operational evidence. Independent Bedrock is clearly separate; optional local Atlas mapping is secondary and never implies verified routing.
3. **Host:** CPU/load + per-core breakdown, available-based RAM and swap, disk I/O/capacity, network ingress/egress and historical time windows with gaps/restart markers. Read-only process and service workspaces preserve coverage and accounting scope.
4. **Instance Workspace:** Summary, Console, Files, Players, Backups and Settings with capability-aware secondary sections. Selected server identity and status appear in navigation; optional shallow original world-inspired panorama is decorative, not runtime evidence.
   - **Summary:** Confirmed power operations, connection information, actual performance/KPIs, player roster, runtime details and recent events/console preview.
   - **Console:** Virtualized searchable/filterable log stream, explicit follow/pause, guarded command input with history, quick commands and audit.
   - **Players:** Native roster and allowlist/operator/ban management; optional separately authorized provider integration with exact identity safeguards.
   - **Files, Worlds & Backups:** Path-jailed File Studio and revision-guarded saves, snapshots, verification metadata, typed-name restore/delete and optional authorized Drive transfers.
   - **Mods / Plugins & Settings:** Bounded local inventory, file actions, reviewed optional metadata, structured settings/gamerules, confirmations and recovery.
5. **Fleet details, Players directory, Events, Chat and Settings:** Keep historical entry points and existing controls; Chat routes to actual Java destinations; Settings includes recovery, appearance and account/session controls.

## Release state

V11.0.0 remains the prior stable source and rollback reference. The Nightfall
workspace is an isolated candidate for a proposed V11.1 visual release; no
deployment, public release or verification is asserted here. Preserve V11 API
contracts, schema 6, single embedded daemon and existing runtime boundaries.
The independent private Bedrock worker remains excluded from managed totals
and Java chat. Real owner Drive consent and upload acceptance remain separate.
See ROADMAP.md, DECISIONS.md, docs/V11.0-RELEASE.md and
docs/NIGHTFALL_WORKSPACE.md.
