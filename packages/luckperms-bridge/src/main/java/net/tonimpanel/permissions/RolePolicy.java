package net.tonimpanel.permissions;

import java.util.*;
import java.util.regex.Pattern;

/** Fail closed on unknown groups and high-risk permissions, not merely group display names. */
final class RolePolicy {
    private static final Pattern PROTECTED_GROUP = Pattern.compile("(^|[-_])(owner|admin|administrator|operator|op|mod|moderator|staff|dono)([-_]|$)");
    private static final Pattern PRIVILEGED_SEGMENT = Pattern.compile("(^|[.:-])(owner|admin|administrator|op|deop|sudo|console|shutdown|stop|restart|reload|ban|unban|kick|whitelist|permissions?|managepermissions)([.:-]|$)");

    final List<Protocol.Role> roles;
    final Set<String> allowed;
    final Set<String> protectedGroups;
    final Set<UUID> protectedUuids;

    RolePolicy(String visitor, String friend, String bestfriend, Collection<String> baseline,
               Collection<String> protectedGroups, Collection<String> protectedUuids) {
        roles = List.of(new Protocol.Role("visitor","Visitor",visitor),new Protocol.Role("friend","Friend",friend),
            new Protocol.Role("bestfriend","BestFriend",bestfriend));
        Set<String> allowedGroups = new TreeSet<>();
        for (Protocol.Role role : roles) {
            if (!safeGroup(role.group()) || ("default".equals(role.group()) && !"visitor".equals(role.id())) || !allowedGroups.add(role.group())) throw new IllegalArgumentException("Role mapping is missing or unsafe");
        }
        for (String group : baseline) {
            if (!safeGroup(group) || !allowedGroups.add(group)) throw new IllegalArgumentException("Baseline mapping is unsafe");
        }
        if (allowedGroups.size() > 16 || !allowedGroups.contains("default")) throw new IllegalArgumentException("The default group must be explicitly mapped or reviewed");
        Set<String> denied = new TreeSet<>();
        for (String group : protectedGroups) {
            if (!Protocol.matches(Protocol.GROUP,group) || allowedGroups.contains(group) || !denied.add(group)) throw new IllegalArgumentException("Protected group mapping is unsafe");
        }
        Set<UUID> uuids = new HashSet<>();
        for (String value : protectedUuids) {
            if (!Protocol.matches(Protocol.UUID_PATTERN,value) || !uuids.add(UUID.fromString(value))) throw new IllegalArgumentException("Protected UUID mapping is unsafe");
        }
        if (denied.isEmpty() || uuids.isEmpty() || denied.size() > 32 || uuids.size() > 32)
            throw new IllegalArgumentException("Explicit owner group and UUID protection is required");
        this.allowed = Set.copyOf(allowedGroups);
        this.protectedGroups = Set.copyOf(denied);
        this.protectedUuids = Set.copyOf(uuids);
    }
    static boolean safeGroup(String name) {
        return Protocol.matches(Protocol.GROUP,name) && !PROTECTED_GROUP.matcher(name).find();
    }
    boolean allowedGroup(String name) { return allowed.contains(name) && !protectedGroups.contains(name); }
    String roleFor(String group) {
        for (Protocol.Role role : roles) if (role.group().equals(group)) return role.id();
        return null;
    }
    String groupFor(String role) {
        for (Protocol.Role mapped : roles) if (mapped.id().equals(role)) return mapped.group();
        throw new IllegalArgumentException("Unmapped role");
    }
    static boolean privilegedPermission(String key) {
        String p = key.toLowerCase(Locale.ROOT);
        // Reject wildcard administration and shorthand/regex rather than
        // accidentally allowing a grant wider than the operator's rank review.
        if (p.isEmpty() || p.startsWith("*") || p.startsWith("luckperms.") ||
            p.startsWith("adminessentials.") || p.startsWith("regex:") ||
            p.startsWith("r=") || p.matches(".*[{}()\\[\\]\\\\|^$].*") || PRIVILEGED_SEGMENT.matcher(p).find()) return true;
        // BestFriend explicitly includes WorldEdit. All other wildcard
        // namespaces require manual review outside this narrow editor.
        return p.contains("*") && !p.startsWith("worldedit.");
    }
}
