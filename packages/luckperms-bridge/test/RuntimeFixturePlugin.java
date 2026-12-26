package net.tonimpanel.permissions.fixture;

import net.luckperms.api.LuckPerms;
import net.luckperms.api.model.group.Group;
import net.luckperms.api.model.user.User;
import net.luckperms.api.node.Node;
import net.luckperms.api.node.types.InheritanceNode;
import net.luckperms.api.node.types.WeightNode;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;
import java.util.UUID;

/** Never package this class into the bridge. Only seeds a newly generated disposable server. */
public final class RuntimeFixturePlugin extends JavaPlugin {
    private LuckPerms lp;
    private static UUID id(int n) { return UUID.fromString(String.format("00000000-0000-4000-8000-%012d",n)); }
    @Override public void onEnable() {
        lp=getServer().getServicesManager().load(LuckPerms.class);
        Bukkit.getScheduler().runTaskAsynchronously(this,()->{
            try {
                Group visitor=lp.getGroupManager().getGroup("default");
                if(visitor==null)throw new IllegalStateException("Fixture default absent");
                String visitorGroup=System.getProperty("fixture.visitor","default");
                if (!visitorGroup.equals("default")) group(visitorGroup,"default",1);
                group("fixture-friend",visitorGroup,10);
                group("fixture-bestfriend","fixture-friend",20);
                group("fixture-owner","default",100);
                group("fixture-other","default",1);
                user(1,"FixturePlayer","fixture-friend",null);
                user(2,"FixtureOwner","fixture-owner",null);
                user(3,"FixtureUnmapped","fixture-other",null);
                user(4,"FixtureOperator","fixture-friend",null);
                user(5,"FixtureContext","fixture-friend","fixture-world");
                user(6,"FixturePriv","fixture-friend",null);
                user(8,"FixtureVisitor",visitorGroup,null);
                user(9,"FixtureConflict","fixture-friend",null);
                User conflict=lp.getUserManager().loadUser(id(9)).join();
                conflict.data().add(InheritanceNode.builder("fixture-bestfriend").build());
                lp.getUserManager().saveUser(conflict).join();
                user(10,"FixtureCtxVisit",visitorGroup,"fixture-world");
                user(11,"FixtureCtxBase","fixture-friend",null);
                User contextual=lp.getUserManager().loadUser(id(11)).join();
                contextual.data().add(InheritanceNode.builder("default").withContext("world","fixture-world").build());
                lp.getUserManager().saveUser(contextual).join();
                user(12,"FixtureNoBase","fixture-friend",null);
                User noBase=lp.getUserManager().loadUser(id(12)).join();
                noBase.data().remove(InheritanceNode.builder("default").build());
                lp.getUserManager().saveUser(noBase).join();
                lp.getUserManager().cleanupUser(noBase);
                Bukkit.getScheduler().runTask(this,()->{
                    Bukkit.getOfflinePlayer(id(4)).setOp(true);
                    getLogger().info("FIXTURE_READY");
                });
            } catch(Exception e) { getLogger().log(java.util.logging.Level.SEVERE,"FIXTURE_ERROR",e); }
        });
    }
    private void group(String name,String parent,int weight) {
        Group group=lp.getGroupManager().createAndLoadGroup(name).join();
        group.data().add(InheritanceNode.builder(parent).build());
        group.data().add(WeightNode.builder(weight).build());
        if(name.equals("fixture-owner"))group.data().add(Node.builder("*").build());
        lp.getGroupManager().saveGroup(group).join();
    }
    private void user(int n,String name,String group,String context) {
        UUID id=id(n);
        lp.getUserManager().savePlayerData(id,name).join();
        User user=lp.getUserManager().loadUser(id,name).join();
        var node=InheritanceNode.builder(group);
        if(context!=null)node.withContext("world",context);
        user.data().add(node.build());
        if(context==null)user.setPrimaryGroup(group);
        if(n==1) {
            user.data().add(Node.builder("fixture.keep").withContext("world","fixture-world").build());
            user.data().add(Node.builder("fixture.negated").value(false).build());
        }
        if(n==6)user.data().add(Node.builder("minecraft.command.op").build());
        lp.getUserManager().saveUser(user).join();
        lp.getUserManager().cleanupUser(user);
    }
}
