# TonimPanel

A single-owner Minecraft and host management panel for Ubuntu 24.04 ARM64. One static Go executable serves an embedded React and TypeScript application. Caddy terminates HTTPS and forwards same-origin requests to the loopback listener.

- Sign in with Argon2id password verification and mandatory TOTP.
- Monitor live host telemetry and seven days of SQLite history.
- Supervise Java servers (Vanilla, Paper, Fabric and NeoForge) and Velocity proxies. Review crashes and search a virtualized 10,000-line console.
- Manage players through Mojang’s native JSON-RPC 2.0 Management Protocol on compatible servers.
- Manage files, settings, JARs and world backups with Linux `openat2` confinement. Restore worlds offline. Only install trusted JARs, which run with the service account’s privileges.
- Review audit history. An optional authenticated loopback adapter supplies deeper game metrics.

## Build and verify

Use Linux, Go 1.27.5, Node.js 24.24.0 and pnpm 11.25.0. Build the web app first so the Go embed target contains the production assets. Race tests need a C compiler. The static runtime requires neither Node.js nor a C runtime.

```bash
cd apps/web
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
cd ../daemon
go test -race -count=1 ./...
go vet ./...
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o mcpanel ./cmd/mcpanel
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o mcpanel-linux-arm64 ./cmd/mcpanel
cd ../..
bash -n deploy/install-or-update.sh
```

The binaries are in `apps/daemon/`. See [deployment and owner setup](deploy/README.md) for Java, systemd, data directories and Caddy, and [API contracts](contracts/README.md) for fixtures and optional adapter enrollment.

## v6 workspace

The v6 React workspace uses the same daemon, cookie and reverse proxy as
the existing operator pages. Advanced instance and file tools remain
available from the workspace. No external font or icon service is required.

See the [integration report](docs/v6/V6_INTEGRATION_REPORT.md),
[verification](docs/v6/V6_VERIFICATION.md),
[deployment checklist](docs/v6/V6_DEPLOYMENT_REPORT.md) and
[rollback procedure](docs/v6/V6_ROLLBACK.md).

All dashboard entry paths use the v6 workspace. Existing bookmarks are
translated into the corresponding v6 route. The previous React shell and
its styles are not built. The v6 entry retains the authenticated maintenance
screens without reloading the application. A one-time retirement worker
removes only old TonimPanel static caches from returning browsers.
