# Recovery catalogue manifest (operator configuration)

The external catalogue is read-only and disabled unless the daemon operator explicitly sets `PANEL_RECOVERY_CATALOG` to an absolute, locally trusted JSON manifest. The daemon checks the path boundary against `PANEL_INSTANCES_DIR`. It never scans backup directories for unlisted files and does not accept a path, manifest, or root from an HTTP client. Keep the manifest outside all managed Minecraft trees and outside the archive roots.

## Trust and setup

- The manifest must be a regular file owned by the daemon's effective account with exactly mode `0600` and a single hard link. Do not store passwords, tokens, signed URLs, file paths, or private personal information in an archive's human-readable label or reason.
- Use a dedicated archive directory per root, which must neither contain nor be contained by the managed server root. Absolute configured paths and every relative artifact path are opened on pinned directory descriptors, with no following symlinks, magic links, or mount crossings. This conservative version requires a single root filesystem; separate mounted volumes and bind mounts are not supported. Roots must not overlap.
- Artifact paths are relative to their registered root, with no traversal, and must identify an archive or database backup (supported suffixes include `.tar.zst`, `.tar.gz`, `.tgz`, `.zip`, `.tar`, `.tar.xz`, `.zst`, `.sqlite`, `.sqlite3`, `.db` and `.sql.gz`). The daemon observes size and modification time with non-reading file descriptors; hard-linked files, devices, directories, and symlinks are not measured.
- The catalogue is bounded at 256 KiB of manifest content, eight roots and 200 records. All keys shown below are required; extra, duplicate or null keys, unsafe paths, invalid attestation, and malformed, truncated or oversized manifests are rejected. No partial records from malformed manifests are published.
- `scope` identifies the operator's classification: `instance` is a full-instance cold archive with a specific instance ID and explicit operator-attested verification; `panel` is a panel/database rollback archive with an empty instance ID; `external` identifies other explicitly registered operator-managed archives. None is registered for automatic restore.
- `created_at` and `modified_at` are RFC 3339 timestamps (UTC recommended), and `bytes` is a positive integer. Capture `modified_at` with the filesystem's actual available precision; a size or modification-time mismatch marks the record changed. `operator_attested` means a human or trusted operator-managed process separately verified the exact backup, recorded its SHA-256 and verification time, and took responsibility for the classification. It is not a new verification performed by TonimPanel. If false, leave `verified_at` empty and either supply an independently recorded SHA-256 or leave `sha256` empty. Verification time must not precede creation or declared modification.
- Pins and protection are explicit operator metadata, not a filesystem retention rule. This catalogue exposes no delete, import, download, extraction, repair, or restore action. Existing registered world-backup management remains separate.

## Synthetic example

The path, byte count, timestamps and digest below are illustrative fixtures, not production values. Replace every declared observation with separately measured and reviewed values before configuring a real record.

```json
{
  "version": 1,
  "roots": [
    {"id": "cold", "path": "/srv/operator-archives"}
  ],
  "entries": [
    {
      "id": "smp-pre-upgrade",
      "label": "SMP pre-upgrade",
      "instance_id": "smp",
      "scope": "instance",
      "root": "cold",
      "artifact": "smp/pre-upgrade.tar.zst",
      "created_at": "2026-01-10T12:00:00Z",
      "modified_at": "2026-01-10T12:04:00.123456789Z",
      "reason": "Cold snapshot before release",
      "bytes": 1048576,
      "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verified_at": "2026-01-10T12:05:00Z",
      "operator_attested": true,
      "pinned": true,
      "protected": true
    },
    {
      "id": "panel-rollback",
      "label": "Panel rollback",
      "instance_id": "",
      "scope": "panel",
      "root": "cold",
      "artifact": "panel/rollback.tar.zst",
      "created_at": "2026-01-10T12:00:00Z",
      "modified_at": "2026-01-10T12:00:00Z",
      "reason": "Operator-managed rollback copy",
      "bytes": 1048576,
      "sha256": "",
      "verified_at": "",
      "operator_attested": false,
      "pinned": false,
      "protected": true
    }
  ]
}
```

## Reading a result

- **Present:** regular-file measured bytes and modification time equal declarations. This does not validate the recorded digest or the recoverability of the archive.
- **Missing:** the exact registered file was not found in its pinned directory.
- **Changed:** measured bytes or modification timestamp no longer match.
- **Unavailable:** a directory or path was rejected, changed during observation, was unreadable, or could not be measured safely.

The reported SHA-256 is always the declared metadata. A historic operator attestation is not presented as current verification if the file is missing, changed, or unavailable. No root path, artifact basename or real filesystem path appears in the API result. Catalogue-level status is incomplete if any registered file or root cannot be confirmed. Every entry has manual-review-only eligibility regardless of its status; a separate controlled recovery plan is needed before any restore.
