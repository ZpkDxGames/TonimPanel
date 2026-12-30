# DECISIONS.md — Architectural Decision Records (ADRs)

Record every major technical, architectural, or dependency decision here so any human or AI agent understands *why* the system is shaped this way.

---

## ADR-001: Go Single Static Binary Daemon
- **Status:** Accepted
- **Context:** Previous architecture ran a Java host relayer (`.jar`) alongside Minecraft JVMs on the VPS, consuming 150–300 MB of idle RAM just to proxy telemetry and commands.
- **Decision:** Build the VPS daemon in Go as a single static binary using pure-Go SQLite (`modernc.org/sqlite`) to avoid CGO build friction.
- **Consequences:** Idle daemon footprint drops to ~20–30 MB RAM, concurrent WebSocket fan-out is native, and deployment to Linux VPS is a single binary replacement.

## ADR-002: Embedded Vite + React + TypeScript SPA (`//go:embed`)
- **Status:** Accepted
- **Context:** Hosting the frontend separately on Vercel behind cross-origin Caddy OTP created CORS complexity, cookie friction, and prevented proxying long-lived WebSockets through serverless functions. Since the panel is private/authenticated, SSR provides no SEO value.
- **Decision:** Build the frontend as a Vite + React + TypeScript SPA compiled into static assets and embedded directly into the Go binary via `//go:embed`, served on the same origin behind Caddy.
- **Consequences:** Zero Node.js runtime on the VPS, zero CORS issues, clean `SameSite` `HttpOnly` cookie sessions, and atomic frontend+backend deploys.

## ADR-003: Single-Owner Authentication (Argon2id + TOTP)
- **Status:** Accepted
- **Context:** This is a private personal VPS control plane (even though source code may live in a public GitHub repo). Multi-tenant registration, invite flows, and RBAC add large attack surface and engineering drag with zero value.
- **Decision:** Enforce a strict single-owner lock initialized via CLI on the VPS, backed by Argon2id password hashing, mandatory TOTP 2FA, aggressive rate limiting, and server-side `HttpOnly` session cookies.
- **Consequences:** Minimal auth surface, fast implementation in Slice 1, and clean protection behind a public domain.

## ADR-004: Direct Linux Process Supervision Behind `RuntimeDriver` Interface
- **Status:** Accepted
- **Context:** Relying on an in-game Minecraft plugin for console logs and lifecycle controls leaves the dashboard blind during JVM boot, tick deadlocks, OOM crashes, or Vanilla/modded runs.
- **Decision:** Have the Go daemon directly spawn and supervise instances via a `RuntimeDriver` interface, implementing `LocalProcessDriver` first (zero container overhead, direct filesystem access) while keeping the boundary clean enough to add a rootless Docker driver later if multi-Java container isolation is desired.
- **Consequences:** Immediate `stdin`/`stdout`/`stderr` visibility from millisecond 0 through crashes, accurate `/proc` resource telemetry, and zero Docker overhead by default.

## ADR-005: Native Minecraft Server Management Protocol First
- **Status:** Accepted
- **Context:** Modern Java Edition servers (1.21.9 through 26.x) expose a built-in JSON-RPC 2.0 Management Protocol over WebSocket for players, allowlists, operators, bans, and gamerules.
- **Decision:** Query and mutate structured Minecraft state via the native localhost Management Protocol first. Keep any Paper/Fabric companion plugin (`packages/mc-adapter`) strictly optional and additive for deep JVM/MSPT/chunk internals.
- **Consequences:** Works out of the box with Vanilla, Paper, Fabric, and NeoForge without maintaining heavy plugin logic.

## ADR-006: Golden JSON Fixtures for Cross-Language Contract Parity
- **Status:** Accepted
- **Context:** Complex OpenAPI/AsyncAPI codegen pipelines often break across autonomous coding sessions, while hand-written duplicate types drift silently between Go and TypeScript.
- **Decision:** Maintain canonical JSON payloads in `contracts/fixtures/` and enforce parity via unit tests in both `apps/daemon` (`go test`) and `apps/web` (Vitest + Zod).
- **Consequences:** Zero fragile codegen tooling, immediate CI failure on any schema drift, and human-readable contract documentation.

## ADR-007: Hot/Cold Telemetry Split (Ring Buffer + SQLite WAL Rollups)
- **Status:** Accepted
- **Context:** Writing raw 1-second metrics permanently to disk bloats VPS storage and wears SSDs, while having no historical store breaks multi-hour/multi-day charts.
- **Decision:** Keep 1-second samples strictly in memory (15-minute ring buffer + live WebSocket pub/sub) and persist downsampled `1m`, `15m`, and `1h` aggregates (preserving `avg`, `min`, and `max`) into SQLite (`WAL` mode) with automated retention pruning, explicit gap buckets, and restart/crash markers.
- **Consequences:** Crisp real-time sparklines, truthful historical charts without fake interpolation, and bounded predictable disk usage.

## ADR-008: Recharts + Custom SVG Visualization Split
- **Status:** Accepted
- **Context:** `SKILL.md` requires lightweight SVG sparklines/donuts and rich multi-series historical charts bound to CSS variables without mixing heavy charting libraries.
- **Decision:** Implement KPI sparklines and bounded radial/donut gauges as lightweight pure-SVG components, and standardize on **Recharts** as the single charting library for all time-series and stacked composition charts (with `isAnimationActive={false}` for live updates).
- **Consequences:** Small bundle size, zero live-update frame jank on KPI cards, and one consistent charting dependency across the repo.

## ADR-009: Oracle Ampere ARM64 target
Build mcpanel as a static linux/arm64 executable. Record the architecture of each memory measurement. Cross-compilation establishes build compatibility only.

## ADR-010: Defer Bedrock runtime
Instances declare edition as java or bedrock. Slice 3 implements the Java runtime first. Bedrock Dedicated Server requires emulation on Ampere and needs a separate design.

## Slice 1 interface decisions
Use mcpanel for the command, executable, service and installation directories. Pin UTC RFC 3339 timestamps with up to nine fractional digits. Authenticated owner identity exposes the username. Shell health describes the daemon process. Owner setup requires Argon2id and TOTP, with replay protection in SQLite. Sessions use opaque random credentials and server-side expiration. Serve the embedded shell over same-origin HTTPS.

## ADR-011 — Session activity and telemetry transports

Sampling, health checks, historical queries and transport authentication use read-only identity checks. Navigation and chart range selection send an explicit authenticated activity request. The database limits idle refreshes to one per five minutes and caps them at absolute expiry. Route-local read/write deadlines apply to ordinary REST. Streaming uses a bounded per-write deadline.

HTTP mutations require exactly one matching Origin and exactly one Sec-Fetch-Site value of same-origin. For a GET WebSocket upgrade under /ws/, Chromium may omit Sec-Fetch-Site. Accept an absent field only at that boundary. Any supplied value must be exactly one same-origin field. Empty, duplicate, combined and foreign values are rejected. The exact public Origin and a valid authenticated session cookie remain mandatory. Session expiry and revocation are rechecked before sending and during quiet periods.

Chromium uses a native WebSocket for live readings. A capacity-one subscriber queue coalesces stale frames. During transport failure the client retries with jitter and may fetch the latest sample over authenticated same-origin HTTPS. A healthy stream suppresses polling. Hidden tabs pause fallback requests and subscription notifications.

## ADR-012 — Linux telemetry storage and missing values

Sample Linux counters once per second and retain 900 immutable samples in memory. Use MemAvailable for memory utilization, the default IPv4 route for network selection and the root mount's device number for block I/O attribution. Missing or reset counters yield unavailable rates. An overlay root may expose capacity without a corresponding block device.

A bounded queue separates the one-second sampler from SQLite writes. The writer persists weighted averages and extrema for complete or gracefully flushed partial buckets at one minute, fifteen minutes and one hour. Prune data older than eight days. Completed-bucket history includes explicit null gaps. Store daemon startup markers separately from instance events. A prior unclosed run supports an inference of unclean exit at discovery time; it cannot identify the cause or exact time of termination.

### Protected reads and console transport (Slice 3)
All protected API GETs require a read-only session lookup and one Sec-Fetch-Site value of same-origin. Origin may be absent. When supplied it must occur exactly once and equal PANEL_PUBLIC_ORIGIN. Empty, mixed and duplicate values fail. Mutations require both exact headers. Static navigation is separate. Actual WebSocket upgrades retain the Slice 2 exact Origin and session rule with optional, strictly validated fetch metadata. The shared socket rechecks identity every five seconds and replays up to 10,000 lines per instance, reporting overwritten sequences.

## ADR-013 — Trusted Java processes, fresh directories and offline retirement

Use a dedicated non-root Linux account and an existing private root at PANEL_INSTANCES_DIR (0700, owned by the service). Set PANEL_JAVA_PATH to the canonical executable in a system-managed JDK under /usr/lib/jvm. Reject symlinks, writable installations and service-owned executable paths. An independent read-only /usr mount anchors the trust check on containers with a user-owned root. Require Linux openat2. The daemon creates a direct child directory and pins the device and inode. Existing paths cannot be imported. An operator supplies a trusted server.jar and handles Minecraft license acceptance before starting a server. The working directory and path checks protect provisioning and launch. Java code inherits the service UID and must be trusted with its filesystem privileges.

Only Java launches are enabled. Private instances bind loopback. Public instances listen on all interfaces at the configured port and are reachable by anyone allowed by host networking. The displayed public address assumes the panel hostname resolves to the game host. No firewall or DNS changes are performed. A confirmed offline DELETE retires the directory under a hidden .retired- name. Operators can inspect retained files. PATCH edits name, memory bounds and automatic restart while stopped.

Process readiness uses a fresh startup message and listening port. Unknown players stay null and get the countdown dialog. An absent adapter leaves TPS and MSPT unavailable. Process RAM is RSS. The 21 GiB warning uses configured maximum heaps. Confirmed force exit can discard unsaved changes. Command audit records omit all command contents. In-memory command recall ends on workspace unmount.

## ADR-014 — Versioned management over authenticated loopback WSS

Mojang documents TLS by default, a private PKCS#12 keystore, an environment password and a 40-character alphanumeric bearer credential. The Java 1.21.11 offline generator returned Minecraft Server JSON-RPC 2.0.0. Its schema identifies positional arrays for player operations, player wrappers for kick, operator grants and bans, and boolean or integer values for gamerules. See https://www.minecraft.net/en-us/article/minecraft-java-edition-1-21-9.

New Java instances labelled 1.21.11 provision management automatically. Version is operator-supplied. Older, unverified and previously created instances retain the disabled default. Schema v4 stores a unique local port, a random 160-bit secret encoded as 40 hex characters, and the public certificate. Java reads the secret from private server.properties. Management binds 127.0.0.1 and uses a private management.p12 with a separate derived password supplied through the documented child environment variable. Each client trusts only its own generated leaf and validates the loopback IP and validity period. The certificate lasts five years. Automatic renewal and enabling migrated instances are outside this implementation. The service account must remain private and all launched JARs trusted. Relative JAR names allow bootstrap loaders to examine the filename. Keep instance directories inaccessible to unrelated writers.

The daemon starts the client on confirmed readiness, reconciles all six queries about once a second and tolerates interleaved notifications. Connection failures clear capability and counts. Only reads reconnect with exponential backoff. Writes use confirmed roster targets and bounded waits, record intent and outcome, and never automatically retry. A timed-out write may have reached Java. Recheck structured state before retrying. Re-adding a removed allowlist entry accepts a validated UUID and name even after that player leaves the cached lists. Telemetry publishes real supervisor totals. The Players tab refreshes structured REST snapshots, while the existing browser socket continues telemetry and console delivery. Count history is bounded to 900 points and fifteen minutes in memory.

## ADR-015 — Version eligibility, private files and world recovery

Supersedes ADR-014’s exact release gate for new instances. [Mojang Java 1.21.9](https://www.minecraft.net/en-us/article/minecraft-java-edition-1-21-9) introduces server management. [Java 26.2](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-2) describes protocol 3.0.0 and earlier management availability during startup. Numeric 1.21.9 and later 1.x releases and numeric 26.x or later releases are eligible for provisioning. Operators supply version labels. Readiness and authenticated compatible responses still determine actual capability. Unrecognized versions and incompatible implementations may have no player data. No schema compatibility promise beyond the tested 1.21.11 mock. Existing instances keep their provisioning.

Retain ADR-013 private ownership and trusted Java requirement. Uploading server code grants the JVM the daemon account’s filesystem permissions. Never install untrusted mods. Require Linux openat2 with BENEATH, NO_SYMLINKS, NO_MAGICLINKS and NO_XDEV inside pinned instance roots. Reject multi-link and special files. Hide protected files, hidden paths and secret-bearing text. Structured edits allow only selected gameplay settings, compare a revision and preserve daemon keys. Raw preview contains only the editable projection. Explicit EULA acceptance is independent. Text edits use atomic replacement. JAR staging checks a ZIP signature and readable directory and does not authenticate publishers. Restart hints are in memory and clear on launch.

A single daemon per host serializes archive work. A private sibling vault keyed by instance ID and directory identity retains snapshots outside the active tree. Discover direct world directories with level.dat. Take one world per archive using single-worker fastest zstd. Online copies can span game writes. Stop Java before taking a consistency-sensitive snapshot. Restore requires a matching instance name, an existing recognizable world and offline status. Reserve the workspace against start, edit and retirement through verification and exchange. Reject unsafe entries and cap regular payload at 16 GiB, 100,000 entries and 48 path components. Stage privately, sync files and exchange directories with renameat2. No cross-filesystem fallback. The old tree is removed after success. Failures before exchange leave the original in place. Allow disk headroom for both trees. Power loss during cleanup can leave private staging or metadata remnants. No automatic retention policy. Delete requires the complete archive filename.

Protected downloads use same-origin fetch, with a Blob up to 256 MiB and a streaming file picker for larger archives where supported. The API maintains the prior read, mutation and WebSocket rules. Transfers have 30-minute socket deadlines. The UI shows operation progress, not an estimated completion time.

## ADR-016 — Velocity, backend identity and dimension roots

Keep edition java, restrict software to vanilla, paper, fabric, neoforge and velocity. The proxy gets a private minimal velocity.toml with an exposure-specific bind and the forwarding.secret filename. The daemon uses a pure-Go TOML parser to validate both before launch, omits server-only arguments and treats Done plus port reachability as readiness. The command end is a shutdown alias registered by PaperMC’s [VelocityServer](https://github.com/PaperMC/Velocity/blob/dev/3.0.0/proxy/src/main/java/com/velocitypowered/proxy/VelocityServer.java). Stop ignores broadcast delays. No Mojang protocol, EULA or properties files are generated for proxies. The daemon does not configure backend destinations or distribute forwarding secrets. Keep forwarding credentials and proxy settings outside generic file access and archives. Follow [PaperMC’s forwarding guidance](https://docs.papermc.io/velocity/player-information-forwarding/) and verify routes and forwarding on the chosen proxy release before exposure.

Server online-mode defaults to true. A public offline-mode backend permits impersonation. The form warns both by the field and at save. There is no automatic firewall change or automatic authentication downgrade. Dimension discovery and extraction also recognize _nether/DIM-1 and _the_end/DIM1 directory markers. Other restore checks remain as in ADR-015.

## ADR-017 — Optional host-only measurements

SQLite v5 stores a per-instance SHA-256 verifier of a 256-bit random bearer. The only plaintext enrollment is an exclusive 0600 file under the private data directory. Refer to contracts/README.md. Keep adapters and Java processes trusted, as they may share the service UID. Never log HTTP authorization or move the file into the browser-visible tree. Dedicated tcp4 127.0.0.1 listener, no CORS, no browser authentication, no route on the main mux. Caddy denies the internal prefix independently. No listener by default. Receipt time is daemon-local, expiry is ten seconds and a child exit clears the sample. An absent adapter never blocks supervision. No gameplay plugin or persistent adapter history is bundled.

## ADR-018 — Private operations and deployment

Activity uses passive authenticated cursor reads, descending SQLite IDs and exact filter values. A missing instance maps to a panel-wide event. Appearance and wrap defaults stay in browser storage. The command palette searches pages and live instance destinations, with no power or destructive actions. Search failure leaves global navigation usable. HTTP and WebSocket origin and session boundaries remain unchanged.

The ARM64 target is Ubuntu 24.04. The supplied installer stages a static AArch64 ELF and unit in their destination directories before rename, preserves operator configuration and data, and requires explicit production prerequisites. See deploy/README.md for upstream references, host checks and recovery. A systemd restart interrupts supervision. Drain instances and take a compatible offline backup first. No host changes are part of code review.

On one Ubuntu 24.04 ARM64 installation with the 7.0.0-oracle kernel, openat2 returned ENOSYS under systemd with RestrictSUIDSGID=true. The unit omits that directive for compatibility with this observed configuration. This finding is specific to that environment. Keep the unprivileged account, NoNewPrivileges, ProtectSystem=strict, UMask=0077 and descriptor-based confinement. The Caddy template defaults X-Content-Type-Options only when the upstream omits it.

## ADR: v6 workspace with production-compatible daemon

- Build the approved v6 view into the existing same-origin Go delivery while
  keeping management routes for workflows outside the new navigation.
- Reuse the deployed schema-6 auth and instance compatibility rather than
  adopting the older base schema for an upgrade.
- Feature-specific presentation uses the approved local assets, controls and
  charts; data ingestion reuses shared contracts and the central stream.
- Keep the legacy backup API and add an explicit, typed v6 view. Archive IDs
  remain immutable when a display label changes. No additional listener.

## ADR: one v6 workspace for all browser entry paths

Replace the compatibility frontend fork with URL aliases into the approved
v6 shell. Reimplement server tools and sessions as native v6 routes using
the existing HTTP APIs. Short missing-value glyphs retain an accessible
explanation and do not change the data. Keep the previous release only in
Git history and the protected deployment rollback directory, never as a
second production frontend.

## ADR-019 — One instance manager for Java and Bedrock

This post-v6.0.0 candidate supersedes ADR-010 for implementation. Production activation remains pending host verification. Keep the edition on the existing schema-6 row, one process per instance and one permission boundary. Select a host-pinned BDS build through LocalProcessDriver. On ARM64 the proposed route passes a pinned executable descriptor to a pinned Box64 process. Never expose a Docker socket, arbitrary launch strings, paths or package downloads in the UI.

Each Bedrock instance owns its UDP pair, directory, console, restart history and world vault. A valid local discovery reply establishes readiness. Reserve Java Management Protocol, Paper telemetry and JVM fields for Java. The default is disabled. Switching global runtime versions requires a separate controlled upgrade for existing pinned instances. The service still runs trusted game processes under its own account. Directory checks and separate consoles do not provide tenant isolation.

## ADR-020 — Validate the Bedrock installation and preserve interrupted creations

Require root-controlled parent paths, interpreter and distribution contents in addition to executable pins. Recheck the tree at creation and launch. An invalid runtime leaves Java operational. The frontend shows a generic failure reason and the operator investigates locally. The operator must still verify provenance and maintain an immutable installation. File metadata is not a publisher signature.

Filesystem publication and the SQLite commit cannot form one atomic operation. Keep no-replace publication, report suspected leftovers offline and never silently adopt, move or delete them. Reconcile against a consistent backup of the matching database before considering recovery.

## Optional Bedrock pilot observation

The experimental private worker owns one Bedrock world and exports a small, read-only snapshot through a fixed Unix socket with peer UID checks. The existing Fleet presents it separately from locally managed actions and totals. The pilot has no update scheduler. Its offline policy tests require continuous exclusion, a verified checkpoint and an approved forward transition before reopening. See [the pilot guide](docs/v6/BEDROCK_PILOT.md).


## Java desired-state startup recovery

Host and daemon restarts recover only registered Java instances with durable running intent through the existing manager. Persist intent before owner-approved power changes, preserve it during daemon shutdown, and use a single staggered validated recovery pass after the server binds. Keep existing process-crash retry and private Bedrock lifecycle separate. See [Java recovery](docs/JAVA_RECOVERY.md).

## v7 Activity — bounded, read-only host task monitor

Retain the Activity navigation entry and icon. The global Activity route now presents a read-only task monitor with Minecraft, system services and observable processes. Move the loaded event history into Notifications while preserving individual instance Events routes, persisted audit records and local inbox read/hidden state.

The daemon samples once for all clients, using bounded procfs observation and fixed, cached systemd metadata. Use PID plus process start ticks as process identity; distinguish observed process RSS, JVM limits, cgroup/container memory and independent Bedrock observations. Unknown, stale and incomplete coverage are explicit. Keep resource history bounded in memory and avoid duplicating managed group rows in process totals. Do not read command lines or introduce process-control endpoints, privileges, schema changes or additional listeners for Activity. Task reads use the existing owner session, exact-origin checks and an independent bounded read rate; passive reads do not extend the session.

The UI consumes the checked REST contracts and displays recent observations without fabricating missing points. The legacy history hash opens Notifications over Overview, while individual instance event routes remain intact. Inbox clearing never mutates persisted audit data.

## v7 desktop overlay refinement

Use the existing Radix menu primitive for selection controls throughout the
workspace, including inside native modal top layers. Portals inside dialogs
retain modal focus and inertness; form controls preserve submitted values,
disabled states, and backend validation. Use theme-aware native scrolling
rather than a single simulated floating scrollbar that can drift across
regions. Desktop notification drawers have a floating inset, while narrow
screens retain edge-to-edge layout. The graph color editor uses local hex and
RGB controls instead of a system color window. No API, permission, database,
game-server behavior, or dependencies change.

## v7 optional Google Drive archive copies

Preserve the local vault as authoritative and default. Accept a separately
consented, least-privilege Drive grant only for the existing linked Google owner,
bound to the initiating authenticated session and one-use OAuth state. Keep the
encrypted refresh credential server-side under a separately provisioned key.
The private app-created folder and generated remote file IDs are pinned; the
worker verifies the exact archive's byte count, SHA-256, ownership and parent.
One bounded worker transfers only explicitly requested verified archives. It
never restarts games, deletes cloud files, widens sharing, or automatically
replays an interrupted transfer. Local archives survive failure; cloud restore
and the external Bedrock pilot's snapshot interface are out of scope. Use
additive optional tables without a schema version change; see the activation
and rollback guide in `deploy/GOOGLE_DRIVE.md`.

## ADR-021 — V8 presentation truth, scoped resources and current design system

**Status:** Accepted by the owner 2026-12-24; implementation sliced.

- The registered instance inventory is the source for managed fleet aggregates. An observed independent Bedrock pilot is labeled separately, excluded from managed totals and Java chat. A duplicate managed ID must not create another pilot card. No Bedrock runtime, networking or gateway changes.
- Raw per-process/container CPU uses one-core units; annotate retained raw observations and normalize UI card values to host capacity only with a valid core count. Activity already reports host-normalized CPU; its independently sampled container row is not an exact same-window residual. One host usage/idle bar remains. Reconciliation requires complete aligned backend data. Null, stale, missing core count and incompatible times are never zero.
- Host memory is MemTotal minus MemAvailable. Managed process RSS, independent container usage and heap configuration are distinct. Show separate reporting scopes and no false exact residual. Proxy player counts are advertised, not additive to game occupancy. Mean TPS is over fresh reporting Paper servers; MSPT uses one decimal.
- Preserve the approved v6/v7 shell, avatar, top navigation, optional sidebar and mobile dock; V8.2 targets a 1600px desktop cap with existing density options. CSS tokens, Inter/Manrope/JetBrains Mono, local SVG icons/custom SVG charts supersede the original mandatory Geist/Lucide/Recharts/Tailwind documentation. No parallel libraries. Full-scale chart remains default; optional labelled zoom is a later V8.4 task.
- Preserve semantic disk bands and distinguish capacity coloring from sustained system alert thresholds. Do not color unknown state as healthy. Keep all live destructive actions confirmed; provide keyboard/pointer hold for kill and exact-name alternative, supported countdown for Java game servers only. No new permissions, listeners or production changes.

## V8.2 — Desktop density and workspace balance

Preserve the chosen navigation and existing global density setting. Use a shared 1600px maximum content/header width with responsive gutters and five full Overview cards only where the container supports them; retain controls and values at narrower sizes. Make the existing density preference discoverable in the desktop Overview; no new setting or new view route. Expand the command search affordance without changing palette interactions. Fleet inspector resource mini charts use bounded observed history and report current, peak, sample delta and scale with explicit gaps and a latest point only when measured. Activity short lists and inspector panels size naturally; long lists retain existing virtualization. The chat conversation uses remaining desktop height, with its centered composer and independently scrollable roster/history. Keep the mobile task table, dock and chat safe-area improvements for V8.3; preserve existing narrow-screen behavior in V8.2. No daemon or data contract changes.

## V8.3 — Mobile layout

Render Activity's existing sorted/grouped task lines as labelled cards through the
same inspector selection and expansion controls at the existing 768px drawer
breakpoint. Long lists use measured row virtualization and stable task IDs;
short lists keep natural document flow. RAM scope, host CPU, unknown metrics
and actual read/write rates retain explicit labels. Desktop sorting/table and
V8.2 chart/card layouts remain intact. Reserve floating-dock clearance and
safe-area insets, and on focused mobile Chat input detect a reduction of the
visual viewport to reveal the composer without the dock obscuring the send
button. Reflow for content-resizing keyboards and account for overlay
keyboards; no draft or send semantics change. Touch-induced focus does not
show a hover tooltip, but keyboard focus and mouse hover remain supported.
No API, daemon or runtime changes.

## V8.4 — Honest chart scales, grouped conversations and stable navigation

Keep chart axes zero-based. A measured capacity (host CPU and disk percentages,
TPS target, reported RAM reference, or managed player slots) sets the full-scale
default; uncapped signals use a labeled observed scale. The explicit Zoom control
can reduce the maximum to the observed envelope, never clip a reported reading
or extremum, and Reset restores the complete scale. The bounded 1,800-timestamp
window preserves each sample and null gap, including isolated readings; show
reported CPU minima/maxima and RAM maxima for historical buckets, without
fabricating unreported extrema or a weighted time average. The table opens in a
native labeled dialog with keyboard scrolling and focus restoration. The task
inspector marks missing intervals in the current process lifetime instead of
silently discarding earlier readings. No new telemetry fields or collection.

Chat groups chronological messages by the operator's local date. Roster totals
use unique player IDs across the selected configured Java chat targets; a
15-second maximum observation age, query errors and offline targets exclude a
roster from the current total. Missing coverage is labeled as observed, not an
exact network total. The notification inbox and event history group their
existing separately filtered rows by local date without changing IDs, read
state, clear/undo behavior, delivery actions or persisted audit data. Route
commits are synchronous and retain only a short incoming animation with reduced
motion respected, avoiding screenshot crossfades and stale content ghosting.
V8 remains review-only; the running V7 release and independent Bedrock pilot
are outside this slice.

## ADR-022 — V9.1 design foundation and continuity

**Status:** Accepted by the owner 2026-12-26 for isolated development and
review. Production remains V8.5 until the consolidated release.

Extend the existing shared CSS tokens and non-sensitive browser preferences
with validated per-mode contrast-adjusted accent colors and the existing
graph-color store. Health/status/disk interpretation and instance identity
are not user-editable; host RAM defaults to the shared green memory role.
Align CPU and RSS composition tracks via shared row geometry, preserving
the different measurement bases. First loads use passive route-shaped
skeletons; retain stale acquired readings and explicit local errors on
subsequent updates. Navigation retains bounded in-memory route positions
and Fleet view selection until sign-out; unseen routes begin at the top.
No daemon, schema, contracts, authentication, Bedrock or runtime change.

The proposed V9.3 optional LuckPerms integration is documented in
[the V9 roadmap](docs/V9_DESIGN_AND_PLAYER_ROADMAP.md). It is a proposal,
not an exception enabling changes to the existing telemetry adapter.

## ADR-023 — V9.2 read-only unified Java player directory

**Status:** Accepted by the owner 2026-12-26 for isolated development and
review. This slice adds no mutation, database schema, protocol, daemon, or
runtime change.

The fleet directory is built from the existing authenticated native Java
management roster and optional Paper runtime detail contracts. Exclude
Velocity advertised counts and Bedrock from Java identity totals. Tie
every position to the exact UUID, one unambiguous fresh backend observation,
and a fresh matching Paper adapter sample; never join accounts by display
name. Report overlapping backend presence, nickname ambiguity, partial
coverage, unavailable/stale data, and confirmed stopped backends explicitly.
Only fresh connected rosters count current players. A stopped backend is
accounted for in coverage without claiming its native roster is reporting;
prior access records are labeled as last reported.

Use the same owner-scoped React Query keys for instance players, Chat and the
directory. Cache keys include observed process identity/status so a restarted
  backend does not hydrate with the old process roster. A shared FIFO gate bounds simultaneous reads to four, aborts
queued work when an observer disappears, polls at most once every five
seconds per target when visible, and clears on session expiry. The selected
Paper detail query shares the existing instance runtime-detail key. No
persistent player roster cache or browser storage of names, coordinates or
UUIDs. Directory view selections live only within the authenticated session.

The new `#players` route and responsive directory use the existing navigation,
card geometry, controls and context overlay. Search by player name/UUID/server;
table/card virtualization uses stable UUIDs. Info, local clipboard and links
to the existing instance player page are the complete action surface.
Backend allowlist/operator/ban entries are labeled as records, not verified
network admission or LuckPerms groups. Velocity access and LuckPerms
mutation remain proposed V9.3 integrations; under no circumstances does a
roster entry authorize a password bypass, UUID rewrite, or access grant.

## ADR-024 — V9.3 scoped optional player administration

**Status:** Accepted by the owner 2026-12-26 for isolated development; no live
activation or production rank/admission changes authorized in this slice.

Extend the native-protocol-first boundary only with two independently disabled
access capabilities. Velocity nickname admission is managed through its
explicitly configured authoritative TonimNameWhitelist file, not through
backend allowlists or identity/auth changes. Exact fixed path, safe existing
regular files, protected owner nicknames, bounded validation, case-insensitive
uniqueness, revision check, serialized atomic replacement/re-read, and audit
intent/outcome are required. A list write does not prove live authentication or
plugin state; external editors must not race the panel.

Towny role membership uses a separate optional Paper LuckPerms bridge over
bounded authenticated IPv4 loopback, with exact configured instance and
existing UUID/name verified by LuckPerms. Protect owner/operator and other
unreviewed privilege-bearing memberships; explicitly map only Visitor, Friend
and BestFriend. Inspect direct and inherited nodes, contexts and expiry, but
never send arbitrary permission nodes or console commands. Review changes,
check revisions at both API and provider, verify authoritative results, audit
intent/outcome and do not retry uncertain dispatches. Do not rewrite identity
or open a public management listener. The original telemetry adapter remains
strictly read-only. See [optional access runbook](deploy/PLAYER_ACCESS.md).

The server's existing authenticated owner/same-origin boundary handles all new
routes. Frontend keeps access queries memory-only and on demand; protected,
conflicting or unavailable states block mutation; the roster remains truthful.

## ADR-025 — V9.4 conversation and host task workspace

**Status:** Owner approved isolated development 2026-12-26. No production
configuration, API contracts, daemon, plugin or game instance changes.

Chat presents one conversation per configured target and a combined Universal
view. Universal is not a private message destination; the composer names the
actual broadcast/target scope and the thread shows only observed retained data.
A target thread includes its own source messages and the broadcasts reported as
targeting it; no message delivery or read acknowledgement is inferred. Preserve
safe MiniMessage rendering, all delivery states, per-server Info, explicit
retry eligibility and confirmed Clear History. Group consecutive sender bubbles
without changing message IDs or receipt semantics. Keep a bounded session-only
draft per destination, clear on sign-out, and never persist message contents or
player identities in browser storage. One session-memory mutation token survives
route remounts for send/resend/clear; only the matching result can settle it.
Bound requests and never retry uncertain dispatch automatically. Do not auto-scroll an operator reading
history; provide a new-message jump. Only a fresh exact roster UUID can open
Players; route by in-memory identity rather than names or private URL params.
The Players inspector uses its own observations and reports a missing identity
rather than fabricating a row. Mobile drawer restores the intended context.

Activity stays an observation surface for host processes, services and managed
Minecraft instances, never a generalized process manager. Resource-specific
modes use only collected CPU host-capacity, memory and disk counters; no guessed
per-process network/energy data. Keep CPU denominator, memory basis, history,
missing/different PID lifetime labels, read-only service scope, coverage, pause,
measured virtualization and accessible sorting/search. Preserve session-only
scope and display preferences on return; never reuse a PID as a task lifetime.
At narrower widths use the existing responsive card and inspector drawer
patterns. Audit/event history remains Notifications and each instance's Events.
The two surfaces share stable route geometry and passive first-load skeletons.

## ADR-026 — Preserve LuckPerms' reviewed default membership (V9.5)

**Status:** Candidate; optional access remains disabled until authorized.

The exact disposable Paper 26.4.1/LuckPerms 5.5.95 runtime showed that a
loaded user may have both a persisted `default` membership and an explicit
Friend/BestFriend membership. Treating these as competing roles prevents
legitimate transitions. The owner-reviewed configuration must map the default
group to the lowest role or a separate baseline, never a higher role. Preserve
the materialized default in the unrelated-node digest and do not remove it.
An explicitly authorized demotion to default-as-Visitor may add exactly the
missing positive permanent global default node, verified in the postcondition.
No other baseline mutation is permitted. Reject irregular default membership,
ambiguous explicit roles, protected identities and unsafe inheritance. The
existing identity, revision, confirmation, audit and uncertainty rules remain.
The standalone bridge is versioned 9.5.0. Do not enable it against live player
data until actual production group/UUID review and separate activation.

## V10.1 candidate: observed state, not inferred completion

Keep browser-session incidents, persistent daemon measurements and immutable audit separate. Exact new power/console correlations use an additive SQLite side table; never reconstruct pre-upgrade relationships from similar strings or timestamps. Use existing time-bucket and marker endpoints on demand, not a parallel telemetry service. The selected window owns its time axis, coverage and units. See [candidate review](docs/V10.1-REVIEW.md).

## V10.2 candidate: local artifacts and remote metadata are different evidence

Preserve jailed plugin file state, bounded exact descriptor/digest observations, and startup generations independently. No filename-based enabled=healthy inference and no guessed provider identity. A default-disabled read-only advisor binds reviewed artifact digests, exact configured target/platform, project/release IDs and release channel; pinned custom ports never query providers. Separate the existing stopped launcher action from plugin upload. See [review](docs/V10.2-REVIEW.md) and [provider policy](docs/PLUGIN-PROVIDER-MAPPING.md).

## V10.3 candidate: scoped recovery evidence, not inferred restorability

Preserve registered world vault and Drive flows. Separate registered world snapshots, explicit operator-attested cold/rollback metadata, historical offsite transfer evidence and bounded managed disk observations. Operator manifest is stat-only and manual-review-only; mounts are refused. Maintenance shares the filesystem worker and strict registration predicate. UTC preview is never a deletion plan. [Review and gates](docs/V10.3-REVIEW.md).


## V10.4 candidate: exact document revision and independent identity evidence

Preserve existing authority and path jail; enforce an expected exact revision or atomic create-if-absent on the existing text PUT. Keep draft until verified readback, never retry automatically, and disclose the last-mile noncooperating SSHFS race. Separate observed UUID/server/freshness from allowlist/operator evidence; nickname collisions may permit exact read-only data but cannot unlock access writes. [Review](docs/V10.4-REVIEW.md) and [file contract](docs/FILE-STUDIO-CONTROL.md).


## V10.5: explicit release gate, not an implied deployed version

Consolidate the stacked features without widening operator authority. Reset owner-session query evidence, bound rendering and stale artifact controls, reject unsupported direct instance routes; keep optional configuration under an operator-only path policy. One immutable embedded V10.5.0 stable artifact, matching V9.5 protected rollback, and native ARM64 gate before promotion; V10.5.0-rc.1 evidence remains historical. See [release runbook](docs/V10.5-RELEASE.md).

## V11 Network Atlas: operational design and local annotations

The single-owner embedded dashboard retains V10.5 API contracts, schema 6 and existing operation boundaries. The approved Atlas topology is a browser-local operator annotation over validated instance IDs, not inferred or discovered routing. An unconfigured or incomplete inventory cannot imply a connected topology or healthy incident coverage; Bedrock is independent. Keep workspace preferences local, retain immutable audit, exact identities and fail-closed operation confirmation. The optional external providers and Drive authorization remain separate and unchanged. Stable source is promoted from the verified RC; the [release gate](docs/V11.0-RELEASE.md) still separates artifact verification, deployment and publication.


## Nightfall workspace — proposed V11.1 visual direction

**Status:** Owner-approved design and isolated implementation; release verification
and promotion remain separate. The server-first desktop navigation replaces the
Atlas landing map and floating top navigation. Network, Host and each exact
discovered runtime have persistent navigation; instance work is contextual.
Use shallow original local decorative panoramas only on Network and eligible
instance Summary, never over telemetry. A single state indicator describes
observed runtime state and coverage; no decorative repeated live labels or
fabricated measurements. Keep Atlas route annotations as explicit local,
secondary presentation only.

Preserve the V11.0 operation/API/auth boundaries: schema 6, same-origin owner
sessions, no new runtime or credentials, shared cache/stream, path jail, exact
identity, access and system operation confirmations, immutable audit, independent
Bedrock, Drive scope, no automatic retries for uncertain mutation. Old route
hashes continue to reach existing capabilities. The candidate does not authorize
daemon configuration, new integrations, plugin changes or data migration.
The proposed version must be selected by the release owner after successful CI,
exact artifact ARM64 and rollback checks. See the
[Nightfall workspace specification](docs/NIGHTFALL_WORKSPACE.md).
