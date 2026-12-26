package net.tonimpanel.permissions;

import com.google.gson.FieldNamingPolicy;
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.Strictness;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.Pattern;

final class Protocol {
    static final int MAX_REQUEST = 8192;
    static final int MAX_REPLY = 512 << 10;
    static final Gson GSON = new GsonBuilder().serializeNulls()
        .setFieldNamingPolicy(FieldNamingPolicy.LOWER_CASE_WITH_UNDERSCORES).create();
    static final Pattern INSTANCE = Pattern.compile("^[a-z0-9][a-z0-9_-]{0,62}$");
    static final Pattern UUID_PATTERN = Pattern.compile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$");
    static final Pattern NAME = Pattern.compile("^[A-Za-z0-9_]{1,16}$");
    static final Pattern REVISION = Pattern.compile("^[a-f0-9]{64}$");
    static final Pattern TOKEN = Pattern.compile("^[A-Za-z0-9_-]{32,128}$");
    static final Pattern GROUP = Pattern.compile("^[a-z0-9_-]{1,64}$");
    static final Set<String> ROLE_IDS = Set.of("visitor","friend","bestfriend");

    record Request(int version, String token, String operation, String instanceId, String uuid,
                   String name, String revision, String role, boolean confirm) { }
    record Role(String id, String label, String group) { }
    record Context(String key, String value) { }
    record NodeView(String kind, String key, boolean value, List<Context> contexts, String expiresAt, String source) { }
    record View(String instanceId, String uuid, String name, String status, String message, String revision,
                String role, List<Role> roles, List<NodeView> nodes) { }
    record Result(String outcome, String message, View view) { }

    static boolean matches(Pattern p, String s) { return s != null && p.matcher(s).matches(); }
    static boolean constantTime(String supplied, String expected) {
        return supplied != null && MessageDigest.isEqual(supplied.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
    }
    static Request decode(byte[] input, String expectedId, String secret) throws IOException {
        if (input.length == 0 || input.length > MAX_REQUEST) throw new IOException("Invalid request");
        String content = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(input)).toString();
        // Flat, strict envelope: no unknown/duplicated keys, coercions or nested input.
        Map<String,Object> values = new HashMap<>();
        try (JsonReader reader = new JsonReader(new StringReader(content))) {
            reader.setStrictness(Strictness.STRICT);
            reader.beginObject();
            while (reader.hasNext()) {
                String key = reader.nextName();
                if (values.containsKey(key)) throw new IOException("Invalid request");
                switch (key) {
                    case "version" -> {
                        if (reader.peek() != JsonToken.NUMBER) throw new IOException("Invalid version");
                        values.put(key, reader.nextInt());
                    }
                    case "confirm" -> {
                        if (reader.peek() != JsonToken.BOOLEAN) throw new IOException("Invalid confirmation");
                        values.put(key, reader.nextBoolean());
                    }
                    case "role","revision" -> {
                        if (reader.peek() == JsonToken.NULL) { reader.nextNull(); values.put(key,null); }
                        else values.put(key, string(reader));
                    }
                    case "token","operation","instance_id","uuid","name" -> values.put(key,string(reader));
                    default -> throw new IOException("Invalid field");
                }
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT || values.size() != 9) throw new IOException("Invalid request");
        } catch (IllegalArgumentException | IllegalStateException ex) { throw new IOException("Invalid request"); }
        Request r = new Request((int)values.get("version"), (String)values.get("token"), (String)values.get("operation"),
            (String)values.get("instance_id"), (String)values.get("uuid"), (String)values.get("name"),
            (String)values.get("revision"), (String)values.get("role"), (boolean)values.get("confirm"));
        if (r.version != 1 || !matches(TOKEN,r.token) || !constantTime(r.token,secret) ||
            !expectedId.equals(r.instanceId) || !matches(UUID_PATTERN,r.uuid) || !matches(NAME,r.name)) throw new IOException("Rejected request");
        if ("read".equals(r.operation) && !r.confirm && r.role == null && r.revision == null) return r;
        if ("change".equals(r.operation) && r.confirm && r.role != null && ROLE_IDS.contains(r.role) && matches(REVISION,r.revision)) return r;
        throw new IOException("Rejected operation");
    }
    private static String string(JsonReader reader) throws IOException {
        if (reader.peek() != JsonToken.STRING) throw new IOException("Invalid string");
        return reader.nextString();
    }
    static View unavailable(Request r, String status, String message) {
        return new View(r.instanceId,r.uuid,r.name,status,message,null,null,List.of(),List.of());
    }
    static Result uncertain() {
        return new Result("uncertain","Change could not be verified. Re-read permissions before deciding; do not retry automatically.",null);
    }
    static byte[] encode(Object result) throws IOException {
        byte[] data = GSON.toJson(result).getBytes(StandardCharsets.UTF_8);
        if (data.length <= 0 || data.length > MAX_REPLY) throw new IOException("Result too large");
        return data;
    }
}
