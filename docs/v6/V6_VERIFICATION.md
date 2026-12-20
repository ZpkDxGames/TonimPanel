# TonimPanel v6 verification

## Commands
```sh
cd apps/web
npm ci
npm run lint && npm run typecheck && npm run build
pnpm install --frozen-lockfile
pnpm test
cd ../daemon
go test -race -count=1 ./...
go vet ./...
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o mcpanel-linux-arm64 ./cmd/mcpanel
```

Check the locked versions in the root README. Browser verification should use the built daemon behind the same-origin loopback fixture, not the interactive demo. Production tests must be read-only.

## Acceptance checklist

- Same-origin authentication, expired session, explicit logout and blocked unauthenticated requests.
- Main workspace, all navigation arrangements, dark/light and reduced motion; no horizontal overflow, unexpected console errors or external asset loads.
- Real bounded telemetry, genuine no-data states and reconnect after a socket outage; network and threshold contract tests.
- Disposable-instance lifecycle, console and backup checks; destructive tests never target live production records.
- Validate audited dependencies, protected file paths, legacy contracts and the static ARM64 binary.

Final results and private deployment evidence are recorded after testing. The verification accompanying the supplied demo archive is not evidence of a production rollout.

## Recorded build verification

The release candidate uses Go 1.27.5, Node 24.24.0 and the frozen lockfiles.
Clean npm install, lint (zero warnings/errors), strict TypeScript, Vite build,
52 Vitest tests (including 41 shared fixture tests), all nine race-tested Go
packages, go vet, installer syntax and a static AArch64 build passed. The
production npm and pnpm audits reported no known vulnerabilities. npm
configuration, Vite module directives and other dependency notices are not
lint warnings.

The real-daemon browser test in `tools/verify_v6.py` uses disposable Java,
a disposable TOTP owner and a Caddy-equivalent TLS/CSP loopback proxy.
Run it from the repository root with `QA_BINARY` set to the native embedded
binary. `CHROMIUM_EXECUTABLE` is optional. The test requires Python Playwright
and pexpect, Chromium, OpenSSL and a JDK. Do not point it at production.

The browser exercises sign-in and explicit logout, ignored production demo
override, actual discovered inventory and one telemetry socket, 10,000
console lines with a bounded DOM, keyboard context menu, wrong-name
force-kill rejection, canceled and confirmed graceful Stop, and disposable
backup creation, listing, verification, rename, clone and clone deletion.
It also exercises settings persistence, all four workspace routes at five
widths in both themes with reduced motion, auth expiry, reconnect and
current-device session management. The strict policy does not allow eval.

## Unified v6 follow-up verification

The unified build runs 74 Vitest checks, including 22 route mappings.
The production assets contain only the v6 shell, its bundled typography,
and lazy v6 tool components. Direct routes and saved bookmark URLs use
the same root; browser history, theme and navigation state remain intact.
The regression harness covers real instance creation and native
administration entry points, compact missing values, browser-only icon
and threshold preferences, and retirement of old static worker caches
without disturbing unrelated caches. It continues to exercise secure
auth, console, backup and deployment checks using disposable data only.
