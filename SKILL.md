---
name: infra-console-ui
description: Binding UI/UX rules for a Minecraft server management and VPS telemetry web app. Use for EVERY task that creates, edits, reviews or refactors a page, component, style, chart, console, animation or UI state in this product.
---

# Infra Console UI

## 1. Mission

Build a dark-first operations console with **Stripe/Linear/Vercel-grade operational clarity, tailored to game-server and VPS infrastructure**.

Within 3 seconds of opening any screen, an operator MUST be able to answer:
1. Is it up?
2. Is it healthy, and if not, what is wrong?
3. What can I do about it right now?

**Invoke this skill** for any change that affects what a user sees or does, including "small" CSS fixes.

**Keywords:** MUST and NEVER are absolute. SHOULD may be broken only with a one-line reason in your report.

**Priority when rules conflict:** data truthfulness > action safety > legibility > hierarchy > visual polish.

**Before writing code:**
1. Read the existing tokens, components, chart library and data contracts. Extend them. Do not create a parallel system.
2. List the real data fields available for the screen. Design only around those.
3. If a needed metric has no data source, render its "Not collected" state and report the gap. NEVER invent values.

**Reference images:** the server GUI reference defines domain scope and flows only. The analytics dashboard reference defines polish, spacing and data-viz quality only. Do not reproduce either layout, palette or branding.

**Two equal failure modes. Reject both:**
- **Slop:** gradients, glows and decoration with no information.
- **Bare:** flat identical rectangles, tiny grey text, empty chart boxes, no depth, no focal point. "Dark background plus bordered boxes" is NOT a finished design.

---

## 2. Design Tokens

All colors, radii, shadows, spacing and durations MUST come from CSS variables. No raw hex in components. Chart rendering MUST use the same variables and re-read them on theme change.

**V8 approved evolution:** the implementation authority for actual token names and values is the existing `apps/web/src/v6/styles/tokens.css`. The following token reference documents semantic roles, not a second CSS system. Use the shipped equivalents (`--text-primary/secondary/tertiary`, `--good/warn/bad`, `--bg-recessed/elevated`, `--glass-surface`, etc.). Named instance accents identify instances; they do not assert health. The requested disk capacity scheme keeps green/yellow/red on bars/status marks with neutral healthy numeric text. Distinguish 71/85/91 capacity display bands from sustained operational alert thresholds.

```css
:root, [data-theme="dark"] {
  color-scheme: dark;

  /* Canvas and surfaces, back to front */
  --bg-canvas: #0B0D12;
  --bg-sidebar: #0E1117;
  --bg-surface: #12161E;      /* cards */
  --bg-raised: #181D27;       /* menus, popovers, hover */
  --bg-inset: #080A0E;        /* console, inputs, chart wells */
  --bg-overlay: rgb(4 6 10 / .68);
  --bg-glass: rgb(18 22 30 / .80);

  /* Hairlines */
  --line-subtle: rgb(255 255 255 / .06);
  --line-default: rgb(255 255 255 / .10);
  --line-strong: rgb(255 255 255 / .18);
  --line-control: #626D83;    /* input and toggle boundaries */

  /* Text */
  --text-1: #EDF0F7;
  --text-2: #A7B0C2;
  --text-3: #8791A6;
  --text-disabled: #565F72;

  /* Accent: navigation, focus, neutral actions */
  --accent: #4CC3F0;
  --accent-soft: rgb(76 195 240 / .12);
  --on-accent: #06131A;

  /* Semantic status: operational meaning ONLY */
  --ok: #34D399;       --ok-soft: rgb(52 211 153 / .12);
  --warn: #FBBF24;     --warn-soft: rgb(251 191 36 / .12);
  --crit: #F87171;     --crit-soft: rgb(248 113 113 / .12);
  --crit-solid: #C62F3E;  --on-crit: #FFFFFF;
  --idle: #8791A6;     --idle-soft: rgb(135 145 166 / .12);

  /* Chart series: identity, never health */
  --series-1: #4CC3F0;
  --series-2: #7C8CF8;
  --series-3: #B58CF2;
  --series-4: #A3B3CC;
  --series-5: #4E8FD0;
  --chart-grid: rgb(255 255 255 / .06);

  --shadow-1: inset 0 1px 0 rgb(255 255 255 / .04), 0 1px 2px rgb(0 0 0 / .4);
  --shadow-2: inset 0 1px 0 rgb(255 255 255 / .05), 0 8px 24px rgb(0 0 0 / .35);
  --shadow-3: inset 0 1px 0 rgb(255 255 255 / .06), 0 24px 64px rgb(0 0 0 / .55);
}

[data-theme="light"] {
  color-scheme: light;
  --bg-canvas: #F3F5F9;  --bg-sidebar: #FBFCFE;  --bg-surface: #FFFFFF;
  --bg-raised: #FFFFFF;  --bg-inset: #F7F8FB;    --bg-overlay: rgb(15 20 30 / .40);
  --bg-glass: rgb(255 255 255 / .85);
  --line-subtle: rgb(15 23 42 / .07);  --line-default: rgb(15 23 42 / .12);
  --line-strong: rgb(15 23 42 / .22);  --line-control: #7C879B;
  --text-1: #111621;  --text-2: #465066;  --text-3: #5C667C;  --text-disabled: #9AA3B5;
  --accent: #0A6C93;  --accent-soft: rgb(10 108 147 / .10);  --on-accent: #FFFFFF;
  --ok: #047451;    --ok-soft: rgb(4 116 81 / .10);
  --warn: #8F5200;  --warn-soft: rgb(143 82 0 / .10);
  --crit: #B4232F;  --crit-soft: rgb(180 35 47 / .09);
  --idle: #5C667C;  --idle-soft: rgb(92 102 124 / .10);
  --series-1: #0A6C93;  --series-2: #4453C9;  --series-3: #7E47C2;
  --series-4: #5A6B85;  --series-5: #2767A8;
  --chart-grid: rgb(15 23 42 / .08);
  --shadow-1: 0 1px 2px rgb(16 24 40 / .06);
  --shadow-2: 0 8px 24px rgb(16 24 40 / .08);
  --shadow-3: 0 24px 64px rgb(16 24 40 / .18);
}

:root {
  --r-xs: 4px; --r-sm: 6px; --r-md: 10px; --r-lg: 14px; --r-xl: 20px; --r-full: 999px;
  --s-1: 4px; --s-2: 8px; --s-3: 12px; --s-4: 16px; --s-5: 20px; --s-6: 24px; --s-8: 32px; --s-10: 40px;
  --dur-fast: 120ms; --dur-base: 180ms; --dur-slow: 280ms;
  --ease-out: cubic-bezier(.2,.8,.2,1);
}
```

### Surface rules
- NEVER use `#000000` as a background.
- Card: `--bg-surface`, `1px solid var(--line-subtle)`, `--r-lg`, `--shadow-1`, padding `--s-6` (`--s-4` below 640px).
- Shallow panoramic artwork is permitted in Network and game-instance Summary as a separate decorative strip, using original local optimized assets; it is not evidence of runtime state or the current world. Keep all KPIs, labels, controls and charts outside the image. Neutral Velocity and analytical/operation pages do not need scenic imagery.
- Menus and popovers: `--bg-raised`, `--line-default`, `--r-md`, `--shadow-3`.
- Glass (`backdrop-filter: blur(12px)` with `--bg-glass`) is allowed ONLY on the sticky top bar, command palette and floating toolbars. NEVER on data cards or the console.
- Nesting: at most one inset well inside a card. No card inside a card.
- Radius nesting: inner radius = outer radius minus padding, minimum `--r-xs`.

### Color rules
- `--ok`: online, healthy, optimal TPS. `--warn`: load warnings, memory pressure, transitional states. `--crit`: destructive actions, crash, unexpected offline, critical thresholds. `--accent`: active nav, focus, links, neutral telemetry.
- A server stopped on purpose is `--idle`, not `--crit`.
- Color MUST NEVER be the only signal. Pair it with text and an icon or shape. Desktop status in the selected sidebar uses an accessible state label, and the collapsed mobile context exposes the same meaning; do not duplicate the status in the page header.
- Healthy metrics keep the primary text token values with a small status mark. Do not paint every good number green.

### Health thresholds (define once in config, never inline)

| Metric | Warn | Critical |
|---|---|---|
| TPS | < 19 | < 15 |
| MSPT (avg) | > 40 ms | > 50 ms |
| Host CPU (30 s sustained) | > 75% | > 90% |
| Host RAM (based on *available*, not *free*) | > 80% | > 92% |
| Swap in active use | any sustained swap-in/out | sustained with RAM critical |
| Disk capacity | > 80% | > 90% |

- TPS target is 20 and the tick budget is 50 ms. If the server reports a different configured tick rate, derive both thresholds from it.
- JVM heap normally climbs and drops (garbage collection). NEVER raise an alert from one heap sample. Use post-GC occupancy or sustained pressure when available.
- Add hysteresis: clear a warning only after the value stays 5% of the threshold on the safe side for 15 s.

---

## 3. Typography and Data Readability

- UI font: **Inter / Manrope** (fallback Inter, system-ui). Mono: **JetBrains Mono** (fallback JetBrains Mono, ui-monospace). Self-host with `font-display: swap`.
- Mono is for IPs, ports, logs, commands, file paths, UUIDs, config keys and hashes. Metric values, headings and buttons use the UI font.
- Every live or comparable number MUST use:
```css
.numeric { font-variant-numeric: tabular-nums lining-nums; }
```

| Role | Size / line | Weight |
|---|---|---|
| Page or server title | 26/32 | 650 |
| Section title | 16/24 | 600 |
| Body, controls | 14/20 | 400–500 |
| Label, caption | 12/16 | 500 |
| Hero metric | 32/36 | 600 |
| Card metric | 24/30 | 600 |
| Console | 13/20 mono | 400 |

- Minimum text size is 12px. Sentence case everywhere; uppercase only for log levels and short acronyms.
- Value and unit form one unbreakable group (`white-space: nowrap`). Unit is 0.6em in `--text-2`. "1.1 / 4.0 GB" NEVER wraps.
- Reserve width for the longest expected value (`min-width` in `ch`). Cards MUST NOT resize when digits change.
- Fixed precision per metric: TPS 1 decimal, MSPT 1, CPU % 1 (host-normalized; values between zero and 0.1% shown as <0.1%), memory GB 1, network auto-scaled B/s to GB/s with 1.
- State the basis of each percentage: "of 8 cores", "of 4 GB heap". Binary memory units are labeled GiB, decimal units GB.
- Missing value = `—` with a reason on hover/focus; use “Not applicable” only when the metric has no meaning. Preserve reported stale readings with freshness and never show zero, healthy or online as a substitute for unknown.
- Times: relative for recency ("2 min ago"), absolute in the tooltip with timezone.

---

## 4. Layout and Visual Hierarchy

### Nightfall shell — owner-approved server-first workspace

- A fixed desktop navigation column (~220px, optional compact rail) is the stable
  spine of the application. Group Network and Host workspaces, discovered Java
  runtimes (proxy then backends), managed Bedrock and independent Bedrock, other
  supported runtimes, then Network chat and Settings. Never infer routing or add
  fabricated servers. Exact instance identities, not display names, determine
  available links and state.
- The fixed top bar presents brand, command search and tools (notifications and
  owner identity). The selected instance is named once visually in the sidebar.
  Show one authoritative state marker per desktop instance with exact accessible
  text (including stale or unverified); on narrow screens expose the marker in
  the contextual selector when the sidebar is concealed. Do not use an extra
  global "live" label followed by an identical online status count.
- The default appearance replaces the former centered tab navigation and Atlas
  landing map. Maintain a coherent dark-first, deep graphite/navy material
  palette, restrained teal accents and intentional selected-state contrast.
  Material highlights should follow shared tokens, not per-card random
  gradients. Light mode, owner appearance choices and the shared green RAM
  role remain supported.
- **Page:** shared content width, consistent alignment/gutters and reserved
  scrollbar geometry across routes. The Network/instance Summary may have one
  separate decorative shallow panorama. Layout must not repeat chart information
  as decorative meters.
- **Contextual tabs:** Summary, Console, Files, Players, Backups and Settings
  where capabilities support them; Events, Worlds, Mods/Plugins and Gamerules
  remain reachable through contextual group tabs and direct links.
- Preserve existing command search, notifications, recovery, owner sessions and
  appearance preferences. Keep legacy canonical hashes accepted. Do not remove
  existing protections or route content to simplify styling.

### Page hierarchy

- **Network:** inventory comparison and trustworthy Java sessions are the main
  operational region; host/player history, incidents and related events remain
  visible. Explicitly scope independent Bedrock and disclose coverage gaps.
  Operator-authored Atlas mapping can remain in a deliberate collapsed secondary
  disclosure; it must stay presentation-only.
- **Host:** resource monitor with CPU, memory, storage and network measurements
  plus read-only process and service workspaces. Retain resource/accounting
  meanings, measured virtualization, selected task lifetime and coverage.
- **Instance Summary:** contextual actions and connection information, observed
  capacity-aware KPIs, a dominant performance plot, roster/runtime details and
  recent events/console preview. Use the existing live data and exact capability
  distinctions; missing values remain missing.
- **Console:** no panorama; favor available width and height, virtualized log
  stream, searchable/filterable output, explicit follow/pause, quick supported
  actions and command audit. Preserve all destructive safeguards.
- **Other pages:** keep existing Fleet search, filters, sort and inspector;
  Players identity/access, Worlds and Backups (including optional Drive),
  Mods/Plugins, File Studio, structured Settings and recovery capabilities.
  Contextual placement changes presentation only, not authorization.
- **Chat:** retain conversation-first native-feeling layout, actual destination,
  draft/scroll continuity, roster and explicit delivery history.

### Responsive

| Width | Behavior |
|---|---|
| ≥ 1280 | Expanded desktop sidebar; aligned workbench grids |
| 1024–1279 | Compact rail where useful, panels stack as available space demands |
| 640–1023 | Responsive navigation disclosure; charts and ledgers reflow |
| < 640 | Mobile disclosure; 1-up or 2-up KPIs where they fit; table rows reflow; controls accessible |

- No page-level horizontal scroll. Console long lines wrap by default on mobile.
- Never hide state, the primary action or connection loss on small screens.
- Touch targets ≥ 44×44px; respect safe areas and the visual viewport.
- Keep focus visible and restore mobile disclosure focus on dismissal; retain
  existing route continuity and reduced-motion behavior.

---

## 5. Data Visualization

Every chart MUST answer a named operational question. If it cannot, delete it.

| Need | Use | Never |
|---|---|---|
| Short trend in a KPI card | Sparkline | Axes, legends |
| Bounded 0–100% now | Donut or radial gauge | Gauges for TPS history, throughput, player counts |
| Change over time | Line or area | Bars for dense samples |
| Compare instances over time | Multi-series line | More than 5 series |
| Composition per interval | Stacked bar/area (RAM by instance, disk by category) | Stacking non-additive values (TPS, %) |
| Capacity | Horizontal bar with used/total text | Decorative pie |

- **Sparkline:** 40–56px high, 2px line, area gradient from 24% to 0% of series color, dot on latest point, last 15 min. Include a text delta ("+3 in 15 min").
- **Donut:** 96–128px, stroke 10px, rounded cap, track `--line-default`, value centered, used/total below. Color changes only at thresholds.
- **Time series:** minimum 240px high; ranges 15m / 1h / 6h / 24h / 7d; 3–5 gridlines; labeled units; percent axis defaults to full 0–100; approved optional explicitly labelled zoomed axis may be implemented in V8.4, with scale reset and thresholds never concealed; bytes axis starts at 0; TPS axis includes 0–20; MSPT shows a dashed 50 ms budget line.
- **Network:** ingress and egress as two series, same unit, same scale, labeled.
- **Tooltip:** shared vertical crosshair, timestamp, every series value with unit. Keyboard reachable.
- **Legend:** visible for 2+ series; click toggles; add dash patterns when lines could be confused.
- **Gaps:** missing samples break the line. NEVER interpolate across an outage. Shade restarts and crashes with a labeled marker.
- **Truth:** label averages, peaks and bucket size. Downsampling MUST preserve min and max so spikes survive.
- **Updates:** buffer samples; redraw at most once per second (sparklines every 2 s). Update in place. Do not replay entry animations. Freeze tooltip position while the user inspects.
- **Performance:** preserve the shipped SVG charts and existing chart math, no new dependencies. Pause rendering in hidden tabs.
- **Idle and new states are designed, not blank:** keep the frame and faint grid, center a plain explanation and the next action ("Server is stopped. Start it to collect TPS."). Show stored history if it exists. A flat zero line for missing data is forbidden.
- **Accessibility:** each chart has a title, a one-line text summary and a "View as table" option.

---

## 6. Operational UX

### Server state machine
Render only server-confirmed states.

| State | Visual | Allowed actions |
|---|---|---|
| Offline (intentional) | idle | Start |
| Starting | warn, pulse | Stop, Kill, view log |
| Online | ok | Restart, Stop, Kill |
| Degraded | warn | Restart, Stop, Kill, diagnose |
| Stopping / Restarting | warn, pulse | Kill |
| Crashed | crit | Start, view crash report |
| Unknown (no connection) | idle, stale banner | Refresh only |

- On click: disable the control, show "Stopping…", wait for confirmation. No optimistic success. After 30 s without confirmation, show what is still pending and the safe next step.
- Prevent double submission.

### Destructive action friction

| Action | Safeguard |
|---|---|
| Start | None |
| Restart / Stop, 0 players | Inline confirm |
| Restart / Stop, players online | Dialog with player count, optional countdown broadcast |
| Kill | Hold 1.5 s with progress fill; warn about unsaved world data |
| Delete world, instance or backup; restore over a world | Dialog; type the exact name |
| Ban, remove mod | Confirm; offer undo where the backend supports it |

- Hold-to-confirm MUST work with keyboard (hold Space/Enter) and offer a typed-confirm alternative for users who cannot hold.
- Confirm buttons name the action ("Kill server"), never "OK". Initial dialog focus is on Cancel.
- Making a server public MUST state who can reach it and on which address and port.

### Copy feedback
Copy buttons on IP, port, connection string, log line and error block. On success, icon becomes a check and label "Copied" for 1.5 s, announced via `aria-live="polite"`. On failure, select the text and say how to copy it. The button keeps its width.

### Keyboard
- `Ctrl/⌘+K` palette: navigate, switch node or instance, run actions (same safeguards apply).
- `/` focus search; `Esc` close layer; `Ctrl/⌘+S` save settings.
- Single-key shortcuts are disabled while typing. NEVER bind a single key to Stop or Kill.

### Live console
- `--bg-inset`, mono, the tallest element on its page. Rows: timestamp, level, source, message. Show ONE timestamp per line; strip duplicate prefixes.
- Levels: INFO `--text-2`, WARN amber with soft row tint, ERROR/FATAL crimson with tint and left bar, DEBUG `--text-3`. Level text is always written.
- Group stack traces and make them collapsible. Collapse identical repeats with a `×N` count.
- Toolbar: search with match count and next/previous, level filter chips, pause autoscroll, wrap toggle, copy, download, clear view (does not delete server logs).
- Autoscroll is on only when the user is at the bottom. Scrolling up pauses it and shows "Jump to latest (N new)".
- Virtualize rows, batch appends per animation frame, cap the client buffer (for example 10,000 lines) and say when older lines are dropped.
- Command input is pinned to the bottom: history with ↑/↓ (persisted per instance), autocomplete where available, send state, disabled with a reason when offline or disconnected. NEVER persist commands that carry passwords or tokens.
- Render log text as text, NEVER as HTML. Parse ANSI and Minecraft `§` codes into safe spans with contrast-checked colors.

### Edge states: every data component MUST implement all that apply
- **Loading:** skeleton matching final geometry. No full-page spinner.
- **Empty:** what this is, why it is empty, one action.
- **Error:** what failed, raw detail behind a disclosure, Retry. Errors stay local to the failed component.
- **Stale:** dim values, show "Last update 14 s ago". Stale after 3 missed intervals.
- **Reconnecting:** persistent top banner, attempt count, exponential backoff with jitter, manual retry. Disable power controls. On reconnect, backfill and mark any gap.
- **Crash:** diagnostic panel with exit code or signal, time, last 50 log lines, probable cause only when the data supports it, copy report, restart.
- **Permission denied:** disabled control with the reason. UI hiding is not security; the server MUST authorize.

---

## 7. Components, Motion, Accessibility

- **Buttons:** 36px high (44px touch), `--r-md`. One primary per region. Start = solid accent; Stop = `--crit` outline on `--crit-soft`; destructive confirm = `--crit-solid`.
- **Hover:** border to `--line-default` and background to `--bg-raised` in `--dur-fast`. Lift `translateY(-1px)` ONLY on clickable cards. Static cards do not move.
- **Press:** `scale(.98)`.
- **Focus:** `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`. NEVER remove without replacement.
- **Status dot:** 8px plus label. Pulse ONLY for starting, stopping, restarting and reconnecting (1.6 s). Healthy states are steady.
- **Purposeful motion:** drawer/dialog enter `--dur-slow`; gauge sweep `--dur-slow`; new chart data slides without bounce; new events fade in over `--dur-base`. Animate `transform` and `opacity` where possible.
- **Never** count numbers up on every live update. Never animate console rows during bursts.
- `@media (prefers-reduced-motion: reduce)`: remove pulses, sweeps and translation; keep instant state changes.

**Accessibility minimums (WCAG 2.2 AA):**
- Text contrast ≥ 4.5:1; large text, chart marks, focus rings and control boundaries ≥ 3:1. `--text-disabled` is for disabled controls only.
- Every icon-only button has an `aria-label` and tooltip.
- Full keyboard operation; logical order; skip link; focus trapped in dialogs and returned on close.
- Semantic elements first (`button`, `nav`, `table`, `dialog`).
- Announce state changes and errors. Do NOT announce every metric tick or console line.
- Usable at 200% zoom.

---

## 8. Hard Anti-Patterns

NEVER:
1. Use purple-pink gradients, neon glows, gradient text or blurred background blobs.
2. Use pure black canvases or a stark white-only design.
3. Ship a grid of identical cards with no dominant element.
4. Ship bare bordered boxes with no depth, hierarchy or data visualization.
5. Draw fake, random or decorative charts, or ship mock data in production paths.
6. Show `0`, "Online" or "Healthy" when the truth is unknown.
7. Color anything green, amber or crimson for decoration.
8. Give each KPI icon its own random color tile.
9. Misalign icons with labels or mix icon sets or emoji as icons.
10. Let values wrap, truncate or shift layout on update.
11. Put a wall of raw text on a dashboard without structure.
12. Stop, kill or delete on a single click, or use `window.confirm()`.
13. Force-scroll a console the user scrolled up.
14. Inject log, player or plugin strings with `innerHTML`.
15. Use `transition: all`, animate layout properties continuously, or add bouncing effects.
16. Leave dead buttons, `href="#"`, lorem ipsum or TODO UI without reporting it.
17. Hard-code colors or thresholds inside components.
18. Add a new UI or chart dependency without saying why the existing one cannot do it.

---

## 9. Pre-Flight Verification

Run this before reporting any UI task as done. Verify in a rendered browser when the environment allows it. Mark each item PASS, FAIL or N/A. Fix every FAIL or report it. NEVER claim a check you did not run.

**Truth and safety**
- [ ] Every value traces to a real data source; unknown shows `—`.
- [ ] Destructive actions have the required friction; no double submit.
- [ ] Offline, starting, stopping, crashed, stale and reconnecting states render correctly.

**Hierarchy and craft**
- [ ] A screenshot at 50% size still shows the state and the focal region; the selected instance identity and state appear once in primary desktop navigation.
- [ ] One dominant region; spacing and radii come from tokens.
- [ ] Neither slop nor bare: intentional depth and designed idle states; no duplicate status, decorative gauges, gratuitous gradients or oversized imagery.

**Data**
- [ ] `tabular-nums` on all live numbers; no jitter across short and long values.
- [ ] Each chart has a question, units, tooltip, gap handling and empty state.
- [ ] 10,000 log lines and fast updates stay responsive.

**Layout and access**
- [ ] Checked at 1440, 1024, 768 and 375px; no page-level horizontal scroll.
- [ ] Dark and light both checked, including charts.
- [ ] Keyboard-only pass completed; focus visible; icon buttons labeled.
- [ ] Contrast meets minimums; reduced motion respected.

**Report format:** what changed; checklist failures or items not verified; missing data sources; any SHOULD rule you broke and why.

### V8.4 chart, conversation and navigation refinements

Use the shared zero-based full/observed scale with an explicit Zoom and Reset
only where a capacity is defined, never shrink below sampled or retained bucket
extrema. Show the current axis ceiling and unit; distinguish historical averages
from individual samples. Retain gaps, isolated observations and available bucket
extrema; omit missing extrema from summaries. The accessible sample table uses a
labeled native modal, contains the same bounded time window, and restores focus
on close. New chart controls use existing surface/touch/focus tokens. Group
Chat and notification entries using the local date, with roster coverage named
explicitly and individual message/audit identities preserved. No outgoing route
snapshot/crossfade; keep a single short incoming animation or none under reduced
motion. Verify these additions in dark/light and narrow reflow before release.

## 10. V9.1 continuity and appearance (owner approved, additive)

- All user-adjustable colors extend existing CSS role tokens. The accent and
  graph appearance may change; explicit status, capacity/disk bands and
  instance identity retain meaning. Accent text/control contrast is derived
  for dark and light modes, and the default RAM series uses the shared green
  memory role. No per-component palette.
- The CPU-used/idle and RAM composition tracks align to a shared desktop row;
  stack at narrow widths. Do not change accounting scope to force a visual fit.
- First-load placeholders use the final route's panel/row geometry; no sample
  numbers, fabricated chart marks, names or enabled actions. Keep acquired
  data during refetch, label stale/error states and enable retry.
- Preserve a predictable shared workspace width, reserved scrollbar geometry,
  card/action alignment, and bounded session-only route scroll positions and
  Fleet selection. New routes start at top; restore focus synchronously and
  clear session view state on sign-out. Avoid remounting all routes merely to
  preserve state. Respect reduced motion.

### V9.3 player access controls

Keep the directory's live observations separate from optional provider state.
Use the existing native dialog and context overlay, with keyboard/touch actions
also discoverable in the inspector. Access lists are searchable/paged; show
case-insensitive nickname scope, protected accounts, exact UUID plus backend,
current and proposed roles, and direct/inherited nodes with context and expiry.
Unavailable or ambiguous identity never becomes editable. Review each add,
remove or rank transition in a cancel-first confirmation; lock while pending,
show the verified result or an explicit conflict/uncertain state, never
optimistically claim success, and never automatically resubmit. Keep secrets
and access records out of persistent browser storage.

### V9.4 conversation and activity workbench

A conversation sidebar identifies the actual configured destination, including
Universal broadcast, and separates it from the read-only roster. Use ordered
message identity, local date and contiguous sender runs; never conflate delivery
receipts with reads, make unconfirmed dispatches appear sent, or imitate a
private-message function. Keep target-aware drafts in memory only, present the
pinned pill composer with visible send eligibility, and preserve scroll when
reading older messages. Provide explicit jump to the newest messages and real
player inspection only by an observed UUID. When data is unavailable, provide a
truthful reason and a retry instead of fake conversations, avatars or controls.

Activity groups the process list and inspector into one native-feeling
workbench. Resource mode and scope are distinct controls; retain a measured
virtual list for long data, safe missing values, relevant scopes/denominators,
selection/focus and single compact host readout section. Do not invent network,
energy or other process data. On small screens, cards and an accessible
inspector preserve all relevant information. Passive initial geometry matches
the final interface and respects theme, zoom and reduced motion.
