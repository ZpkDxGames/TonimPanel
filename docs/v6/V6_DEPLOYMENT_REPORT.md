# TonimPanel v6 deployment checklist

Build the verified commit in the documented order: install dependencies with a frozen lockfile, run typecheck/lint/test, build the SPA, then run daemon race tests, vet, build a native test binary and a static Linux ARM64 artifact. Record the commit and SHA-256 before transfer. Verify the target architecture and digest on the host before staging.

1. Inspect current service state, operating user, private data and instance paths, existing unit and the HTTPS endpoint. Record the exact current executable digest.
2. Save a root-only copy of the executable and relevant configuration and an integrity-checked SQLite online backup. Do not copy only the live SQLite main file while WAL is in use.
3. Stage the candidate separately. Prefer an isolated loopback-only test daemon using disposable state or an isolated copy, with no live instance root, real adapter or public listener. Prove the real backend, authentication gates and browser flows with disposable data first.
4. Check the live instance states again immediately before promotion. The panel supervisor owns Minecraft children and shuts them down when the daemon exits. A live Java process or additional process in the panel cgroup is a stop condition. Require a maintenance decision; never stop those instances as a test.
5. Verify the currently installed binary still matches the preflight digest; preserve the existing environment, proxy, unit, owners and permissions. Promote only the checked binary with a same-filesystem atomic replacement. Do not re-run a broad installer on a configured host merely to replace the executable.
6. Check systemd, the expected executable digest, public HTTPS, expected asset contents, authorisation on a protected endpoint and authenticated read-only health/instances. Do not use SPA fallback HTTP 200 as a health probe.
7. Restore the previous executable atomically if a critical check fails. Do not restore the database by default; read [rollback](V6_ROLLBACK.md). Record actual results privately.

This document does not by itself attest that a production rollout occurred. Record concrete results separately and share private host details only with the operator.
