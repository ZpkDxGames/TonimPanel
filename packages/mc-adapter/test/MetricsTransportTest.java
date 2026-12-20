package net.tonimpanel.adapter;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

public final class MetricsTransportTest {
    public static void main(String[] args) throws Exception {
        String token = "mcp6_" + "1".repeat(64); // fixed fake value; never valid in production
        var ownerOnly = PosixFilePermissions.fromString("rw-------");
        var root = Files.createTempDirectory("tonim-test-root");
        var secret = Files.createTempFile("tonim-fake-secret", ".txt",
            PosixFilePermissions.asFileAttribute(ownerOnly));
        var requests = new AtomicInteger();
        var sent = new AtomicReference<String>();
        var redirect = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
        try {
            Files.writeString(secret, token);
            check(MetricsTransport.readToken(secret, root).equals(token), "owner-only secret");
            Files.setPosixFilePermissions(secret, PosixFilePermissions.fromString("rw-r-----"));
            fail(() -> MetricsTransport.readToken(secret, root));
            Files.setPosixFilePermissions(secret, ownerOnly);
            var link = root.resolve("credential-link");
            Files.createSymbolicLink(link, secret);
            try { fail(() -> MetricsTransport.readToken(link, root)); }
            finally { Files.deleteIfExists(link); }
            check(MetricsTransport.p95Millis(new long[]{0, 1000000, 8000000, 2000000}) == 8, "nanoseconds to milliseconds");
            String body = MetricsTransport.json("smp", new MetricsTransport.Reading(19.8, 24.5, 33.2, 630, 148));
            server.createContext("/api/internal/adapter/metrics", exchange -> {
                try (exchange) {
                    check(exchange.getRequestMethod().equals("POST"), "method");
                    check(exchange.getRequestHeaders().getFirst("Authorization").equals("Bearer " + token), "auth");
                    check(exchange.getRequestHeaders().getFirst("Content-Type").equals("application/json"), "type");
                    sent.set(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.US_ASCII));
                    if (requests.getAndIncrement() == 0) exchange.sendResponseHeaders(204, -1);
                    else {
                        exchange.getResponseHeaders().set("Location", "/redirected");
                        exchange.sendResponseHeaders(307, -1);
                    }
                }
            });
            server.createContext("/redirected", exchange -> {
                try (exchange) { redirect.incrementAndGet(); exchange.sendResponseHeaders(204,-1); }
            });
            server.createContext("/api/internal/adapter/details", exchange -> {
                try (exchange) {
                    sent.set(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
                    exchange.sendResponseHeaders(204,-1);
                }
            });
            server.start();
            MetricsTransport.send(server.getAddress().getPort(), token, body);
            check(body.equals(sent.get()), "exact contract body");
            fail(() -> MetricsTransport.send(server.getAddress().getPort(), token, body));
            check(redirect.get() == 0, "do not follow redirects");
            Path universe = Path.of("/srv/minecraft/lobby");
            String base = "lobby/dimensions/";
            check("lobby".equals(Details.logicalFolder(universe, universe.resolve("lobby"), "minecraft:overworld")), "legacy direct child");
            for (String dimension : java.util.List.of("overworld", "the_nether", "the_end")) {
                check("lobby".equals(Details.logicalFolder(universe, universe.resolve(base+"minecraft/"+dimension),
                    "minecraft:"+dimension)), "nested builtin " + dimension);
            }
            check("lobby".equals(Details.logicalFolder(universe, universe.resolve(base+"tonim/dungeons/sky"),
                "tonim:dungeons/sky")), "multilevel custom dimension");
            check(Details.logicalFolder(universe, Path.of("/srv/minecraft/lobby_other/lobby/dimensions/minecraft/overworld"),
                "minecraft:overworld") == null, "sibling prefix escape");
            check(Details.logicalFolder(universe, universe.resolve(base+"minecraft/the_end"),
                "minecraft:overworld") == null, "mismatched dimension path");
            check(Details.logicalFolder(universe, universe.resolve(base+"minecraft/overworld"),
                "minecraft:../overworld") == null, "unsafe dimension segments");
            check(Details.logicalFolder(universe, universe, "minecraft:overworld") == null, "container is not a world");
            var details = Details.json("smp", true,
                java.util.List.of(new Details.World("world", "minecraft:overworld", 2, 1),
                    new Details.World("world", "minecraft:the_nether", 3, 0)),
                java.util.List.of(new Details.Player(java.util.UUID.fromString("00000000-0000-0000-0000-000000000001"),
                    "world", 42, 100, 64, -100)));
            check(details.contains("\"worlds_complete\":true") && details.contains("\"ping_ms\":42")
                && details.contains("minecraft:the_nether"), "distinct dimensions under one folder");
            check(!Details.folder("..") && !Details.folder("world/path") && !Details.position(0,4097,0), "detail bounds");
            MetricsTransport.sendDetails(server.getAddress().getPort(), token, details);
            check(details.equals(sent.get()), "separate details endpoint");
            System.out.println("Paper adapter transport checks passed");
        } finally {
            server.stop(0);
            Files.deleteIfExists(secret);
            Files.deleteIfExists(root);
        }
    }
    private static void check(boolean condition, String reason) {
        if (!condition) throw new AssertionError(reason);
    }
    @FunctionalInterface interface Work { void run() throws Exception; }
    private static void fail(Work op) throws Exception {
        try { op.run(); } catch (IOException expected) { return; }
        throw new AssertionError("expected IO failure");
    }
}
