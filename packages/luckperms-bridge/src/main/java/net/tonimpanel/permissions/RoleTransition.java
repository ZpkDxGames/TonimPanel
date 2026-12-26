package net.tonimpanel.permissions;

/** Pure pre/postconditions shared by the real provider service and fixtures. */
final class RoleTransition {
    private RoleTransition() { }
    static Protocol.Result precheck(Protocol.Request request, Protocol.View before) {
        if (!before.status().equals("ready"))
            return new Protocol.Result("protected",before.message(),before);
        if (!Protocol.constantTime(before.revision(),request.revision()))
            return new Protocol.Result("conflict","Permissions changed since confirmation. Review the current state.",before);
        if (request.role().equals(before.role()))
            return new Protocol.Result("unchanged","Role already assigned.",before);
        return null; // apply only after the independently repeated provider checks
    }
    static boolean verified(Protocol.Request request, Protocol.View before, Protocol.View after,
                            String preservedBefore, String preservedAfter, String targetGroup, String actualPrimary) {
        return after.status().equals("ready") && request.role().equals(after.role()) &&
            !before.revision().equals(after.revision()) && preservedBefore.equals(preservedAfter) &&
            targetGroup.equals(actualPrimary) && before.uuid().equals(after.uuid()) &&
            before.name().equalsIgnoreCase(after.name()) && before.instanceId().equals(after.instanceId());
    }
}
