package net.tonimpanel.permissions;

import net.luckperms.api.LuckPerms;
import net.luckperms.api.model.PermissionHolder;
import net.luckperms.api.model.data.DataMutateResult;
import net.luckperms.api.model.group.Group;
import net.luckperms.api.model.user.User;
import net.luckperms.api.node.Node;
import net.luckperms.api.node.types.InheritanceNode;
import net.luckperms.api.node.types.PermissionNode;
import net.luckperms.api.query.QueryOptions;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.locks.ReentrantLock;

/** All LuckPerms storage I/O happens on bounded bridge workers, never the game tick. */
final class LuckPermsService {
    private static final int MAX_NODES = 1024, MAX_POLICY_NODES = 4096;
    private final LuckPerms api;
    private final JavaPlugin plugin;
    private final RolePolicy policy;
    private final ReentrantLock operations = new ReentrantLock();
    // A save that failed after in-memory mutation is not automatically retried.
    // While the future is pending or failed, all role writes are disabled.
    private volatile CompletableFuture<Void> pendingSave;
    private volatile boolean manualReviewRequired;
    private volatile UUID uncertainUser;

    LuckPermsService(LuckPerms api, JavaPlugin plugin, RolePolicy policy) {
        this.api=api; this.plugin=plugin; this.policy=policy;
    }

    static final class Deadline {
        final long end;
        Deadline(long start) { end = start + TimeUnit.MILLISECONDS.toNanos(5900); }
        long remaining() throws TimeoutException {
            long left = end-System.nanoTime();
            if (left <= 0) throw new TimeoutException();
            return left;
        }
        <T> T waitFor(Future<T> future) throws Exception {
            return future.get(remaining(),TimeUnit.NANOSECONDS);
        }
    }
    record PlayerState(boolean operator, boolean online) { }
    record Loaded(User user, boolean cleanup) { }
    record Review(Protocol.View view, List<InheritanceNode> roleNodes, String preservation,
                  String preservationWithDefault) { }

    Object execute(Protocol.Request request, long acceptedAt) {
        Deadline deadline = new Deadline(acceptedAt);
        boolean locked = false;
        Loaded loaded = null;
        try {
            // A single read/write transaction gate serializes bridge operations;
            // no second bridge mutation can overtake a revision check.
            locked = operations.tryLock(deadline.remaining(),TimeUnit.NANOSECONDS);
            if (!locked) throw new TimeoutException();
            loaded = known(request,deadline);
            if (loaded == null) {
                Protocol.View view = Protocol.unavailable(request,"unknown_identity","Exact UUID and nickname were not verified in LuckPerms.");
                return request.operation().equals("read") ? view : new Protocol.Result("unknown_identity",view.message(),view);
            }
            User user = loaded.user();
            Review review = inspect(request,user,deadline);
            if (request.operation().equals("read")) return review.view();
            return change(request,user,review,deadline);
        } catch (Exception e) {
            Protocol.View view = Protocol.unavailable(request,"unavailable","Permission data could not be verified within the bridge bounds.");
            return request.operation().equals("read") ? view : new Protocol.Result("unavailable",view.message(),view);
        } finally {
            if (loaded != null && loaded.cleanup() && (!saveUnverified() || !loaded.user().getUniqueId().equals(uncertainUser))) {
                try { api.getUserManager().cleanupUser(loaded.user()); }
                catch (RuntimeException ignored) { /* Provider owns cache lifetime; never retry a write. */ }
            }
            if (locked) operations.unlock();
        }
    }

    private Loaded known(Protocol.Request request, Deadline deadline) throws Exception {
        UUID id = UUID.fromString(request.uuid());
        var users=api.getUserManager();
        // Neither lookup creates a LuckPerms account. Require both directions to
        // match a known identity before loading any user data.
        UUID found = deadline.waitFor(users.lookupUniqueId(request.name()));
        String name = deadline.waitFor(users.lookupUsername(id));
        if (!id.equals(found) || name == null || !name.equalsIgnoreCase(request.name())) return null;
        boolean alreadyLoaded=users.isLoaded(id);
        User user=deadline.waitFor(users.loadUser(id));
        if (!id.equals(user.getUniqueId()) || user.getUsername() == null || !name.equalsIgnoreCase(user.getUsername())) {
            if (!alreadyLoaded) users.cleanupUser(user);
            return null;
        }
        return new Loaded(user,!alreadyLoaded);
    }

    private boolean saveUnverified() {
        CompletableFuture<Void> pending=pendingSave;
        return manualReviewRequired || pending != null && (!pending.isDone() || pending.isCompletedExceptionally() || pending.isCancelled());
    }
    private PlayerState playerState(UUID id, Deadline deadline) throws Exception {
        // Bukkit API access is restricted to the main thread. This task only
        // checks existing operator UUIDs/current presence, never blocks on LP.
        Future<PlayerState> check=Bukkit.getScheduler().callSyncMethod(plugin, () ->
            new PlayerState(Bukkit.getOperators().stream().anyMatch(player -> id.equals(player.getUniqueId())),
                Bukkit.getPlayer(id)!=null));
        return deadline.waitFor(check);
    }
    private static void addBounded(List<Node> out, Collection<Node> nodes, int max) {
        if (nodes.size() > max - out.size()) throw new IllegalStateException("Node bound");
        out.addAll(nodes);
    }
    private static List<Node> direct(PermissionHolder holder) {
        List<Node> nodes=new ArrayList<>();
        addBounded(nodes,holder.data().toCollection(),MAX_POLICY_NODES);
        addBounded(nodes,holder.transientData().toCollection(),MAX_POLICY_NODES);
        return nodes;
    }
    private static boolean safeText(String value,int max) {
        return value != null && !value.isEmpty() && value.getBytes(StandardCharsets.UTF_8).length <= max &&
            value.codePoints().noneMatch(Character::isISOControl);
    }
    private static List<Protocol.Context> contexts(Node node) {
        if (node.getContexts().size()>32) throw new IllegalStateException("Context bound");
        List<Protocol.Context> contexts=new ArrayList<>();
        for (var context : node.getContexts()) {
            if (!safeText(context.getKey(),128) || !safeText(context.getValue(),256)) throw new IllegalStateException("Context bound");
            contexts.add(new Protocol.Context(context.getKey(),context.getValue()));
        }
        contexts.sort(Comparator.comparing(Protocol.Context::key).thenComparing(Protocol.Context::value));
        return List.copyOf(contexts);
    }
    private static Protocol.NodeView nodeView(Node node,String source) {
        if (!safeText(node.getKey(),256)) throw new IllegalStateException("Node bound");
        String kind=node instanceof InheritanceNode ? "group" : node instanceof PermissionNode ? "permission" : "other";
        return new Protocol.NodeView(kind,node.getKey(),node.getValue(),contexts(node),
            node.hasExpiry()?node.getExpiry().toString():null,source);
    }
    private static String fingerprintNode(Node node) {
        // Meta/prefix/suffix keys contribute to revision but are not exposed as
        // permission entries. JSON preserves context delimiters unambiguously.
        if (!safeText(node.getKey(),1024)) throw new IllegalStateException("Node bound");
        return Protocol.GSON.toJson(List.of(node.getType().toString(),node.getKey(),node.getValue(),contexts(node),
            node.hasExpiry()?node.getExpiry().toString():"permanent"));
    }
    private static boolean privileged(Node node) {
        if (!node.getValue() || !(node instanceof PermissionNode permission)) return false;
        if (RolePolicy.privilegedPermission(permission.getPermission())) return true;
        Collection<String> shorthand=node.resolveShorthand();
        return shorthand.size()>256 || shorthand.stream().anyMatch(RolePolicy::privilegedPermission);
    }
    private int rankOf(String group) {
        String role=policy.roleFor(group);
        return role == null ? 0 : switch (role) { case "bestfriend" -> 2; case "friend" -> 1; default -> 0; };
    }
    private boolean groupPolicy(List<String> fingerprint) {
        int total=0;
        boolean safe=true;
        for (String groupName : new TreeSet<>(policy.allowed)) {
            Group group=api.getGroupManager().getGroup(groupName);
            if (group==null) { safe=false; continue; }
            List<Node> nodes=direct(group);
            total+=nodes.size();
            if (total>MAX_POLICY_NODES) throw new IllegalStateException("Group bound");
            for (Node node : nodes) {
                fingerprint.add("group:"+groupName+":"+fingerprintNode(node));
                if (privileged(node)) safe=false;
                if (node instanceof InheritanceNode parent &&
                    (!policy.allowedGroup(parent.getGroupName()) || rankOf(groupName)<rankOf(parent.getGroupName()))) safe=false;
            }
        }
        return safe;
    }
    private static boolean permanentMembership(Node node, int storage) {
        return storage==0 && node.getValue() && !node.hasExpiry() && node.getContexts().isEmpty();
    }
    private static boolean defaultMembership(InheritanceNode group) {
        return "default".equals(group.getGroupName());
    }
    private boolean mutableRoleNode(Node node,int storage) {
        return node instanceof InheritanceNode group && !defaultMembership(group) &&
            policy.roleFor(group.getGroupName())!=null && permanentMembership(node,storage);
    }
    private Review inspect(Protocol.Request request,User user,Deadline deadline) throws Exception {
        PlayerState player=playerState(user.getUniqueId(),deadline);
        List<String> fingerprint=new ArrayList<>();
        fingerprint.add("identity:"+user.getUniqueId()+":"+user.getUsername().toLowerCase(Locale.ROOT));
        fingerprint.add("primary:"+user.getPrimaryGroup());
        fingerprint.add("operator:"+player.operator());
        fingerprint.add("online:"+player.online());
        for (Protocol.Role role : policy.roles) fingerprint.add("role:"+role.id()+":"+role.group());
        for (String group : policy.allowed) fingerprint.add("allowed:"+group);

        boolean protectedUser = player.operator() || policy.protectedUuids.contains(user.getUniqueId()) ||
            !policy.allowedGroup(user.getPrimaryGroup());
        List<String> preserved=new ArrayList<>();
        preserved.add("identity:"+user.getUniqueId()+":"+user.getUsername().toLowerCase(Locale.ROOT));
        preserved.add("operator:"+player.operator());
        boolean policySafe=groupPolicy(preserved);
        fingerprint.addAll(preserved);
        List<Node> normal=List.copyOf(user.data().toCollection()), trans=List.copyOf(user.transientData().toCollection());
        if (normal.size()+trans.size()>MAX_POLICY_NODES) throw new IllegalStateException("User bound");
        List<InheritanceNode> roles=new ArrayList<>();
        List<Protocol.NodeView> shown=new ArrayList<>();
        Set<String> directView=new HashSet<>();
        boolean hasPersistedDefault=false;
        for (int i=0;i<2;i++) {
            for (Node node : i==0?normal:trans) {
                String raw=(i==0?"normal:":"transient:")+fingerprintNode(node);
                fingerprint.add(raw);
                if (!mutableRoleNode(node,i)) preserved.add(raw);
                if (privileged(node)) protectedUser=true;
                if (node instanceof InheritanceNode group) {
                    if (!policy.allowedGroup(group.getGroupName())) protectedUser=true;
                    if (defaultMembership(group)) {
                        // The default group must already be a reviewed lowest
                        // rank or baseline. Never remove a materialized default
                        // node or hide it from the unrelated-node digest.
                        if (!permanentMembership(node,i)) protectedUser=true;
                        else hasPersistedDefault=true;
                    } else if (policy.roleFor(group.getGroupName()) != null) {
                        // Only explicit, permanent, positive, globally scoped
                        // persisted role memberships can be edited.
                        if (!mutableRoleNode(node,i)) protectedUser=true;
                        else roles.add(group);
                    }
                }
                if (node instanceof PermissionNode || node instanceof InheritanceNode) {
                    Protocol.NodeView view=nodeView(node,"direct");
                    String key=Protocol.GSON.toJson(view);
                    if (directView.add(key)) shown.add(view);
                }
            }
        }
        if (roles.size()>1) protectedUser=true;
        String role=roles.size()==1?policy.roleFor(roles.getFirst().getGroupName()):null;
        // An explicitly mapped default/Visitor is the baseline rank.
        // All contextual, transient, negative and expiring role assignments
        // were rejected above; two non-default roles remain ambiguous.
        if (role==null && roles.isEmpty() && "visitor".equals(policy.roleFor("default"))) role="visitor";

        QueryOptions active=user.getQueryOptions();
        for (QueryOptions options : List.of(active,QueryOptions.nonContextual())) {
            Collection<Group> inherited=user.getInheritedGroups(options);
            if (inherited.size()>MAX_POLICY_NODES) throw new IllegalStateException("Inheritance bound");
            for (Group group : inherited) {
                fingerprint.add("inherited-group:"+group.getName());
                if (!policy.allowedGroup(group.getName())) protectedUser=true;
                for (Node node : direct(group)) if (privileged(node)) protectedUser=true;
            }
        }
        Collection<Node> inherited=user.resolveInheritedNodes(active);
        if (inherited.size()>MAX_POLICY_NODES) throw new IllegalStateException("Inheritance bound");
        Set<String> inheritedView=new HashSet<>();
        for (Node node : inherited) {
            fingerprint.add("effective:"+fingerprintNode(node));
            if (privileged(node)) protectedUser=true;
            if (node instanceof PermissionNode || node instanceof InheritanceNode) {
                if (directView.contains(Protocol.GSON.toJson(nodeView(node,"direct")))) continue;
                Protocol.NodeView view=nodeView(node,"inherited");
                if (inheritedView.add(Protocol.GSON.toJson(view))) shown.add(view);
            }
        }
        var effective=user.getCachedData().getPermissionData(active).getPermissionMap();
        if (effective.size()>MAX_POLICY_NODES) throw new IllegalStateException("Permission bound");
        for (var entry : effective.entrySet()) {
            fingerprint.add("resolved:"+entry.getKey()+":"+entry.getValue());
            if (Boolean.TRUE.equals(entry.getValue()) && RolePolicy.privilegedPermission(entry.getKey())) protectedUser=true;
        }
        if (shown.size()>MAX_NODES || fingerprint.size()>MAX_POLICY_NODES*4) throw new IllegalStateException("Permission bound");
        shown.sort(Comparator.comparing(Protocol.NodeView::source).thenComparing(Protocol.NodeView::kind)
            .thenComparing(Protocol.NodeView::key).thenComparing(view -> Protocol.GSON.toJson(view)));
        fingerprint.add("policy-safe:"+policySafe);
        fingerprint.add("protected:"+protectedUser);
        String revision=hash(fingerprint);
        String preservation=hash(preserved);
        String preservationWithDefault=null;
        if (!hasPersistedDefault && "visitor".equals(policy.roleFor("default"))) {
            // Demoting to default/Visitor can materialize a previously implicit
            // default membership. Only the exact positive, permanent, global
            // node added by that authorized transition may change this digest.
            List<String> withDefault=new ArrayList<>(preserved);
            withDefault.add("normal:"+fingerprintNode(InheritanceNode.builder("default").build()));
            preservationWithDefault=hash(withDefault);
        }
        boolean editable=policySafe && !protectedUser && !saveUnverified();
        String message=saveUnverified()?"Prior change is unconfirmed; verify manually before any further writes.":
            !policySafe?"Role mapping or inherited permissions require manual review.":
            protectedUser?"Protected identity, contextual role, or privileged/unmapped permission detected.":
            player.online()?"Verified identity; inherited nodes reflect the current online context.":
            "Verified identity; inherited nodes reflect LuckPerms static offline context.";
        var view=new Protocol.View(request.instanceId(),request.uuid(),user.getUsername(),editable?"ready":"protected",
            message,revision,role,policy.roles,List.copyOf(shown));
        // Reject excessive payloads even before allowing a mutation.
        Protocol.encode(view);
        return new Review(view,List.copyOf(roles),preservation,preservationWithDefault);
    }
    private static String hash(List<String> entries) throws Exception {
        Collections.sort(entries);
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
            Protocol.GSON.toJson(entries).getBytes(StandardCharsets.UTF_8)));
    }

    private Protocol.Result change(Protocol.Request request, User user, Review review, Deadline deadline) {
        Protocol.View before=review.view();
        Protocol.Result rejection=RoleTransition.precheck(request,before);
        if (rejection!=null) return rejection;
        boolean touched=false;
        try {
            UUID actual=deadline.waitFor(api.getUserManager().lookupUniqueId(request.name()));
            if (!user.getUniqueId().equals(actual) || user.getUsername()==null || !user.getUsername().equalsIgnoreCase(request.name()))
                return new Protocol.Result("unknown_identity","Identity changed before applying the role.",null);
            // Recheck after asynchronous identity checks, immediately before edits.
            Review fresh=inspect(request,user,deadline);
            if (!fresh.view().status().equals("ready"))
                return new Protocol.Result("protected",fresh.view().message(),fresh.view());
            if (!before.revision().equals(fresh.view().revision()))
                return new Protocol.Result("conflict","Permissions changed since confirmation. Review the current state.",fresh.view());
            String target=policy.groupFor(request.role());
            deadline.remaining();
            // Add first to avoid dropping all memberships, then remove only
            // the one inspected persisted role node. Baseline/other nodes stay.
            InheritanceNode selected=InheritanceNode.builder(target).build();
            touched=true;
            uncertainUser=user.getUniqueId();
            DataMutateResult added=user.data().add(selected);
            if (!added.wasSuccessful() && added!=DataMutateResult.FAIL_ALREADY_HAS) throw new IllegalStateException("Permission edit rejected");
            for (InheritanceNode old : fresh.roleNodes()) {
                if (!old.getGroupName().equals(target) && !user.data().remove(old).wasSuccessful()) throw new IllegalStateException("Permission edit changed");
            }
            // The stored primary group may control TAB and other display
            // systems. Change only this explicitly authorized rank, not its nodes.
            if (!target.equals(user.getPrimaryGroup())) {
                DataMutateResult primary=user.setPrimaryGroup(target);
                if (!primary.wasSuccessful() && primary!=DataMutateResult.FAIL_ALREADY_HAS) throw new IllegalStateException("Primary group rejected");
            }
            pendingSave=api.getUserManager().saveUser(user);
            deadline.waitFor(pendingSave);
            // Verify through the provider's public lookup/load path, not a
            // locally constructed success view. Storage is authoritative here.
            Loaded reloaded=known(request,deadline);
            if (reloaded==null) throw new IllegalStateException("Identity changed");
            Review after=inspect(request,reloaded.user(),deadline);
            String expectedPreservation=fresh.preservation();
            if ("default".equals(target) && fresh.preservationWithDefault()!=null)
                expectedPreservation=fresh.preservationWithDefault();
            if (!RoleTransition.verified(request,before,after.view(),expectedPreservation,after.preservation(),
                target,reloaded.user().getPrimaryGroup())) throw new IllegalStateException("Role unverified");
            pendingSave=null;
            uncertainUser=null;
            return new Protocol.Result("applied","Role saved and verified through LuckPerms.",after.view());
        } catch (Exception e) {
            if (touched) {
                // A lost save, concurrent external command, or partially failed
                // mutation is not a rollback/automatic retry candidate.
                manualReviewRequired=true;
                return Protocol.uncertain();
            }
            return new Protocol.Result("unavailable","Permission change could not start; re-read the current state.",null);
        }
    }
}
