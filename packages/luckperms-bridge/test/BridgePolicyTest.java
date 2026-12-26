package net.tonimpanel.permissions;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class BridgePolicyTest {
    private static int checks=0;
    private static final String SECRET="fixture_test_token_only_1234567890123456789";
    private static final String UUID="00000000-0000-4000-8000-000000000001";
    private static final String REV="a".repeat(64);
    private static final String READ="{\"version\":1,\"token\":\""+SECRET+"\",\"operation\":\"read\",\"instance_id\":\"fixture-towny\",\"uuid\":\""+UUID+"\",\"name\":\"FixturePlayer\",\"revision\":null,\"role\":null,\"confirm\":false}";
    private static final String CHANGE=READ.replace("\"read\"","\"change\"").replace("\"revision\":null","\"revision\":\""+REV+"\"").replace("\"role\":null","\"role\":\"friend\"").replace("false","true");
    private static void check(boolean value,String name) { if(!value)throw new AssertionError(name);checks++; }
    private static void rejected(String json) throws Exception {
        boolean denied=false;
        try { Protocol.decode(json.getBytes(StandardCharsets.UTF_8),"fixture-towny",SECRET); }
        catch(IOException expected){denied=true;}
        check(denied,"unsafe request accepted");
    }
    private static void invalid(Runnable task) {
        boolean denied=false;
        try { task.run(); } catch(IllegalArgumentException expected){denied=true;}
        check(denied,"unsafe role policy accepted");
    }
    public static void main(String[] args) throws Exception {
        var read=Protocol.decode(READ.getBytes(StandardCharsets.UTF_8),"fixture-towny",SECRET);
        check(read.uuid().equals(UUID) && read.operation().equals("read"),"exact read envelope");
        var change=Protocol.decode(CHANGE.getBytes(StandardCharsets.UTF_8),"fixture-towny",SECRET);
        check(change.confirm()&&change.role().equals("friend")&&change.revision().equals(REV),"typed change envelope");
        for(String bad:List.of(CHANGE.replace("friend","owner"),CHANGE.replace("true","false"),
            CHANGE.replace(SECRET,"different_test_token_only_1234567890123456"),
            CHANGE.replace("fixture-towny","other"),CHANGE.replace(UUID,"not-a-uuid"),
            CHANGE.replace(REV,"stale"),CHANGE.replace("FixturePlayer","Bad Name"),
            CHANGE.replace("\"role\":\"friend\"","\"role\":\"friend\",\"role\":\"visitor\""),
            CHANGE.replace("\"role\":\"friend\"","\"role\":\"friend\",\"command\":\"lp user\""),
            CHANGE.replace("\"confirm\":true","\"confirm\":\"true\""),CHANGE+"{}",READ.replace("false","true"))) rejected(bad);
        var policy=new RolePolicy("default","fixture-friend","fixture-bestfriend",List.of(),List.of("fixture-owner"),List.of(UUID));
        check(policy.groupFor("bestfriend").equals("fixture-bestfriend"),"exact role mapping");
        check(policy.roleFor("default").equals("visitor"),"default mapped explicitly");
        check(!policy.allowedGroup("fixture-owner")&&!policy.allowedGroup("unknown")&&policy.protectedUuids.contains(java.util.UUID.fromString(UUID)),"protected and unknown groups");
        invalid(()->new RolePolicy("default","default","fixture-bestfriend",List.of(),List.of("fixture-owner"),List.of(UUID)));
        invalid(()->new RolePolicy("fixture-visitor","default","fixture-bestfriend",List.of(),List.of("fixture-owner"),List.of(UUID)));
        invalid(()->new RolePolicy("fixture-visitor","fixture-friend","default",List.of(),List.of("fixture-owner"),List.of(UUID)));
        var distinct=new RolePolicy("fixture-visitor","fixture-friend","fixture-bestfriend",List.of("default"),List.of("fixture-owner"),List.of(UUID));
        check(distinct.allowedGroup("default")&&distinct.roleFor("default")==null,"reviewed default baseline is not a role");
        invalid(()->new RolePolicy("default","fixture-owner","fixture-bestfriend",List.of(),List.of("different-owner"),List.of(UUID)));
        invalid(()->new RolePolicy("fixture-visitor","fixture-friend","fixture-bestfriend",List.of(),List.of("fixture-owner"),List.of(UUID)));
        invalid(()->new RolePolicy("default","fixture-friend","fixture-bestfriend",List.of(),List.of(),List.of(UUID)));
        invalid(()->new RolePolicy("default","fixture-friend","fixture-bestfriend",List.of(),List.of("fixture-owner"),List.of()));
        for(String permission:List.of("*","minecraft.command.*","minecraft.command.op","bukkit.command.reload",
            "luckperms.user.parent.add","essentials.sudo","adminessentials.some","regex:^.*","fixture.{home,op}",
            "essentials.*","fixture.admin","fixture.owner","fixture.permissions.modify"))
            check(RolePolicy.privilegedPermission(permission),"privilege unguarded");
        for(String permission:List.of("fixture.home","essentials.feed","minecraft.command.gamemode","worldedit.*","worldedit.region.set"))
            check(!RolePolicy.privilegedPermission(permission),"benign configured rank capability");
        // Exercise the real mutation service's pure pre/postconditions. No
        // provider-double success claim: the optional runtime smoke exercises
        // actual storage, node changes and rereads when dependencies are present.
        var before=new Protocol.View("fixture-towny",UUID,"FixturePlayer","ready","Verified",REV,"visitor",policy.roles,List.of());
        var after=new Protocol.View("fixture-towny",UUID,"FixturePlayer","ready","Verified","b".repeat(64),"friend",policy.roles,List.of());
        var protectedView=new Protocol.View("fixture-towny",UUID,"FixturePlayer","protected","Protected operator",REV,"visitor",policy.roles,List.of());
        check(RoleTransition.precheck(change,before)==null,"valid revision and rank transition");
        check(RoleTransition.precheck(change,after).outcome().equals("conflict"),"stale revision rejected even if role now matches");
        check(RoleTransition.precheck(change,protectedView).outcome().equals("protected"),"protected actor rejected");
        var same=new Protocol.View("fixture-towny",UUID,"FixturePlayer","ready","Verified",REV,"friend",policy.roles,List.of());
        check(RoleTransition.precheck(change,same).outcome().equals("unchanged"),"no duplicate role write");
        check(RoleTransition.verified(change,before,after,"unchanged","unchanged","fixture-friend","fixture-friend"),"verified save with unchanged unrelated node/group digest");
        check(!RoleTransition.verified(change,before,after,"before","different","fixture-friend","fixture-friend"),"unrelated node changes not reported applied");
        check(!RoleTransition.verified(change,before,after,"same","same","fixture-friend","default"),"wrong primary group cannot report applied");
        check(!RoleTransition.verified(change,before,same,"same","same","fixture-friend","fixture-friend"),"no revision change cannot report applied");
        var wrongIdentity=new Protocol.View("fixture-towny","00000000-0000-4000-8000-000000000009","FixturePlayer","ready","Verified","b".repeat(64),"friend",policy.roles,List.of());
        check(!RoleTransition.verified(change,before,wrongIdentity,"same","same","fixture-friend","fixture-friend"),"cross-account success rejected");
        // Real local framed socket rejects oversized request before allocating it.
        try(ServerSocket server=new ServerSocket(0,2,InetAddress.getByName("127.0.0.1"));
            Socket peer=new Socket("127.0.0.1",server.getLocalPort());Socket client=server.accept()){
            DataOutputStream output=new DataOutputStream(peer.getOutputStream());output.writeInt(Protocol.MAX_REQUEST+1);output.flush();
            boolean denied=false;
            try { PermissionsPlugin.readFrame(client,System.nanoTime()+1_000_000_000L);}
            catch(IOException expected){denied=true;}
            check(denied,"oversize framing");
        }
        System.out.println("PASS "+checks+" JVM policy/protocol checks");
    }
}
