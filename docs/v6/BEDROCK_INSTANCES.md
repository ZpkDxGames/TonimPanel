# Bedrock in TonimPanel v6

This is a staging candidate based on v6.0.0. Use **Fleet → Create instance → Bedrock Edition**. The server appears beside Java and Velocity and opens the standard instance route. Its directory and database record are created offline. Start it separately after checking the game ports.

## What the owner can do

| Workflow | Behavior |
| --- | --- |
| Power and console | Start, stop, restart, force kill with confirmation, opt into crash restart, inspect logs and submit commands through the existing supervisor. |
| Fleet and overview | Read process CPU, resident memory, uptime, storage, reported player slots and local UDP round trip time. A failed discovery clears counts. A previously responsive server becomes degraded. |
| Players | Use List players and the console to read connected names. Confirm commands to add or remove allowlist entries, grant or revoke operator status or kick a simple gamertag. Verify the server reply in Console. |
| Settings and files | Change server name, max players, difficulty, mode, allowlist, cheats, view and tick distances. Apply settings by restarting. Permitted text changes require an offline instance. Files under worlds are read-only in the file editor. |
| Worlds and backups | Generate a world on first start. Stop normally before creating or restoring a snapshot. Verify the archive and type the exact display name to restore. Check the world in a client after restart. |

Bedrock uses native console commands and advertised counts. Java mod uploads, Paper statistics, the Java roster, Java gamerule editor and PlexonChats bridge are unavailable for Bedrock. The data source provides no TPS or per-player latency. The JVM allocation and headroom calculation does not limit Bedrock memory. Size the VPS for actual combined CPU and resident memory, especially under translation.

## Prepare an isolated operator profile

1. Keep the existing release and workloads intact. Use separate staging state, an empty mode-0700 instance root owned by the staging account, private authentication and a loopback HTTP listener. Use a separate network namespace or equivalent isolation that prevents public game traffic. The production example unit protects system files and allows only its designated write roots. Mirror those constraints in staging.
2. Verify the [official Linux distribution](https://www.minecraft.net/en-us/download/server/bedrock), provenance, licensing and supported host before installation. No distribution, world data, emulator or license acceptance is bundled. Extract a clean build into a dedicated system-managed, read-only directory outside the instance and daemon data roots. Protect parent directories, all shared libraries and packs against writes by the service account. Never point it at a running world or Docker volume.
3. Use the commented keys in [the environment example](../../deploy/.env.example) in a private staging configuration. Set PANEL_BEDROCK_DIR, PANEL_BEDROCK_VERSION (three or four numeric components), PANEL_BEDROCK_SHA256 (lowercase SHA-256 of bedrock_server itself) and PANEL_BEDROCK_PORTS. Verify hashes against trusted installation records. The operator supplies the version label. A matching local hash alone does not establish provenance or compatibility.
4. Native Linux amd64 uses the pinned file directly. ARM64 additionally needs PANEL_BEDROCK_BOX64 and PANEL_BEDROCK_BOX64_SHA256 for a verified [Box64 installation](https://github.com/ptitSeb/box64/blob/main/docs/box64.pod). Validate the exact service account, available libraries, inherited descriptor execution, working directory and process tree on this host. The interpreter must preserve the supervised PID and stdin/stdout. Do not use a shell wrapper or relax service hardening. If the target combination fails, leave Bedrock disabled.
5. Assign up to 64 non-overlapping base ports, comma-separated without spaces. For example, 19140 and 19142 would consume UDP 19140–19143. Verify IPv4 and IPv6 availability, existing listeners, container publications, OCI policies and host firewall first. Never infer availability from an old deployment. The panel conservatively prevents overlapping instance port numbers across transports. Both ports are checked again at launch. External services can still race a bind.
6. Review [server properties](https://learn.microsoft.com/minecraft/creator/documents/bedrockserver/server-properties). This profile uses all-interface game bindings. IPv4 uses the selected port, IPv6 the next port. LAN visibility is off, authentication is locked on and the allowlist begins enabled. The panel never changes firewall rules. A dashboard hostname behind a web proxy may require a separate game DNS record. Verify the real join address and port separately.
7. Start the staging daemon. The runtime must contain bedrock_server, behavior_packs and resource_packs. Each new instance receives private copies of the packs plus config, definitions, structures and world_templates if present. Runtime paths must be canonical and free of symlinks. The daemon launches from the instance directory with the library path pointed at the trusted distribution. Verify actual asset resolution before deployment. Only one pinned build is selected per daemon. Missing or invalid configuration blocks creation and launch while retaining existing rows.

## Verification and rollback

Build from the repository root using the README. The following commands require a disposable Linux workspace, Go, a JDK, OpenSSL, Python Playwright, Chromium and pexpect. They use synthetic game processes, a temporary owner and isolated local storage.

```bash
(cd apps/daemon && go build -o /tmp/tonim-qa ./cmd/mcpanel)
export QA_BINARY=/tmp/tonim-qa
python tools/verify_v6.py --bedrock-only
QA_INTERPRETER=1 python tools/verify_v6.py --bedrock-only
```

The second run exercises the inherited-file-descriptor handoff with a native test shim. It cannot certify emulation. For real acceptance, create two disposable instances, verify unique PIDs and listeners, test a permitted client joining and leaving, check console responses and persisted settings, then stop, snapshot, verify and restore one world while the other stays up. Check crash handling in isolation. Stop both and reload the staging daemon to confirm persistence. Repeat Java and Velocity smoke checks. Keep production on hold until these pass.

Before an approved rollout, preserve the v6.0.0 binary, configuration, consistent database backup, instance directories and vaults. Restarting the shared daemon can stop all managed processes. Schedule maintenance. For feature rollback stop Bedrock first, retain the candidate binary and clear the Bedrock profile during maintenance. Existing Bedrock entries stay offline. For a full rollback use a verified matched pre-change state, preserving newer worlds separately. The original Java-only release may reject Bedrock rows. Never downgrade a world in place, run two supervisors against one directory, or overwrite a live database. A world archive excludes server-wide configuration, allowlists, permissions and external packs. Back those up separately.
