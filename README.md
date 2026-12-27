# TonimPanel

**A self-hosted control panel for a Minecraft fleet and its Linux host.**

TonimPanel gives one operator a place to watch host and game-server health, supervise instances, work in their consoles, and manage worlds and backups. It targets Ubuntu 24.04 on ARM64, including ARM VPS deployments. The dashboard ships inside the Go daemon: you do not need a separate frontend service or Node.js in production. Shared desktop overlays and dropdowns use the same accessible control system across the workspace.

> **V11.0.0-rc.1 · Network Atlas — private release candidate**
> Candidate source only. V10.5.0 is the deployment baseline; CI, native ARM64 smoke, merge, runtime rollout and publication are separate approval gates. [Network Atlas](#network-atlas-v1100-rc1) · [Verification](docs/V11.0-VERIFICATION.md) · [Upgrade and rollback](docs/V11.0-RELEASE.md) · [Changelog](CHANGELOG.md)

## What you can do

| Workspace | What it shows or lets you do |
| --- | --- |
| **Overview & Metrics** | Distinguish current incident evidence from historical audit, track recovery, and inspect measured CPU, memory, disk and network windows. One CPU capacity bar shows colored host usage and gray idle capacity from the same sample. Host-normalized instance percentages, scope-aware memory, full-scale or explicitly zoomed charts, reported extrema, sample tables and gaps make the readings interpretable. |
| **Fleet & Console** | Supervise supported Minecraft Java instances (Vanilla, Paper, Fabric, NeoForge), Velocity proxies and optionally Bedrock Dedicated Server instances. Inspect crashes, use player-aware power controls and hold-to-confirm force kill (or exact-name confirmation), and search a virtualized console that retains up to 10,000 lines. Comfortable/compact layouts preserve quick console and inspector actions. |
| **Players** | One network directory with observed Minecraft identities, server, avatar and reporting coverage. Inspect fresh matching UUID and server evidence independently from backend access records, including available ping, world and session details. Ambiguity locks access changes. Optional, separately verified Velocity whitelist and Towny LuckPerms role management. |
| **File Studio** | Browse permitted paths, work across editor tabs, inspect syntax-aware text and diffs, and save only against the exact observed revision. Conflicts retain the draft. |
| **Plugin Manager** | Distinguish installed artifacts, observed runtime evidence, and explicitly reviewed provider metadata; compare versions/digests. Custom pins stay pinned. |
| **Recovery Centre** | Organize registered world snapshots, recorded Drive copies and optional operator-attested archive evidence; review bounded disk categories and a dry-run retention preview. Existing offline restore controls remain scoped. |
| **Google Drive backups · optional** | Keep verified local world snapshots and, after granting the linked owner’s separate Drive permission, explicitly copy an archive into a private dedicated folder. Upload jobs track bytes and verification; failures preserve the local snapshot. |
| **Activity · Task View** | Switch between Overview, CPU, Memory and Disk I/O; inspect live Minecraft instances, system services and observable processes in sortable, virtualized task lists with short per-task history. Pause sampling, expand groups and inspect related events. The monitor is read-only; unavailable counters and incomplete visibility are explicit. On mobile, the same task rows become searchable, sortable cards. |
| **Notifications & Account** | Review and filter recorded events grouped by local date, mark notifications read or clear the inbox without deleting audit records. Manage signed-in sessions, use a TonimPanel password and authenticator code, or optionally link the one approved Google owner account. |
| **Dashboard Chat · optional** | With a compatible PlexonChats Paper plugin, read eligible public conversations grouped by sender and local date, with Universal and server-specific threads, session-only drafts, a compact composer, explicit delivery outcomes and direct player inspection. Send chat or announcements to participating servers. A destination-scoped roster deduplicates player IDs and labels partial or stale coverage. Private and restricted channels are excluded. |

Paper's optional telemetry adapter adds details such as TPS, MSPT, loaded chunks and world observations where supported. Velocity routes players rather than hosting worlds; its loopback probe measures VPS-to-proxy latency, not player ping. The dashboard also supports [Bedrock instances](docs/v6/BEDROCK_INSTANCES.md) in the same Fleet. Enable a verified host profile before creating one. The independent private Bedrock pilot remains read-only with separate container accounting, no Java chat, and no claims of Paper-style TPS/MSPT or reliable player counts. Real managed Bedrock compatibility requires staging on the target host.

## Network Atlas V11.0.0-rc.1

A desktop-first operational workspace with restrained matte content, floating navigation chrome, aligned resource evidence and responsive inspector flows. Every server-management action retains the existing authentication and safety boundaries.

| Phase | Focus |
| --- | --- |
| [Atlas 1](docs/NETWORK-ATLAS-1.md) | Host pulse, evidence-aware incidents, map and compact list, exact selected-instance inspector. The map shows only manually configured browser-local annotations; it does not discover or verify routing. Independent Bedrock stays separate. |
| [Atlas 2](docs/NETWORK-ATLAS-2.md) | Comparable Fleet workspace and coherent instance navigation across Console, Files, Plugins and Recovery. |
| [Atlas 3](docs/NETWORK-ATLAS-3.md) | Chart-first live/archive Metrics and read-only Activity resource workbench with scope-aware accounting and PID-lifetime protection. |
| [Atlas 4](docs/NETWORK-ATLAS-4.md) | Exact Players directory and accessible Chat conversations with local drafts, precise delivery outcomes and guarded context actions. |
| [Atlas 5](docs/NETWORK-ATLAS-5.md) | Grouped device preferences, bounded contextual overlays, audit-aware notifications, owner sessions and responsive native/Google sign-in. |
| Atlas 6 | Integrated verification, V10.6 audit cleanup, coordinated embedded candidate and rollback gates. |

The underlying daemon/API, authentication scopes, optional providers, Bedrock behavior and SQLite schema 6 remain compatible with V10.5.0; see the [release gate](docs/V11.0-RELEASE.md) for the exact upgrade and recovery procedure. No new dependency or service.

## What's new in V10.5

| Slice | Focus |
| --- | --- |
| **V10.1 · Operational Studio** | Evidence-aware incident lifecycle, exact operation stage correlation, historical measured windows, consistent workspace headers. |
| **V10.2 · Plugin Manager** | Local artifact provenance and explicit runtime evidence; disabled-by-default, read-only, exact compatible provider advisor. |
| **V10.3 · Recovery & Maintenance** | Registered vault, optional external archive metadata, Drive job evidence, bounded read-only disk inventory and retention preview. |
| **V10.4 · File Studio & Identity** | Jailed text workspace, bounded syntax/diff, session-only drafts, revision-bound saves and independent exact player evidence. |
| **V10.5 · Consolidation** | Integrated security, accessibility, performance and regression review, one embedded versioned artifact and explicit rollout/rollback gates. |

No new production service or privilege is required. The database remains schema version 6 with an additive audit-correlation table. The existing game/server versions and independent Bedrock runtime are unchanged. Optional providers and external catalogue are off unless independently reviewed and configured. File Studio's new revision-required text PUT is intentionally incompatible with a stale V9.5 web client; deploy the embedded SPA and daemon together, and reload before editing. Existing browser GET shapes remain compatible. The unchanged optional LuckPerms bridge retains its separate 9.5.0 version.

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

The existing CI workflow is configured to execute the exact cross-built binary on a native Ubuntu ARM64 runner against a disposable database, with no production credentials. The ARM64 executable is written to `apps/daemon/mcpanel-linux-arm64`. For a native local binary, omit `GOOS=linux GOARCH=arm64` on your Linux build host and choose a separate output name. See the [verification guide](docs/v6/V6_VERIFICATION.md) for the disposable browser and daemon harness.

## Install on a VPS

1. Follow the [Ubuntu ARM64 operator runbook](deploy/README.md). Verify the artifact digest, prepare Java and the private service configuration, and keep the backend listeners on loopback.
2. On V10.5 → V11 upgrades, follow the [candidate upgrade/rollback runbook](docs/V11.0-RELEASE.md). The older [V9.5 → V10.5 runbook](docs/V10.5-RELEASE.md) remains historical. Keep the independent Bedrock worker untouched. Check empty managed Java servers, active jobs, compatible SQLite state and an independently verified rollback copy. Preserve actual systemd configuration; the generic installer replaces the unit template and restarts the service, so do not invoke it blindly on an established customized VPS.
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
- [File Studio revision contract](docs/FILE-STUDIO-CONTROL.md): retain drafts on conflict; no guaranteed transaction against noncooperating SSHFS editors.
- [Optional provider mapping](docs/PLUGIN-PROVIDER-MAPPING.md): explicit read-only metadata opt-in, exact reviewed identity and pinned custom builds.
- [Optional external recovery catalogue](docs/RECOVERY-CATALOG-MANIFEST.md): operator-attested, read-only registered archive metadata, no automatic discovery or import.
- [V11 Network Atlas release candidate](docs/V11.0-RELEASE.md), [V10.5 release record](docs/V10.5-RELEASE.md), and [changelog](CHANGELOG.md)
- [Engineering decisions](DECISIONS.md) and [repository guardrails](AGENTS.md)
