# TonimPanel v8.5 — consolidated candidate and controlled rollout

V8.5 is the **single release candidate** combining the four reviewed V8 increments. Its authenticated GET /api/shell/health reports 8.5.0; Minecraft game/runtime versions are independent and unchanged. The current V7 deployment is not affected by preparing this candidate.

## Review and acceptance

| Slice | Included behavior |
| --- | --- |
| 8.1 | Host-normalized CPU and separate memory sources, managed/pilot scope, reporting-aware TPS/MSPT, stale action safeguards and confirmation friction |
| 8.2 | Shared 1600px workspace, densities, five-card desktop, resource trends |
| 8.3 | Mobile Activity cards, safe-area navigation, keyboard-aware chat composer |
| 8.4 | Full-scale/zoomed charts and sample tables, observed extrema/gaps, Chat date/roster truth, date-grouped inbox, instant route commits |
| 8.5 | Consolidated release identity, docs, exact artifact and deployment verification |

All prior review branches are stacked; do not independently cherry-pick or merge each one. Compare the single candidate with main and ensure main has not advanced unexpectedly. Require green CI for the exact candidate and build one embedded Linux ARM64 binary from the locked sources/toolchains. Verify its SHA-256 and native execution in an isolated temporary directory with an empty DB, loopback-only listener and no production configuration, credentials or game instances. Verify public shell, protected endpoints, clean shutdown and SQLite integrity. Native smoke does not establish real Google Drive upload, physical phone behavior or populated gameplay capacity.

## Production change gate

1. Obtain explicit owner approval of the merge and maintenance window. Check current Java occupancy immediately before restart; if nonempty, warn and wait or seek approval to interrupt. Confirm no active archives or cloud transfers. The independent Bedrock worker must not be restarted.
2. Confirm service, existing binary, configuration, service environment/credentials metadata and database schema; retain root-only matching rollback copies, validated SQLite integrity and FK checks, and durable intended-running Java state. Keep secrets and private data out of source/release artifacts. Verify available memory and disk.
3. Merge the single verified release PR into main and confirm the resulting tree equals the tested candidate. Require green main CI, verify the exact artifact digest again, and atomically stage the binary preserving service ownership and permissions. Do not replace working service drop-ins or Google configuration with example templates.
4. Restart only the panel service once during the approved window. Its Java child processes are affected; existing desired-state recovery restores intended-running Java backends before Velocity. Deliberately stopped Java servers remain stopped. Bedrock's private worker is independent. Do not change game versions, heap limits, plugins, whitelist, firewall, database schema or Caddy routing.
5. Verify HTTPS root, authenticated shell version, owner login and one live connection, Java readiness/port status, real telemetry, Fleet/Activity, Chat and Notifications, prior Drive state and unchanged Bedrock process/ingress. Archive verification, uploads and real Google consent are separately authorized. No production test mutation to worlds or chat.
6. If critical health, data-integrity or recovery checks fail, halt rollout, preserve observations and restore the matching protected binary/configuration and compatible DB only as needed under the rollback protocol. Verify Java recovery and unchanged Bedrock. Tag/publish a release only once exact merged source and verified artifact are established.

## Known acceptance limits

Headless Chromium tested with small CSS-pixel viewports, emulated touch/keyboard shrink, dark/light and reduced motion; this is not a physical handset or actual browser zoom/screen reader certification. Independent Bedrock lacks reliable Paper-style player/tick telemetry. Keep local backups authoritative; Google Drive is optional with separate limited consent. Do not imply that an archive was uploaded unless independently verified.
