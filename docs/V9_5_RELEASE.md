# TonimPanel V9.5 — consolidated release and deployment gate

V9.5.0 combines the four stacked, reviewed V9 slices. Its authenticated
`GET /api/shell/health` reports 9.5.0. Minecraft runtime versions are independent.
Preparing this candidate does not alter the existing V8.5 installation.

## Release scope

| Slice | Included change | Review |
| --- | --- | --- |
| V9.1 | Appearance tokens, accessible colors, aligned metrics, skeletons and session continuity | [Foundation](V9_DESIGN_AND_PLAYER_ROADMAP.md) |
| V9.2 | Reporting-aware Players directory and exact UUID inspector | [Players scope](V9_DESIGN_AND_PLAYER_ROADMAP.md) |
| V9.3 | Disabled-by-default, owner-only whitelist and reviewed role providers | [Access verification](V9_3_ACCESS_VERIFICATION.md) |
| V9.4 | Conversation-first Chat and resource-focused Activity | [Workspace verification](V9_4_WORKSPACE_VERIFICATION.md) |
| V9.5 | Version identity, documentation, consolidated regression and artifact gate | This checklist |

Review the single candidate against main. Do not independently merge or
cherry-pick the four stacked review branches. Require the exact candidate's
green CI, production web build, embedded daemon, and repeat regression suites.
Use the locked toolchains and build one static Linux ARM64 artifact. Record the
source tree, artifact SHA-256 and exact test results. The verification workflow
transfers the exact cross-built artifact and its checksum to a standard native
Ubuntu ARM64 runner for a disposable shell/authentication/database smoke test.
Cross-compilation alone does not prove native execution. The CI smoke is not
the production VPS preflight.

## Independent optional-access gate

The default dashboard may be released with both providers disabled. Neither
feature changes the existing Velocity admission, account registration, Minecraft
security settings or LuckPerms state unless independently configured and tested.

- Verify the exact installed nickname whitelist provider and its single
  authoritative file; protect real owner/admin nicknames. Validate admission
  against disposable fixture names. Never bypass registration or authentication.
- Verify the bridge on the target Paper and LuckPerms versions using an isolated
  disposable runtime and synthetic identities. Check authoritative group and
  UUID mappings before activation. A successful JVM fixture suite or mocked
  browser provider is not the actual plugin startup and storage test.
- Keep the bridge and its dedicated secret on IPv4 loopback; do not publish the
  port or change firewall settings. Verify read-only access before authorized
  test rank changes. Do not grant Owner/operator access.
- Document unresolved runtime or mapping checks and leave the provider disabled.
  See the [activation runbook](../deploy/PLAYER_ACCESS.md).

## Production change gate

1. Obtain separate explicit owner approval of the merge and maintenance window.
   Check current Java players immediately before a restart; warn and wait or seek
   approval if occupied. Confirm no running backup or Drive upload. Do not
   interrupt the independent Bedrock worker.
2. Verify native ARM64 execution using the exact artifact in an isolated
   temporary directory, empty database, loopback listener and no production
   credentials, configuration or game processes. Check public shell, protected
   endpoint rejection, release identity, clean shutdown and SQLite integrity.
3. Confirm the current service, executable, instance intent, configuration and
   database compatibility. Verify disk and memory headroom; retain matching
   protected rollback copies and integrity/FK results. Preserve existing service
   drop-ins, private credentials, Drive connection and backup data.
4. Merge the single approved PR to main; verify the resulting tree is identical
   to the tested candidate and main CI passes. Verify the artifact digest again
   and atomically stage the binary with existing ownership and permissions.
5. Restart the panel service once in the approved window. Its Java children
   are affected; durable desired-state recovery restores intended-running
   backends before Velocity, leaving intentionally stopped instances stopped.
   Do **not** change game builds, plugins, heap, whitelist, Caddy, firewall or
   Bedrock runtime as part of the default dashboard release.
6. Use bounded startup readiness, not a single immediate process assertion.
   Verify HTTPS, authenticated version, live connection, telemetry, Overview,
   Fleet, Players, Chat, Activity, Notifications, prior Drive state, Java
   readiness and unchanged Bedrock process/ingress. No production test chat,
   permission mutation or real Drive upload without separate authorization.
7. Halt on critical failures. Roll back matching protected executable and
   configuration, and compatible database only when needed. Verify Java
   recovery and Bedrock continuity again. Publish a version tag/release
   only after the exact merged source and verified artifact are established.

## Limits

Browser regression suites use disposable authenticated deployments, synthetic
provider/roster examples and real loopback chat bridge peers. Responsive
headless Chromium coverage is not physical handset, browser zoom or
screen-reader certification. A static ARM64 build is not a native host smoke.
Paper metrics are reporting-dependent; independent Bedrock does not provide
reliable player count or Paper-style TPS/MSPT. Activity is read-only and
reports available Linux counters, not fabricated network/energy readings.
Drive backups remain optional; local archives remain authoritative.
