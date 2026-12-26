# Optional player access integrations (V9.3)

Both integrations are **disabled by default**. The native Java management
protocol remains authoritative for backend rosters, operators, bans and vanilla
allowlists. The separate Bedrock worker and existing proxy authentication are
unchanged. Configure only the exact managed instance IDs after reviewing these
steps. Do not use real identities or credentials in source control.

## Velocity nickname admission

The initial provider supports the existing TonimNameWhitelist plugin only. A
configured file is not proof that the plugin has loaded, that a nickname has an
authenticated account, or that a player has been disconnected. The plugin must
independently enforce its list when the player joins. Verify this in a disposable
proxy before enabling the provider.

- Record the exact managed Velocity ID and all owner/admin nicknames. Confirm
  the plugin uses the fixed `plugins/tonimnamewhitelist/players.txt` file, with
  one case-insensitive Java nickname per line, optionally blank lines or `#`
  comments. Verify plugin version/behavior separately. The shipped provider
  checks the existing `plugins/TonimNameWhitelist.jar` and refuses missing,
  linked or unsafe files; it does not install/replace the plugin.
- Keep the list and parent directory owned by the daemon's existing unprivileged
  account. The list must be regular, single-linked and mode 0600; the parent
  must not be group/other writable and the JAR must not be group/other writable.
  Do not relax filesystem permissions or move files for this integration.
- Back up the list privately. Set `PANEL_WHITELIST_INSTANCE_ID` and comma-separated
  `PANEL_WHITELIST_PROTECTED_NAMES` in the protected daemon configuration. Every
  configured protected nickname must be present in the file. Invalid config
  disables the feature instead of interfering with the game network.
- After controlled daemon activation, inspect the list and protected entries on
  the Players page. A confirmed mutation checks a SHA-256 revision, preserves
  comments and line-ending style, rejects case-insensitive duplicates, pins
  the instance directory, serializes panel writers, atomically replaces the
  list and re-reads it. Intent/outcome are audited. Do not edit the list using
  the generic file editor or external tools concurrently; uncooperative writers
  do not share its advisory lock. If an operation is rejected or its outcome is
  not verified, refresh before submitting a new action. The generic owner file
  editor remains a separate privileged surface.
- Confirm an explicitly authorized test nickname can join and a removed fixture
  nickname cannot join, using the existing authentication flow. Neither rank
  nor admission operations create credentials, bypass registration/login, edit
  backend allowlists or kick online players.

## Towny LuckPerms role bridge

`packages/luckperms-bridge` is a separate optional Paper plugin. It uses the
LuckPerms public API instead of raw SQLite/H2/SQL edits or general console
commands. The telemetry-only `mc-adapter` is unchanged. Build the plugin for the
actual target Paper/JDK and verify its classpath and enabled state on a
**disposable** Paper + LuckPerms instance first.

The owner must confirm the real Visitor, Friend and BestFriend group names,
all permitted baseline groups, and protected Owner/admin group names and UUIDs.
Use authoritative `lp listgroups` / LuckPerms API information, not name guesses
or regenerated offline UUIDs. Inspect the groups' actual permissions and
inheritance. Explicitly review whether LuckPerms' default is Visitor or a separate
baseline; it may never represent Friend or BestFriend. The V9.5 bridge preserves
materialized default membership during rank changes, refuses irregular default
assignments and verifies the unrelated-node digest. Never map Owner, privileged roles, arbitrary wildcard permissions
or an unreviewed group as an assignable role. Direct and inherited nodes,
contexts and expiration are visible; this slice only mutates the three approved
role memberships, not arbitrary individual permission nodes. Changes to the
meaning of ranks remain managed in LuckPerms itself.

- Install the independently built and verified bridge into the configured Paper
  instance only, with its default disabled configuration. The plugin uses an
  authenticated, bounded length-prefixed JSON protocol on IPv4 loopback. Do not
  proxy, forward, publish or open a firewall port for it.
- Generate a unique URL-safe random secret of at least 32 characters locally
  (for example `openssl rand -hex 32`). Store it as a mode-0600 owner-readable
  file in the existing private daemon/server credential locations, not in the
  browser or shared source. Only the two local processes need this secret. Set
  daemon `PANEL_LUCKPERMS_INSTANCE_ID`, `PANEL_LUCKPERMS_PORT`, and
  `PANEL_LUCKPERMS_SECRET_FILE`; set the corresponding exact instance ID,
  listener port and absolute private `secret-file` in the plugin config. Match
  the port in both configurations. Review the actual group mapping and
  protected identities before enabling the plugin. Do not reuse an adapter,
  session, proxy forwarding or authentication secret.
- Save a protected configuration backup; verify read-only lookup first using
  an observed existing UUID. Unknown/ambiguous identities, missing provider,
  protected Owner/operator or unknown privileged inheritance must not be
  editable. Confirm default/Visitor mapping works for the actual LuckPerms
  installation. No new LuckPerms identity is auto-created for a guessed name.
- Verify a promotion and demotion using disposable groups/accounts. Each change
  needs confirmation, a prior version/revision check and a successful provider
  acknowledgement; inspect the resulting rank and unrelated nodes. Conflict,
  timeout/uncertain or unavailable actions are not blindly retried. Review
  before reversing an action. Never test privilege changes on real players
  without separate authorization. Avoid concurrent external LuckPerms changes
  during the same operator transaction; compare/re-read and verified outcomes
  are not a replacement for a distributed database transaction.
- Disable the integration by removing the optional daemon settings and setting
  plugin `enabled: false` within an approved maintenance window. The existing
  Minecraft, authentication, in-game LuckPerms and telemetry mechanisms remain.

## Validation gate

The V9.3 fixture suite exercises Go path confinement, revision conflict and
owner protection; strict typed API requests/responses; same-origin authenticated
routes; the independent bridge's group policy; and the authenticated browser
workflow with synthetic player/provider responses. Browser fixture replies do
not constitute a real live LuckPerms or Velocity acceptance test. The V9.5 isolated native-provider lab exercises the exact Paper/LuckPerms runtime
and both supported default membership mappings. Native ARM64 VPS preflight, current
production owner/group mapping, and disposable game account admission/permission
verification remain separate opt-in activation gates. The consolidated dashboard
can deploy safely with both integrations disabled if an optional provider is
not yet verified. No actual production user state is mutated during development.
