# TonimPanel v6 integration

The dedicated feature branch starts at the published `main` snapshot. The approved React 19 design is integrated into the Vite web app and embedded in the Go binary. Node is not needed on the VPS. Existing management pages remain accessible for file, configuration and mod workflows, so installing the workspace does not remove those operator capabilities.

## Compatibility

The starting branch supports SQLite schema 5. The previously deployed release supports schema 6, which adds session metadata and management. Carry forward its storage, session routes, session revocation, tests, and instance launch repair behavior instead of downgrading or resetting the live database. Authentication is still the single-owner Argon2id plus TOTP flow and same-origin cookie. Profile identity is the authenticated username; photo and email are not supplied by the backend. No third-party sign-in is introduced.

The approved v6 workspace uses its bundled Inter, Manrope and JetBrains Mono fonts, custom chart presentation, Radix interactions and explicitly requested resource warning bands. Existing main application libraries remain in place for legacy routes; shared security, payload validation, and bounded stream requirements still apply.

## Supported data and actions

| Capability | Integration source | Availability boundary |
| --- | --- | --- |
| Identity, login, session expiry and logout | Existing authenticated daemon; HTTP-only cookie and existing 2FA | Authenticated username; no external photo/email source |
| Host metrics and charts | Authenticated shared telemetry feed and bounded history | Missing values and sample gaps stay unavailable; no fake zeros or rates |
| Instance discovery and runtime | Authenticated daemon summaries; IDs and names come from the daemon | Deep tick metrics depend on enrollment/availability; no assumed production fixture IDs |
| Power and console | Existing supervisor routes and authenticated console stream | Server validations, command limits, explicit confirmation and offline states remain |
| Player management | Existing native management protocol | Supported records/actions only while source is connected; not a source for skins, coordinates or complete game statistics |
| Vault and world inventory | Existing host jail and new opt-in v6 vault view | Real archive IDs, labels and verification status; new v6 archive creation requires an offline instance; loaded dimensions/players and unavailable sizes are not guessed |
| Activity | Authenticated audit records, service lifecycle markers and browser-session resource/TPS pressure episodes | No inferred network instability or achievements. The native player-count series can show measured count changes, not per-player join/departure identities. |
| Advanced configuration | Existing operator pages | File manager, configuration, gamerules and mod workflows are not replaced with demo controls |

No production configuration, credentials, database, live server domains, or real player records belong in the repository. A preview fixture is available only through an explicit development configuration.


## Explicit gaps

- World folder discovery and backup counts are real. Per-world disk sizes,
  dimension-specific player counts and loaded/chunk state have no source in
  this integration; instance filesystem consumption, runtime Java version
  and proxy latency are also unavailable where not reported.
- The owner account supports username and session metadata, not provider
  avatars or email. Player names and available permissions come from the
  management protocol; skin, coordinates, ping and detailed stats are
  not invented. Native runtime connectivity depends on instance support.
- A fresh browser accumulates live second-resolution history. The persisted
  fallback is completed minute rollups; it cannot reconstruct historical
  one-second network/disk rates or historical player counts.

## Unified v6 follow-up

The first deployed version selected a second React entry for paths such
as `/instances`, `/activity` and `/preferences`. Those entries are now
aliases into the same v6 application. The old shell, styles, fonts and
dependencies are removed from source and production output. Settings,
gamerules, JAR management, text files, owner sessions and instance
creation now render inside the v6 navigation using the same authenticated
Go API. Missing readings remain unavailable, shown as compact dashes
instead of repeated prose in dense cards. Planned offline state is not
a warning. No server or database code changes are required for this pass.
