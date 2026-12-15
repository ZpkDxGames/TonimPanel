---
name: infra-console-ui
description: Binding UI/UX constitution for TonimPanel, a single-owner Minecraft network and VPS control plane (React 19, TypeScript, Vite, Tailwind v4). Use for EVERY task that creates, edits, reviews or refactors a page, component, style, chart, console, dialog, navigation, animation or UI state, including small CSS fixes.
---

# TonimPanel UI Constitution v3.0

## Slice 7 console design

This section governs the revamp wherever earlier component examples differ.

- Use four opaque neutral surfaces in each theme. Canvas frames the shell, sunken wells hold inputs and logs, primary panels group readings, and elevated surfaces hold popovers and dialogs. Separate layers with 1px hairlines, a dark-mode top-edge highlight or a restrained light-mode shadow. Use a single flat accent for selection and focus. Omit gradients, blur, decorative banners and emoji.
- Set tabular numerals on CPU, RAM, disk, player counts, uptime, timestamps and console line numbers. Track compact micro-labels slightly and keep units attached to values.
- Lead with a compact host telemetry strip. Fleet rows for velocity, lobby, smp and towny use the actual inventory. Pair a labeled status dot with a utilization bar or sparkline, player ratio, explicit RSS versus heap labels and inline actions. Expose sample age and missing values.
- Keep the desktop inspector structured by instance and tab. At 375px put frequent actions within thumb reach with 44px minimum targets. Keep the command field above the software keyboard.
- Use crisp chart strokes and muted gridlines. Label nominal, warning, critical and stale states. Tint the console level gutter, retain text labels and keep filter, search and pause controls sticky.

## 0. Operating Contract

**Product:** one owner operating a Minecraft network on an Ubuntu 24.04 ARM64 VPS, from a desktop and from a phone, often while something is broken.

Every screen MUST answer within 3 seconds: **Is it up? What is wrong? What can I do right now?**

**Keywords:** MUST and NEVER are absolute. SHOULD may be broken only with a one-line reason in your report.

**Conflict priority:** data truthfulness > action safety > accessibility > legibility > hierarchy > polish.

### 0.1 Before writing code
1. Read the existing tokens, components, routes, queries and API contracts. Extend them. NEVER create a parallel system.
2. List the data fields and actions the backend really provides for this slice.
3. A feature with no backend support is rendered as unavailable with its reason, then reported. NEVER fake data, success or persistence.
4. This file supersedes v0.1.0 (`e1337e4`). Where existing UI disagrees with it, this file wins for the slice you are touching.

### 0.2 Stack
- React 19, TypeScript, Vite, Tailwind CSS v4, `lucide-react`, Recharts, TanStack Query, TanStack Virtual, zod.
- Do not add a dependency (router, dialog, command palette, date, YAML, TOML, animation) unless the existing stack cannot do the job reasonably. State the reason, exact version and bundle cost in the report.
- Validate API responses with zod. Server state lives in TanStack Query. Do not copy it into local state.

### 0.3 Strict CSP
Production policy: `default-src 'self'; style-src 'self' 'unsafe-inline'`. NEVER loosen it to make a feature work.

- Zero external origins: no CDN, web font, analytics, avatar service, map tile or remote image. Player avatars are served by our backend or drawn as initials.
- **No `data:` URIs** (they are blocked): no base64 fonts, icons, noise textures or CSS `url("data:...")`. Set `build.assetsInlineLimit: 0` in Vite.
- **No inline scripts.** The pre-paint theme script is a same-origin file in `public/`, loaded in `<head>`.
- No `eval`, `new Function` or `blob:` workers. Workers, if needed, are same-origin module files.
- `fetch`, SSE and WebSocket go to the same origin only. Discord and Telegram calls are made by the server.
- Fonts: the bundled Geist and Geist Mono WOFF2 files, `font-display: swap`.
- Test the production build with the real CSP header. The Vite dev server does not prove compliance. Zero CSP violations in the console.

### 0.4 Accessibility (WCAG 2.2 AA)
- Text ≥ 4.5:1. Chart marks, focus rings, icons that carry meaning and control boundaries ≥ 3:1.
- Full keyboard operation, logical focus order, skip link, one `h1` per page, landmarks.
- Native elements first: `button`, `a`, `nav`, `table`, `dialog`, `input`, `fieldset`.
- Every icon-only button has `aria-label` and a tooltip.
- `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`
- Color is NEVER the only signal. Status = color + text + shape or icon.
- Announce state changes and action results with `aria-live="polite"`. Never announce metric ticks or console lines.
- Usable at 200% zoom and 320px width. Honor `prefers-reduced-motion`.

---

## 1. Visual Identity and Token System

**Character:** obsidian and slate instrument panel. Calm surfaces, crisp edges, one disciplined accent. Depth comes from layering, not glow.

### 1.1 Tokens
All color, radius, shadow, spacing and duration values come from these variables. No raw hex in components. Expose them to Tailwind v4 with `@theme inline`. Recharts reads the same variables (`stroke="var(--series-1)"`).

```css
:root, [data-theme="dark"] {
  color-scheme: dark;

  --bg-canvas: #070b12;
  --bg-rail: #0a0f18;
  --bg-surface: rgb(18 26 40 / .72);     /* cards */
  --bg-surface-solid: #111827;           /* tables, fallback */
  --bg-elevated: rgb(27 37 55 / .86);    /* menus, dialogs, drawers, sticky bars */
  --bg-hover: rgb(148 163 184 / .09);
  --bg-inset: #05080e;                   /* console, inputs, code, chart wells */
  --bg-scrim: rgb(2 4 8 / .72);

  --line-subtle: rgb(148 163 184 / .12);
  --line-default: rgb(148 163 184 / .20);
  --line-strong: rgb(148 163 184 / .34);
  --line-control: #64748b;
  --specular: rgb(255 255 255 / .09);

  --text-1: #eef3fa;
  --text-2: #aab6c9;
  --text-3: #8796ad;
  --text-disabled: #536077;

  --accent-from: #00e6ff;
  --accent-to: #00ffac;
  --accent: #00e6ff;                     /* indicators, links, focus */
  --accent-soft: rgb(0 230 255 / .11);
  --on-accent: #03141a;

  --ok: #3ddc84;    --ok-soft: rgb(61 220 132 / .12);
  --warn: #ffb938;  --warn-soft: rgb(255 185 56 / .12);
  --crit: #ff6b76;  --crit-soft: rgb(255 107 118 / .12);
  --crit-solid: #c4293b;  --on-crit: #ffffff;
  --idle: #8b9ab1;  --idle-soft: rgb(139 154 177 / .12);

  --series-1: #00e6ff;  /* primary */
  --series-2: #8b9cff;
  --series-3: #c49bff;
  --series-4: #a8b5c9;
  --chart-grid: rgb(148 163 184 / .12);

  --shadow-1: inset 0 1px 0 var(--specular), 0 1px 2px rgb(0 0 0 / .45);
  --shadow-2: inset 0 1px 0 var(--specular), 0 10px 28px rgb(0 0 0 / .38);
  --shadow-3: inset 0 1px 0 var(--specular), 0 28px 72px rgb(0 0 0 / .60);
}

[data-theme="light"] {
  color-scheme: light;

  --bg-canvas: #eef2f7;
  --bg-rail: #f8fafd;
  --bg-surface: rgb(255 255 255 / .88);
  --bg-surface-solid: #ffffff;
  --bg-elevated: rgb(255 255 255 / .94);
  --bg-hover: rgb(15 23 42 / .05);
  --bg-inset: #f5f7fb;
  --bg-scrim: rgb(15 23 42 / .44);

  --line-subtle: rgb(15 23 42 / .09);
  --line-default: rgb(15 23 42 / .15);
  --line-strong: rgb(15 23 42 / .28);
  --line-control: #6b778c;
  --specular: rgb(255 255 255 / .95);

  --text-1: #0c1322;
  --text-2: #3d4a61;
  --text-3: #525f76;
  --text-disabled: #96a0b2;

  --accent-from: #00e6ff;                /* button fill only */
  --accent-to: #00ffac;
  --accent: #006a85;
  --accent-soft: rgb(0 106 133 / .10);
  --on-accent: #03141a;

  --ok: #096b38;    --ok-soft: rgb(9 107 56 / .10);
  --warn: #855000;  --warn-soft: rgb(133 80 0 / .10);
  --crit: #b01e31;  --crit-soft: rgb(176 30 49 / .08);
  --crit-solid: #b01e31;  --on-crit: #ffffff;
  --idle: #525f76;  --idle-soft: rgb(82 95 118 / .10);

  --series-1: #006a85;
  --series-2: #4553c4;
  --series-3: #7a3fc0;
  --series-4: #55657f;
  --chart-grid: rgb(15 23 42 / .09);

  --shadow-1: inset 0 1px 0 var(--specular), 0 1px 3px rgb(15 23 42 / .07);
  --shadow-2: inset 0 1px 0 var(--specular), 0 10px 26px rgb(15 23 42 / .09);
  --shadow-3: inset 0 1px 0 var(--specular), 0 28px 68px rgb(15 23 42 / .20);
}

:root {
  --r-sm: 6px; --r-md: 10px; --r-lg: 14px; --r-xl: 18px; --r-full: 999px;
  --s-1: 4px; --s-2: 8px; --s-3: 12px; --s-4: 16px; --s-5: 20px; --s-6: 24px; --s-8: 32px;
  --dur-fast: 120ms; --dur-base: 180ms; --dur-slow: 260ms;
  --ease-out: cubic-bezier(.2,.8,.2,1);
}
```

Theme follows the system by default. An explicit choice is persisted and applied before first paint.

### 1.2 Surfaces
```css
.surface {
  background: var(--bg-surface);
  border: 1px solid var(--line-subtle);
  border-radius: var(--r-lg);
  box-shadow: var(--shadow-1);
}
.surface::before { /* top-edge specular highlight; parent is position: relative */
  content: ""; position: absolute; inset: 0 var(--r-lg) auto; height: 1px;
  background: linear-gradient(90deg, transparent, var(--specular), transparent);
  pointer-events: none;
}
.floating {
  background: var(--bg-elevated);
  border: 1px solid var(--line-default);
  box-shadow: var(--shadow-3);
  backdrop-filter: blur(14px) saturate(1.2);
}
```
- `.surface` is translucent without blur. Real `backdrop-filter` is ONLY for `.floating`: top bar, bottom nav, menus, dialogs, drawers, palette.
- Provide an opaque fallback with `@supports not (backdrop-filter: blur(1px))` and under `prefers-reduced-transparency`.
- Canvas is a flat color. No blobs, mesh gradients or noise.
- One level of nesting: surface, then inset well. NEVER a card inside a card.
- Padding: `--s-5` desktop, `--s-4` below 640px.

### 1.3 Accent discipline
The gradient `linear-gradient(135deg, var(--accent-from), var(--accent-to))` and `--accent` are reserved for:
1. The single primary action of a view.
2. The active route indicator (rail bar, tab underline, bottom-nav mark).
3. Live pulse dots on a fresh data stream.
4. The primary chart series.
5. Focus rings, links and the toggle "on" track.

NEVER on headings, text fill, card borders, backgrounds, icons for decoration or glows. A live dot says "data is flowing"; a status dot says "server is healthy" and uses status colors. Do not swap them.

`--ok` = online/healthy. `--warn` = transitional or pressure. `--crit` = crash, unexpected offline, destructive. `--idle` = stopped on purpose or unknown.

### 1.4 Type and numbers
| Role | Size / line | Weight |
|---|---|---|
| Page or instance title | 24/30 | 650 |
| Section title | 16/24 | 600 |
| Body, controls | 14/20 | 450 |
| Label, caption | 12/16 | 500 |
| Primary metric | 30/36 | 600 |
| Secondary metric | 20/26 | 600 |
| Console | 13/20 mono | 400 |

- Geist for UI. Geist Mono for addresses, ports, logs, commands, paths, cron, config keys, UUIDs.
- Minimum 12px. Sentence case. Inputs are 16px on touch devices to prevent iOS zoom.
- Every live or comparable number: `font-variant-numeric: tabular-nums lining-nums;`
- Value and unit never wrap apart. Reserve width in `ch` for the longest value. Nothing shifts on update.
- Precision: TPS 1 decimal; MSPT 1; CPU 0; memory 1 (GiB); uptime `3d 04h 12m`.
- Unknown is `—` plus a reason. NEVER `0`.

---

## 2. Navigation Shell and Remote Mobile Ergonomics

Navigation items are real links with icon, label and `aria-current="page"`. Unstyled or default-blue links are a release blocker. Every view, including instance tabs, has its own URL and works with Back and refresh.

**Global routes:** Fleet, Host, Alerts, Activity, Settings.

### 2.1 Desktop rail (≥ 1024px)
- 232px expanded, 64px collapsed; persisted. Default collapsed at 1024–1279.
- Top: product mark. Middle: global routes, then pinned instances with status dots. Bottom: collapse toggle.
- Item: 40px high, 18px Lucide icon. Active: `--accent-soft` fill, `--text-1`, 3px gradient bar on the left.
- Collapsed: tooltips on hover AND focus.

### 2.2 Header (56px, sticky, `.floating`)
- Left: breadcrumb (`Fleet / Survival / Console`). Instance crumb opens a switcher. One line; middle crumbs collapse first.
- Right: host health pill, command trigger, theme toggle.
- **Host pill:** status dot, `CPU 34%`, `RAM 61%`. Click opens a popover with disk, load, uptime and data age. If stale: dimmed, `Stale 42s`. If unreachable: `Host unreachable` in `--crit`.
- **Command trigger:** bordered button reading `Search or run…` with `Ctrl K` or `⌘K`.

### 2.3 Command palette
Native `<dialog>`. Fuzzy-filter routes, instances and actions. Arrow keys, Enter, Esc; combobox/listbox ARIA with `aria-activedescendant`. Actions show their target (`Restart · Survival`) and keep the same safeguards as buttons. NEVER execute a Kill directly from the palette.

### 2.4 Mobile remote ops (< 1024px)
Below 640px use a bottom nav. From 640 to 1023px use a top bar with drawer.

**Top bar (52px):** back or menu, instance name with status dot (tap to switch), host status dot.

**Bottom nav (56px + `env(safe-area-inset-bottom)`):** `Fleet`, `Console`, `Backups`, `Alerts`, `More`. Icon and visible label. Console and Backups target the last-used instance and name it; with none selected they open an instance picker.

**Drawer / sheet:** native `<dialog>`; all routes and the 8 instance tabs as a 2-column grid of 56px tiles.

**Quick actions:** a bar fixed to the bottom of instance views (above the bottom nav below 640px). On Console, the command bar takes this slot and power actions move to a header button, so bars never stack three deep.

| State | Buttons |
|---|---|
| Crashed | **Start** (primary), Crash log |
| Online | Restart, Console, Back up |
| Offline | **Start** (primary), Console |
| Starting / Stopping | Progress label, View log, More |

- Stop and Kill live in the More sheet, separated from safe actions. Never beside Start or Restart.
- **Three-tap rule:** from opening the app, the owner can restart a crashed server, read its log or start a backup in ≤ 3 taps plus any confirmation.
- A crashed instance raises a banner on Fleet with `Start` and `View log`.
- Targets ≥ 44×44px with ≥ 8px between them. No hover-only actions. No swipe-only actions.
- Hide the bottom nav while the on-screen keyboard is open. Keep the command input visible using `visualViewport`.
- On return from background, refetch and reconnect immediately; mark values stale until confirmed.

---

## 3. Fleet and Instance Creation

### 3.1 Fleet page
Header: `Fleet` title, summary (`3 online · 1 stopped · 1 crashed`), **`+ New Instance`** (primary). Below: search, state filter, sort, Cards/Table segmented control (persisted), then the Network Operations Bar (5.4).

Sort by attention first: crashed, degraded, starting, online, stopped.

### 3.2 Fleet card
Grid: `repeat(auto-fill, minmax(min(320px, 100%), 1fr))`, gap `--s-4`.

```
┌──────────────────────────────────────┐
│ Survival               [● Online]    │
│ [Paper 1.x]  :25565 · Public         │
│ [Players 12/60]                      │
│ RAM  ██████████░░░░  5.2 / 8.0 GiB   │
│ CPU  ████░░░░░░░░░░           31%    │
│ ──────────────────────────────────── │
│ [Console]  [Restart]            [⋯]  │
└──────────────────────────────────────┘
```
(Values above are layout examples, never defaults.)

- **Status pill:** dot + label. `online` and `starting` dots are animated (soft 2s pulse for online, 1.2s for starting); `stopping` and `restarting` pulse; `stopped` and `crashed` are steady. Reduced motion: static.
- **Badge:** software and version from the API.
- **Mini-bars:** 6px, track `--line-default`, neutral `--series-1` fill; `--warn` or `--crit` only past thresholds. Text value always shown.
- **Actions:** Console and one state-aware power action (Start or Restart). Overflow: Stop, Kill, Back up, Settings.
- The name is the link to the workspace. Do not nest buttons inside a card-wide link.
- Stopped: bars show `—`. Crashed: add one line with exit reason and time, and a `--crit` left edge.

### 3.3 Table mode
Semantic `<table>`: Name, State, Software, Players, RAM, CPU, Address, Actions. Sortable headers with `aria-sort`; 44px rows; right-aligned numbers; sticky header. Below 640px render compact rows, not a sideways-scrolling table.

### 3.4 Empty, loading, error
Empty: one sentence and `+ New Instance`. Loading: skeletons matching card geometry. API error: inline message, Retry, last good data kept and marked stale.

### 3.5 New Instance modal
NEVER use `<details>` or an inline strip. Use `<dialog>` opened with `showModal()`.

- Width `min(720px, 100vw - 32px)`, max height `90dvh`; full screen below 640px.
- Fixed header and footer; body scrolls. Footer: `Cancel`, `Create instance` (primary).
- 2-column grid (`gap: 16px`), 1 column below 640px. Labels above fields, help text below, errors below help.

| Group | Fields |
|---|---|
| Identity | Name, folder/ID preview (full width) |
| Software | Server type, version |
| Resources | Memory min and max (`GiB` suffix), CPU limit if supported |
| Network | Port (`TCP` suffix, 1024–65535), exposure cards (full width) |
| Behavior | Auto restart toggle (full width) |

- Offer only types and versions the backend returns.
- Validate on blur and submit with zod; server errors map to fields. Check port conflicts and compare memory against available host RAM, keeping headroom for OS and panel.
- Units are a suffix inside the field border and part of the accessible name.
- EULA acceptance, if the backend requires it, is an explicit unchecked checkbox.

**Toggle switch:** `<input type="checkbox" role="switch">`, visually styled, 44×24 track inside a 44px-high row. The whole row is the label. Label `Auto restart`, help `Restart automatically after a crash`, visible `On`/`Off`. On = gradient track; off = `--line-control` boundary. Visible focus ring.

**Exposure cards:** a `fieldset` of two radio cards, side by side (stacked below 640px).

| Private loopback (default) | Public |
|---|---|
| `Lock` icon | `Globe` icon |
| Binds `127.0.0.1:{port}`. Reachable only from this host, e.g. through a proxy or SSH tunnel. | Binds `0.0.0.0:{port}`. Reachable from the internet if the firewall allows it. |

Selected: 2px `--accent` border, `--accent-soft`, check icon. Public also shows a `--warn` note. NEVER claim the panel opened a firewall port unless the backend confirms it.

- Focus starts on Name and returns to the trigger on close. Backdrop click never discards entered data. Esc with changes asks before discarding.
- On submit: disable the button, show `Creating…`, prevent duplicates, keep the form on failure, show real provisioning progress if available.

---

## 4. Instance Workspace and Remote-Ops Views

### 4.1 Instance hero
One surface with a faint wash from the state color (`linear-gradient(105deg, var(--status-soft), transparent 40%)`).

- Line 1: name (`h1`), status pill, software and version badge.
- Line 2: address chip (mono, copy icon; `Copied` for 1.5s, announced), exposure badge. On copy failure, select the text.
- Right (below on mobile): power group.

| Button | Style | Friction |
|---|---|---|
| Start | gradient primary | none |
| Restart | secondary | confirm; with players, show count and countdown options |
| Stop | `--crit` outline | same as Restart |
| Kill | separated by a divider, in overflow on mobile | dialog warning of unsaved world data, then hold 1.5s or type the instance name |

- Show only valid actions for the server-confirmed state. No optimistic success. After 30s without confirmation, say what is pending.
- Dialog buttons name the action (`Kill server`); initial focus on Cancel. NEVER `window.confirm()`.

### 4.2 Segmented tab bar
Order and icons: `Dashboard` LayoutDashboard, `Console` SquareTerminal, `Players` Users, `Chat & Macros` MessagesSquare, `Schedules` CalendarClock, `Worlds & Backups` DatabaseBackup, `Mods & Files` FolderCog, `Settings` Settings.

- Inset track, `--r-md`; 40px tabs with icon + label. Active: raised surface plus 2px gradient underline.
- These are route links in a `<nav>`, not ARIA tabs.
- Overflow scrolls horizontally inside the bar with edge fades; scroll the active item into view. On < 640px use a `Section` button opening the grid sheet.

### 4.3 Dashboard metrics: two rows
NEVER place nine metrics in one strip.

**Row 1, "Live" (host/process, always present):** `Players`, `Memory`, `CPU`, `Uptime`. Large cards (≥ 120px), primary metric size, sparkline for Players, Memory and CPU.

**Row 2, "Game engine" (deep adapter):** `TPS`, `MSPT`, `p95 MSPT`, `Chunks`, `Entities`. Compact cards (≥ 88px), secondary metric size.

| Width | Row 1 | Row 2 |
|---|---|---|
| ≥ 1280 | 4 | 5 |
| 768–1279 | 2 | 3 |
| < 768 | 2 | 2, last card spans |

Use container queries so the rail width is accounted for.

- **Bridge not connected:** replace all of Row 2 with ONE panel: `Deep metrics unavailable`, the reason, and a setup link if it exists. No five empty cards, no zeros.
- **Bridge stale:** keep last values dimmed with age. **Partly supported:** only the missing metric shows `—` with reason. **Server stopped:** `Start the server to collect metrics.`
- Players source must work without the bridge; if it does not, show `—` and report it.
- Label every basis: `of 8 cores`, `of 8 GiB limit`. Process memory and JVM heap are different metrics; name which one.

**Thresholds (central config):** TPS warn < 19, crit < 15. MSPT warn > 40ms, crit > 50ms. CPU warn > 75%, crit > 90% sustained 30s. Memory warn > 80%, crit > 92%. Never alert from a single heap sample. Derive tick thresholds from the configured tick rate.

Below the rows: primary chart (TPS/MSPT, or CPU/memory without bridge) at 8 columns, recent events at 4. Stack below 1280.

**Charts:** answer a named question; labeled units; ranges 15m/1h/6h/24h; primary series `--series-1`; dash patterns to separate series; gaps stay gaps; redraw at most once per second with animation off; text summary and table view.

---

## 5. High-Utility Remote Components

Every component implements loading, empty, error, stale, reconnecting and permission/unavailable states.

### 5.1 Console (10,000 lines)
Layout: sticky toolbar / virtualized log / macro chips / command bar. Fills remaining height (`dvh`), `--bg-inset`.

**Toolbar:** search with match count and previous/next; `INFO` `WARN` `ERROR` toggle chips with counts; wrap; copy; download; clear view (never deletes server logs); connection state.

**Rows:** time (8ch), level (5ch), message.
| Level | Treatment |
|---|---|
| INFO | `--text-2`, no tint |
| WARN | label `--warn`, `--warn-soft` row |
| ERROR/FATAL | label `--crit`, `--crit-soft` row, 3px left bar |

Level text is always written. Stack traces group under their error and collapse.

**Virtualization:**
- `useVirtualizer` with stable line IDs from sequence numbers (not array index), `measureElement` when wrapping, overscan about 20.
- Ring buffer of 10,000; say when older lines were dropped. Batch incoming lines per animation frame.
- Follow the tail only when the user is within 24px of the bottom. Scrolling up pauses, keeps the reading position even as old lines drop, and shows a pill `Paused · 128 new ↓`.
- On reconnect, resume from the last sequence number and insert a visible gap marker if lines are missing.

**Safety:** render text only, never `dangerouslySetInnerHTML`. Parse ANSI and `§` codes into spans using a contrast-safe palette for both themes.

**Macro chips:** saved commands with a name; tap inserts into the input. Macros marked "run immediately" confirm if they affect players or power state. Add, edit, reorder, delete. Horizontal scroll on mobile.

**Command bar:** pinned bottom; `>` prefix, 16px mono input, Send button. ↑/↓ history per instance. Disabled with a reason when offline. NEVER persist commands containing passwords or tokens. `enterkeyhint="send"`, autocorrect and autocapitalize off.

### 5.2 Players, Chat & Macros
- Players: virtualized list, search, row menu for message, kick, ban, op; bans confirm and offer undo where supported.
- Chat: separate from raw logs, sender and time, composer labeled with what it broadcasts to. Macro management lives beside it.

### 5.3 Schedules and Alerts
**Schedule list:** name, type (backup, restart, command), human-readable rule, next run (absolute with server timezone, plus relative), last result, enable switch, run now, edit.

**Editor (dialog):** preset chips (`Every 6 hours`, `Daily 04:00`, `Weekly`), then optional 5-field cron in mono with plain-language translation and **next 3 runs**. Show the server timezone, not only the browser's. Invalid expressions block saving.

**Countdown warnings** for timed restarts: chips `10m`, `5m`, `1m`, `10s`, editable broadcast text, preview. The server runs schedules; the browser being closed MUST NOT matter. An imminent run shows a banner with countdown and `Skip this run`.

**Alerts** (global route): one card per channel (Discord, Telegram): configured state, masked destination, subscribed events, last delivery and result, `Send test`, edit.
- Test-fire: `Sending…`, then inline `Delivered` with time, or `Failed` with the server's reason. Toast alone is not enough. Rate-limit the button.
- Webhook URLs and bot tokens are write-only: never returned to the browser, logged or stored client-side. Editing shows `Replace secret`.

### 5.4 Config editor and log viewer (Mods & Files)
- File tree at left (sheet on mobile); editor at right. Mods list shows version, enabled state, `Restart required`.
- YAML, TOML and `.properties`: `Structured` (typed fields, search, help) and `Raw` (mono, line numbers) modes.
- Parsing and writing MUST preserve comments, order and unknown keys. If structured editing cannot guarantee that, make it read-only for that file. Prefer backend parsing.
- **Save = Review changes first.** Diff with `+`/`−` markers and line numbers (unified on mobile), then `Save changes`. Server validates, keeps a previous copy and writes atomically.
- Send the file revision; on conflict show both versions. NEVER silently overwrite. Sticky unsaved bar; warn before leaving.
- Mask secret values by default.
- **Archives:** list `latest.log` and `.log.gz` files with date and size. Read through a backend paginated/streamed endpoint, or `DecompressionStream` with a size cap. Read-only, virtualized, same search and severity styles as the console.

### 5.5 Worlds and backups
Size, created time, type, verification result, download, restore, delete. `Back up now` shows real progress. Restore and delete require typing the name and state what is overwritten. Never label a backup verified without a server check.

### 5.6 Network-wide operations bar
On Fleet: `Network: 3/5 online` + `Start Network`, `Graceful Stop Network`, `Maintenance Mode`.

- Order is server-configured. Default start: databases/dependencies, backends, then proxy. Default stop: proxy first, then backends, then dependencies.
- Before running, show a dialog with the ordered steps, affected players and warning countdown.
- While running, show each step: pending, running, done, failed. A failure halts and offers retry, skip (with consequence) or abort. State survives reload because the server owns it.
- Graceful stop saves worlds and never escalates to Kill automatically.
- Maintenance Mode is a switch with a persistent `--warn` banner stating its real effect (MOTD, join restriction) and `Exit maintenance`.
- Start is primary only when something is down; Graceful Stop requires typing `STOP NETWORK` if players are online.

---

## 6. Anti-Patterns and Pre-Flight Checklist

### 6.1 Automatic rejection
Reject your own work if ANY of these is present.

**v0.1.0 defects that MUST NOT return**
1. Instance creation in `<details>` or an inline strip.
2. Misaligned checkbox or a bare checkbox for Auto restart.
3. Instance navigation as plain or blue links.
4. Nine metrics in one row, or clipped metric values.
5. Phone users needing to zoom, scroll sideways or hunt to restart.

**Slop**

6. Neon glows, gradient text, gradient card borders, blobs or purple-pink gradients.
7. Gradient used outside the list in 1.3.
8. Decorative cards, filler stats, "Welcome back" heroes, fake sparklines, rainbow icon tiles.
9. Emoji as icons or mixed icon sets.

**Truth and safety**

10. Mock data in production; `0`, `Online` or `Delivered` when unknown.
11. Single-click Stop, Kill or delete; optimistic power state.
12. Silent config overwrite; secrets echoed to the client.

**Engineering**

13. External URL, `data:` URI, inline script or weakened CSP.
14. `innerHTML` for log, player or plugin strings.
15. Dead controls, `href="#"`, lorem ipsum, unreported TODO UI.
16. Removed focus outline; `transition: all`; raw hex in components.

### 6.2 Viewport matrix
Run in BOTH Dark and Light:

| Width | Must verify |
|---|---|
| 375 | Bottom nav and quick actions clear the safe area; modal full screen; metrics 2-up; restart, logs, backup within 3 taps; keyboard does not cover command input |
| 768 | Drawer works; metrics 2/3; tabs reachable; dialog 2 columns fit |
| 1024 | Rail collapsed; no clipped breadcrumb; charts stacked |
| 1440 | Rail expanded; rows 4 + 5; clear focal region |

At every width: no page-level horizontal scroll, no overlap, no wrapped value/unit.

### 6.3 Before reporting done
- [ ] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass (use the repo's package manager).
- [ ] Production build loaded with the CSP header: no violations, no external requests.
- [ ] 8 viewport/theme combinations checked (4 widths × 2 themes), including dialogs and charts.
- [ ] Keyboard-only pass: rail, palette, modal, toggle, exposure cards, hold-to-confirm, console.
- [ ] Contrast checked for new color pairs; reduced motion checked.
- [ ] States checked: loading, empty, error, stale, reconnecting, offline, starting, crashed, bridge absent.
- [ ] 10,000-line console scrolls, filters and pauses without jank.
- [ ] Longest names and values do not break layouts.

**Report:** what changed; PASS / FAIL / NOT VERIFIED for each line above; screenshots if available; missing backend support; new dependencies; SHOULD rules broken and why. NEVER mark PASS for a check you did not run. If you cannot render a browser, the visual checks are NOT VERIFIED and the slice is not complete.

## Owner-approved Overview comparison
On the local design branch (`design/blue-operations-overview` and `design/blue-fleet-deck`), the owner explicitly approved “Extend the blue design and start fleet.” This scoped exception covers Overview and its adjacent chrome, Fleet, and later Instance Overview with saturated blue/indigo canvas lighting, midnight layered cards, rounded asymmetric composition, area charts, compact gauges, and one safe state-aware primary action. Apply lighting to surfaces independently of telemetry. Keep neutral Login and Console log wells, semantic warning/error colors, both themes, 4.5:1 text / 3:1 non-text contrast, 44px mobile targets, keyboard access, reduced motion, truthful data, and all guarded operational safeguards.
