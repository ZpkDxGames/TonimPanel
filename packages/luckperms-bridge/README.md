# TonimPanel LuckPerms bridge 9.5.0 (optional)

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
`target/tonimpanel-luckperms-bridge-9.5.0.jar` and executes JVM policy,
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

V9.3's first provider test was blocked by vendor dependency downloads.
V9.5 obtains the verified exact target Paper 26.4.1 build 90 and LuckPerms
Bukkit 5.5.95, and uses the vendor library hashes to prepare an isolated
dependency cache. The real runtime exposed LuckPerms' materialized default
membership; V9.5 preserves that baseline while changing at most one reviewed
explicit rank. Both default-as-Visitor and separate-Visitor/default-baseline
fixtures are part of the acceptance test. A verified cache can be passed with
`--verified-lp-cache`; use `--distinct-visitor` to test the second mapping.
See [V9.5 verification](../../docs/V9_5_VERIFICATION.md). The real production
mapping and protected identities still require independent review.

## Configure deliberately

Follow [the operator instructions](../../deploy/PLAYER_ACCESS.md). This plugin
starts no listener while disabled. When enabled, the dedicated secret is an
absolute, regular, nonsymlink file readable only by its owner. The listener
uses a numeric nonprivileged port on IPv4 loopback. Do not proxy it.

Map **existing** groups to the Visitor, Friend and BestFriend roles, with
unique exact lowercase names. Explicitly map LuckPerms' `default` group as
Visitor or as a reviewed baseline group; never as Friend or BestFriend. A
positive, permanent, global persisted default membership remains a protected
baseline and is included in the unrelated-node digest. A deliberate demotion
to default-as-Visitor may materialize exactly that node when previously absent;
no other baseline changes are allowed. Contextual, temporary, transient or
negative default memberships are not editable. List the actual protected owner/admin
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
