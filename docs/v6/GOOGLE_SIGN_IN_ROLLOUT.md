# TonimPanel owner sign-in rollout

TonimPanel must not receive a Google password, recovery code, or Google
authenticator code. Google sign-in redirects to Google's hosted sign-in
and asks for identity only (`openid email`). The fallback takes the owner's
separate TonimPanel password and TonimPanel authenticator code. The two paths
end in the same existing revocable TonimPanel session.

## Prepare a dedicated Google OAuth client

1. Use the intended owner’s Google account in Google Cloud Console. Choose a
   dedicated project rather than reusing credentials from another app. If the
   console offers **Personal** mode, it limits Google authorization to that
   project creator; selecting it is permanent for that project. Otherwise,
   evaluate an owner-only test setup before exposing the login button.
2. Create a **Web application** OAuth client. Register exactly the panel's
   production HTTPS origin plus `/api/auth/google/callback` as the authorized
   redirect URI. The panel uses its configured public origin, not a forwarding
   header or a URL supplied by the browser. Confirm Google accepts the actual
   host before deploying; do not work around rejection with an unrelated
   redirect or wildcard. The server-side flow does not need a front-end
   JavaScript origin, public key or third-party script.
3. Move the app credential directly to the service's protected configuration;
   never put the secret in chat, screenshots, the repository, the client bundle,
   a command line, or logs. Protect existing owner secrets and the rollback
   snapshot the same way. Google-owned access and refresh tokens are not needed
   after the provider verifies the identity.
4. For this single-owner deployment, only the explicitly linked/pinned Google
   identity may sign in. A verified email alone must not grant a session, and
   a successful sign-in must not create a different TonimPanel owner.

## Configure and link the existing owner

Set `PANEL_GOOGLE_CLIENT_ID` and `PANEL_GOOGLE_OWNER_EMAIL` in the service's
protected environment. Prefer a systemd credential named
`tonimpanel-google-client-secret` backed by a root-only file, or set
`PANEL_GOOGLE_CLIENT_SECRET_FILE` to a protected, service-readable file.
`PANEL_GOOGLE_CLIENT_SECRET` is a protected environment fallback. No secret is
needed in the web assets. `PANEL_OWNER_LOGIN_EMAIL` optionally configures the
local email alias without enabling Google; without it, the configured Google
owner email is also accepted by the normal panel password-and-code form.

On first deployment, leave `PANEL_GOOGLE_OWNER_SUBJECT` unset. Sign into
TonimPanel as the existing owner, open **Active sessions**, and use the **Google
sign-in** section. Enter the TonimPanel password and a fresh TonimPanel
authenticator code. Complete sign-in on Google's site with the configured Google
account. TonimPanel pins the verified Google subject to the current owner after
the callback confirms that the original panel session is still valid. Only then
does unauthenticated **Sign in with Google** appear. An already known verified
subject can be explicitly pinned by the VPS operator instead; do not put it in
the repository. Current TonimPanel username and TOTP keep working either way.

## Owner profile photo

After installing a build with Google avatars, sign in once with the already
linked Google account. Google may ask to share basic profile information again.
The panel uses the verified account's photo only; it does not import the name or
replace the TonimPanel username. The browser loads the picture from the panel's
own authenticated endpoint, not directly from Google. The photo is optional:
missing or unsupported pictures leave initials in place and never prevent
sign-in. The private cache keeps only the verified owner identifier, normalized
image and a freshness timestamp; it does not store Google tokens or photo URLs.
No account re-link or Google Cloud client rotation is needed.

## Stage and verify before changing live access

- Deploy the exact same candidate to an isolated loopback lab first. Verify
  that existing username/password/TOTP still works with Google off. Then test
  the Google flow and negative cases (unapproved users, bad/reused state, wrong
  Google identity, canceled sign-in, token exchange outage, and logout). Use
  disposable lab configuration and never a production database copy with an
  accessible owner session.
- At the proxy, ensure OAuth callback query parameters cannot enter access logs.
  Never put codes, provider errors, state, subject, or credentials in browser
  error details. Keep the public adapter routes blocked as before.
- Keep `Referrer-Policy: same-origin` on the dashboard HTML document and
  `no-referrer` on the API, including the Google callback. Chromium otherwise
  submits the account-link form with an opaque `Origin`, which the panel
  correctly rejects. `same-origin` sends no referrer to Google. Do not accept
  a missing, opaque, or nonmatching `Origin` to work around this.
- Get a fresh private rollback snapshot and an explicit maintenance window.
  The currently deployed daemon supervises Minecraft; restarting it stops that
  fleet. Restore the previously running instances after the approved restart.
- Verify the owner can log in through Google in a fresh browser and sign out.
  Separately confirm that the local fallback still works and can revoke a
  session. Do not remove the fallback before successful owner verification and
  a deliberate separate decision about recovery.

References: [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect),
[Google Auth Platform audience modes](https://support.google.com/cloud/answer/15549945),
and [Google OAuth redirect requirements](https://developers.google.com/identity/protocols/oauth2/web-server).
