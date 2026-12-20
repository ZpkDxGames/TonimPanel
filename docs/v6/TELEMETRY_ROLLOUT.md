# Live Minecraft telemetry rollout

The telemetry changes are read-only at runtime. They do not change the
TonimPanel database schema, expose a public API port, alter backend
forwarding/authentication, change a disk quota, or rewrite game worlds.

## CPU footprint

The Metrics footprint does not combine the latest host WebSocket sample
with separately polled process percentages. Its authenticated endpoint
reports a cached set of host and supervised-process CPU deltas from one
shared measurement window, all in percentage points of total host
capacity. Changes to the supervised process cohort or incomplete reads
can leave individual values and the untracked remainder unavailable. In
that case the panel shows the partial readings rather than drawing a
stack with a negative remainder. Host charts, normal per-instance process
readouts and the memory footprint use their existing sources.

## What the data means

- Velocity uses a standard Minecraft Java server-list request on the
  supervised proxy's own IPv4 loopback port. Player counts and capacity
  are what the server advertises. The latency field is the VPS-to-proxy
  status round trip, **not** a remote player's ping. A missing/failed
  response stays unavailable. The host Players series counts backend game
  servers only, without double-counting the same players through Velocity.
- The background storage worker records **allocated** filesystem bytes for
  each instance and recognized world (not logical lengths of sparse
  files). It confines traversal to the instance, never follows symbolic
  links or mounts, and has time/entry/depth limits. The optional free-space
  figure comes from that same filesystem. Out-of-budget or expired
  results are unavailable instead of showing a misleading partial total.
- Java version, when readable, comes from the system-managed runtime's
  release manifest. JVM flags are the launch flags explicitly managed by
  TonimPanel, not arbitrary Java arguments or environment variables.
- The optional Paper 26.3 plugin publishes TPS, mean and p95 MSPT and
  entity/loaded-chunk totals. With optional details enabled, the same
  owner-only dashboard can receive loaded worlds, dimensions, per-world
  player/chunk totals and online player ping and coordinates. Published
  player details are joined to the native online roster by UUID and
  expire. This does not add player session duration or Velocity player
  details. Unobserved data is not inferred.
- Paper 26.3 stores dimensions under `<level>/dimensions/<namespace>/<key>`.
  The adapter accepts this layout only when the path exactly matches the
  reported dimension key, beside legacy direct child worlds. It reports
  distinct dimensions for the same logical folder. The dashboard shows the
  folder's allocated bytes once, lists the readings by dimension, and labels
  incomplete totals as partial. Players are linked to their logical folder.

## Maintenance requirement

The panel currently supervises Minecraft as child processes. Stopping or
restarting its service also stops those servers. Installing a Paper
plugin additionally requires a clean Paper start; do not hot-load or
use the Minecraft reload command. Do not cut over merely because
the servers currently have no players. Obtain a maintenance window or
explicit confirmation that all instances have already been stopped.

## Guarded steps

1. Verify exact static ARM64 executable and Java plugin digests. Run the
   exact daemon in an isolated loopback-only stage with fresh state and
   separate test credentials; verify unauthenticated requests are denied.
2. Preserve the active panel executable, root-only settings and a
   consistent SQLite snapshot. Record service, Caddy, instance and listener
   state. Record whether the three intended plugin/config paths already
   exist; never overwrite unrelated plugin packages.
3. At the agreed time, stop the instances gracefully via the panel and
   confirm no Minecraft processes or game listeners remain. Keep prior
   executable available. Pick an unused, privately allowed loopback port
   for the adapter; do not add public firewall rules or a Caddy route.
4. Enable the adapter only through the owner-protected panel environment.
   Create one per-instance enrollment through the existing `init-adapter`
   command as the panel service user and the configured data directory.
   The command writes the credential privately and should not print it.
   Do not read or expose its contents.
5. Install the reviewed JAR and only the intended plugin configuration on
   the Paper servers using existing directory ownership and permissions.
   Its YAML references the per-instance ID, port and absolute credential
   filename outside the Minecraft tree. Keep details opt-in and available
   only to the authenticated panel owner. Do not install this JAR into
   Velocity or Bedrock.
6. Promote the verified daemon, validate local adapter binding, verify the
   HTTPS shell plus auth gates. Bring back only the instances the operator
   authorized to restart; check each actual process, normal console,
   native management, live dashboard data and old feature routes. World
   scan results can take up to a scan cycle; don't interpret zeros or lack
   of roster members as integration failures. Prove stale expiry if safe
   using an isolated fixture, not by interrupting a live server.
7. On a critical regression, stop the affected rollout in the window,
   restore the prior daemon and environment and remove only the new
   plugin/config files. Keep database and game data; restoring a DB
   snapshot is exceptional and requires authorization. Newly enrolled
   adapter hashes are unusable with absent/disabled senders; do not log or
   rotate credentials as a side effect of rollback.

## Release-candidate checks

The disposable telemetry browser suite is run from the repository root as
`QA_BINARY=/path/to/embedded/native/daemon python tools/verify_v6.py --telemetry-only`.
It verifies authenticated routes, actual filesystem allocation, fail-closed
Java manifest handling, the exact read-only dashboard and both adapter
streams using a one-off lab sender. No production Paper EULA, token,
server or world is used. A loopback fixture verifies the standard
Velocity status request/echo parsing. Paper Java 25 packaging and
transport checks are separate; live Paper plugin loading is a maintenance
pilot gate, not something the browser suite proves.
