# V9.3 player access candidate — verification

Based on V9.2 (`release/v9-2-players`), with the new optional scoped access
capabilities reviewed under ADR-024. This is **not a production activation**.

## Results

- Frontend: strict TypeScript, Biome lint (no errors/warnings), Vite build,
  260 Vitest tests including exact shared access fixtures and rejection tests.
- Backend: targeted race tests for whitelist path confinement, strict request
  validation, owner and revision protection, atomic write/re-read, Web API
  authorization, audit, and the bounded permissions transport. Native embedded
  binary build, Go vet and static Linux ARM64 cross-build passed. Native ARM64
  **execution** is deferred to the release target gate.
- Full local Go race suite: existing Unix-domain socket pilot tests cannot bind
  in the managed executor; all other packages passed. Run the complete
  unmodified suite in GitHub CI before marking the draft candidate verified.
- Browser: authenticated disposable instance; no external traffic, CSP
  exceptions or page errors. Synthetic roster/provider fixtures exercise
  right-click/keyboard actions, exact identity, confirm/cancel, protected
  owner, duplicate name rejection, rank diff, provider unavailable, conflict,
  uncertain acknowledgement without retry, verified whitelist add/remove,
  dark/light and 320–1440 px dialogs. V9.2 directory plus V9.1/V8.1–4 inherited
  browser suites passed (including 320–1920 px layout, shared cache, idle/stale
  readings, retained chart extrema, notifications and power safeguards).
- JVM bridge compilation: JDK25, actual Paper API 26.3.build.223-stable,
  LuckPerms API 5.5, Gson 2.14.0. 50 JVM checks passed (41 protocol/policy/framing and 9 shared real service
  transition pre/postconditions, including unrelated-node preservation,
  revision conflicts and protected identities).
  Exact compatibility on Paper 26.4.1 with LuckPerms Bukkit 5.5.95 is an
  independent activation gate. The official Paper 26.4.1 server binary download
  timed out; the cached disposable Paper 26.3 #222 boot discovered the verified
  LuckPerms 5.5.95 and bridge JARs, but LuckPerms could not load its runtime
  libraries due blocked dependency downloads and never registered its API.
  No real provider mutations were verified; the shared pre/postcondition
  fixture checks do not execute live LuckPerms storage. Do not install or enable the new
  bridge on the live server before controlled validation. Test scripts:
  `packages/luckperms-bridge/test/run.sh` and `test/runtime_smoke.py` (requires
  explicit EULA acceptance and independently verified runtime artifacts).

## Deployment boundary

Read-only environment inspection confirmed the existing Velocity whitelist uses
one name per line plus a comment; it already has file mode 0600, directory mode
0700 and service-owner ownership. No permission relaxation is needed. The
installed LuckPerms uses H2 and its public API, not a database edit, is the
integration path. Actual group names, all protected identities, and real join
and rank behavior must be independently reviewed before activating optional
providers. Existing authentication, players, worlds and plugins remain intact.

The consolidated V9 dashboard may be deployed with both providers disabled.
Use [the activation runbook](../deploy/PLAYER_ACCESS.md) in a separately
approved release window. No VPS files, accounts, service configuration,
firewall rules, or processes were modified by the V9.3 development work.
