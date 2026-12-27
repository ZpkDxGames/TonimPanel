# Network Atlas · Phase 5
**Owner access, workspace preferences and shared overlays**
Private implementation and verification checkpoint, December 27, 2026

> No deployment, version bump, GitHub publication or contact with the VPS. All browser screenshots and authentication checks use a disposable loopback fixture with synthetic identities, events and readings. The approved Atlas 4 checkpoint is preserved.

## What changed

| Surface | Design and behavior | Scope guard |
|---|---|---|
| Account/profile | Origin-aware profile menu, adjacent desktop settings cascade, stacked dock-safe mobile controls, clear active-session entry. | Same owner and existing sign-out action. |
| Settings | Workspace, Appearance, Telemetry and Notifications & safety are grouped by intent. Theme, density, navigation, motion, cadence, chart curve, console follow, custom scheme and existing preferences remain available. The scheme editor includes local visual examples, not fabricated telemetry. | Device-local settings only; same values, persistence, reset and critical-action policies. |
| Search | Anchored command palette with scoped results, visible keyboard hints and scroll-bounded results. Active selection stays valid when search changes. | Same navigation and existing guarded callbacks; disabled player actions are no longer offered in search. No additional privilege or command endpoint. |
| Shared menus | Context menus, pickers, tooltips, toasts, confirmation dialogs and Activity detail use the existing matte content/floating glass vocabulary. Position relative to origin, clamp to visual viewport, respect reduced motion and restore connected origin focus when the closing overlay actually owns focus. | No new service, dependencies or network requests. No older overlay steals focus from a newly opened surface. |
| Confirmations | A second request cannot replace a confirmation already being reviewed; navigation/unmount cancels outstanding approval, and dismissal is idempotent with a bounded fallback when animation completion is missing. | Existing explicit confirmation requirements and callbacks retained; no widening of file, power, permission, recovery or chat writes. |
| Notifications | Clear "latest recorded operation stage" inbox vs immutable raw Event history; locally sort newest/oldest and filter unread. Read, clear read, undo, existing search and severity/source/category/priority filters remain. | Mark/clear are local inbox operations, never server audit deletion, incident closure, or evidence of completed runtime change. |
| Owner access | Device/session list first, current-device indicator, actual timestamps when reported, explicit revoke controls, then connected services. Google sign-in and optional Drive backup are separate. | Existing session revoke confirmation, same Google link step-up form requiring TonimPanel password and fresh authenticator code. |
| Signed-out entry | Responsive understated Atlas brand/intro and owner sign-in; available native and Google methods; inline errors and fallback; no sample usage stats or real data on logged-out pages. | Existing auth options, owner-only Google, native password/TOTP and same-origin form/API unchanged. Password/TOTP fields clear after submission as before. No new recovery path, provider or stored secret. |

## Visual system and continuity

The approved Network Atlas information architecture stays intact: topology/list and selected inspector, Fleet workspaces, Metrics/Activity analysis, Players/Chat, existing File Studio/plugins/recovery pages. Phase 5 changes chrome and shared interaction primitives rather than replacing these workflows. Dark and light use restrained tinted surfaces, accent only for selection/action; existing semantic health, green RAM and disk thresholds are unchanged. Settings favor meaningful groups and scroll inside the bounded cascade at smaller heights; the user can access all controls without crossing the mobile dock. Compare the Phase 4 and Phase 5 synthetic settings/notifications screenshots in the evidence package; they use representative (not identical) fixture routes/events, not a controlled pixel-diff claim.

### Exact viewport evidence

| Case | Observed bounds |
|---|---|
| Desktop 1440×900 | Settings starts six pixels to the right of profile; y=8–892. Search x=936–1346; notifications x=938–1418. |
| Desktop 1920×1080 | Settings y=122–1071.5; notification inset maintained. |
| Tablet 1024×768 | Settings y=8–760; scrollable, no page overflow. |
| Mobile 390×844 | Settings y=281.67–764; mobile dock starts at 772 (8px clearance). Search ends at 458.05. Notifications intentionally occupy full-screen modal; composer above dock by 66.64px. |
| Dual-method login, both themes | Submit visible within all four viewports: bottom 744.05/900, 834.05/1080, 676.16/768, 799.41/844. No document vertical expansion in these clean frames. |
| Representative text against matte surfaces | Dark minimum sampled 8.41:1; light 6.95:1. These six color pairs are not a universal WCAG certification. |

A separate clean screenshot set includes dark/light desktop settings, color editor, search, notifications, owner session/step-up, native and dual-method login, mobile settings and owner access. The full route evidence includes Overview, Fleet, Metrics, Activity, Players, Chat, Recovery, Towny Console/Files/Plugins/Settings at representative widths and both palette and notification overlay states. No real player names, credentials, provider tokens or VPS data appear.

## Build footprint

Exact embedded asset entry: `index-BXCQCgyI.js`, `index-C4t9fSYi.css`; unchanged vendor `vendor-DxncE_Ln.js`. Vite gzip figures (kB):

| Asset | Atlas 4 | Atlas 5 | Delta |
|---|---:|---:|---:|
| Main JS | 119.03 | 121.29 | +2.26 |
| Main CSS | 43.78 | 47.07 | +3.29 |
| Vendor JS | 135.36 | 135.36 | 0 |
| Entry total | 298.17 | 303.72 | +5.55 (+1.86%) |
| Lazy WorkspaceTools JS | 4.15 | 4.45 | +0.30 |

No new dependency or backend feature. Main build measured 2.66s on the user's existing Windows toolchain with Vite 7.3.8; prior vendor PURE-annotation notices only. Build time is a single sample, not a benchmark. Broad fixture proved inactive task/chat/roster/plugin/recovery reads cease over 6.5 seconds; no extra reads from preference changes/navigation, bounded file pagination and no unnecessary console subscription. UI remains responsive; no quantified production CPU claim.

## Verification

Exact working source is stacked on `6a0f875f8bb54d114e363179cf8ef4870309d8ba` (Atlas 4); branch `design/network-atlas-5`. No daemon or package/lockfile change. Source diff includes `Tools.tsx`, `ColorSchemeEditor.tsx`, `Overlays.tsx`, `UI.tsx`, `activity/ActivityDialog.tsx`, `LiveLogin.tsx`, `WorkspaceTools.tsx`, scoped CSS and geometry helpers/tests, plus the reproducible synthetic harness. Some larger line counts reflect formatter normalization, not new backend architecture.

| Suite | Result |
|---|---|
| TypeScript, Biome, Vite | Pass; Biome lint 153 source files, no fixes needed. |
| Vitest | 347/347 across 33 files; five new geometry/clamping tests. |
| Actual built-app broad routes | 222 checks, 281 synthetic HTTP requests, zero management writes/external/CSP/JS/unhandled; owner sign-out/new-session file-cache separation; pagination bounded to 120 and no extra requests. |
| Phase 5 focused actual browser | 19 checks +12 fits; 64 synthetic HTTP requests; five expected fixture 401 errors only; no unexpected writes/external/CSP/JS/unhandled. |
| Clean captures and extra auth layout | 20 screenshots; eight dual-method fits across both themes plus mobile owner fit; native option availability, Google failure fallback, cancellation of a current Builder Kick and no matching action after leaving detail. |
| Native owner access | Mock wrong submission clears password/TOTP, protected session expiry returns to sign-in, exact synthetic relogin clears prior private Chat/File drafts/cache. Explicit mock logout; Google option URL and link step-up form inspected only, never submitted/navigated externally. |
| Prior Atlas 1/2/3/4 regressions | Map/list/inspector, route continuity, read-only Bedrock, stale evidence, console drafts, metrics archive and counters, Activity PID lifetime/pause, duplicate player identity and safe delivery/clear semantics. Phase 1: 14 +9 fits; Phase 2: 10 +6 fits; Phase 3: 18 +17 fits; Phase 4 script reports 19 +16 fits. All pass. |
| Existing V10.1–V10.4 workflows | All pass: V10.1 sustained lifecycle/audit/archive; V10.2 plugin disk/runtime/pin & advisor; V10.3 recovery metadata/retention/Drive; V10.4 File Studio conflict/draft/no-replay and exact player identity. Only explicitly expected synthetic file PUTs and prior fixture chat/console actions; no real or external operations. |

The portable focused harness is `tools/verify_atlas5_shell_auth.cjs`. Run after building the real app, with `QA_PLAYWRIGHT` (local Playwright installation), `QA_CHROMIUM` (local Chromium executable as needed), and `QA_ARTIFACTS` (private evidence output). It serves the real dist from ephemeral 127.0.0.1, intercepts synthetic fixtures only, forbids external requests, asserts intended synthetic POST counts, and closes browser/server. No real authorization credentials, provider or API calls. The optional clean-presentation harness is in evidence. Previous scripts retain exact safety assertions.

### Binary identity and native tests

SPA archive SHA-256: `769e6b2f8632068e4cd58f44ef8a5dc626b70bda17673474b20541d671e09505`.
Native Linux verification independently embedded those exact assets in the unchanged daemon tree (155/155 backend hashes), offline module verification, 26/26 native synthetic daemon checks, 133/133 Phase 4→5→4 continuity/rollback and cold checkpoint checks, all served bundle bytes equal.
Native Linux x86-64 SHA-256: `3383c193a44fc250fc3912cbdfd2faf304e97ff064e7c037b8c636f9249c5cc5`.
Static Linux ARM64 SHA-256: `1a461da69b63067a4202aaa0852a3a2e922384dc19a6b6c24e38803e24101740`.
Go tests with race detection and vet passed for all 14 available package suites, including the final embedded web UI. Two previously verified sandbox-blocked AF_UNIX tests were excluded: internal/pilot.TestReadOnlyFeed (eight subcases) and TestUnresponsiveFeed, which fail EPERM before bind under this sandbox. No bypass. ARM64 is a verified static cross-build, not native ARM64 execution. No VPS contacted or service changed.

## Limits and recommended Phase 6

- Chromium headless at the tested desktop/tablet/mobile viewports, including emulated touch and reduced motion, is not physical-device testing, every browser engine or a comprehensive accessibility audit. The signed-out and provider flows use fixtures only: actual Google, real TOTP account ownership, live Drive/audit and real permissions were not exercised.
- Local inbox flags do not rewrite event history; incident lifecycle remains evidence-driven and session-scoped as previously documented. No new backend persistence or telemetry is implied.
- ARM64 runtime validation remains separate. Sandbox socket restrictions are reported above, not bypassed.
- Phase 5 is a **private design checkpoint**, not a release claim.

**Recommended Phase 6 — integrated Atlas release candidate.** Freeze interface direction, review each phase together for spacing, labels, keyboard focus restoration and modal nesting, all states (initial, empty, stale, partial, error and recovery), no inactive polling, theme and responsive continuity and dead-code/duplicate-style reachability. Fix only demonstrated regressions or safe obsolete code; retain API, security, Bedrock and recovery semantics. Repeat exact full tests, integrated native daemon and rollback, compare build footprint and prepare migration/readiness docs. GitHub branch/CI, native VPS ARM64 smoke, merge/version release and deployment are separate approval gates. A live rollout must use a verified stable V10.5 rollback snapshot, empty Java fleet, exact artifact/CI hash and Bedrock continuity. Do not publish from this checkpoint.
