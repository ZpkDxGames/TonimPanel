# Studio decisions

- The supplied release archive is the local baseline. No upstream history, production host or remote is involved.
- The owner brief takes priority for typography, colors, phase order and docs/ui. Existing UI guardrails keep runtime dependencies unchanged. Use native dialog, headless repository primitives and browser motion instead of installing another UI framework.
- Inter Latin variable 5.3.2 from Fontsource (OFL, license bundled) replaces Jakarta. gzip -nc measured 48,370 versus 27,371 bytes (+20,999 asset bytes, zero JS). JetBrains Mono is already bundled.
- Preserve the prepaint script and accent tests. The html element holds color mode and accent, the root node exposes data-theme with the resolved color mode.
- The release uses a CSP allowing inline style properties for existing chart geometry and virtualization. No policy change or new injected stylesheet is required.
- Keep /health for daemon diagnostics. /metrics hosts the lazy history workspace. Pinned instances sort first. Shared query and socket behavior remain intact.
- Use Vite dev-only ?studioStream=1 on a console for an isolated 10,000-line read-only stream. Live mode uses the existing single subscription and bounded buffer. Suggestions use local nonsensitive history and help/list. Topology groups roles, without inferring proxy routing.
- Live charts use the existing stream. Other ranges retain the original query, including 6h. Process history is scoped to the open tab. Host-wide history is never labeled as per-instance data.
- Player heads use monograms. No latency, per-event actor, or session IP is exposed. Gamerules depend on native management, independently of the optional loopback adapter. Pending rule values are local overlays, discarded on failure.
- Restore reuses the guarded stop dialog, requires a fresh stopped reading and an exact name, and reports request/acknowledgement without invented percentages. JAR Active denotes enablement. The existing upload endpoint accepts JARs only.
- Login keeps username and password mounted for a single unchanged authentication request. The six visual OTP cells use one native input for autofill, paste and backspace. Native Web Animations samples the requested spring constants. CSS handles entrance motion and reduced motion.
- The build-only Vite text transform rewrites four hardcoded vendor error-decoder links to offline diagnostic labels before chunk hashing. Error codes, asset paths and the Go embed directory remain unchanged.
- Use fixed geometry for ordinary unwrapped console lines. Wrapped lines, stack traces and interruption dividers use measured rows. Page Up and End move synchronously to avoid inertial scrolling re-pausing the live tail.
- The requested light warning token remains available for graphics. Text warnings use a darker alias to meet AA on tinted surfaces.
