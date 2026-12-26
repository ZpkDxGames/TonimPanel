# V9.5 consolidated candidate verification

This report is for the isolated candidate, not a production deployment.

## Integrated verification

| Gate | Outcome |
| --- | --- |
| TypeScript, Biome lint, Vitest and Vite | PASS; 278 tests in 22 files |
| Embedded Linux x86-64 build and Go vet | PASS |
| Go race and contract fixture suite | PASS on GitHub's standard runner; local sandbox cannot create the Unix sockets used by the private-pilot tests |
| ARM64 cross-build and isolated native execution | Required on the exact release head; the first consolidated candidate passed the native Ubuntu ARM64 workflow, with checksum verification, embedded shell, owner password/TOTP, secure cookie flags, default-disabled access, cross-site rejection, logout, clean shutdown and DB integrity |
| V8.1–V8.4 inherited browser regressions | PASS |
| V9.1 design foundation and appearance | PASS |
| V9.2 Players identity, coverage, accessibility and virtualization | PASS |
| V9.3 authenticated access UI and synthetic providers | PASS |
| V9.4 Chat, Activity and exact player handoff | PASS |
| Real disposable chat gateway with loopback peers | PASS; styled inbound/targeted dispatch, safe resend, broadcast, unknown acknowledgement, history clear |
| Inherited Drive backup interface | PASS; local archival path with simulated separate Drive endpoints, no real Google requests or uploads |
| Inherited live telemetry and Java fixture | PASS; synchronized host and instance footprint, actual dimension/storage fixtures, unavailable states and session expiry |
| Bedrock rejected-profile recovery | PASS; untrusted staging executable rejected, Java remains available |
| Bedrock real dual-world positive runtime | NOT RUN; this isolated cloud workspace lacks the approved system-owned executable fixture; existing independent worker stays unchanged |

## Exact optional-provider runtime

The standalone LuckPerms bridge was compiled against the official Paper 26.3
build.223, LuckPerms 5.5 and Gson API interfaces and checked on real **Paper
26.4.1 build 90 + LuckPerms Bukkit 5.5.95**, in fresh private loopback fixture
servers with no production state. The initial runtime found a legitimate
additional direct `default` membership. V9.5 preserves it as a reviewed
baseline, prevents it from being assigned as a higher rank, checks that its
unrelated-node digest is unchanged (or that the precise authorized
default-as-Visitor demotion materializes it), and refuses irregular default
nodes, conflicting higher roles, protected/privileged identities and stale
revisions. Both exact role mapping shapes are tested independently. No real
players, existing LuckPerms databases or production credentials were used.

## UI preflight

- PASS: real API or explicitly marked synthetic disposable fixtures; unknown
  readings, transition, stale and unavailable states stay explicit.
- PASS: cancel-first power/access confirmations, exact identity, pending action
  lock, verified results and no automatic ambiguous resends.
- PASS: restrained shared visual tokens, route geometry, loading skeletons,
  readable labels, aligned resource tracks and stable numeric formatting.
- PASS: dark/light desktop and narrow layouts from 320 to 1920 CSS pixels;
  measured/virtualized lists, no document overflow, modal focus return,
  keyboard/touch alternatives, reduced motion and emulated keyboard shrink.
- PASS: chart units, gap handling, scaled/zoomed view and accessible samples.
- NOT RECERTIFIED: full physical-device/screen-reader/200% browser zoom audit
  and an independent 10,000-line console throughput benchmark. The existing
  bounded virtual console is unchanged.

The provider smoke test is separate from the production authorization gate:
synthetic users and groups cannot establish the actual deployed group mapping.
Native CI establishes architecture/runtime compatibility in an ephemeral runner,
not availability of the owner's VPS, recovery of currently running instances,
actual Drive consent or an external Minecraft client join. See
[V9.5 rollout checklist](V9_5_RELEASE.md) and [optional access](../deploy/PLAYER_ACCESS.md).
