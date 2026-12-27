# Network Atlas 1 — private design implementation

Tonim selected **Network Atlas + compact List mode**, based on the V10.6 behavioral audit fixes. This is the first checkpoint of the complete interface redesign, not a published major version. Base: `ac6cf7e27d321aceb9f909c4798299f43e7abeeb` (private audit checkpoint stacked on V10.5 stable main). No production deployment, GitHub push or public release is in scope.

## Design contract

- Floating adaptive chrome, actual owner/profile/avatar/search/notifications/Settings behavior preserved. Existing top/sidebar/compact navigation and mobile dock preference remain available.
- Neutral matte content; shared type scale, spacing, semantic status colors and light/dark equivalents. Glass is reserved for chrome and overlays. No new component/visualization dependency.
- Overview: useful health coverage before details, one compact host metric strip, network atlas canvas with accessible List mode, existing truthful history chart, evidence-first incidents, selected-instance inspector for read-only snapshot details and supported navigation. No invented network routing or synthetic metrics in production.
- Maintain route and selection continuity through navigation; loading skeleton matches new geometry and never asserts unavailable values. Empty/error/stale states remain explicit.
- All file, backup, plugins, player identity/permissions, auth and operation safety/backend contracts stay as in V10.5 and the audit checkpoint. No new API or write endpoint. No access provider or Google Drive configuration activation. No arbitrary shell or service controls.

## Topology evidence and browser-only mapping

The existing API supplies actual instance IDs, software, sampled runtime data and proxy/Bedrock identity, **not** an authoritative list of Velocity routing targets. A known proxy and several Java worlds do not prove they route together. Consequently:

- Default map groups known roles without connector edges. Unknown identities and conflicting endpoints remain unassigned, not inferred by name, address or port.
- The presentation-only routing editor lets the authenticated owner explicitly choose edges between actual, exact distinct instance IDs with supported roles. A stale/missing/ambiguous mapping is not silently reassigned. Bedrock is separate from the Java proxy group.
- Saved map and Map/List preference are local to this browser. They change only the visual workspace. The app does not fetch Velocity configuration, poll routing endpoints, modify routing or authorize anything. Mapping is labeled operator-defined, not live-verified. Exact selected instance state stays in session memory and is reset on sign-out.
- Synthetic visual QA configures Velocity → Lobby/SMP/Towny explicitly to make comparison with Tonim's approved concept meaningful. This is not baked into the software nor inferred from those names.
- A later, separately approved authoritative topology provider could replace local annotations if actual platform support is available. No provider is needed for this interface.

## Complete UI plan after checkpoint review

| Phase | Workspace | Design and verification gate |
| --- | --- | --- |
| 1 (current) | Foundation + Overview/Atlas | Shared chrome/tokens; map/list + selected inspector, evidence and measured host pulse. Test with four viewports, two themes, keyboard/touch/reduced motion, stale/loading/empty, no new network reads. |
| 2 | Fleet + instance workspaces | Table-first comparative fleet (A-style compact List); stable selection/inspector; common breadcrumbs/title/actions. Console, settings, plugins, worlds, File Studio, Recovery adopt common layout rhythm without behavior or permission changes. Use existing safe operations and confirmations; verify high-risk routes synthetically. |
| 3 | Metrics + Activity | Simplified control row and aligned snapshot/footprint, chart-first layout with genuine archive markers/gaps; Apple-style resource workbench with sortable accessible hit targets, selected-process detail, pause/freshness. Profile measured active/inactive work and compare UI. |
| 4 | Players + Chat | One unified roster/inspector pattern, real identity/access evidence separate; SMS-style conversation layout with stable drafts, keyboard/mobile composer and contextual menus. Retain ambiguous-write lock, per-server delivery, uncertainty semantics. |
| 5 | Settings + overlays + authentication | Cohesive segmented appearance/workspace/integrations, theme previews, origin-anchored controls, notification grouping/focus return, sign-in/error states; no auth or provider weakening. |
| 6 | Integration and release candidate | Cross-route QA at 1920/1440/1024/390/320, dark/light, zoom/forced colors/reduced motion/touch/keyboard and manual device/AT review. Full frontend/Go/embedded daemon tests, exact ARM64 CI and isolated native smoke at future approved gate. Record bundle/network/render/idle budgets and rollback rehearsal. No rollout without explicit separate approval. |

## Selection principles

The Atlas identity is the preferred primary design, but Map is not a substitute for the precise table or accessible list. Wider desktops prioritize context and selected-instance detail; tablet/mobile use actual responsive list/detail, not compressed maps or hidden actions. If a materially different alternative becomes competitive, provide comparable previews and discuss with Tonim before changing direction.

## Verification record

### Implementation and evidence review

- The original approved B concept has been implemented as the functioning production-entry layout, not an unrelated static page. Dark/light shell and Overview use existing Inter/Manrope/JetBrains Mono, one matte hierarchy, floating chrome and actual profile/search/notifications navigation. Desktop sidebar/rail preference and mobile bottom dock are preserved. Accent customization remains live, with contrast derivation updated against the actual new matte surfaces. No semantic disk/RAM/status color policy was weakened.
- Overview map uses exact role grouping and explicit local operator-selected route annotations. Compact List supports side-by-side status/players/tick or RTT/host CPU/RSS. Inspector uses real sampled identity/metrics/freshness; summary, players and existing events can be inspected without adding network subscriptions. Open instance/Console/Files use existing supported routes and guards. The existing independent private Bedrock pilot card is preserved when separate from managed inventory.
- Selected instance is checked against valid unique IDs, with safe fallback only to eligible current inventory. Stale/ambiguous routes are withheld. Empty inventory explicitly says no managed instance rather than presenting a meaningless 0/0 healthy. Mobile inline inspector respects focus and user selection. The incident indicator is early on mobile, derived from the shared actual lifecycle logic; Pending, Unconfirmed, Active, Recovering and Resolved are not conflated. A six-case static rendering regression was added after audit found the first summary mistakenly labeled other open phases as Recovering.
- First built visual pass exposed real selector collision in inspector Open instance CTA and unnecessary map height. Both corrected; actual second build map layout is near approved B composition and CTA spans inspector with icon and readable label. The actual graph preserves the existing range, zoom, table, graph-color and time-axis controls, so original 1440×900 preview's simple chart consumes less space than real app: actual host chart fits, detailed incident strip may sit just below fold. At 1920×1080 the complete overview including incident strip fits. On mobile compact incident status is placed before the map and selected detail appears inline. At 1024×768 readable two-pane context persists with vertical scroll; existing Fleet's compact CPU wrap remains a later phase visual refinement, not horizontal page overflow. No decorations or fake data added to compensate.
- Fixture screenshots use the same illustrative 23.4GiB host, 10.1GiB RAM, 193GiB disk, 43.8GiB used, three Java players, and level-appropriate SMP metrics as the concept, but CPU shape/time and versions reflect synthetic live API fixture. The graph retains user-custom accent; unlike the illustrative green CPU line, the real default blue accent is valid and RAM green remains semantic.

### Build and bundle

The exact final asset names are `index-sQ8ZbN4H.js` and `index-Ws6LLL0E.css`, final SPA ZIP SHA-256 `d1a8856852cae9451d09993e64785d44e4a557c62c47b1646d53f1c59d674ea4`. Vite 7.3.8, 340 modules transformed, same locally locked dependencies and toolchain; build in 2.31s (single run, not a performance benchmark). Existing third-party build annotations/directive warnings remain non-fatal. No new runtime dependency or backend feature.

| Initial asset gzip (decimal kB) | Audit base | Atlas 1 | Delta |
| --- | ---: | ---: | ---: |
| Main JS | 107.66 | 114.67 | +7.01 |
| Vendor JS | 135.36 | 135.36 | 0 |
| Main CSS | 27.79 | 33.57 | +5.78 |
| Combined | 270.81 | 283.60 | +12.79 (~4.7%) |

The added scoped topology/editor/inspector and responsive foundation cost small intentional bytes; vendor unchanged. Do not claim faster CPU or RAM without production profiling. Observed route-scoped read behavior remained intact, and selecting/subdividing Atlas never produced instance-detail requests or console subscriptions.

### Verification of the exact final build

- Frontend **331 tests / 28 files**, TypeScript noEmit, 127-file warning-level Biome lint and Vite build pass; eight topology-model tests and six incident phase display tests address invalid/missing/duplicate/accessor/oversized mappings, Pending/Unconfirmed/Recovering/Resolved correctness.
- Dedicated Atlas browser regression **14 feature checks, 9 layout fits**: unconfigured zero edges; explicit 3 valid edges and no Bedrock; local config persisted/cancel with modal focus restored; keyboard chart 5-min window and sample table; List and exact selection across routes; real open instance navigation; no detail read/poll or console subscription; 1440/1920/1024/390 dark/light and mobile touch selection; stale edges withheld; refresh; invalid local mapping; authoritative empty; intentional inventory 503 error/retry. One deliberate 503 response verified; no unexpected page/console/CSP/external/management-write errors. All tests use loopback synthetic data.
- Exact all-route regression **222/222** layout/route checks across five synthetic instance classes and four viewport sizes; 275 synthetic requests (271 GET +4 fixture auth POST, one timing-related GET difference versus the earlier comparable audit run), 24 subscribe/24 unsubscribe balanced, unchanged inactive reads over 6.5s, session-reset and local 120-row directory pagination without extra requests. No management writes, unexpected requests/errors or external calls. Separate shell **24/24** across four widths and dark/light proves floating top rail, existing sidebar/compact modes, keyboard/overlay focus return, mobile dock/composer clearance, and forced-colors fallback. Direct matte visible text contrast worst measured dark 5.22:1 / light 4.88:1; constrained heuristic, not accessibility certification. Light and forced-colors File Studio native textarea fallback passes.
- Inherited real browser V10.1 incident/archive regression passes on final assets: initial insufficient evidence, sustained Pending→Active, active across Overview→Metrics→Overview, actual Recovering→resolved, refreshed session gathering again, exact audit grouping/raw history, archive ranges, keyboard/time markers/gaps/retry/CSV and four widths. Optional Atlas-specific assertions verify pending mobile label means observing (not recovering), then actual active, recovering and resolved/neutral wording. No external calls or management writes.
- Native Linux independent cloud: all 14 available Go race packages and vet pass against unchanged audited backend (155 file hashes independently matched); two named Bedrock pilot socket tests remain excluded on this sandbox after baseline EPERM, without bypass. Exact final embedded webui race passes. Native x64 **26/26** smoke and **133/133** prior-audit→Atlas→prior-audit plus independent cold-checkpoint compatibility/rollback verification, including actual authenticated shell health, access denial, fleet/runtime/storage/current and historical telemetry, existing session, DB and offline runtime metadata, byte-exact embedded assets and root. Native x64 SHA-256 `210d732c7f6d8852c8a2ccdaba95260d60aedbc141d99b2f9357be9da0cd5803`; static Linux ARM64 cross-build SHA-256 `293c1af6288b5d264861963946611b996481f13657b28b99a71156e861d8d2ef`. **Not executed on native ARM64.** Prior audit x64 hash unchanged.

This is private development-only source. No merge/push/tag/GitHub release, daemon update, VPS access, Java/Bedrock restart, credentials, permission/provider activation or production write. The audit is the baseline; future phase 2 starts only from the private reviewed checkpoint and does not overwrite the audit branch.

Known limitations: static concept preview was not a responsive product. This checkpoint tests built application behavior, but manual assistive technology, physical mobile soft keyboard and native ARM64 runtime are later release prerequisites if not available in isolated environments. The proposed future phases are not implemented.
