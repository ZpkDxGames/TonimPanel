# Optional plugin provider mappings (V10.2)

The advisor is read-only and **disabled by default**. V10.2 includes an initial Modrinth metadata provider only. No existing instance, plugin, project or private artifact has a preconfigured mapping. A mapping is not an update instruction.

Set `PANEL_PLUGIN_ADVISOR_CONFIG` to an absolute path in a trusted, daemon-readable operator configuration directory **outside managed server directories and the web file jail**. Use a single-link regular file owned by the daemon effective UID with exactly mode `0600`. The managed-instance boundary comes from `PANEL_INSTANCES_DIR`; the provider integration refuses ambiguous or unverified boundaries, symlink paths, editable managed paths, and any config parent not owned by root or the daemon or writable by a group/other account. Legitimate separate filesystems are supported if their identities establish the boundary; ambiguous same-device mount aliases are rejected. This is read once when the daemon starts. Missing or unset path disables checking; invalid entries fail closed. To change policy, arrange a separately approved daemon reload/restart; do not upload this file using the dashboard.

Example (placeholders only; not valid actual provider IDs/hashes unless verified independently):

```json
{
  "enabled": true,
  "bindings": [
    {
      "sha256": "<exact local installed JAR SHA-256 in lowercase hex>",
      "platform": "paper",
      "minecraft": "26.4.1",
      "pinned": false,
      "project_id": "<exact eight-character Modrinth project ID>",
      "installed_version_id": "<exact eight-character Modrinth release ID>",
      "installed_sha512": "<verified provider file SHA-512 in lowercase hex>",
      "channel": "release"
    },
    {
      "sha256": "<exact local custom JAR SHA-256 in lowercase hex>",
      "platform": "paper",
      "minecraft": "26.4.1",
      "pinned": true
    }
  ]
}
```

Review provenance by confirming the actual local SHA-256 and SHA-512 independently against an authoritative release artifact, then verify the project ID and release ID. Use an exact Minecraft target and platform, never a proxy software version. No version inference from filenames. Paper, Fabric and NeoForge currently have target-version support in the panel; a Velocity entry without an exact Minecraft target remains unsupported. Project IDs must be canonical IDs, not names or arbitrary URLs. A custom port such as locally built FAWE RC2 should remain explicitly pinned (or entirely unmapped). Pins forbid provider access even when the integration is disabled. Hash changes require fresh operator review and a new mapping. For each SHA-256/platform/target combination only one entry is permitted.

An explicit Check action makes one HTTPS GET to the fixed Modrinth API origin, requesting the reviewed project and exact loader/game-version tags. It does not send installed filenames, private checksums, local labels or credentials. Results cache briefly, are rate limited and bounded; redirects are rejected. The provider's installed release must also appear in the returned exact-compatibility list with the reviewed SHA-512. Metadata alone is not proof of authenticity, runtime health or upgrade safety. The chosen candidate is a strictly newer publication in the explicitly selected channel (`release`, `beta`, or `alpha`), never inferred from version strings. Ambiguous identity, missing tags, missing hashes, ambiguous primary files, invalid URLs and request failure are not a recommendation. Any release or dependency information is displayed as untrusted text, not rendered Markdown/HTML.

"Current" means no newer listed publication in the selected channel with exact tags, not globally latest. Nonmatching and untagged versions are not assumed incompatible. Candidate dependency records are declarations, not resolved or installed dependencies. No automatic downloads, substitutions, toggles, file mutations, installation, restarts or rollback are performed by this advisor. Review candidate files, dependent plugins and compatibility in an isolated lab and authorize a deployment separately.

Provider specification: https://docs.modrinth.com/api/operations/getprojectversions/
