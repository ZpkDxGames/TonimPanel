# TonimPanel Studio verification

19 December 2026 · Local branch `ui/studio-redesign` · Supplied v3.0.0 source snapshot `bb735c8`

**Review status** · The build and automated checks passed. The 60 fps console target remains unmet in this environment. The measurements below used local fixtures. No GitHub, production host, account or live world was changed.

## Phase results

Each row records the completed run in the corresponding p1–p9 log. In apps/web the sequence was `pnpm typecheck` (tsc --noEmit), `pnpm lint` (Biome), `pnpm test` (Vitest) and `pnpm build` (Vite). In apps/daemon the checks were `go test -race -count=1 ./...` and `go vet ./...`.

| Phase | Typecheck | Lint warnings | Tests passed | Vite build | Go race / vet |
| --- | --- | ---: | ---: | ---: | --- |
| 1 · Theme and type | PASS | 0 | 95 | 3.45 s | PASS / PASS |
| 2 · Controls | PASS | 0 | 95 | 3.69 s | PASS / PASS |
| 3 · Navigation | PASS | 3 | 95 | 4.08 s | PASS / PASS |
| 4 · Overview and console | PASS | 8 | 95 | 4.05 s | PASS / PASS |
| 5 · Metrics and instance detail | PASS | 8 | 95 | 3.80 s | PASS / PASS |
| 6 · Players, rules and audit | PASS | 8 | 95 | 3.92 s | PASS / PASS |
| 7 · Files, restore and sessions | PASS | 8 | 95 | 3.75 s | PASS / PASS |
| 8 · Sign-in and motion | PASS | 0 | 95 | 5.94 s | PASS / PASS |
| 9 · Accessibility and performance | PASS | 0 | 95 | 4.00 s | PASS / PASS |

All lint runs exited successfully. Final lint checked 116 files. Vitest covered 15 files. Race tests covered nine Go packages. The production bundler emitted warnings about ignored module-level directives in dependencies. Both static Linux builds succeeded with CGO disabled, trimpath and stripped symbols. The file utility identified ARM aarch64 and x86-64 ELF executables. Execution on the target ARM64 VPS remains unverified.

## Browser checks

Headless Chromium 143 loaded the production build through Playwright with the repository Caddy CSP, local contract fixtures and intercepted WebSocket traffic. Service workers were blocked to keep each run isolated. Screenshots show synthetic data. None of the recorded power, command or restore actions reached an actual server.

| Check | Result | Evidence and limits |
| --- | --- | --- |
| Frontend and Go gates | PASS | Outputs above and raw logs in the evidence archive. |
| Initial JS and lazy routes | PASS | Cold Overview requested 120,569 gzip bytes including theme.js, against a 250,000-byte ceiling. History, console and management code load separately. BUNDLE.md lists every chunk. |
| CSP and same-origin | PASS | No CSP errors or external requests recorded. Recursive grep returned only five W3C namespaces. No inline script, eval call, Function constructor or dev stream identifiers found by the static checks. Existing inline geometry from charts and virtualization uses the current style policy. |
| Responsive layout | PASS | 15 routes × 6 widths × 2 themes at 900px height. No page-level horizontal overflow at 360, 375, 768, 1024, 1440 and 2560px. The create dialog also fit all 12 combinations. Console tools and section tabs allow internal horizontal scrolling. |
| Keyboard interaction | PASS | Tab and Enter through sign-in, OTP editing, one login request, rail collapse, Ctrl+K, arrow navigation, Escape, exposure radios, restart switch, pause/resume and history. A 400ms hold sent no action. A 1.7s hold produced one fixture action. Session dismissal returned focus to Revoke session. Some checks used programmatic focus. |
| Automated contrast and reduced motion | PASS | axe-core 4.10.3 found zero violations on 14 views in each theme at 1440 × 960 with WCAG A/AA tags through 2.2 AA. After settling, the reduced-motion matrix detected no active animation over 120ms. |
| Complete WCAG 2.2 AA and all touch targets | NOT VERIFIED | Requires manual assistive technology, device, zoom, focus-order and transient-state checks. Browser emulation gives no guarantee about a physical phone or soft keyboard. |
| Loading, empty, failure, connection and lifecycle | PASS for sampled states | Delayed overview, empty fleet, retry on failure, starting/crashed/offline, missing adapter, stale console, command lock, interruption divider, Reconnecting and Live recovery. Some screens use text or shared fallbacks. Exact skeleton matching and collapsible technical details on every error remain incomplete. |
| Long content | PASS for samples | A 100-character name, 10,000/30,000 players and a large RAM value caused no page overflow at the six widths. The 24px proxy connector extends into the topology gap on wide screens. |
| Guarded actions | PASS for samples | Kick and ban inline cancellation, file target, restart review, hold timing, revoke cancellation, stop-first block and successful simulated restore after exact-case name entry. A rejected gamerule write rolled back after HTTP 409. |
| Charts and numbers | PASS for samples | Three charts and a brush rendered at 7d. Series share a sync ID and disable animation on data changes. Body, time, table and numeric token rules use tabular digits. |
| Console at 10,000 lines | FAIL for sustained 60 fps | Filtering, highlighting, wrapping, command history, jump to live, pause, reconnect and bounded DOM worked. Frame rates below. |

## Console measurement

Five seconds per run at 900px height. After filling the buffer, the fixture sent 20 lines approximately every 150ms, totaling another 660 lines per run. The scroll test moved 13px per animation frame. Frame rate uses requestAnimationFrame timestamps. Peak counts include mounted log rows only. The buffer stayed at 10,000 lines.

| Width | Mode | Mean fps | 95th percentile interval | Peak rows |
| ---: | --- | ---: | ---: | ---: |
| 1440 | Follow | 59.20 | 16.70 ms | 23 |
| 1440 | Scroll | 56.02 | 16.80 ms | 34 |
| 360 | Follow | 57.21 | 16.70 ms | 22 |
| 360 | Scroll | 56.41 | 16.80 ms | 33 |

The mounted count stayed under the 100-row limit. The headless browser results cannot establish physical-device frame rate.

## Scope and dependencies

- The archive contained no Git history. Local main represents the supplied source. The Git bundle preserves the baseline and nine phase commits. Source changes are confined to apps/web and docs/ui. A byte comparison covered 106 original files outside those paths plus the web schema, request helper, telemetry store, manifest, lockfile and theme bootstrap.
- No runtime package was added. Inter replaced the primary typeface for a measured gzip asset increase of 20,999 bytes. Repository controls and native dialogs, CSS and Web Animations implement the interaction patterns. Shared indicators use native transitions in place of Motion layoutId. See DECISIONS.md for specific choices.
- The supplied contracts expose no per-session IP, player latency, head image or per-event actor. Players use monograms. Live charts retain up to 300 samples. Historical ranges belong to the VPS. Per-instance history is limited to the open tab.
- Directory browsing uses confined folder listings and breadcrumbs. Preview and editing follow the existing text endpoint. Uploads are restricted to JARs. Active indicates enablement. Restore reports real request stages and acknowledgement because the API provides no percentage stream.
- **Dependency audit remains open.** pnpm audit reported 16 advisories on the unchanged lockfile, including two critical development findings in Vite and Vitest, four high findings including a runtime Zod finding, nine moderate and one low. The counts reflect the package manager output. Exploitability in this deployment was not assessed. Review upgrades separately before release.
