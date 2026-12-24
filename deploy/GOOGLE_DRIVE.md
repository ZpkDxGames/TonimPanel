# Optional Google Drive backup destination

This optional integration is disabled by default. Existing local snapshots,
authentication, and Java/Bedrock service state are independent of Drive.
The external read-only Bedrock pilot is not a supported archive source.
Managed Java/Bedrock world snapshots use the existing verified local vault.

## Host activation (after staging and approval)

1. Keep the linked, verified Google owner account configured. No second Google
   identity is accepted. In the **existing** Google Cloud project enable the
   Google Drive API and register the OAuth web client redirect URI
   `https://panel.example.com/api/drive/callback` (replace example with the
   deployed panel's HTTPS origin). The original Google sign-in callback is
   unchanged. In the Cloud project's consent setup include the minimum
   `https://www.googleapis.com/auth/drive.file` scope. Sign-in remains distinct.
   Do not change the app's publication status without owner approval. External
   OAuth applications in Testing generally issue refresh tokens that expire
   after seven days when Drive scope is present. This integration reports the
   known expired/revoked grant as disconnected; reconnect when requested.
2. Provision a **new** random 32-byte encryption key encoded as 64 hex digits.
   For example, as the authorized host operator, create a root-only credential
   directory and write a key using `openssl rand -hex 32` under a restrictive
   umask. Never print the value in logs, chat, Git, or terminal transcript.
   Use a systemd drop-in `LoadCredential=tonimpanel-google-drive-key:/path/to/protected/key`
   and `Environment=PANEL_GOOGLE_DRIVE_ENABLED=1`, or use a protected absolute
   file path in `PANEL_GOOGLE_DRIVE_KEY_FILE` accessible to the daemon. Keep key
   and DB backups separately protected. Losing the key requires reconnecting,
   not deleting local snapshots. Do not reuse the login OAuth secret as this key.
3. Preserve the existing Caddy same-origin shell Referrer-Policy, so the
   authenticated same-origin POST connect form carries Origin. The OAuth
   callback uses no-referrer. If access logging is configured, **redact or omit**
   the query parameters for both OAuth callbacks (codes and state). Do not log
   authorization headers or provider responses. No public listener changes.
4. With verified rollback and maintenance approval, deploy the embedded daemon,
   then sign in to the panel and select **Settings → Google Drive → Connect**.
   Google itself shows the consent. Only the already linked verified account
   can connect. Verify that the newly created private `TonimPanel Backups`
   folder exists in the intended account, initially empty. Test one disposable
   backup first; never automatically transfer a production world.
5. In instance Backups, choose Local + Drive explicitly or Upload to Drive on an
   existing verified local archive. The upload streams the archive to the pinned
   private folder with a stable generated remote ID, name prefixed with the
   instance ID, and records success only if remote ID, ownership, sharing,
   parent, byte count and SHA-256 all match. There is no cloud restore, remote
   deletion, synchronization or automatic retention in this release.

## Failure behavior and limits

- Ordinary local backup creation does not depend on Google. Consistent local
  archive creation requires an offline instance; after the local archive is
  verified the instance lock is released before any remote transfer.
- Single worker; at most four queued/running jobs; 1 MiB resumable chunks,
  approximately 4 MiB/s maximum pacing, 17 GiB upper bound; bounded timeouts
  and retries. The local archive remains usable on any network/quota/checksum
  failure. A worker restart marks outstanding jobs interrupted and never
  automatically transfers private bytes. Retry requires explicit owner action,
  checks the stable persisted remote ID before re-uploading, and does not
  allocate a second remote file. Resumable session URLs stay in memory only.
- The provider may not return SHA-256 for an upload. Such a copy is not marked
  verified; retry reconciles metadata. If a remote copy has unexpected bytes,
  permissions or ownership, there is no automatic overwrite or deletion.
- The folder ID is pinned locally. Renamed, removed or shared destination
  folders fail closed; no automatic permission widening. Restore the private
  folder/name and retry. A new identity cannot replace the pin.
- Disconnect clears the local encrypted Drive refresh token and keeps the
  folder pin/job history. It does not revoke Google sign-in, delete files, or
  revoke the common OAuth client's permissions globally. Google account
  security settings can revoke app access explicitly; that may require
  reconsenting to sign-in. Disconnect is blocked while a transfer/queue is
  active. If Google returns `invalid_grant`, Drive is disconnected locally.
- Dashboard archive/instance removal is blocked while an archive is queued or
  uploading. Uploaded copies are independent; local deletion never removes
  cloud files. There is a bounded 1,000-record history limit. No private folder
  permissions or data are exported by the dashboard API.
- Rollback: disable `PANEL_GOOGLE_DRIVE_ENABLED` and remove the credential
  directive only with normal maintenance approval. Existing OAuth login and
  backups remain. Additive SQLite tables do not change schema user_version.
  Preserve the DB and key in protected rollback storage if reconnecting later.

Official references:
[Drive authorization](https://developers.google.com/workspace/drive/api/guides/api-specific-auth),
[resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads),
[OAuth web server](https://developers.google.com/identity/protocols/oauth2/web-server).
