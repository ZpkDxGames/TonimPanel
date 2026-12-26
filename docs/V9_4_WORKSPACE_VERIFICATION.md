# V9.4 — Conversation and resource workspaces

Scope: V9.3 review branch plus two frontend workspaces and root view continuity.
The approved V9.3 access providers, daemon contracts, authentication, plugin
code, Java/Bedrock runtime and production settings are unchanged.

## Chat

- Configure conversations using the actual Java chat targets. Universal is an
  aggregate thread and a broadcast destination, not an invented private chat.
  Individual server threads include messages actually observed there and
  dashboard messages addressed/reported as targeting that server.
- Use concise previews, grouped consecutive sender bubbles (actual UUID for
  player messages), local-day separators, preserved per-message timestamps and
  exact receipt/status and context menus. Grouping has no effect on dispatch.
- Keep each draft in the authenticated React session, with one bounded shared
  pending send/retry/clear operation token. A route remount cannot repeat an
  in-flight dispatch; a previous session cannot settle a new session's action.
  Requests are bounded, conflicting/uncertain outcomes never auto-retry.
- The scrollable thread follows new messages only while at the bottom. Show a
  jump affordance for new messages while inspecting older history. A receipt
  is provisional until the next successful authoritative snapshot.
- The desktop composer uses a one-row expandable pill and icon send control;
  mobile exposes a compact conversation rail, roster disclosure, safe-area and
  keyboard-aware composer and accessible context actions. Existing MiniMessage,
  per-server Info, eligible Resend, announcement confirmation and confirmed
  Clear History semantics are preserved.
- A fresh roster observation can open the real Players inspector for its exact
  UUID. No name guessing, no private player identifier or message draft in a
  URL, no persistent browser storage, no synthetic roster row on missing data.

## Activity

- Overview, CPU, Memory and Disk I/O resource modes use the existing host/task
  counters: no invented network/energy or uncollected process data.
- Integrated resource/scope/search/sort toolbar, grouped and measured virtual
  rows, compact task inspector, accurate read/write/total rates, memory basis
  and limits, and a compact host-scoped measurement footer. CPU remains percent
  of all host capacity, not one core. A total is missing unless both constituent
  rates are known.
- Keep Minecraft, system services and all observable processes separate and
  preserve exact PID lifetime identities, partial coverage and explicit scope.
  Pause freezes the sample and stops its polling; stale and missing readings
  retain honest labels/retry. No arbitrary host process management.
- Restore scope/resource/filter/sort/selected identity when returning within
  the signed-in session, not from persistent storage. If a prior exact task
  identity is no longer reported, do not select a reused PID. Narrow screens
  use measured cards and an accessible inspector; short lists no longer leave
  a disproportionate empty pane. Alerts stay in Notifications/instance Events.

## Verification matrix

- Strict TypeScript, lint, 278 Vitest checks, bundled Vite build, embedded
  native binary, Go vet, installer syntax and Linux ARM64 cross-build pass.
- Focused Chat browser fixtures verify real target filtering, grouped bubbles,
  bounded session drafts, delayed operation across route remount (one POST),
  new-message jump, exact delivery Info, partial roster, Players handoff and
  dark/light at 1920, 1440, 1024, 768, 375 and 320px. The real authenticated
  daemon/gateway test exercises loopback bridge peers, styled inbound dedup,
  individual delivery, eligible resend, universal announcement, unconfirmed
  recipient not replayed and confirmed history clear without deleting drafts or
  preventing new messages.
- Focused task browser fixtures verify resource sort, null storage and Bedrock
  counters, exact PID lifetime, virtualized 186 processes, session continuity,
  pause/disabled polling, stale retry, dark/light from 320–1920px, touch targets
  and modal focus. The combined handoff fixture verifies correct UUID for two
  same-name players and actual narrow Players inspector with independent drafts.
- Inherited V8/V9 scopes, chart/notification semantics, power confirmation,
  shared route geometry, mobile keyboard/dock, V9.2 player observation and V9.3
  access guards passed in the cumulative browser suite (V8.1/2 invoked by V8.3; V8.4,
  V9.1–3 plus the three V9.4 browser fixtures and real gateway integration).
  Full unmodified Go race/TypeScript/ARM64 CI is the draft review gate.

All browser data above are synthetic disposable fixtures; no real player data,
production session or externally transmitted messages. Runtime execution on the
actual ARM64 host and V9.3's exact-runtime LuckPerms activation test remain
release gates for V9.5. Both optional access integrations remain disabled until
independently verified and authorized. No merge/deployment in V9.4.
