# Java recovery after host or TonimPanel restart

TonimPanel persists each managed Java instance’s last intended running state in a private additive SQLite table, `instance_recovery`. This is separate from the existing per-instance process crash retry option.

- A validated owner Start or Restart records running intent; Stop or confirmed Kill records stopped intent. The intent write uses SQLite FULL synchronization on a pinned database connection, then restores the prior synchronization mode.
- A normal daemon shutdown saves worlds and stops tracked children without clearing running intent. On a host crash the intent was already persisted; no shutdown callback is required.
- On first upgrade (or downgrade then re-upgrade), a registered Java instance is initialized from the latest successful owner power action, including accepted stop/kill and retired IDs. Failed or merely requested actions and supervisor-generated restarts do not count. No accepted owner start means offline by default.
- After full daemon initialization and a successful HTTP bind, a single recovery pass starts only registered desired Java instances, using the same validated directory, configuration, executable/JAR, ownership checks and supervised console path as manual Start. Backends start before Velocity with five seconds between attempts.
- An occupied game port, rejected launch, or failed validation is audited and requires inspection. No repeated startup retry loop, no arbitrary shell/JVM process, no authentication bypass. Owner power actions can cancel pending restart; duplicate manual Start is not issued.
- The existing Java crash auto-restart setting remains independent. Native and externally managed Bedrock are not restarted by this recovery pass.

## Deployment and operations

Keep the normal OS security-update policy enabled and the existing systemd daemon unit enabled, with `Restart=on-failure`. This change does not modify package-manager policy, systemd security restrictions, or Bedrock configuration.

Deploy the candidate during an explicit maintenance window: back up the exact current binary and consistent database; verify the backup and check for active players; replace the panel executable; restart only the panel service (its Java children stop gracefully and will be started by the new daemon). Verify the expected recovery audit entries, listener ownership, Java readiness and unaffected Bedrock service. Never force a VPS reboot to test production. For rollback, stop Java gracefully via the existing service lifecycle before swapping to the old executable, then start required Java instances through the ordinary dashboard. The additive table retains schema version 6 and is ignored by older binaries; later accepted dashboard owner power actions supersede the stored state when recovery is reinstalled.

The separate crash retry switch retains its existing bounded behavior; it is not automatically turned on. A deliberately stopped instance remains stopped across updates, even if previously online.
