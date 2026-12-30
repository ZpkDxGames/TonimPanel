# Nightfall workspace specification — isolated V11 candidate

This is a design and verification contract, not a release note or evidence of
deployment. V11.0.0 is the baseline and rollback reference. The proposed visual
release identity is V11.1; final versioning and promotion remain a release gate.

## Product direction

One persistent server-first desktop sidebar exposes Network, Host, actual Java
proxy/backends, independently scoped Bedrock, Network chat and Settings.
A compact/mobile disclosure exposes the same destinations. The shared top bar
contains the product, command search, notifications and owner identity.
Contextual tabs, not repeated top-level menus, expose per-server capabilities.
Dark graphite/navy surfaces, restrained teal and purposeful warm selected
accents, shared typography and icon set, clear light mode, meaningful RAM green
and consistent layout continuity support a workstation rather than a marketing
dashboard. Use original local, responsive, decorative Minecraft-inspired artwork
only in Network and game-instance Summary; it is not a live world preview.
No overlaid metrics, repeated live status, unnecessary hero area or guessed
measurements. Data and action truth take precedence over polish.

## Route and capability equivalence

| Existing entry | Nightfall location | Preserve |
|---|---|---|
| `#overview` | Network | Inventory comparison, host/player trend, real roster, incidents |
| `#fleet` | Network / Fleet details | Search, filters, sort, inspector, existing actions |
| `#metrics` | Host resources | CPU, RAM/swap, disk, network, history, scope and chart gaps |
| `#activity` | Host activity | Read-only host tasks, process/service evidence and virtualization |
| `#processes`, `#services` | Host-specific views | Existing task data/filters; no new process control |
| `#players` | Network / Players | Exact Java UUID observations, coverage, optional authorized access |
| `#events`, `#history` | Network events / Notifications | Immutable audit, event detail and historical notification shortcut |
| `#chat` | Network chat | Existing real destination, drafts, receipt semantics, retry safeguards |
| `#server/:id` | Instance Summary | State, metrics, runtime, actions, address, roster, recent events/logs |
| `#server/:id/console` | Instance Console | Bounded virtual stream, filters/search, follow, history and guarded command |
| `#server/:id/files`, `/mods` | Files and Plugins/Mods | Path jail, revision guard, reviewed file operations, existing plugin inventory |
| `#server/:id/players` | Players | Native exact roster/access ops, optional provider boundaries |
| `#server/:id/worlds`, `/backups` | Backups / Worlds | Registered vault, checksum, exact-name confirmation, optional Drive |
| `#server/:id/settings`, `/gamerules` | Settings and Gamerules | Runtime-aware configuration, validation, existing write safeguards |
| `#server/:id/events` | Contextual Events | Exact instance audit scope |
| `#bedrock`, `#bedrock/console` | Independent Bedrock | Read-only native pilot, collected vs unavailable telemetry, no managed totals |
| `#preferences` | Settings | Appearance, owner identity and session operations |
| `#recovery` | Settings / Recovery | Registered scoped evidence and restore/retention boundaries |

Historical path aliases and hashes must continue to resolve as documented by
route tests; only actual supported instance capabilities are selectable.
No real-world instance IDs, credentials, player records or live sample data
belong in release assets or screenshots.

## Validation gates (to be measured on the new exact artifact)

- [ ] Frozen lockfile install; frontend typecheck, lint, unit/fixture tests, build.
- [ ] Go fixture/security and race tests, vet, exact ARM64 compile; current
  version identity/contract fixture reviewed by release owner.
- [ ] Verify all historical hashes, browser forward/back, refresh and focus;
  malformed IDs rejected, deleted/duplicate IDs never actionable, no fake
  data after an empty or failed session, stale/reconnect state truthful.
- [ ] Verify fresh authentication with owner and native fallback, sign-out
  clears memory-only sensitive views; no new storage secrets or widened authority.
- [ ] Dark/light and 1440/1024/768/375 (plus 320) viewport widths; consistent
  main content edge, no page overflow, mobile disclosure and focus restoration.
- [ ] Network and Summary artwork is separate and decorative; Console, Host,
  Chat/Files do not receive a distracting hero. Reduced motion/transparency.
- [ ] Charts retain capacity, units, null gaps and exact sample time; rosters
  retain independent Bedrock scope and withheld ambiguous totals.
- [ ] Keyboard-only menu/drawer/command, accessible names, focus and contrast;
  console virtualizes bounded lines, user-scrolled output stays put.
- [ ] Existing destructive actions and native/optional access, backup/Drive,
  revision guards, recovery, chat, profile and notification safeguards preserved.
  Read-only navigation sends no mutations. Verify real privileged actions only
  in explicitly approved isolated fixtures, not against live worlds.
- [ ] Immutable staged artifact, protected previous source/binary/database
  rollback, target ARM64 smoke, occupant gate, exact release verification and
  post-cutover owner-visible health. Treat any unverified item as such.

## Isolated frontend recovery verification

The recovered frontend uses the exact V11.0.0 source baseline. Frozen lockfile
installation, TypeScript, Biome lint (no errors), the full frontend tests and
Vite build passed. The local browser entry point was explicitly marked simulated
and never connected to the VPS. Checked Network chart selection, Towny Summary,
console search/filter/follow/pause, Host resources, process/service views,
Chat's explicit unavailable state, full preferences including theme and rail,
keyboard search navigation, notifications and Recovery's unavailable state.

Responsive iframe checks measured zero document horizontal overflow at
1440, 1024, 768, 390, 375 and 320 CSS pixels, including mobile Summary and
Console. Network and Towny shared the same desktop content left edge and
width (244 / 1162 px); mobile disclosure Escape restores focus, selection
closes it and focuses content. Browser-found RAM fill and comparison alignment
issues were fixed. Routine healthy states remain visually hidden in desktop
comparison but available to assistive technology; only exceptions appear in
the desktop table and full state appears on mobile.

Preview mode cannot exercise authenticated live privileged sections, private
Bedrock/Drive, native owner fallback, or write receipts. Route and data-trust
tests cover exact aliases and identity/null/stale handling; production release
gates above remain the release owner's responsibility. Never infer an
authenticated browser result from the simulated preview.
