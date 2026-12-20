# TonimPanel Paper adapter

Optional, read-only collector for Paper 26.3 with Java 25. It publishes one-minute TPS, average MSPT, nearest-rank p95 MSPT from Paper's recent nonzero tick-time samples, and totals of loaded full chunks and entities across Paper worlds. It does not control servers or expose an HTTP listener. By default it does not report player information.

- Build from this directory with Java 25 and Maven: `mvn clean package`. Output: `target/tonimpanel-paper-adapter-6.0.0.jar`. Paper API is provided by the server, not bundled.
- Plan deployment separately. Enable `PANEL_ADAPTER_PORT` for the daemon on a free loopback port (example 8091). Caddy must **not** proxy to that port. Using the same daemon data directory and service identity, run `mcpanel init-adapter INSTANCE_ID` to create a unique protected adapter enrollment; it does not print the token. Do not rotate or overwrite an existing enrollment without a rollback plan.
- The plugin's generated config needs only `instance-id`, `port`, and the absolute `secret-file` path to an owner-readable regular file (0400 or 0600) **outside** the server's working tree. Do not put the token in config, command-line arguments, managed Minecraft files, demos, or backup shares. Any credential copy needed for a distinct Java UID must be provisioned securely, owned by that UID, and tracked for rotation.
- The existing default direct-process driver starts Java under the panel user unless separately configured; processes and plugins under the same UID can read one another's accessible files. Separate files and listener tokens limit accidental disclosure, **not** process isolation. Install only on trusted workloads; don't treat this integration as a security boundary between untrusted plugins.
- Put the JAR into the approved Paper instance's plugins directory only during a planned rollout. Restart that instance explicitly, verify its published metrics and existing management functions, then remove the JAR and restore prior configuration on rollback. No Velocity/Bedrock JAR is installed by this module.
- Samples are taken synchronously every 40 game ticks, one send at a time on a background thread. No retries are queued; the daemon expires readings after 10 seconds. A stopped or unhealthy sender leaves measurements missing. No outgoing traffic other than fixed IPv4 loopback.

An optional `publish-details: true` explicitly allows a compatible daemon to receive at most 32 loaded Bukkit worlds and 128 online players' UUIDs, observed world folder basenames, ping, and position. It does not send account names, addresses, history, or credentials in the JSON. For private or shared servers, review the dashboard's authorized audiences before enabling it. This stream uses a separate bounded sender, so an older daemon rejecting details does not interfere with the six-field metrics stream. Only direct children of Paper’s configured world container can be matched to TonimPanel folder names. Nested dimensions or paths outside that container make the worlds list partial and are not guessed; player arrays may be partial and are never the source of authoritative player count.

The standard Java-only transport tests do not require a Paper runtime:
```sh
out=$(mktemp -d)
javac -d "$out" src/main/java/net/tonimpanel/adapter/{MetricsTransport,Details}.java test/MetricsTransportTest.java
java -cp "$out" net.tonimpanel.adapter.MetricsTransportTest
```

[Paper 26.3 Bukkit metrics](https://jd.papermc.io/paper/26.3/org/bukkit/Bukkit.html) · [Paper 26.3 world metrics](https://jd.papermc.io/paper/26.3/org/bukkit/World.html) · [Paper Java/build setup](https://docs.papermc.io/paper/dev/project-setup/)
