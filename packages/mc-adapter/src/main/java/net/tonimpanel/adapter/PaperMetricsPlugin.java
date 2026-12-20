package net.tonimpanel.adapter;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;

/** Paper only: gather a small immutable reading on the server thread, never do network I/O there. */
public final class PaperMetricsPlugin extends JavaPlugin {
    private ExecutorService sender;
    private BukkitTask cadence;
    private BukkitTask detailsCadence;
    private ExecutorService detailsSender;
    private final AtomicBoolean detailsPending = new AtomicBoolean();
    private final AtomicBoolean pending = new AtomicBoolean();
    private boolean reportedFailure;
    private static final long PERIOD_TICKS = 40;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        final String id = getConfig().getString("instance-id", "");
        final int port = getConfig().getInt("port", 8091);
        final String token;
        try {
            if (!MetricsTransport.validId(id) || port < 1024 || port > 65535) {
                throw new IOException("missing or invalid instance ID or port");
            }
            token = MetricsTransport.readToken(Path.of(getConfig().getString("secret-file", "")), Path.of("."));
        } catch (IOException | IllegalArgumentException | UnsupportedOperationException | SecurityException ignored) {
            getLogger().warning("Metrics adapter disabled: verify instance ID, port, and external owner-only secret.");
            getServer().getPluginManager().disablePlugin(this);
            return;
        }
        sender = Executors.newSingleThreadExecutor(task -> {
            Thread thread = new Thread(task, "tonimpanel-metrics");
            thread.setDaemon(true);
            return thread;
        });
        cadence = getServer().getScheduler().runTaskTimer(this, () -> sample(id, port, token), 20, PERIOD_TICKS);
        if (getConfig().getBoolean("publish-details", false)) {
            detailsSender = Executors.newSingleThreadExecutor(task -> {
                Thread thread = new Thread(task, "tonimpanel-details");
                thread.setDaemon(true);
                return thread;
            });
            detailsCadence = getServer().getScheduler().runTaskTimer(
                this, () -> sampleDetails(id, port, token), 40, PERIOD_TICKS);
        }
    }

    private void sample(String id, int port, String token) {
        if (!pending.compareAndSet(false, true)) return;
        try {
            var tps = Bukkit.getTPS();
            if (tps.length == 0) { pending.set(false); return; }
            double p95 = MetricsTransport.p95Millis(Bukkit.getTickTimes());
            if (!Double.isFinite(p95)) { pending.set(false); return; }
            long chunks = 0, entities = 0;
            for (var world : Bukkit.getWorlds()) {
                chunks += world.getChunkCount();
                entities += world.getEntityCount();
            }
            var body = MetricsTransport.json(id,
                new MetricsTransport.Reading(tps[0], Bukkit.getAverageTickTime(), p95, chunks, entities));
            sender.execute(() -> {
                try {
                    MetricsTransport.send(port, token, body);
                    reportedFailure = false;
                } catch (IOException ignored) {
                    if (!reportedFailure) {
                        getLogger().warning("TonimPanel is not accepting adapter readings; metrics will expire until connectivity returns.");
                        reportedFailure = true;
                    }
                } finally {
                    pending.set(false);
                }
            });
        } catch (IllegalArgumentException | RejectedExecutionException ignored) {
            pending.set(false);
        }
    }

    private void sampleDetails(String id, int port, String token) {
        if (!detailsPending.compareAndSet(false, true)) return;
        try {
            var worlds = new ArrayList<Details.World>();
            var players = new ArrayList<Details.Player>();
            var byId = new HashMap<java.util.UUID, String>();
            var dimensions = new HashSet<String>();
            var seenPlayers = new HashSet<java.util.UUID>();
            boolean complete = true;
            int examined = 0;
            Path worldContainer = Bukkit.getWorldContainer().toPath().toAbsolutePath().normalize();
            for (var world : Bukkit.getWorlds()) {
                if (examined++ == Details.MAX_WORLDS) {
                    complete = false;
                    break;
                }
                String dimension = world.getKey().toString();
                String folder = Details.logicalFolder(worldContainer, world.getWorldPath(), dimension);
                int chunks = world.getChunkCount(), playersInWorld = world.getPlayerCount();
                if (folder == null || chunks < 0 || chunks > 10_000_000
                        || playersInWorld < 0 || playersInWorld > 1_000_000
                        || !dimensions.add(folder + ":" + dimension)) {
                    complete = false;
                    continue;
                }
                byId.put(world.getUID(), folder);
                worlds.add(new Details.World(folder, dimension, chunks, playersInWorld));
            }
            examined = 0;
            for (var player : Bukkit.getOnlinePlayers()) {
                if (examined++ == Details.MAX_PLAYERS) {
                    break;
                }
                String folder = byId.get(player.getWorld().getUID());
                var point = player.getLocation();
                int ping = player.getPing();
                if (folder == null || ping < 0 || ping > 3_600_000 || !Details.position(point.getX(), point.getY(), point.getZ())
                        || !seenPlayers.add(player.getUniqueId())) {
                    continue;
                }
                players.add(new Details.Player(player.getUniqueId(), folder, ping, point.getX(), point.getY(), point.getZ()));
            }
            String body = Details.json(id, complete, worlds, players);
            detailsSender.execute(() -> {
                try { MetricsTransport.sendDetails(port, token, body); }
                catch (IOException ignored) { /* Optional receiver may be absent; base metrics remain independent. */ }
                finally { detailsPending.set(false); }
            });
        } catch (IllegalArgumentException | RejectedExecutionException ignored) {
            detailsPending.set(false);
        }
    }

    @Override
    public void onDisable() {
        if (cadence != null) cadence.cancel();
        if (detailsCadence != null) detailsCadence.cancel();
        if (detailsSender != null) detailsSender.shutdownNow();
        if (sender != null) sender.shutdownNow();
    }
}
