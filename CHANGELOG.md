# Changelog

All entries below describe panel behavior independently of Minecraft runtime builds and optional plugins.

## 11.1.0 — Nightfall desktop workspace

- Replaces the previous landing and navigation layout with a persistent server-first workspace, contextual instance tools, Network comparison, Host resources and task views, and a dedicated Console.
- Adds original lightweight, decorative world panoramas for Network and the game-instance summaries; imagery is separate from measured data. No live world image generation or fabricated runtime readings.
- Consolidates chart-first telemetry, RAM gauges, real roster/coverage, recent events and existing operational controls into distinct workspaces. The optional operator-defined topology remains explicitly scoped, not verified routing.
- Preserves the existing Go API, authentication, SQLite schema, owner-only action confirmations, local file revision/path guards, optional provider scopes, backup/recovery and independent Bedrock limitations. No new runtime dependency or service.
- See [workspace contract](docs/NIGHTFALL_WORKSPACE.md) and [release and rollback gates](docs/V11.1-RELEASE.md). Source identity alone does not assert a live deployment.

## 11.0.0 — Network Atlas

Promoted from the verified V11.0.0-rc.1 candidate. Stable-source CI, native final artifact smoke, merge, production activation and publication remain separate verification gates.

- New Network Atlas Overview with manual topology annotations, compact list and evidence-first inspector. Manual routes are local display configuration, not discovered or verified links.
- Unified Fleet/instance workspaces, chart-first Metrics/Activity, exact Players directory and native-messaging-style Chat.
- Grouped device-local Settings, responsive anchored overlays, local inbox versus immutable audit, owner device access and sign-in redesign. Native fallback and Google owner-only policy unchanged.
- Integrates V10.6 audit fixes for mobile composer focus, static chart accessibility and route-scoped subscriptions/reads. Removed only proven obsolete helpers; no schema, privilege, new integration or dependency changes.
- Final review qualifies incident coverage for rejected instance identities, retains notification keyboard focus after local removal and keeps all native smoke assertions for V11. Removed only unreachable dialog-inspector styles.
- See [release-candidate verification](docs/V11.0-VERIFICATION.md) and [stable release gates](docs/V11.0-RELEASE.md); neither a public release nor deployment is implied by source promotion.

## 10.5.0 — consolidated operational studio

Consolidates four stacked development slices. Promoted from the verified 10.5.0-rc.1 review; stable-source CI, production activation and release publication remain separately verified.

### Added
- Overview incident lifecycle with observed state, session evidence and raw audit retained; exact operation-stage correlation for new events; five history windows with measured values/gaps/markers.
- Plugin Manager with bounded local JAR metadata/digests, startup evidence, dependency declarations, peer comparison, explicitly reviewed read-only provider advisor and custom pins.
- Recovery Centre separating registered world snapshots, manual-review cold/rollback archive evidence and recorded Drive state; bounded read-only maintenance inventory and dry-run retention preview.
- File Studio with breadcrumbs, filtered explorer, bounded visible directory results, in-session dirty document tabs, syntax highlighting, exact change review and guarded text saves.
- Players inspector with independent named UUID observations and fresh exact gameplay detail even for colliding nicknames; ambiguous/protected identities cannot unlock access changes.

### Correctness and safety
- Coordinated embedded frontend and daemon required: legacy two-field text PUT cannot overwrite a file; revision or create-if-absent is mandatory. Successful save requires readback. No automatic retry, merge or inferred completion.
- Prevent stale session query evidence and stale/unsupported workspace controls from soliciting mutations. Optional provider policy is operator-controlled; managed instance paths cannot authorize external queries.
- New correlation table is additive to SQLite schema 6; immutable legacy audit rows are preserved. No changes to game builds, automatic pruning, live Bedrock runtime, permissions-provider activation or actual Drive upload.

### Verification and rollout
See [release and rollback gates](docs/V10.5-RELEASE.md) and [verification summary](docs/V10.5-VERIFICATION.md). CI, native ARM64 runtime and production rollout are separate gates; publication is not implied.

## 9.5.0 — previous published release

Consolidated V9 appearance, Players, disabled-by-default scoped access, Chat, Activity and V8 recovery/telemetry. See [V9.5 release scope](docs/V9_5_RELEASE.md). The optional LuckPerms bridge stays at its independently versioned 9.5.0.
