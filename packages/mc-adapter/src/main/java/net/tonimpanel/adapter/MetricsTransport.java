package net.tonimpanel.adapter;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

final class MetricsTransport {
    private static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9_-]{0,62}");
    private static final Pattern TOKEN = Pattern.compile("mcp6_[0-9a-f]{64}");
    private static final Set<PosixFilePermission> OWNER_ONLY = Set.of(
        PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);

    record Reading(double tps, double average, double p95, long chunks, long entities) {}

    private MetricsTransport() {}

    static boolean validId(String id) { return id != null && ID.matcher(id).matches(); }

    static String readToken(Path input, Path serverRoot) throws IOException {
        if (!input.isAbsolute()) throw new IOException("use an absolute secret file path");
        Path path = input.normalize();
        if (!path.equals(path.toRealPath()) || path.startsWith(serverRoot.toRealPath())
                || !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("secret must be a regular non-symlink file outside the server tree");
        }
        var perms = Files.getPosixFilePermissions(path, LinkOption.NOFOLLOW_LINKS);
        if (!perms.contains(PosixFilePermission.OWNER_READ) || !OWNER_ONLY.containsAll(perms)) {
            throw new IOException("secret must have mode 0400 or 0600");
        }
        try (InputStream stream = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
            byte[] bytes = stream.readNBytes(80);
            try {
                String token = new String(bytes, StandardCharsets.US_ASCII).stripTrailing();
                if (bytes.length >= 80 || !TOKEN.matcher(token).matches()) {
                    throw new IOException("invalid adapter secret");
                }
                return token;
            } finally {
                Arrays.fill(bytes, (byte) 0);
            }
        }
    }

    static double p95Millis(long[] timings) {
        long[] valid = Arrays.stream(timings).filter(t -> t > 0).sorted().toArray();
        if (valid.length == 0) return Double.NaN;
        int index = (int) Math.ceil(valid.length * 0.95) - 1;
        return valid[index] / 1_000_000.0;
    }

    static String json(String id, Reading reading) {
        if (!validId(id) || !valid(reading.tps(), 10_000)
                || !valid(reading.average(), 3_600_000) || !valid(reading.p95(), 3_600_000)
                || reading.chunks() < 0 || reading.entities() < 0) {
            throw new IllegalArgumentException("invalid reading");
        }
        return String.format(Locale.ROOT,
            "{\"instance_id\":\"%s\",\"tps\":%.6f,\"mspt_avg\":%.6f,\"mspt_p95\":%.6f,\"loaded_chunks\":%d,\"entity_count\":%d}",
            id, reading.tps(), reading.average(), reading.p95(), reading.chunks(), reading.entities());
    }

    private static boolean valid(double value, double max) {
        return Double.isFinite(value) && value >= 0 && value <= max;
    }

    static void send(int port, String token, String json) throws IOException {
        sendTo(port, token, json, "/api/internal/adapter/metrics");
    }

    static void sendDetails(int port, String token, String json) throws IOException {
        sendTo(port, token, json, "/api/internal/adapter/details");
    }

    private static void sendTo(int port, String token, String json, String endpoint) throws IOException {
        if (port < 1024 || port > 65535 || !TOKEN.matcher(token).matches()) {
            throw new IOException("invalid adapter configuration");
        }
        var target = URI.create("http://127.0.0.1:" + port + endpoint);
        var connection = (HttpURLConnection) target.toURL().openConnection(Proxy.NO_PROXY);
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(1000);
            connection.setReadTimeout(1500);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (var stream = connection.getOutputStream()) { stream.write(bytes); }
            if (connection.getResponseCode() != 204) {
                throw new IOException("daemon did not accept the adapter reading");
            }
        } finally {
            connection.disconnect();
        }
    }
}
