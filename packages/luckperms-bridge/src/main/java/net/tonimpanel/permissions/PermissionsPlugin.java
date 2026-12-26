package net.tonimpanel.permissions;

import net.luckperms.api.LuckPerms;
import org.bukkit.plugin.java.JavaPlugin;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Set;
import java.util.concurrent.*;

/** Disabled by default. A single purpose, authenticated, IPv4 loopback listener. */
public final class PermissionsPlugin extends JavaPlugin {
    private volatile ServerSocket server;
    private Thread acceptor;
    private ThreadPoolExecutor workers;
    private ScheduledThreadPoolExecutor expiry;
    private final Set<Socket> clients=ConcurrentHashMap.newKeySet();

    @Override public void onEnable() {
        saveDefaultConfig();
        if (!getConfig().getBoolean("enabled",false)) {
            getLogger().info("LuckPerms bridge disabled; no listener started.");
            return;
        }
        try {
            String instance=getConfig().getString("instance-id","");
            int port=getConfig().getInt("port",8093);
            if (!Protocol.matches(Protocol.INSTANCE,instance) || port<1024 || port>65535) throw new IOException("Invalid local configuration");
            String secret=secret(getConfig().getString("secret-file",""));
            RolePolicy policy=new RolePolicy(getConfig().getString("roles.visitor",""),getConfig().getString("roles.friend",""),
                getConfig().getString("roles.bestfriend",""),getConfig().getStringList("baseline-groups"),
                getConfig().getStringList("protected-groups"),getConfig().getStringList("protected-uuids"));
            LuckPerms api=getServer().getServicesManager().load(LuckPerms.class);
            if (api==null) throw new IOException("LuckPerms API unavailable");
            LuckPermsService service=new LuckPermsService(api,this,policy);
            server=new ServerSocket();
            server.setReuseAddress(false);
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"),port),16);
            workers=new ThreadPoolExecutor(2,2,0L,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(8),
                daemonFactory("tonimpanel-permissions-worker"),new ThreadPoolExecutor.AbortPolicy());
            expiry=new ScheduledThreadPoolExecutor(1,daemonFactory("tonimpanel-permissions-expiry"));
            expiry.setRemoveOnCancelPolicy(true);
            acceptor=daemonFactory("tonimpanel-permissions-accept").newThread(() -> accept(instance,secret,service));
            acceptor.start();
            getLogger().info("LuckPerms bridge listening privately. Every read and write rechecks the configured role policy.");
        } catch (Exception ignored) {
            close();
            getLogger().warning("LuckPerms bridge unavailable: check the explicit instance, role/protection mapping, private secret and local port.");
        }
    }
    static String secret(String file) throws IOException {
        Path path=Path.of(file);
        if (!path.isAbsolute() || !Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS))
            throw new IOException("Invalid secret file");
        Set<PosixFilePermission> permissions=Files.getPosixFilePermissions(path,LinkOption.NOFOLLOW_LINKS);
        if (!permissions.contains(PosixFilePermission.OWNER_READ) ||
            permissions.stream().anyMatch(p->p.name().startsWith("GROUP_") || p.name().startsWith("OTHERS_")))
            throw new IOException("Secret file must be private");
        try (InputStream input=Files.newInputStream(path,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)) {
            byte[] data=input.readNBytes(257);
            if (data.length>256) throw new IOException("Invalid secret");
            String token=new String(data,StandardCharsets.US_ASCII).strip();
            if (!Protocol.matches(Protocol.TOKEN,token)) throw new IOException("Invalid secret");
            return token;
        }
    }
    private static ThreadFactory daemonFactory(String name) {
        return runnable -> {
            Thread thread=new Thread(runnable,name);
            thread.setDaemon(true);
            return thread;
        };
    }
    private void accept(String instance,String secret,LuckPermsService service) {
        ServerSocket listener=server;
        while (listener!=null && !listener.isClosed()) {
            Socket socket;
            try { socket=listener.accept(); }
            catch (IOException ignored) { break; }
            if (!socket.getInetAddress().equals(listener.getInetAddress())) { closeSocket(socket); continue; }
            clients.add(socket);
            long start=System.nanoTime();
            ScheduledFuture<?> timer;
            try {
                timer=expiry.schedule(() -> closeSocket(socket),6700,TimeUnit.MILLISECONDS);
            } catch (RejectedExecutionException ignored) {
                clients.remove(socket); closeSocket(socket); continue;
            }
            try {
                workers.execute(() -> {
                    try { serve(socket,instance,secret,service,start); }
                    finally { timer.cancel(false); clients.remove(socket); closeSocket(socket); }
                });
            } catch (RejectedExecutionException ignored) {
                timer.cancel(false); clients.remove(socket); closeSocket(socket);
            }
        }
    }
    static byte[] readFrame(Socket socket,long deadline) throws IOException {
        InputStream input=socket.getInputStream();
        byte[] prefix=readExact(socket,input,4,deadline);
        int length=ByteBuffer.wrap(prefix).getInt();
        if (length<=0 || length>Protocol.MAX_REQUEST) throw new IOException("Frame length");
        return readExact(socket,input,length,deadline);
    }
    private static byte[] readExact(Socket socket,InputStream input,int length,long deadline) throws IOException {
        byte[] data=new byte[length];
        int offset=0;
        while (offset<length) {
            long millis=TimeUnit.NANOSECONDS.toMillis(deadline-System.nanoTime());
            if (millis<=0) throw new SocketTimeoutException();
            socket.setSoTimeout((int)Math.min(millis+1,1500));
            int read=input.read(data,offset,length-offset);
            if (read<0) throw new EOFException();
            offset+=read;
        }
        return data;
    }
    private void serve(Socket socket,String instance,String secret,LuckPermsService service,long start) {
        try {
            byte[] input=readFrame(socket,start+TimeUnit.MILLISECONDS.toNanos(1600));
            Protocol.Request request=Protocol.decode(input,instance,secret);
            Object result=service.execute(request,start);
            byte[] payload=Protocol.encode(result);
            DataOutputStream out=new DataOutputStream(socket.getOutputStream());
            out.writeInt(payload.length);
            out.write(payload);
            out.flush();
        } catch (Exception ignored) {
            // Malformed, unauthenticated, interrupted, oversize, or timed out:
            // close this connection without disclosing identities or secrets.
        }
    }
    private static void closeSocket(Socket socket) {
        try { socket.close(); } catch (IOException ignored) { }
    }
    private void close() {
        ServerSocket listener=server;
        server=null;
        if (listener!=null) try { listener.close(); } catch (IOException ignored) { }
        for (Socket socket:clients) closeSocket(socket);
        clients.clear();
        if (workers!=null) workers.shutdownNow();
        if (expiry!=null) expiry.shutdownNow();
    }
    @Override public void onDisable() { close(); }
}
