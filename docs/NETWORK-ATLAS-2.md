# Network Atlas 2 • Fleet and instance workspaces

Private design checkpoint; not a published V11 or production release. Branch `design/network-atlas-2`, stacked on exact Atlas Phase 1 `78ae18623bd6240f0ce4472654dbc50f1ed58e7d`. The V10.5 production baseline and the V10.6 audit and Atlas Phase 1 commits remain untouched.

## Design decisions

The approved Network Atlas + compact list direction now continues from Overview into management. The **map belongs to Overview**; Fleet answers the narrower question "which instance needs my attention?" A comparable, dense list places values in the same columns, rather than repeating dashboard cards or duplicating the network topology. The selected inspector shares exactly the same component and evidence vocabulary as Overview; Fleet adds actual resource history, disk footprint, recent events and already-authorized actions. Matte content, semantic status colors, restrained accent, floating chrome and the Phase 1 typography/spacing system continue.

| Workspace | What changed | What did not |
| --- | --- | --- |
| Fleet | Compact comparison, four measured summary cells, All/Healthy/Attention, explicit selected row, shared inspector with Summary/Resources/Players/Events, actual contextual menu with mouse/keyboard/touch entry, existing navigation/action rail | No new permission, route, power operation, topology inference or data endpoint |
| Instance cockpit | Common Fleet breadcrumb, identity/version and truthful status, command/address/power controls, horizontally scrollable named subsections and active-page indication, equal evidence strip, measured trend and mini-console alongside one another, runtime/recent events | Actual commands, state, charts, world actions, snapshot selection, provider behavior |
| Console | Compact terminal title/connection indicator, filter, pause, latest/autofollow, original virtual log and context actions, command composer and quick commands fit at desktop height | Existing authorization, stale gating, command transport, quick-command definitions, no silent replay |
| File Studio & Settings | Shared workspace header; consistent list/editor split, grouped controls, clean narrow detail; local settings forms aligned | Existing file jail/limits/expected revisions/atomic write/conflict review, dirty tab model, Bedrock read-only and locked server settings |
| Plugins | Shared artifact table/inspector rhythm, separate disk and runtime evidence, fingerprint/provenance and reviewed advice | No invented loaded status, automatic download/replacement or provider activation; existing guarded artifact/launcher operations remain |
| Worlds / Backups / Events | Same shell and consistent evidence density/action placement; distinct world, backup and event workflows | Existing scoped snapshot/restore guards and recovery/Drive separation; no new scan, delete, upload or restore operation |
| Private Bedrock pilot | Independent section and read-only inspector, same workspace header with only real Overview/Console sections; conflicting managed ID suppresses duplicate pilot | No added worker power, shell or settings capability. Existing capability-gated List players only; no fabricated occupants, TPS or RTT |

At wide desktop, the comparative list stays on the left and the inspector is visibly separate on the right. Its header, section controls and action rail remain in view while the evidence body scrolls and has a named keyboard-focusable region. At a narrower **workspace** width, rather than squeeze the two columns, Fleet becomes list-to-detail. There is one mounted inspector, explicit Back and Escape return to the exact row and restore focus, and detail scrolls naturally. The mobile Fleet summary remains useful context rather than hidden information. Desktop focus and adaptive narrower layout are deliberate, not five separate designs. Instance tabs scroll within their own rail without scrolling the page or stealing focus.

## Truth, safety and continuity

- The managed total excludes the independent pilot and proxy-advertised occupancy from game seats. Duplicate or unavailable exact managed identity is withheld, never guessed from label. Unknown player count remains unavailable; measured capacity is still displayed. A green running process pill is not proof of verified game health. Stale data is labeled and existing action locks remain in force. The Fleet summary distinguishes verified health from unverified instances.
- Fleet preserves filter and exact selected instance through route navigation; Overview's Phase 1 local presentation-only route mapping, selection and incident lifecycle stay unchanged. No new topology edges or API.
- Console drafts are shared between mini and full console for the same **exact instance ID**, within the authenticated workspace only. They are capped at 160 characters and 128 drafts (oldest evicted at capacity); reload/sign-out/new owner clears this memory. No drafts enter persistent storage, URLs, logs, telemetry or requests until the user explicitly submits a command. A stale channel disables submission without losing the draft. No automatic replay.
- Existing File Studio dirty-document/revision guard and review are preserved. Other admin editors retain their existing local draft semantics; this is not a claim that every form persists across navigation. Settings remains subject to existing managed/locked-field controls.
- Shared Atlas list row and inspector eliminate parallel presentational implementations. New components are `AtlasFleet.tsx`, `AtlasInstanceInspector.tsx`, `InstanceWorkspaceHeader.tsx`, `InstanceWorkspaceSession.tsx`, and two small tested pure session/selection models. Existing `Fleet.tsx`, `Pilot.tsx`, `Admin.tsx`, and `AtlasTopology.tsx` integrate them. Scoped styles live in `styles/atlas-fleet.css`, `atlas-instance.css`, and `atlas-instance-tools.css`.
- No daemon, dependency, lockfile, permissions, access mapping, Drive configuration, game files, credentials, real users or VPS service changed. No GitHub push/PR/release or production deployment. Inherited API and security contracts remain unchanged.

## Actual build and verification

The exact corrected embedded assets are **`index-kfL4gC4J.js` and `index-CkqSJChL.css`**. Private dist ZIP SHA-256 `8e53c1fdc40517eaa9180bad11c93172511038d11f73fce9d3218a897d1a9896`. Vite 7.3.8 same local toolchain as Phase 1; TypeScript, 338 unit/contract tests (30 files, +7 targeted tests), and Biome on 138 source files passed without source lint warnings. Production build passed; inherited vendor "use client" and pure-annotation bundler notices remain harmless. No additional runtime dependency.

| Main initial assets (gzip kB) | Phase 1 | Phase 2 |
| --- | ---: | ---: |
| App JS | 114.67 | 116.67 |
| CSS | 33.57 | 38.26 |
| Vendor JS | 135.36 | 135.36 |
| Total these three | 283.60 | 290.29 |

Increase is 6.69 kB gzip (~2.36%), vendor unchanged. These are the initial three asset sizes from Vite's output, not measured network transfer, absolute memory or FPS. Lazy feature chunks remain lazy. We did not claim production performance from synthetic data.

### Actual browser evidence

Browser harnesses host the real Vite bundle on localhost, use synthetic API/WebSocket fixtures, block other origins and reject unexpected writes. This is not a live game/server test. Screenshots all use clearly fictional data; any old production or account data was excluded. Main screenshots: Fleet 1440 and 1920, 1024 list mode, 390 mobile list/detail, resources/events, context/restart cancellation, instance cockpit, full Console, read-only pilot, File Studio, Plugins, Settings, Backups. The visual pair `Fleet/instance` uses the approved matte Atlas shell. Native browser light and forced-colors editor/keyboard checks complement responsive fits.

- **Exact final phase-two test**: 10 feature checks, 6 layout fits, no unexpected writes, foreign requests, JS/unhandled/CSP errors. Tests exercise 1440x900, 1920x1080, 1024x768, 390x844, keyboard, context menus and mobile navigation. The only command request was explicitly intercepted synthetic `list` to exact Towny fixture; sign-out/relogin used synthetic auth. No actual Minecraft command or power request.
- Desktop action footer bottom **868.73px / 900px**, keyboard focus verified; actual full Console quick-command rail bottom **857.97px / 900px**. Before final refinement the full console log viewport pushed the composer below the fold, so one CSS height rule was corrected and the exact final build rerun. Earlier Fleet inspector inner scrolling and Settings fieldset top-alignment were likewise visually inspected and corrected. Mobile inspector remains single-mount/natural flow, with exact row focus restoration. No horizontal document overflow.
- **Final preceding layout** (before only the full-console CSS height adjustment; no tool behavior/structure changed): 14 Atlas Phase 1 feature checks + 9 fits (mapping truth, cancellation, local preference, chart keyboard/table, stale/empty/error, touch), 26 focused tools checks (lock/discard, keyboard Escape, plugin evidence/fingerprint, file dirty/conflict revision, recovery eligibility/scopes, narrow/light/forced colors), 24 shell checks. Direct matte text color contrast minimum dark 5.218:1/light 4.878:1 in tested palette, not a universal accessibility certification.
- Inherited dedicated browser tests passed: Plugins installed vs runtime, pinned/no automatic provider request, precise review/failure, guarded launcher, four widths; Recovery legacy/world/external/Drive separation, stale/partial retention preview blocked, bounded scan, four widths; File Studio CRLF-preserving expected-revision save, collision, no replay after uncertainty, mixed-EOL consent, Bedrock read-only, four widths, exactly five expected *synthetic local* PUTs only. All foreign requests blocked.
- Focused workspace route boundaries: Files/Plugins do not start a console subscription or backup queries; exiting console unsubscribes. Authenticated session cache reset checked. Wider inherited route/polling verification and Linux evidence below.

## Next co-design phases

1. **Phase 3 — Metrics + Activity:** one shared scope/time/control language, precise aligned metric strip and archive chart wells, gap/marker/evidence honesty, stable hover/keyboard/table and clear history provenance. Apple-inspired resource workbench for CPU/RAM/Disk I/O actually measured; sortable/virtualized accessible rows, exact process-lifetime detail, pause/freshness and active/inactive workload profiling. No invented energy/network values or task-kill controls.
2. **Phase 4 — Players + Chat:** shared roster/inspector pattern, authenticated online identity versus access evidence, SMS-like chat with destination continuity, exact per-recipient delivery and no retry of uncertain actions. Preserve ambiguous identity-write locks, mobile and keyboard composer, session-only drafts.
3. **Phase 5 — Settings / overlays / auth:** continuity of anchored menus/search/notifications, profile/preferences and coherent native-like loading/error/empty/accessibility. No new account, provider or auth behavior.
4. **Phase 6 — release candidate QA:** full actual routes and safety tests, both themes, adaptive widths, reduced motion and keyboard/touch, isolated Linux/ARM64, upgrade and rollback rehearsal. Main/GitHub/production only after separate approval.

## Known limits

This is a private design checkpoint. No production/browser session or live network/game telemetry was opened. Actual native ARM64 execution and production load/real player sessions are not verified; cross-build alone is not runtime smoke. The independent Bedrock worker remains limited to its existing reported evidence and gated read-only capabilities. The desktop 900px footprint and tablet/mobile fits are measured at fixture sizes, not every possible font zoom/orientation or extremely long locale. Mobile intentionally scrolls vertically. No new backend behavior or broad WCAG certification is claimed.

### Exact final integrated route and native verification

- **222/222 inherited actual route/layout checks** on final corrected assets, 274 synthetic HTTP requests. Inactive task, chat, roster, plugin and recovery reads stop for more than 6.5 seconds; exact owner logout/relogin cache boundaries; bounded 120-record pagination adds no reads. No unexpected management writes, external requests, JS/unhandled/CSP violations. Final light theme and forced-colors editor fallback also passed. Previous tool/shell screenshots are identified as the immediately preceding build; the only subsequent visual modification was full Console log height.
- Linux x64 exact embedded binary SHA-256 `83ec99eb21854e654dc9b7f178a311615eabd860c070814b8b2ed254888ee8b7`. All 155 backend source hashes match Atlas 1 exactly; modules verified. All 14 available Go package race tests and vet passed; exact final webui race passed. Two pre-existing private Bedrock worker socket tests, `internal/pilot.TestReadOnlyFeed` (8 nested cases) and `internal/pilot.TestUnresponsiveFeed`, failed at AF_UNIX socket creation with sandbox EPERM (before bind); both are explicitly skipped in the otherwise-passing race command. No circumvention or production execution.
- Exact disposable native daemon: **26/26 smoke checks + 133/133 compatibility and round-trip checks**, Phase1 → Phase2 → Phase1 and checkpoint/rollback; every actual served asset byte-match. No real credentials or data; native test services stopped and retained private evidence only.
- Linux ARM64 static cross-build SHA-256 `c5282acbcb5b774664f09b6731250a71e98f6ba03a80a395a0728214846ee4c7`, ELF/CRC and archive checks verified. Native ARM64 execution not claimed.
- Native evidence and ARM64 binary archived privately, not published or installed. Exact source ZIP is separate from the generated SPA and captures this branch including the regression harnesses. No deployment recommendation until complete Atlas release-candidate gates.

### Evidence archive structure

`release-exact-phase2/` and `release-exact-all-routes/` are exact final build browser captures and logs, alongside `release-exact-theme/`. `final-tools/`, `final-shell/`, `phase1-regression-final/`, and `inherited-v102_plugins/`, `inherited-v103_recovery/`, `inherited-v104_studio/` are the immediately preceding build; unchanged by the scoped full Console fit refinement. Actual before/after full console screenshots and numeric evidence document the refinement, not a mockup. Initial asset, source, QA and native archives are separately hashed as delivered.
