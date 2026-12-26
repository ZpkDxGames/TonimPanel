# TonimPanel v9.5

**A self-hosted control panel for a Minecraft fleet and its Linux host.**

TonimPanel gives one operator a place to watch host and game-server health, supervise instances, work in their consoles, and manage worlds and backups. It targets Ubuntu 24.04 on ARM64, including ARM VPS deployments. The dashboard ships inside the Go daemon: you do not need a separate frontend service or Node.js in production. Shared desktop overlays and dropdowns use the same accessible control system across the workspace.

> **V9.5 release candidate:** consolidates V9.1–V9.4 into a single adaptive operations workspace, retaining V8.5’s recovery, telemetry, backups and overlays. A green CI build is not a live production deployment; see the [release checklist](docs/V9_5_RELEASE.md) and [verification report](docs/V9_5_VERIFICATION.md).

## What you can do

| Workspace | What it shows or lets you do |
| --- | --- |
| **Overview & Metrics** | See fleet health, CPU and memory pressure, disk and network activity, and historical trends. One CPU capacity bar shows colored host usage and gray idle capacity from the same sample. Host-normalized instance percentages, scope-aware memory, full-scale or explicitly zoomed charts, reported extrema, sample tables and gaps make the readings interpretable. |
| **Fleet & Console** | Supervise supported Minecraft Java instances (Vanilla, Paper, Fabric, NeoForge), Velocity proxies and optionally Bedrock Dedicated Server instances. Inspect crashes, use player-aware power controls and hold-to-confirm force kill (or exact-name confirmation), and search a virtualized console that retains up to 10,000 lines. Comfortable/compact layouts preserve quick console and inspector actions. |
| **Players** | One network directory with observed Minecraft identities, server, avatar and reporting coverage. Inspect players by exact UUID, including available ping, world and session details. Optional, separately verified Velocity whitelist and Towny LuckPerms role management. |
| **Files & Worlds** | Work with instance settings, files and JARs; manage world snapshots and perform offline restores. Native player management remains available on compatible Java instances. |
| **Google Drive backups · optional** | Keep verified local world snapshots and, after granting the linked owner’s separate Drive permission, explicitly copy an archive into a private dedicated folder. Upload jobs track bytes and verification; failures preserve the local snapshot. |
| **Activity · Task View** | Switch between Overview, CPU, Memory and Disk I/O; inspect live Minecraft instances, system services and observable processes in sortable, virtualized task lists with short per-task history. Pause sampling, expand groups and inspect related events. The monitor is read-only; unavailable counters and incomplete visibility are explicit. On mobile, the same task rows become searchable, sortable cards. |
| **Notifications & Account** | Review and filter recorded events grouped by local date, mark notifications read or clear the inbox without deleting audit records. Manage signed-in sessions, use a TonimPanel password and authenticator code, or optionally link the one approved Google owner account. |
| **Dashboard Chat · optional** | With a compatible PlexonChats Paper plugin, read eligible public conversations grouped by sender and local date, with Universal and server-specific threads, session-only drafts, a compact composer, explicit delivery outcomes and direct player inspection. Send chat or announcements to participating servers. A destination-scoped roster deduplicates player IDs and labels partial or stale coverage. Private and restricted channels are excluded. |

Paper's optional telemetry adapter adds details such as TPS, MSPT, loaded chunks and world observations where supported. Velocity routes players rather than hosting worlds; its loopback probe measures VPS-to-proxy latency, not player ping. The dashboard also supports [Bedrock instances](docs/v6/BEDROCK_INSTANCES.md) in the same Fleet. Enable a verified host profile before creating one. The independent private Bedrock pilot remains read-only with separate container accounting, no Java chat, and no claims of Paper-style TPS/MSPT or reliable player counts. Real managed Bedrock compatibility requires staging on the target host.

## What's new in V9.5

| Slice | Focus |
| --- | --- |
| **V9.1 · Continuity and appearance** | Shared editable color roles, accessible dark/light accents, consistent green memory, aligned CPU and RAM tracks, geometry-matched skeletons and session-scoped navigation continuity. |
| **V9.2 · Players** | Network-wide directory, accurate reporting coverage, exact UUID inspection and accessible contextual actions. |
| **V9.3 · Access** | Opt-in authoritative nickname whitelist and a separate LuckPerms bridge for reviewed Visitor/Friend/BestFriend membership changes. Explicit confirmation, protected identities, revision checks and audited outcomes; no arbitrary permission editor. |
| **V9.4 · Workspaces** | Conversation-first Chat, with server threads, delivery detail and in-memory drafts; Activity Monitor-inspired resource modes, stable task selection and pauseable sampling. |
| **V9.5 · Release** | One versioned build, consolidated verification and a controlled, reversible ARM64 deployment gate. |

The default installation requires no new service, database schema, privilege, public port or Bedrock runtime change. Optional access providers are **disabled by default** and need independent target-runtime verification and owner-approved configuration before activation. See the [access activation guide](deploy/PLAYER_ACCESS.md).

## How it works

```text
Browser  ── HTTPS / WSS ──► Caddy ── loopback ──► mcpanel
                                                 ├─ embedded React UI + JSON API / WebSocket
                                                 ├─ SQLite state, audit records and telemetry
                                                 ├─ local Java and optional Bedrock processes, instance files
                                                 └─ optional loopback adapters / chat / access bridge
```

- **Frontend:** React and TypeScript, built with Vite. TanStack Query handles API state; TanStack Virtual windows the console and the process table. The workspace uses one shell for current and compatible older dashboard bookmarks. Fonts and icons ship locally.
- **Daemon:** Go serves the embedded build, polls and streams telemetry, supervises child processes, and runs operator actions. SQLite persists panel state and host telemetry history. Go and TypeScript share checked [JSON contract fixtures](contracts/README.md). Activity uses a shared bounded three-second Linux task sampler, host-capacity CPU accounting, and short in-memory per-task history; PID reuse does not merge process histories.
- **Access and boundaries:** Local sign-in uses Argon2id password verification and TOTP. Caddy provides TLS and proxies browser traffic to the loopback listener. Managed instance file operations use Linux `openat2` confinement. Run the daemon without root privileges; this is a single-owner control plane, not a multi-tenant sandbox. Only install trusted plugins and server JARs.

## Build and verify

Use Linux with the CI toolchain: **Go 1.27.5**, **Node.js 24.24.0**, **pnpm 11.25.0**, and a C compiler for Go race tests. Build the UI first so the daemon embeds the production assets.

```bash
cd apps/web
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build

cd ../daemon
go test -race -count=1 ./...
go vet ./...
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" \
  -o mcpanel-linux-arm64 ./cmd/mcpanel

cd ../..
bash -n deploy/install-or-update.sh
```

CI also executes the exact cross-built binary on a native Ubuntu ARM64 runner against a disposable database, with no production credentials. The ARM64 executable is written to `apps/daemon/mcpanel-linux-arm64`. For a native local binary, omit `GOOS=linux GOARCH=arm64` on your Linux build host and choose a separate output name. See the [verification guide](docs/v6/V6_VERIFICATION.md) for the disposable browser and daemon harness.

## Install on a VPS

1. Follow the [Ubuntu ARM64 operator runbook](deploy/README.md). Verify the artifact digest, prepare Java and the private service configuration, and keep the backend listeners on loopback.
2. On upgrades, schedule maintenance first. Gracefully stop the fleet and keep private backups of the current binary, compatible SQLite state, configuration and instance data. The installer restarts the panel daemon.
3. Run the installer from a trusted release checkout, using the absolute path to the verified artifact:

   ```bash
   sudo bash deploy/install-or-update.sh /absolute/path/to/mcpanel-linux-arm64
   ```

4. Before admitting external traffic, enroll the owner on first install, configure and validate the supplied Caddy template, then verify health, login, telemetry and logout. Do not expose the internal listeners or offline-mode Java backends.

## Operator guides

- [Java startup recovery](docs/JAVA_RECOVERY.md): restores only instances with durable running intent after a daemon or host restart.
- [Deployment checklist](docs/v6/V6_DEPLOYMENT_REPORT.md) and [rollback procedure](docs/v6/V6_ROLLBACK.md)
- [Optional Paper adapter and telemetry rollout](docs/v6/TELEMETRY_ROLLOUT.md)
- [Optional Google sign-in](docs/v6/GOOGLE_SIGN_IN_ROLLOUT.md): linking starts from an authenticated owner session; Google credentials are entered only on Google's site.
- [Optional Google Drive backup destination](deploy/GOOGLE_DRIVE.md): separately authorize the linked owner and keep local backups intact.
- [Optional Dashboard Chat bridge](docs/ops/dashboard-chat.md): install the paired PlexonChats plugin separately. The dashboard keeps up to 100 recent items in memory, not a chat archive. A dispatch acknowledgement is not a read receipt.
- [Optional player access integrations](deploy/PLAYER_ACCESS.md): separate Velocity nickname admission and scoped LuckPerms rank management, disabled until explicitly configured and verified.
- [Engineering decisions](DECISIONS.md) and [repository guardrails](AGENTS.md)
