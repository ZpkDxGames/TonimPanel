# Phase 3 — Operations shell and Overview

Phase 3 upgrades the existing shell and host dashboard without changing contracts, daemon APIs, production data or the instance subview layouts.

- Compact rail with accent-lit active navigation, server switcher, searchable real instance records, software tags, and daemon telemetry card. The switcher uses the native dialog top layer, viewport-aware placement and the Phase 2 focus helper. Failed inventory refreshes label retained records rather than presenting them as current.
- Structured topbar breadcrumbs, real daemon/telemetry signal popover, command palette and notification controls, persisted three-accent switcher, separate dark/light mode and explicit logout. Accent choices continue to use the Phase 1 store and prepaint script.
- Overview headband pairs the title with an actual daemon health ribbon; uptime is a local estimate only while the health snapshot is current. Retained/unknown signals remain explicit. The compact orbital host hero uses the existing lightweight SVG with offscreen/hidden-tab pause; fleet summary uses existing instance records, prioritizing incidents and providing genuine navigation.
- Four independent host KPI cards, with Host OS RAM explicitly distinct from JVM heap. Mobile places these above the fleet and desktop shows the main chart and both host reserve gauges within the initial 1440×900 viewport. Historical CPU plot retains actual gaps, hover/keyboard inspection, UTC timestamp, and a per-core matrix from actual frames. Animated reserve gauges are based only on known readings.
- Stale age is derived from the accepted frame timestamp and updated only in a leaf component; degraded HTTPS polling is explicitly identified independently from WebSocket live status. No simulated values, fake status, or protocol changes. Existing historical range controls remain for the scheduled Phase 4 adoption; no complete subview overhaul.

## Checks

Verified with pnpm typecheck, lint, tests (81/81, including 3 new freshness/age tests), and production Vite build to an isolated temporary output directory. Lint passed with 25 nonblocking specificity warnings and 10 informational diagnostics (Phase 2 had 4 warnings and 10 informational diagnostics); the next cohesion cleanup should consolidate the retained cascade, but no global subview refactor was attempted in this slice. No new npm dependencies. Compiled Chromium fixtures were exercised at 1440×900 and 390×844. No daemon build, VPS access, remote push, or Phase 4 work.
