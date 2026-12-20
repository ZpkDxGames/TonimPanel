# One private Bedrock worker in Fleet

This opt-in extension lets the existing TonimPanel Fleet show one separately supervised Bedrock instance, fixed to `tonimbedrock`. It runs on the same Linux host as Java. A private worker owns its process, state and world. Only the normal panel is user-facing. The worker's loopback management endpoint is for isolated provisioning and testing. No production service, firewall, deployment script or database is changed by applying the source patch.

## Two different uses of Bedrock support

The R2 local driver already manages Bedrock in the same supervisor as Java. This pilot deliberately keeps the trial world outside the Java supervisor so the Bedrock worker can be stopped independently. For this test leave all local Bedrock binary and port settings unset on the reader. Give the private worker its own empty roots. Do not create the same ID on the reader or copy rows between databases. A future change to the final storage layout requires a separate migration decision.

The Fleet card and inspector show configured build, state, players, local UDP round trip, process CPU and resident memory. Fleet filters include the card. The totals explicitly exclude it. It has no local power, console, update or file actions. Existing R2 cards and graph customization keep their previous behavior. Stale, missing and offline readings never substitute zero players. The display assumes synchronized clocks. It drops expired samples at 15 seconds and treats a clock more than three seconds ahead as suspect. A paused view can expire. Refresh status reads the worker again without changing it.

## Connection contract

| Location | Expected behavior |
| --- | --- |
| Private worker | Set PANEL_BEDROCK_FEED to publish followed by a colon and the private test reader's numeric UID. Serve a single report then close. Publish only one local bds instance with ID tonimbedrock. |
| Test reader | Set PANEL_BEDROCK_FEED to observe followed by a colon and the private worker's numeric UID. Query the socket outside the Java manager. An existing local ID takes priority and the UI reports a conflict. |
| Both unset | The feed is off. The new endpoint returns HTTP 204 to authenticated same-origin requests. No extra Fleet card. |
| Socket | Fixed filesystem path /run/tonimpanel-bedrock/status.sock. Both sides check the kernel peer UID. Each service uses a different dedicated non-root UID. The reader sends no payload. One JSON report, maximum 2 KiB, one-second socket deadline. |
| Browser | GET /api/bedrock/status. Ordinary same-origin owner session checks, no cache, no session idle extension. A valid report returns 200. A missing, stale, overloaded or invalid configured worker returns 503. No operation forwarding, query parameters or user-selected paths. |
| Data | See contracts/fixtures/api_bedrock_pilot.json and internal/contracts/bedrock.go. No PID, address, user names, logs, filesystem paths, credentials or direct worker access. This projection is display-only and cannot authorize stop, update or rollback. |

The socket authenticates a service UID. A compromised process running as that UID could misrepresent telemetry. Keep the reported fields out of lifecycle decisions. A future updater must obtain authoritative observations and protection against new joins independently. The version is the operator-configured version, not proof of the advertised game build.

## Private same-host trial

Use [the R2 host checks](BEDROCK_INSTANCES.md) and the private pilot preparation supplied by Plexy. Use the revised examples in deploy/bedrock-pilot only for this new candidate. They are incomplete without an operator's approval marker, verified release path, dedicated accounts, secrets and an actual isolated setup. Never reuse the old R2 executable checksum for this version.

1. Keep live v6.0.0 as it is. Use a fresh pilot worker and a temporary test reader with separate credentials and disposable storage. Do not restart the shared Java daemon to test this. Run the reader only during the authorized trial and only if resource headroom allows. No new VM or public endpoint is required.
2. Validate the private worker service and network namespace on the target. The example expects the worker's primary group to be tonim-bedrock-feed, a group solely for the socket. Give the isolated reader access to that group, never to the worker's private data. Confirm the runtime directory is worker-owned mode 0750 and the socket is 0660 with that group. Keep state and instances 0700. The reader needs permission to traverse the socket directory and connect. Check filesystem visibility across service mount namespaces. Do not expose a public URL, proxy the socket or forward UDP.
3. Assign one private UDP pair in the isolated worker namespace. The R2 internal creation field exposure=public means all interfaces in that namespace. Confirm isolation before any start. Use only the worker's private management path to create the fixed ID. Protect the loopback pilot with separate HTTPS and an owner account. Keep the primary Fleet read-only for this external entry.
4. Start with the synthetic test executable and interpreter shim from the R2 guide, each a separate protected copy. Confirm a wrong UID cannot read, a worker outage clears the measurements, and the Java manager never sees a local pilot record. Verify the installed unit, CPU, memory, disk use and Java responsiveness before and during a trial. End the trial if the live host is affected.
5. Real BDS on ARM64 requires the owner-approved Linux game package and verified translation environment. Confirm the proposed Box64 build and actual loader, library paths, descriptor handoff, packs and PID. Do not infer joinability from a local ping. A separately authorized private client test needs the required authentication connectivity. Keep online mode and the allowlist enabled. Test saving, stopping, verified offline backup, restoring and rejoining before promotion.
6. For rollback of an isolated trial, stop only the test worker and test reader, preserve their matched data, and remove the opt-in settings in the test profiles. Do not point an old daemon at pilot data, delete a socket belonging to a running worker or alter Java state. Any later production panel replacement still needs scheduled maintenance and an independent rollback plan.

## Update policy is offline

The Python rules in tools/bedrock_pilot are a pure model. Run `python3 -B -m unittest -v test_update_gate.py` there. No timer, network fetch, game stop, activation, restore or automatic update is implemented or enabled. The current status contract accepts only disabled.

The model adds required previous_version, switched_at and exclusive_since_stop evidence to Postflight. Re-evaluate the exact approved candidate and checkpoint before reopening. The release must be newer than the previous build. A missing checkpoint, lost approval, lost exclusion or invalid transition yields HOLD_FOR_OPERATOR. A failed health check with valid evidence can recommend RESTORE_MATCHED_PAIR only as an input to a future runner. Do not interpret an intermediate startup sample as a reason to roll back.

Before any automation, bind an immutable candidate and matching verified checkpoint to a durable transaction ID and the exact service, world, build and state. Require a stable source, explicit version approval, a maintenance window, an exclusive lock, blocked joins and a fresh direct zero-player observation before stopping. Checkpoint after clean shutdown. Verify the actual build, process, UDP, console and world health before reopening. If anyone could have joined, preserve both copies and escalate. Test recovery at each interruption point, including after a release switch. Never disable authentication to make testing easier.
