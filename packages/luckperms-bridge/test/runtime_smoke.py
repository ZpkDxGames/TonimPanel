#!/usr/bin/env python3
"""Optional real Paper+LuckPerms bridge integration in a fresh local lab only.

Pass verified Paper and LP jars and the compiled bridge. Never point at a live
server. A cache directory, if supplied, contributes only game libraries and
patched runtime files, not plugin, player, world or authentication state.
The server binds IPv4 loopback; no clients log in.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import tempfile
import time

def args():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--paper",required=True,type=Path)
    p.add_argument("--luckperms",required=True,type=Path)
    p.add_argument("--bridge",required=True,type=Path)
    p.add_argument("--java-home",required=True,type=Path)
    p.add_argument("--classpath",required=True)
    p.add_argument("--paper-cache",type=Path)
    p.add_argument("--log",type=Path,required=True)
    p.add_argument("--distinct-visitor",action="store_true",help="Use a separate Visitor role and reviewed default baseline")
    p.add_argument("--verified-lp-cache",type=Path,help="Verified raw vendor jars for this disposable lab only")
    p.add_argument("--accept-eula",action="store_true",required=True,help="Confirm you accept the Minecraft EULA for this disposable server")
    return p.parse_args()

def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1",0))
        return s.getsockname()[1]

def player_uuid(n):
    return f"00000000-0000-4000-8000-{n:012d}"

def frame(client,count):
    data=b""
    while len(data)<count:
        block=client.recv(count-len(data))
        if not block: raise EOFError("Bridge closed")
        data+=block
    return data

def request(port_n,token,n,name,role=None,revision=None):
    payload=json.dumps(dict(version=1,token=token,operation="read" if role is None else "change",
        instance_id="fixture-towny",uuid=player_uuid(n),name=name,revision=revision,role=role,confirm=role is not None)).encode()
    with socket.create_connection(("127.0.0.1",port_n),timeout=7) as client:
        client.sendall(struct.pack(">I",len(payload))+payload)
        size=struct.unpack(">I",frame(client,4))[0]
        assert 0<size<=512<<10
        return json.loads(frame(client,size))

def wait_ready(process,log,seconds=100):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        content=log.read_text(errors="replace")
        if "FIXTURE_ERROR" in content or "Unable to load dependency" in content or "Error occurred while enabling LuckPerms" in content or process.poll() is not None:
            raise RuntimeError("Disposable fixture startup failed; inspect the local log")
        if "FIXTURE_READY" in content and "LuckPerms bridge listening privately" in content and "Done (" in content:
            return
        time.sleep(.3)
    raise RuntimeError("Disposable Paper/LuckPerms fixture startup timed out")

def run():
    ns=args()
    script_dir=Path(__file__).resolve().parent
    local_log=ns.log.resolve()
    with tempfile.TemporaryDirectory(prefix="tonim-v93-permissions-lab-") as folder:
        work=Path(folder);plugins=work/"plugins";plugins.mkdir(mode=0o700)
        java=ns.java_home.resolve()/"bin/java";javac=java.with_name("javac");jar=java.with_name("jar")
        shutil.copyfile(ns.paper,work/"paper.jar")
        shutil.copyfile(ns.luckperms,plugins/"LuckPerms.jar")
        shutil.copyfile(ns.bridge,plugins/"TonimPanelLuckPermsBridge.jar")
        if ns.paper_cache:
            for name in ("cache","versions","libraries"):
                source=ns.paper_cache/name
                if source.is_dir(): shutil.copytree(source,work/name)
        if ns.verified_lp_cache:
            lp_libs=plugins/"LuckPerms"/"libs";lp_libs.mkdir(parents=True,mode=0o700)
            for artifact in ns.verified_lp_cache.glob("*.jar"):
                shutil.copyfile(artifact,lp_libs/artifact.name)
        bridge_dir=plugins/"TonimPanelLuckPermsBridge";bridge_dir.mkdir(mode=0o700)
        visitor="fixture-visitor" if ns.distinct_visitor else "default"
        baseline="[default]" if ns.distinct_visitor else "[]"
        secret_path=bridge_dir/"secret";token="fixture-only-v93-token-1234567890123456789"
        secret_path.write_text(token+"\n");secret_path.chmod(0o600)
        game_port,bridge_port=port(),port()
        assert game_port!=bridge_port
        (bridge_dir/"config.yml").write_text(f"""enabled: true
instance-id: fixture-towny
port: {bridge_port}
secret-file: '{secret_path}'
roles:
  visitor: {visitor}
  friend: fixture-friend
  bestfriend: fixture-bestfriend
baseline-groups: {baseline}
protected-groups: [fixture-owner]
protected-uuids: ['{player_uuid(2)}']
""")
        # Fixture plugin is never shipped; only creates synthetic users/groups
        # through official LuckPerms methods in this empty test server.
        classes=work/"fixture-classes";classes.mkdir()
        subprocess.run([str(javac),"-proc:none","--release","25","-cp",ns.classpath,"-d",str(classes),str(script_dir/"RuntimeFixturePlugin.java")],check=True)
        (classes/"plugin.yml").write_text("""name: PermissionsRuntimeFixture
version: '1'
main: net.tonimpanel.permissions.fixture.RuntimeFixturePlugin
api-version: '26.3'
depend: [LuckPerms]
""")
        subprocess.run([str(jar),"--create","--file",str(plugins/"PermissionsRuntimeFixture.jar"),"-C",str(classes),"."],check=True)
        (work/"eula.txt").write_text("eula=true\n")
        (work/"server.properties").write_text(f"""server-ip=127.0.0.1
server-port={game_port}
online-mode=false
enable-rcon=false
enable-query=false
level-type=minecraft:flat
generate-structures=false
view-distance=2
simulation-distance=2
max-players=1
white-list=true
enforce-whitelist=true
spawn-animals=false
spawn-monsters=false
""")
        with local_log.open("wb") as log:
            process=subprocess.Popen([str(java),"-Xms384M","-Xmx1024M",f"-Dfixture.visitor={visitor}","-jar","paper.jar","--nogui"],cwd=work,stdin=subprocess.PIPE,stdout=log,stderr=subprocess.STDOUT)
            try:
                wait_ready(process,local_log)
                def req(n,name,role=None,revision=None):return request(bridge_port,token,n,name,role,revision)
                first=req(1,"FixturePlayer")
                assert first["status"]=="ready" and first["role"]=="friend",first
                keep=[n for n in first["nodes"] if n["source"]=="direct" and n["key"].startswith("fixture.")]
                assert len(keep)==2,keep
                after=req(1,"FixturePlayer","bestfriend",first["revision"])
                assert after["outcome"]=="applied" and after["view"]["role"]=="bestfriend",after
                assert keep==[n for n in after["view"]["nodes"] if n["source"]=="direct" and n["key"].startswith("fixture.")]
                def baseline_nodes(view):
                    return [n for n in view["nodes"] if n["source"]=="direct" and n["key"]=="group.default"]
                assert baseline_nodes(first) and baseline_nodes(first)==baseline_nodes(after["view"]),after
                assert req(1,"FixturePlayer","visitor",first["revision"])["outcome"]=="conflict"
                confirmed=req(1,"FixturePlayer")
                assert confirmed["role"]=="bestfriend"
                assert req(1,"FixturePlayer","bestfriend",confirmed["revision"])["outcome"]=="unchanged"
                restored=req(1,"FixturePlayer","friend",confirmed["revision"])
                assert restored["outcome"]=="applied" and restored["view"]["role"]=="friend",restored
                assert baseline_nodes(restored["view"])==baseline_nodes(first),restored
                # Verify true Visitor can move to Friend and back without
                # losing the auto-materialized default baseline.
                visitor_view=req(8,"FixtureVisitor")
                assert visitor_view["status"]=="ready" and visitor_view["role"]=="visitor",visitor_view
                promoted=req(8,"FixtureVisitor","friend",visitor_view["revision"])
                assert promoted["outcome"]=="applied" and promoted["view"]["role"]=="friend",promoted
                assert baseline_nodes(visitor_view) and baseline_nodes(promoted["view"])==baseline_nodes(visitor_view),promoted
                demoted=req(8,"FixtureVisitor","visitor",promoted["view"]["revision"])
                assert demoted["outcome"]=="applied" and demoted["view"]["role"]=="visitor",demoted
                assert baseline_nodes(demoted["view"])==baseline_nodes(visitor_view),demoted
                # Explicit Friend with inherited (not persisted) default.
                implicit=req(12,"FixtureNoBase")
                assert implicit["status"]=="ready" and implicit["role"]=="friend" and not baseline_nodes(implicit),implicit
                lowered=req(12,"FixtureNoBase","visitor",implicit["revision"])
                assert lowered["outcome"]=="applied" and lowered["view"]["role"]=="visitor",lowered
                # The authorized target is the only permissible materialization;
                # distinct Visitor leaves the inherited-only default untouched.
                assert bool(baseline_nodes(lowered["view"])) != ns.distinct_visitor,lowered
                for n,name in ((2,"FixtureOwner"),(3,"FixtureUnmapped"),(4,"FixtureOperator"),(5,"FixtureContext"),(6,"FixturePriv"),(9,"FixtureConflict"),(10,"FixtureCtxVisit"),(11,"FixtureCtxBase")):
                    guarded=req(n,name)
                    assert guarded["status"]=="protected",guarded
                    assert req(n,name,"visitor",guarded["revision"])["outcome"]=="protected"
                assert req(1,"FixtureOwner")["status"]=="unknown_identity"
                assert req(7,"NeverJoined")["status"]=="unknown_identity"
                try:
                    request(bridge_port,"invalid-token-not-the-real-fixture-secret",1,"FixturePlayer")
                except (EOFError,ConnectionError):
                    pass
                else: raise AssertionError("Wrong bridge secret accepted")
                print("PASS real provider: exact lookup, role save and reread, preserved baseline and negative/context nodes, authorized materialization of implicit default, stale revision, unchanged retry, Owner/operator/unmapped/contextual/privileged rejection, unknown identity and token")
            finally:
                if process.poll() is None:
                    try:
                        process.stdin.write(b"stop\n");process.stdin.flush()
                        process.wait(timeout=20)
                    except (BrokenPipeError,subprocess.TimeoutExpired):
                        process.terminate()
                        try: process.wait(timeout=8)
                        except subprocess.TimeoutExpired: process.kill();process.wait()
if __name__=="__main__":
    run()
