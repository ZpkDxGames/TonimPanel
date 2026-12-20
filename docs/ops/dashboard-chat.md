# Dashboard Chat rollout and rollback

TonimPanel Chat is an opt-in link from the owner dashboard to each local Paper server running the Dashboard-capable PlexonChats 4.1.0 build. Existing player-to-player Universal chat still uses the Velocity companion. This change does not require changing the companion or opening a public port.

## What is shared

- The dashboard shows public, unrestricted Global and accepted Universal messages. Private messages, staff channels, proximity chat, and restricted audiences do not enter the dashboard.
- The in-game sender for ordinary dashboard chat is the authenticated TonimPanel account, using a gradient `[Dashboard]` prefix and the same gray `»` as public Minecraft chat. Announcements use System attribution. Universal targets the enabled Paper servers; a server with no recipients is reported separately from an unavailable, denied, or unconfirmed delivery.
- Messages are for players present, not a backlog for empty servers. An acknowledgement means a Paper server dispatched a message, not that someone read it. An explicit Resend can only retry destinations known not to have dispatched; it does not replay delivered or unconfirmed attempts. There is no automatic retry of a potentially dispatched message.
- The dashboard keeps up to 100 recent items in process memory and no chat archive; restarting the dashboard clears them. Safe MiniMessage colors, gradients, and common decorations render as text styles. Click/hover actions and command execution are not supported. A style expansion that exceeds the display limit falls back to all the plain text rather than truncating the message.
- The optional avatar service sends only a Minecraft username or public identifier to [MCHeads](https://mc-heads.net/) from the server. Never send session data, account emails, or chat text. Both Chat and Players use the same-origin proxy and a local fallback.

## Install

1. Build the embedded panel from the tested source plus the exact paired Paper plugin revision. Verify artifact checksums, Go and JVM tests, and the browser/daemon harness before promoting anything. Don't replace a fleet's current Universal-chat plugin with the older pre-Universal release.
2. Back up the current panel binary and drop-ins, consistent SQLite state, every replaced Paper plugin JAR, and the corresponding plugin configuration. Keep the backups private. Record which processes are running and their caps. Keep existing Velocity configuration, forwarding, network keys, and MiniMOTD unchanged.
3. Prepare one new, random `tpchat_` token per Paper server. Supply it privately to the daemon's config and that Paper instance's token file. Keep secrets out of command arguments, history, screenshots, Git, and logs. Use least-privilege file ownership and mode `0600`; stable absolute paths; no symlinks.
4. Add `PANEL_CHAT_CONFIG_FILE` and `PANEL_CHAT_PORT=8092` to the daemon's service configuration. Example structure (the placeholders are not usable credentials):

   ```json
   {
     "targets": [
       {"id": "survival", "name": "Survival", "token": "<new unique secret>", "send": true, "announce": true}
     ],
     "avatars": true
   }
   ```

   Add one target per approved **Paper** server, not Velocity. Do not change the reverse proxy or firewall. The plugin requires the loopback listener at `127.0.0.1` and matches the exact target ID.
5. After approval and graceful shutdown, install the new Paper JAR once per instance. Merge these keys into the existing PlexonChats config without replacing the working config:

   ```yaml
   dashboard:
     enabled: true
     instance-id: survival
     loopback-port: 8092
     token-file: /etc/example/panel-chat/survival.key
     accept-chat: true
     accept-announcements: true
   ```

6. Start the panel, then Paper, then Velocity if it was stopped during the drain. Confirm panel health, the exact loopback bind, all registered targets, four healthy Minecraft processes, and the unchanged public MOTD and caps. Do not send live test chat or announcements without the operator's test approval or participating players. In a controlled test, prove an incoming public message, one-target routing, a Universal send, the account attribution, and a System announcement. Separately confirm the usual in-game `/u` behavior is intact.

## Rollback

Disable dashboard chat or restore the previous daemon binary/service configuration and prior Paper plugin JARs/config files, using graceful stops and checking the original process state. Existing in-game Universal chat and MiniMOTD do not depend on the Dashboard listener. Do not automatically restore SQLite or world files over newer data. Collect only sanitized status indicators, not chat text or secret material.

## Verification commands

- Web: `npm run lint && npm run typecheck && npm run test && npm run build`
- Daemon: `go vet ./... && go test -race ./...` and the Linux ARM64 embedded binary build.
- Browser and daemon: from repository root, `QA_BINARY=/path/to/local/mcpanel python tools/verify_v6.py --chat-only`. This uses a disposable owner and two synthetic bridge peers; it does not substitute for a controlled Minecraft client test.
- PlexonChats: use the full Java 25 Maven reactor, including the new safe formatting and bridge tests.
