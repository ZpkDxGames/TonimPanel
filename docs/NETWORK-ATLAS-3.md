# Network Atlas 3 • Analytical workbench

Private design checkpoint in `design/network-atlas-3`, stacked on exact Atlas Phase 2 `aab139f01d64e8634372968e04f2621982cc7d95`. This is a continuation of Tonim's chosen Network Atlas + compact list direction. It does not publish a V11 version or deploy a change. Earlier audit/Atlas 1/Atlas 2 branches remain available.

## Design outcome

**Metrics answers "what changed, and what evidence supports it?"** The Phase 2 screen placed occupancy/footprint detail above all charts, pushing CPU and RAM traces below the fold on a 1440×900 desktop. The new analytical hierarchy places a compact measured host snapshot above the live range rail and a synchronized two-column chart workspace, then the reconciliation ledger. CPU/RAM history and their controls are immediately visible at that viewport. Network and disk charts follow in the same geometry; narrow screens stack the charts naturally rather than crush chart labels. Charts, controls and evidence remain matte; glass remains floating shell and overlays. Colors remain the owner's existing graph palette and semantic status thresholds.

- Compact snapshot: CPU, RAM, host root disk, separate receive/transmit and uptime, with real latest-sample/freshness context.
- Live: 30s/1min/5min/30min, CPU or load, RAM, receive or transmit, disk capacity used or read/write rate. Each card exposes the latest available reading, mean of available readings, reported extrema, measured/supplied positions and actual uncertainty. A singleton/all-gap series does not become a fake interactive slider. Existing pointer, keyboard, zoom, data-table and per-graph color controls stay.
- Archive: same mode rail and coherent historical workspace, 15min/1h/6h/24h/7d exact completed bucket range, CPU/RAM/receive/transmit, recorded events and missing intervals, evidence ledger, period comparison, CSV and explicit retry. Storage/load remain live-only. No archive backfill with live data, no fabricated samples or unsupported quantiles.
- Footprint: CPU total + idle on the exact aligned sampled window when available; reconciliation only when that window is complete. RAM host used and managed measured process RSS composition use **different** accounting bases. We do not infer an "other RAM" residual where RSS may overlap shared pages; independent Bedrock container observation remains separate. CPU/RAM labels and tracks align exactly at desktop widths.
- Disk capacity usage retains fixed green/yellow/red semantics; read/write and graph colors retain existing preferences. RAM default remains green. Load is not CPU percentage. There is no new network, player, percentile, TPS or Bedrock measurement.

**Activity answers "where does reported resource pressure originate?"** With inspiration from Apple Activity Monitor, an actual host resource strip leads into the resource-specific scope/filter/sort controls. The existing virtualized list compares Minecraft instances, system services and all observable processes. A single selected-task inspector shares the Fleet visual rhythm: persistent identity and evidence sections, an independently scrolling evidence body, real supported Inspect navigation only.

- Resource modes: Overview (all existing reported fields), CPU (host normalized), Memory (explicit RSS/container/cgroup accounting basis), Disk I/O (read/write and combined rate only if both were measured). No new task actions, arbitrary process controls, network/energy modes or shell/root access.
- The inspector shows actual task availability, last report, scope, identity, resource history and existing applicable events. History is limited to the **exact** selected task identifier and contiguous matching process PID/start-ticks suffix, not a matching name or reused PID. A process replacement cannot inherit the previous process's trend.
- Pause preserves already sampled latest/history values and stops both task reads while paused in the mounted Activity view; as before, leaving and remounting Activity resumes the normal live view. Stale, missing, partial, truncated and unavailable coverage remain explicit. Inactive Activity ceases its own task polling; no additional console subscriptions or data provider.
- Desktop task list and inspector align visually, with evidence scroll independently focusable and the action rail visible at 1440×900. When workspace width is insufficient (including tablet/narrow and side navigation), the task browser leads to a single inline detail with Back/Escape and exact originating row focus (search fallback if no longer mounted). No second inspector or modal duplicate. Mobile vertical scrolling remains intentional.

### Continuity and safe limits

Metrics live range/chart selections and archive mode/range/metric/comparison are held in the authenticated session view, like existing Activity state. Navigation away and back preserves the view; logout/relogin and reload reset to default Live 1min / Archive 1h CPU. No metric or process data is stored as a preference, sent to a new endpoint, placed in a URL or shared externally. Activity's selected identity/filter/sort remain in the existing session state and exact validated task model. Initial both-page loading is passive neutral geometry in the same hierarchy, not misleading data/controls. Archive and task errors continue to expose retry and truthful absence. Existing role/auth/maintenance/power/files/backups/plugin/Drive/Bedrock capability boundaries are unchanged. No daemon or package/lockfile change.

### Specific meaningful QA refinements

1. Actual 1440×900 first visual showed Activity's inspector action rail below the fold. Its responsive desktop pane constraint was corrected, independently retaining scrolling evidence and fixed header/footer, without squeezing its mobile layout.
2. Actual mixed-rollup Metrics showed a genuine evidence ambiguity: RAM's reported low may be larger than the mean because historical RAM buckets report means and maxima but no minima. **Real reported extrema now show their precise coverage when incomplete**, e.g. "Reported low · 2/10" for two supplied minima/raw readings out of ten measured means/positions. An unavailable historical RAM low remains "Not collected", including an explicit 0/N count. No mean or gap is substituted as an extremum; measured zero remains real and distinct from missing. This adds counts to the existing pure stats computation, not a new sampling algorithm or query.
3. Initial skeleton test now asserts summary-before-task-table and chart-grid-before-footprint, still no clickable/fake data. CSS specificity warnings eliminated without changing declared palette or behavior.

## Change scope

- `Metrics.tsx`, `Archive.tsx`, `metrics-view.ts`, `metrics-view.test.ts`, `vps-metrics-fixture.ts` for orchestration and reported-extremum evidence counts; existing chart engine, archive data/CSV adapters, API and query semantics unchanged.
- `activity/TaskView.tsx`, `TaskInspector.tsx`, `TaskResources.tsx`, `task-adapters.ts`, `activity.test.tsx`; collector/query hook, virtual table and contract untouched.
- `main.tsx` private session view integration, `Skeleton.tsx` and its passive geometry tests; scoped `atlas-metrics.css`, `atlas-activity.css`, `atlas-analysis-skeleton.css`. No package installation or new backend/endpoint.
- Existing scopes and user-safe operations retain their previous authority. Browser test fixtures are synthetic; no real player, credentials, own VPS or Google provider accessed. No GitHub push/PR/merge/public release.

## Verification plan/evidence

All actual bundles were built by the same local Vite 7.3.8 toolchain. Browser tests serve this real local production bundle over disposable loopback, mock the authorized API/WebSocket responses, block external origins and reject unexpected management writes. No synthetic command/auth/PUT is applied to real infrastructure. Native disposable Linux tests separately exercise the actual embedded assets and existing daemon.

Previous integrated asset first verified all 341 then-current unit/contract tests and source lint (143 files), actual 222 comprehensive route/layout checks with 274 synthetic HTTP and no inactive/task/chat/roster/plugin/recovery reads after 6.5s, exact authentication reset and cache boundaries, bounded 120 pagination, 10 Phase 2 focused/6 fits, 14 Phase 1 focused/9 fits, light and forced-colors native File Studio, and inherited V10.1 incident/immutable audit/archive/CSV/error/range tests, V10.2 Plugin inventory/review, V10.3 scoped Recovery, V10.4 exact revision/no-replay File Studio and separate player identity collision safeguards. The latter File Studio fixture allowed exactly five deliberate synthetic PUTs, Phase 2 fixture one deliberate synthetic local console list, no unexpected write, network, JavaScript, CSP or unhandled error. The subsequent narrow extrema evidence refinement touches only the chart labels and pure evidence counts; exact final observability/browser/embedded results below.

Prior candidate focused observability run: 16 substantive checks, 17 fits at 1440×900/1920×1080/1024×768/390×844 across both themes with reduced motion and touch/keyboard; no foreign or unexpected requests. Activity action bottom measured 859.61/900px; evidence region 266px client/476px scroll and keyboard-focusable. CPU/RAM footprint header and track positions both y1252.328 and y1316.406 respectively on document; exactly aligned. These are synthetic fixture layout measurements, not production performance. The final exact artifact is rechecked including new partial-extrema coverage.

## Next co-design phases

4. **Players + Chat:** unified roster and identity inspector with source-aware online vs access information; modern SMS-like conversation hierarchy and scoped composer, preserved delivery certainty, draft and mobile/keyboard navigation. No new account or permission write.
5. **Settings / overlays / auth:** anchored menus/search/profile/notifications and coherent responsive accessible interaction; preserve all existing auth/provider rules and preferences.
6. **Release-candidate QA:** whole-app actual routes/data/safety/keyboard/themes and measured resource use, isolated Linux ARM64 execution where authorized, upgrade/rollback rehearsal, no main/GitHub/production until separately approved.

## Limits

This is a private checkpoint, not production or a public release. Tests use representative synthetic telemetry and cannot certify live player load, actual FPS/CPU idle savings, environmental coverage of every OS/device/zoom/locale, or universal WCAG compliance. Only existing measured counters and permissions were used. Independent Bedrock worker remains limited; no added TPS/MSPT/disk/player counters or kernel process operations. Native ARM64 execution is not claimed; static cross-build and exact x64 disposable daemon smoke are distinct results.

## Exact final candidate: verified results

**Embedded assets:** `index-CjZCpW9L.js` / `index-XFgUPd1f.css`. Private SPA ZIP SHA-256 `cf98698f53088d6a6edd505f3b13e2b871c9a10b26178dbbfc4237318ac3ab17`. Final TypeScript, **342/342 tests (31 files)**, 143-file Biome lint with zero warnings/errors and Vite production build passed. Inherited vendor bundler notices remain unchanged.

| Initial asset gzip kB | Atlas 2 | Atlas 3 final |
| --- | ---: | ---: |
| Main JS | 116.67 | 117.97 |
| CSS | 38.26 | 40.49 |
| Vendor JS | 135.36 | 135.36 |
| Total for these three | 290.29 | 293.82 |

Increase **3.53 kB gzip (~1.22%)**, same vendor chunk, existing lazy routes retain lazy chunks and no new runtime dependency. These are same-toolchain build estimates, not network/FPS measurements or claims of actual CPU reduction.

- **18 focused browser checks, 17 real responsive fits**, actual exact final build, four widths dark/light, reduced motion, keyboard/touch and mobile Back. 82 synthetic HTTP requests including exactly two fixture auth submissions, no management writes, external calls, JS/unhandled/CSP violations. Verifies archive ranges, true zero vs null, gap segmentation, actual recorded restart marker, chart keyboard/table, local CSV, unavailable/503 retry, user-custom palette, semantic hot disk, aligned CPU/RAM footprint, scopes/sorts/filter, exact task/PID lifetime and replacement, pause/latest/history freeze, stale recovery, independent Bedrock missing disk counters, mobile detail and exact Back focus, Metrics route continuation and mock logout/login reset, no added inactive task reads.
- Final partial coverage proof: live mixed RAM `Reported low · 3/6` (three actual extrema from six measured positions); archive RAM `Measured low · 0/13` with `Not collected`. Neither reports an invented minimum. A measured CPU zero remains separate from two missing buckets in the 15-min archive fixture. CSV retains existing exact raw aggregate values and blank missing fields.
- Final inspector action bottom **859.61px / 900px**; evidence body 266px client / 476px scroll, focusable tab 0, overflow auto. CPU/RAM footprint header document y1252.328 for both and tracks y1316.406 for both; alignment confirmed. No horizontal overflow in explicit fits; natural vertical mobile detail.
- **222/222 inherited comprehensive route/layout checks** rerun on final exact embedded assets, 285 synthetic HTTP requests (elapsed-dependent), unchanged route scoping and inactive task/chat/roster/plugin/recovery reads stopped over 6.5 seconds, auth cache boundary and 120 bounded pagination retained, no management writes, foreign requests, JS/unhandled/CSP violations. Exact final V10.1 browser incident lifecycle and immutable audit grouping also passed, including Pending → Active → Recovering → Resolved compact wording, route continuation, reload evidence reset, archive ranges, exact keyboard/markers/missing windows/503 retry and CSV, four widths. Previous complete management-specific and Atlas 1/2 regressions remain applicable; exact final change is a presentation/evidence label and extra pure counter on existing readings only.

- Exact final Linux x64 daemon SHA-256 `527ceae7446b9d40f68ec6f80fee939fc80f71894e6c9c5432715133e95b7037`: **26/26 native smoke and 133/133 compatibility, Atlas2→Atlas3→Atlas2 + checkpoint round-trip/rollback checks**, all actual native served asset bytes matched. The exact embedded web UI race test passed; all 155 Go backend source hashes byte-match the previous checkpoint and offline modules verified. All 14 available Go package race tests and vet passed on the immediately preceding asset with identical backend; no backend change afterward. Two pre-existing `internal/pilot.TestReadOnlyFeed` (eight nested cases) and `internal/pilot.TestUnresponsiveFeed` are explicitly excluded because the independent cloud sandbox returns EPERM creating AF_UNIX sockets. No bypass or claim of passing these tests.
- Linux ARM64 static cross-build SHA-256 `7e755e283130c2a8bd6c5fb37be619652cd69ce0a7156fa1bac120c162ffa41f`; binary and private archive integrity verified. Actual native ARM64 execution was not performed. No production or VPS contact.

Evidence: complete exact final focused captures and machine-readable report in `extrema-release-exact/`; clean presentation captures in `extrema-clean-presentation/`; exact final inherited broad route and V10.1 incident/archive in `verified-all-routes/` and `verified-v101-studio/`; earlier same-scope specialized management and prior Atlas checks labeled `preceding`; before screenshots from the Phase2 synthetic fixture. The portable focused test harness is included under `tools/verify_atlas3_observability.cjs`.
