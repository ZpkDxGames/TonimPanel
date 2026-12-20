package net.tonimpanel.adapter;

import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/** Primitive bounded wire representation. Does not retain any Bukkit objects. */
final class Details {
    static final int MAX_WORLDS = 32;
    static final int MAX_PLAYERS = 128;
    private static final Pattern FOLDER = Pattern.compile("[A-Za-z0-9_.-]{1,100}");
    private static final Pattern DIMENSION = Pattern.compile("[a-z0-9_.-]+:[a-z0-9_./-]+");
    record World(String folder, String dimension, int chunks, int players) {}
    record Player(UUID uuid, String folder, int ping, double x, double y, double z) {}

    private Details() {}

    static boolean folder(String value) {
        return value != null && FOLDER.matcher(value).matches() && !value.equals(".") && !value.equals("..");
    }

    static boolean dimension(String value) {
        return value != null && value.length() <= 128 && DIMENSION.matcher(value).matches();
    }

    /** Pure lexical mapping of Paper's world root and exact namespaced dimension path. */
    static String logicalFolder(Path container, Path path, String dimension) {
        if (!dimension(dimension)) return null;
        String[] key = dimension.split(":", 2);
        String[] components = key[1].split("/", -1);
        if (!folder(key[0])) return null;
        for (String component : components) if (!folder(component)) return null;
        Path root = container.toAbsolutePath().normalize(), world = path.toAbsolutePath().normalize();
        if (!world.startsWith(root) || world.equals(root)) return null;
        Path relative = root.relativize(world);
        String folder = relative.getName(0).toString();
        if (!folder(folder)) return null;
        if (relative.getNameCount() == 1) return folder;

        if (relative.getNameCount() != components.length + 3
                || !relative.getName(1).toString().equals("dimensions")
                || !relative.getName(2).toString().equals(key[0])) return null;
        for (int i = 0; i < components.length; i++) {
            if (!relative.getName(i + 3).toString().equals(components[i])) return null;
        }
        return folder;
    }

    static boolean position(double x, double y, double z) {
        return Double.isFinite(x) && Math.abs(x) <= 30_000_000 && Double.isFinite(y)
            && Math.abs(y) <= 4096 && Double.isFinite(z) && Math.abs(z) <= 30_000_000;
    }

    static String json(String id, boolean complete, List<World> worlds, List<Player> players) {
        if (!MetricsTransport.validId(id) || worlds.size() > MAX_WORLDS || players.size() > MAX_PLAYERS) {
            throw new IllegalArgumentException("invalid details frame");
        }
        var json = new StringBuilder("{\"instance_id\":\"").append(id)
            .append("\",\"worlds_complete\":").append(complete).append(",\"worlds\":[");
        boolean comma = false;
        for (World world : worlds) {
            if (!folder(world.folder()) || !dimension(world.dimension()) || world.chunks()<0 || world.players()<0) {
                throw new IllegalArgumentException("invalid world");
            }
            if (comma) json.append(',');
            comma = true;
            json.append("{\"folder\":\"").append(world.folder()).append("\",\"dimension\":\"").append(world.dimension())
                .append("\",\"loaded_chunks\":").append(world.chunks()).append(",\"players\":").append(world.players()).append('}');
        }
        json.append("],\"players\":[");
        comma = false;
        for (Player player : players) {
            if (player.uuid() == null || !folder(player.folder()) || player.ping()<0
                    || !position(player.x(),player.y(),player.z())) {
                throw new IllegalArgumentException("invalid player");
            }
            if (comma) json.append(',');
            comma = true;
            json.append("{\"uuid\":\"").append(player.uuid()).append("\",\"world_folder\":\"").append(player.folder())
                .append("\",\"ping_ms\":").append(player.ping())
                .append(String.format(Locale.ROOT, ",\"x\":%.4f,\"y\":%.4f,\"z\":%.4f}", player.x(), player.y(), player.z()));
        }
        return json.append("]}").toString();
    }
}
