# Golden JSON Contracts (`contracts/fixtures/`)

These JSON files are the **single source of truth** for API and WebSocket payloads shared between `apps/daemon` (Go) and `apps/web` (TypeScript + Zod).

## Enforcement Rules
1. Every `.json` file in `contracts/fixtures/` MUST have:
   - A Go unit test in `apps/daemon` verifying lossless `json.Unmarshal` -> `json.Marshal` round-trip against the Go struct.
   - A Vitest unit test in `apps/web` verifying `schema.parse(fixture)` passes with strict Zod schemas.
2. Never add, rename, or remove a JSON field in Go or TypeScript without updating the matching fixture file first and running both test suites.
3. Timestamps are always RFC 3339 UTC strings (`YYYY-MM-DDTHH:MM:SS[.fraction]Z, 1–9 fractional digits when present`). Memory/disk/network sizes are unsigned integers in raw bytes (formatted in UI as binary `GiB` or decimal `GB` per `SKILL.md`).

## Canonical Enums
- **Instance Status (server-confirmed):** `offline` | `starting` | `online` | `degraded` | `stopping` | `restarting` | `crashed` (Note: `unknown` is strictly client-derived when WebSocket/API connectivity is lost).
- **Telemetry History Ranges:** `15m` | `1h` | `6h` | `24h` | `7d`
- **Log Levels:** `DEBUG` | `INFO` | `WARN` | `ERROR` | `FATAL`

## Slice 2 availability

The live frame permits null CPU utilization, memory and storage readings, throughput, and uptime when their source or a valid prior counter is unavailable. Per-core readings can be null independently. Missing load or CPU series are empty arrays. Instance supervision is deferred and the live instance summary is null. Host lifecycle markers use an empty instance_id and identify clean restart or inferred unclean exit in the label. History contains completed UTC buckets; missing measurements are null.

## Slice 3
Use api_instance_create for POST /api/instances. List and detail GETs use api_instance_list and api_instance_summary. PATCH and DELETE accept api_instance_update and api_instance_delete. POST action and command use api_instance_action_request and api_instance_command. Successful creation returns a summary. Other successful writes return 204. A missing player count, PID or process sample is null. Console subscriptions select one instance on the shared telemetry WebSocket. Sequences are per-instance, daemon-lifetime values. On reconnect, discard duplicate replayed sequences. dropped_count describes unavailable ring history.

## Slice 4
GET /api/instances/{id}/players returns api_players with online, allowlist, operators, bans and UTC history. GET /api/instances/{id}/gamerules returns api_gamerules. A disconnected result has connected=false and empty collections. Summary counts become null. Total players is null when any active instance lacks a count. POST /api/instances/{id}/players/action uses api_player_action. Ban, deop and allowlist_remove require explicit true confirmation. PATCH /api/instances/{id}/gamerules uses api_gamerule_change. The daemon checks the current rule type and converts the canonical text value to boolean or signed 32-bit integer. Successful mutations return 204. A rejection returns 409 and unavailable management returns 503. ADR-014 documents the protocol version and trust boundary.

## Slice 5
All paths below are relative to /api/instances/{id}/. GET files?path= returns api_files_listing (empty path means root). GET text?path= returns api_files_text; PUT text uses the File Studio write contract below. DELETE text takes api_files_delete. GET settings returns api_files_settings. PATCH settings takes api_files_patch with a matching revision. POST eula takes api_files_acceptance. GET mods returns api_files_mods. POST toggle takes api_files_toggle. POST upload?path= accepts raw JAR bytes up to 256 MiB. Use server.jar for the launcher or a basename in the software-specific folder. GET backups returns api_files_backups. POST backups takes api_files_backup_action with a world name for create or archive filename for verify, restore and delete. Send an empty confirm_name unless restoring (exact instance name) or deleting (exact archive filename). GET download?path= returns verified zstd bytes via same-origin fetch. Successful mutations return 204. Protected paths and rejected confirmations return 403. Invalid payloads return 400. Conflicts, checksum failures or busy operations return 409. GET requires exactly one same-origin Sec-Fetch-Site, optional single exact Origin and a read-only authenticated lookup. Mutations require both exact headers and authentication.

### V10.4 File Studio

The optional passive reads `GET files?path=…&view=studio` and
`GET text?path=…&view=studio` return `api_files_studio_listing` and
`api_files_studio_text`. Listing entries add the measured UTC
`modified_at` timestamp; sizes remain raw bytes. Text adds an opaque
64-character lowercase hexadecimal `revision`. Neither is a load-state
claim. Legacy GET without `view=studio` keeps the exact
`api_files_listing` / `api_files_text` response shape.

`PUT text` requires exactly four fields (no query parameters): `path`,
`content`, `expected_revision`, and `create_if_absent`. Replace uses
`api_files_studio_write` with the last observed revision and
`create_if_absent: false`. Create uses `api_files_studio_create` with
an empty revision and `create_if_absent: true` (existing parent directory
required). Older two-field writes are rejected, as are duplicate/unknown
keys, mixed preconditions or invalid revision syntax. Content is UTF-8,
bounded to 1 MiB of raw bytes, without NUL. A successful mutation returns
204; re-read afterward. 409 or a lost acknowledgement requires a fresh
read, never an automatic overwrite or retry.

Revisions bind observed bytes and file/path identity/metadata; replace
preserves mode, owner, group and applicable access ACL, rejects unknown
metadata, and uses a final stale check then atomic rename. It is not a
filesystem compare-and-swap against an uncooperative external writer
after the final check. Atomic create refuses any existing destination.
Confirmed legacy DELETE still uses `api_files_delete` and has no
client revision or CAS guarantee; protected or unreadable text is refused.
Protected paths/content and Bedrock world/offline restrictions remain
enforced by the daemon. Deploy UI and daemon together.

## Slice 6 adapter
Disabled unless PANEL_ADAPTER_PORT is a numeric port 1024–65535. Use a distinct unused port. The daemon binds tcp4 127.0.0.1 only. Never reverse-proxy this port. On the host, as the service user with the correct PANEL_DATA_DIR, run `/opt/mcpanel/mcpanel init-adapter INSTANCE_ID` after creating the instance. This generates a per-instance 256-bit random credential in `PANEL_DATA_DIR/adapter-INSTANCE_ID.secret` (0600, no overwrite). SQLite holds only its SHA-256 verifier. Let the trusted adapter read that file directly outside the instance tree. Never put its contents in browser settings, arguments, logs or instance files. For rotation stop the sender, securely move the enrollment file aside, rerun enrollment, restart the sender, then destroy the old copy. Deleting the instance removes the verifier. Remove obsolete enrollment files separately.

From a trusted process every 1–5 seconds send POST /api/internal/adapter/metrics to the dedicated loopback listener with Content-Type application/json and Authorization Bearer followed by one space and the exact file contents. See fixtures/api_adapter_metrics.json for the complete flat object. No cookies or Origin. Maximum 4096 bytes. Supply nonnegative TPS up to 10000, mean and 95th percentile milliseconds per tick up to 3600000, and safe nonnegative integer chunk and entity counts. Success returns 204, invalid data 400, denied or inactive 403. No plugin dependency. At ten seconds without a valid sample or on process exit, readings become null. The panel projects values through authenticated summaries only.

GET /api/audit follows the protected passive read policy. Optional instance_id, action and outcome filters are exact matches. Results use api_audit_page, ordered by descending insertion ID. When more is true supply before equal to the last ID to fetch the next 20 rows. Panel-wide events have an empty instance_id. Outcomes are requested, success or failure. Summaries omit command contents and file data.

## Deployed session compatibility

The existing cookie and authentication routes are unchanged. An owner can
read `GET /api/auth/sessions` using the existing same-origin read policy;
the response matches `api_sessions`. The public session ID is separate from
the cookie. Session revocation uses `DELETE /api/auth/sessions/{public-id}`
or `POST /api/auth/sessions/revoke-all` and follows the existing write policy.

## V6 backup inventory and organization

Existing `/api/instances/{id}/backups` clients retain their request and
response shapes. A same-origin authenticated `GET` with `?view=v6` returns
`api_v6_backups`: discovered world names, jailed vault location and
archives with stable IDs, world, size, checksum, UTC timestamps and labels.
An empty label means the original archive ID is used for display.

With the same query parameter, `POST` takes `api_v6_backup_action`.
Operations are `create`, `verify`, `rename`, `clone` and `delete`.
Create uses an existing world directory and requires the instance to be
offline. Rename, clone and delete require the exact archive ID as
`confirm_name`; labels are display metadata only. Creation, verification
and deletion send an empty label. Rename preserves the archive ID.
Clone verifies the source and the independent copy. The original API's
offline restore remains available on its existing route. Entries with
missing live world-state information must render unavailable, not inferred.

## Cached filesystem telemetry

`GET /api/vps/instances/storage` provides `api_instance_storage` and requires the existing same-origin authenticated passive-read policy. The daemon samples allocated 512-byte filesystem blocks for each pinned instance directory and recognized backup world. It never reads contents, follows symlinks, or crosses a nested mount. Hard-linked file allocations count once per instance and once per containing world. A world directory is not evidence that its world is loaded. Backup archives in the sibling vault are not included.

`filesystem_available_bytes` reports space available to the service on that instance's actual filesystem, not an instance quota. Newly configured instances are discovered within a lightweight two-second metadata-scheduling tick; disk walks are serialized and attempted at most every 90 seconds for a given directory identity. A scan has entry, depth and time limits. If a scan fails, exceeds a limit, has not run or is more than five minutes old, its sampled fields are null. An empty world array is a complete sample with no recognized world directories. Browser polling never starts or advances a filesystem walk.

## V6 runtime telemetry companions

`GET /api/vps/instances/runtime` returns `api_instance_runtime`. It does
not change existing instance summaries. JVM launch flags are allowlisted;
Java version may be null. Velocity status is sampled at most once per
five seconds on the supervised proxy's own IPv4 loopback port and
expires after 15 seconds. Its online/capacity values are server-advertised;
the echoed status ping measures VPS-to-proxy RTT only. The host Players
series sums game backend counts and does not add the overlapping proxy
count. If any running game backend lacks a count, that total is null.

Paper may optionally submit `api_adapter_details` to
`POST /api/internal/adapter/details` on the existing authenticated
loopback adapter listener. This route is separate from the existing
six-field TPS/MSPT endpoint. The main dashboard listener does not serve
these writes. The body is limited to 64 KiB, 32 worlds and 128 players;
names, bounds and duplicate JSON keys are checked. It accepts no IP
addresses, credentials in JSON, history or gameplay mutations.
`GET /api/instances/{id}/runtime-details` is an authenticated same-origin
passive read and matches `api_instance_runtime_details`. Its short-lived
player entries are filtered against the native online roster. An
incomplete world list is not proof that a missing world is unloaded.

## Unified instance editions

The authenticated, passive GET /api/instance-profiles returns api_instance_profiles. An empty version and empty list mean no verified profile. An installed version with an empty list means the configured pairs are assigned. A listed base port still requires a successful bind check during creation and launch. Paths, executable digests and interpreter details stay private.

POST /api/instances accepts api_instance_bedrock alongside the existing Java forms. Bedrock uses edition bedrock, software bds, the configured version, a reserved public UDP base port, empty jar_file and extra_args, and both JVM memory values set to zero. The existing summary envelope includes advertised counts or null. Zero allocated bytes means no JVM allocation for this edition. See api_instance_bedrock_summary. A missing profile sets status_reason and preserves the inventory.

The runtime companion includes nullable bedrock_status, sampled on IPv4 loopback. Its timing is distinct from proxy_status and client latency. The embedded SPA and daemon must be deployed together. Each edition keeps the existing action, command, files, settings, backup and stream contracts. The restore request uses the standard backup action and requires the exact instance display name. The v6 label/organization variant remains unchanged.

### Staging revision 2

The profile now always includes `bedrock_rejected`. True means the daemon rejected a configured runtime and returns an empty version and ports. False with an empty version means no profile. Nonempty versions use a non-rejected profile with ascending, distinct, non-overlapping port pairs. No paths or installer details are disclosed. Deploy the UI and daemon in the same build.

### Optional single Bedrock pilot

The protected GET /api/bedrock/status uses api_bedrock_pilot.json. It returns 204 when disabled, 503 when a configured source cannot produce a valid current report, or 200 for the fixed read-only worker. Player counts and RTT are nullable together. Only a current online reading can contain these values. Stopped instances have no process samples. The observer does not add a local instance, expose commands, or include the pilot in local totals. See [the pilot guide](../docs/v6/BEDROCK_PILOT.md).

## V9.3 optional player access

All `/api/access/*` endpoints use the existing authenticated owner/same-origin
read/write policy and `Cache-Control: no-store`. `GET capabilities` uses
`api_access_capabilities` with nullable configured instance IDs. A configured
ID is not evidence that a running provider is reachable.

`GET whitelist` returns `api_access_whitelist` or
`api_access_whitelist_disabled`; its scope is configured Velocity nickname
admission only. `POST whitelist` uses `api_access_whitelist_mutation`, requiring
`confirm: true`, exact current file revision and a valid add/remove nickname.
It returns a re-read snapshot only after verification; 403 protects owner,
409 means conflict, unavailable, or an unverified result. Never retry a write
blindly after rejection or lost acknowledgement. This API neither authenticates
accounts nor alters backend Paper allowlists.

`GET permissions?instance_id=…&uuid=…&name=…` uses `api_permissions_view`.
Read results are typed `ready`, `protected`, `unknown_identity`, `unavailable`
or `unsupported`. `POST permissions` uses `api_permissions_mutation` and
requires exact configured Paper instance, UUID/name, reviewed revision,
`visitor|friend|bestfriend` and true confirmation. The `api_permissions_result`
outcome reports `applied|unchanged|conflict|protected|unknown_identity|unavailable|uncertain`.
A verified result must include the same identity and requested role. Direct and
inherited nodes have independent source, kind, value, contexts and expiration.
Neither API accepts arbitrary permission commands, paths, a database statement,
or a credential. See ADR-024 and `deploy/PLAYER_ACCESS.md`.
