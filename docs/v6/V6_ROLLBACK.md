# Rollback

Keep the previous executable and exact SHA-256 in a root-owned, private rollback directory together with the unit/config backup and consistent SQLite snapshot. Keep the staged candidate separately.

- If no promotion occurred, leave the existing service untouched.
- If startup, TLS or authorised read-only health fails after promotion, recheck production Minecraft state before restarting. Never stop a running instance outside the approved maintenance scope.
- Restore the verified previous binary using a temporary file in the same application directory and atomic rename. Preserve ownership, mode, systemd configuration, Caddy settings and live storage. Restart the panel service and verify its actual public entry point and an authenticated read.
- Both the candidate and previous release support SQLite schema 6. No database downgrade is part of the ordinary rollback. Restoring the preflight database is a separate exceptional recovery action: it can discard newer sessions, audit and instance records. Stop and obtain explicit operator approval before restoring it.
- Do not touch Minecraft data, firewall, TLS, player state, backups or ports during panel rollback.
