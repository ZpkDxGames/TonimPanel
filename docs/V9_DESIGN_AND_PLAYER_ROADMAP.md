# TonimPanel V9 — adaptive operations workspace

**Status:** V9.1–3 review candidates verified; V9.4 design and isolated development approved 2026-12-26. Optional V9.3 provider activation retains a separate exact-runtime gate. All work is isolated from production until the consolidated release independently passes its deployment gate.

## Design intent

V9 is a coherent operator workspace, not a replacement of TonimPanel's identity or backend. Preserve the dark-first, restrained matte cards, floating glass control chrome, local fonts and SVG icons, shared responsive width, and existing optional sidebar/rail. Start with a meaningful operational question, then reveal detail at the point of need.

| Surface | Primary question | Interaction |
| --- | --- | --- |
| Overview | Is the host and fleet healthy? | Stable KPI row, performance chart, alerts and complete instance cards |
| Fleet | Which instance needs attention? | Select a card, keep inspector selection, open console/details |
| Metrics | What is consuming capacity, and how has it changed? | Synchronized capacity bar baselines, explicit measurement scope, truthful history |
| Players | Who is online, where, and what access do they have? | Searchable directory, per-player inspector, context actions (V9.2–3) |
| Activity | Which Minecraft or host task consumes resources? | Native-feeling resource table, sort/search/group/inspect (V9.4) |
| Chat | What has been said, and which server receives my message? | Conversation sidebar, grouped messages, pinned composer and delivery details (V9.4) |

## V9.1 design foundation

- Extend the existing CSS tokens/preferences and graph-color store; do not introduce a second styling stack. Appearance includes a live accent preview, presets, validated custom RGB color, host graph colors and reset. Derive contrasting colors separately for dark/light. Persist only non-sensitive local appearance preferences. Explicit status and capacity colors, instance identity and data truth are unchanged.
- Use one green host-memory role for Overview RAM and RAM history; CPU and RAM composition tracks share a vertical baseline at desktop widths. Compact views stack instead. Keep current host accounting distinctions, private Bedrock scope, and chart threshold overrides; no telemetry change.
- Reserve stable scrollbar space on desktop, shared page header geometry and existing workspace cap. Restore each route's previous document offset for the authenticated browser session; new routes start at the top. Keep Fleet selection/filter on return; clear session view state on sign-out. Retain focus management and reduced-motion behavior.
- Initial session and inventory loads use passive, route-shaped neutral skeletons. Loading is not a zero, an empty roster or an offline server. After first successful data, keep readings and explicit freshness/errors; never hide them behind a skeleton on refresh. Admin, chat and lazy panels get local loading placeholders. Error stays retryable. The skeleton contains no pretend names, telemetry, controls or chart marks.
- All graph series remain on the existing SVG engine. Maintain no dashboard-generated fake data, no extra runtime dependencies, no web-server changes, and no Bedrock changes.

## V9.2 — unified read-only Players

Introduce the `#players` route and all existing navigation modes, including compact/mobile layouts. Reuse the native per-instance management contract (/api/instances/{id}/players) and the same-origin player skin rendering currently used by Chat and instance player pages. Consolidate shared query/cache logic, bound concurrency and poll only visible/needed routes.

Show online players (unique Java identity) grouped/filtered by backend, observed count with coverage/freshness, player heads, current server, and inspector detail if authoritative reporting (e.g., UUID, ping, world, rank support). Do not infer exact presence/location from proxy advertised count or invent Bedrock telemetry. A player in a server transition may appear twice; deduplicate identity and expose ambiguity instead of inventing a location. Existing per-instance /players remains canonical for legacy links. The first implementation includes a separate Access records view for native backend allowlist/operator/ban entries; it does not claim those entries control Velocity admission. The context menu supports Info, copy UUID/nickname, and a link to the existing instance Players screen. No new player writes in this slice.

## V9.3 — proposed optional Towny permissions and network access

**Architecture approved for isolated development (ADR-024):** the existing AGENTS.md boundary restricts the metrics adapter to telemetry and native protocol to ordinary player actions. LuckPerms is a separate domain; the proposed ADR below extends the architecture narrowly without changing the metrics adapter, proxy authentication or runtime driver.

- Introduce an optional, disabled-by-default, narrowly scoped permission integration for configured LuckPerms-enabled Paper instances (initially Towny). Use LuckPerms public API, asynchronous load/modify/save and explicit results. Do not edit its database directly or execute arbitrary console commands. Use a deliberately configured loopback-only authenticated request/response transport (prefer reuse of an existing vetted transport contract only if it can preserve capability isolation). No public listener, no new broad daemon privilege. Separate capability identifier from measurements and chat.
- Owner-only browser endpoints with same-origin session/CSRF enforcement, typed validated request and response contracts backed by Go and Zod golden fixtures. Validate configured instance, exact player UUID and actual LP user identity; names are display/lookup labels, not an authorization key. Distinguish UUIDs on offline-mode vs verified premium accounts. No guessing missing identity or automatically creating LP accounts.
- Read configured groups, direct nodes and applicable inherited permissions with contexts/expiry clearly labeled. Role changes should offer the existing Visitor, Friend and BestFriend groups; the protected Owner group and operator-only privileges cannot be granted or removed by this first UI. This first implementation only changes the three approved role memberships; direct permission nodes remain inspectable, with no arbitrary node writes, wildcard/global privilege escalation or raw text commands. Show diff and confirmation; re-read authoritative state before applying to detect concurrent changes. Never report success before a verified result. If timeout is ambiguous, re-read (do not blind retry). Record action, target instance/player, outcome and relevant before/after without secrets. Review/undo inverse mutations separately, only where current state still matches.
- Network access management is separate from backend Paper allowlists. The optional Velocity nickname-whitelist integration targets the real configured authority, preserve existing list and online auth controls, validate case-insensitive names, atomic writes within the configured instance sandbox, re-read after write and audit. Do not turn backend allowlists on/off or conflate registration, authenticated premium identity and nickname access. Test reads and writes with disposable identities; live activation requires a separate approval.
- Degrade cleanly when optional provider unavailable: show reason, hide or disable unavailable mutating actions, no JAR changes outside approved release window. Independent Bedrock pilot remains out of scope.

Test with disposable accounts/groups and all rejection paths (unknown identity, protected Owner, stale view, provider offline, duplicate/concurrent mutation, malformed input, expired session, unauthorized origin, conflicting UUID, lost confirmation). Preserve live Towny groups/permissions until separately approved for deployment.

## V9.4 — Chat and Activity

Chat uses a compact conversation list by configured destination and a readable thread with grouped consecutive sender bubbles, local-day dividers, fixed composer, local drafts scoped to the current session, and a visible unread/new-message jump affordance. Public chat plus system announcement only; player selection opens the player inspector, not a fake DM. No new chat retention. Preserve MiniMessage text styling, delivery states, per-server Info, safe explicitly eligible Resend, and Clear History semantics. A dispatch receipt is not a read receipt.

Activity stays read-only for host services, inspired by macOS Activity Monitor: large sortable searchable grouped table, meaningful resource modes for available counters, compact process inspector and evidence of sampling scope. Keep measured virtualization, PID lifetime identity, CPU host capacity semantics, pause and selected task focus. Do not add kill controls for arbitrary system services. Event history remains Notifications / instance Events.

## V9.5 — verification and release

Every slice gets a scoped draft PR and review. All supported routes at 320, 375, 768, 1024, 1440, 1920 pixels; dark/light/system; comfortable/compact; top/sidebar/rail; keyboard and touch; 200% zoom; reduced motion. Exercise delayed first loads, successful empty states, rejected requests, stale last-good readings, reconnection, long console/Activity data, chart extrema/gaps and user preferences. Target no unexpected layout shift attributable to asynchronous rendering where geometry is known (CLS ≤0.1) and no query storm while hidden. Verify contrast (WCAG 2.2 AA text ≥4.5:1, graphical controls ≥3:1), preserve explicit labels, no unexpected focus theft, and avoid animated layout updates.

Run pnpm typecheck/lint/test/build, Go race/vet, golden fixture parity, native embedded build/browser harness and ARM64 build/smoke, with secrets and production data excluded. Base production stays V8.5 until approved consolidated release. Artifact digest, preflight backup and rollback, bounded daemon readiness check, Java recovery and Bedrock continuity are release gates; no automatic restarts or production writes in the slices.

## Research and application

- [Apple HIG design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles) and [split views](https://developer.apple.com/design/human-interface-guidelines/split-views): predictable control placement, context retention and adaptive panes.
- [Apple Activity Monitor](https://support.apple.com/guide/activity-monitor/view-information-about-processes-actmntr1001/mac) and [Messages](https://support.apple.com/guide/messages/welcome/mac): task inspection and conversation-first navigation, not a replica of the macOS interface.
- [Apple HIG color](https://developer.apple.com/design/human-interface-guidelines/color) and [context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus): semantic signals separate from custom appearance; relevant contextual actions and explicit alternatives.
- [Carbon loading patterns](https://www.carbondesignsystem.com/building-blocks/core/patterns/loading) and [web.dev CLS guidance](https://web.dev/articles/optimize-cls/): reserve final geometry before data arrives, keep existing view when updating.
- [Grafana dashboard design](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/): overview before detail, simple purpose-built graphs and refresh matched to source frequency.
- [W3C ARIA menu pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/) and [status messages](https://www.w3.org/WAI/WCAG21/Understanding/status-messages): keyboard/menu context, focus return and accessible status labels.
- [LuckPerms public API usage](https://github.com/LuckPerms/wiki/blob/master/pages/Developer-API-Usage.md): typed user/group nodes, context-aware reads, asynchronous official user modification and storage. This is the proposed V9.3 integration basis, not a deployed permission API.
