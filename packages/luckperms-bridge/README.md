# TonimPanel LuckPerms bridge 9.3.0 (optional)

A separate, disabled-by-default Paper plugin for the three explicitly mapped
Towny roles, using LuckPerms' public API. It does not replace the native game
management protocol or the telemetry adapter. It never edits a permissions
database or accepts commands/arbitrary permission text.

## Build and verify

Use JDK 25 and Maven:

```sh
cd packages/luckperms-bridge
bash test/run.sh
```

The POM pins Paper API `26.3.build.223-stable`, LuckPerms API `5.5` and
provided Gson `2.14.0`. The runtime supplies all three API libraries; do
not package another copy into the bridge. The script builds the separate
`target/tonimpanel-luckperms-bridge-9.3.0.jar` and executes JVM policy,
protocol and mutation pre/postcondition tests against those interfaces.
For a verified offline classpath, set `BRIDGE_CLASSPATH` and use JDK 25 on PATH.
The fixture tests deliberately use synthetic UUIDs/nicknames and do not
authorize actual game mutations.

Optional runtime smoke requires independently verified Paper and LuckPerms
JARs, explicit Minecraft EULA acceptance and a fresh temporary directory.
It loads the separate test fixture plugin only into the disposable server,
binds IPv4 loopback, generates an empty world, seeds disposable identities via
the public API (never logs in), tests role transitions and stops the server.
See `python test/runtime_smoke.py --help` for inputs. Do not install the
fixture plugin into any actual game server.

V9.3 verification used the real official LuckPerms 5.5 API, cached genuine
Paper 26.3 build.223 API and JDK 25 to compile the artifact; 50 JVM checks
passed. The real-provider smoke using checksum-verified LuckPerms Bukkit
5.5.95 on cached Paper 26.3 build #222 was blocked by LuckPerms runtime
dependency-download failures before its API registered. The exact Paper
26.4.1 #90 binary download also timed out. These are not successful
runtime integration tests. The provider stays disabled until the exact target
runtime and real mapping are verified independently. Fresh Paper Maven
repository resolution was not needed for the cached compile.

## Configure deliberately

Follow [the operator instructions](../../deploy/PLAYER_ACCESS.md). This plugin
starts no listener while disabled. When enabled, the dedicated secret is an
absolute, regular, nonsymlink file readable only by its owner. The listener
uses a numeric nonprivileged port on IPv4 loopback. Do not proxy it.

Map **existing** groups to the Visitor, Friend and BestFriend roles, with
unique exact lowercase names. Explicitly map LuckPerms' `default` group as
Visitor or as a reviewed baseline group. List the actual protected owner/admin
group(s) and UUID(s); both lists are mandatory. The bridge checks configured
role/baseline groups and inheritance at runtime, and refuses unknown,
privileged or contextual role assignments. There is no arbitrary direct
permission editor in this slice. Wildcards outside the explicitly approved
WorldEdit namespace, global wildcards, sensitive administration keys and
shorthand/regex permission forms are protected. If an existing rank requires
broader capabilities, inspect and manage it in LuckPerms outside this narrow UI.

All requests operate on an exact existing UUID and nickname verified with both
LuckPerms identity lookups before loading the user. Existing operator UUIDs,
configured protected identities, unmapped inheritance and privileged nodes
remain protected even when inspected. Displayed inherited nodes are the current
online query context or the static offline context; contextual and expiration
metadata remain visible. Unrelated direct permission nodes are preserved.

Role changes accept only confirmed, revision-matched assignments. They repeat
the authoritative checks while serialized within the bridge, save via the
public API, then reload and verify identity, role, primary group and unrelated
node/group digest. The bridge cannot lock an external LuckPerms console/editor
or another database writer; do not perform competing edits concurrently. A
timeout, unsuccessful save, or unexpected post-write state is uncertain, not
success. If any attempted edit was not verified, additional bridge role writes
are locked until explicit manual review and a controlled plugin restart;
read-only inspection remains available where the provider responds. Inspect
the actual LuckPerms state and audit before deciding on a new action. Never
auto-retry a mutation or attempt an unverified rollback.

The length-prefixed JSON protocol is one request per local TCP connection:
32-bit big-endian positive byte length, bounded UTF-8 payload, strict typed
fields, exact instance ID, constant-time independent token check, bounded
worker queue and socket lifetime. No HTTP, browser, CORS, generic command or
public port exists. The daemon alone exposes the owner-authenticated panel
endpoint and audits mutation intent/outcome. Invalid input is closed without
returning private data. No authentication token or actual player state belongs
in committed source.
