"""Disposable native compatibility rehearsal: exact V9.5 -> RC -> V9.5.

Only private loopback HTTP and a fresh temporary directory. Never inherits
PANEL_* settings; instance is deliberately offline and no game is launched.
No credentials or response bodies are recorded in the evidence log.
"""
import argparse
import base64
import contextlib
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import pty
import secrets
import select
import shutil
import socket
import sqlite3
import struct
import subprocess
import tempfile
import time
import urllib.parse
import zipfile
from datetime import datetime, timezone


def check(value, label):
    if not value:
        raise RuntimeError(label)
    print("PASS", label, flush=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def stamp(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def integrity(db):
    return db.execute("PRAGMA integrity_check").fetchall() == [("ok",)] and db.execute(
        "PRAGMA foreign_key_check"
    ).fetchall() == []


def table(db, name):
    return bool(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone())

def enroll(binary, env, password):
    # Exactly one disposable generated owner; never print password or seed.
    master, slave = pty.openpty()
    child = subprocess.Popen([binary, "init-owner", "release-smoke"], env=env,
                             stdin=slave, stdout=slave, stderr=slave)
    os.close(slave)
    try:
        result = b""
        deadline = time.monotonic() + 20
        while b"Password (12 or more characters): " not in result:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([master], [], [], remaining)[0]:
                raise RuntimeError("disposable owner initialization prompt timeout")
            result += os.read(master, 1024)
        os.write(master, password.encode() + b"\n")
        check(child.wait(timeout=30) == 0, "disposable owner initialized")
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
        os.close(master)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--old", required=True, type=Path)
    parser.add_argument("--candidate", required=True, type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--candidate-dist", required=True, type=Path)
    parser.add_argument("--java", default=Path("/usr/bin/java"), type=Path,
                        help="Approved system-managed Java path for offline registration; never launched")
    args = parser.parse_args()
    old, candidate = args.old.resolve(strict=True), args.candidate.resolve(strict=True)
    dist = args.candidate_dist.resolve(strict=True)
    print("V9.5 binary SHA-256:", digest(old))
    print("Candidate binary SHA-256:", digest(candidate))
    print("Candidate embedded index SHA-256:", digest(dist / "index.html"))
    with tempfile.TemporaryDirectory(prefix="tonim-v105-rehearsal-") as temp:
        lab = Path(temp)
        state, servers = lab / "state", lab / "servers"
        servers.mkdir(mode=0o700)
        listen = port()
        origin = f"https://127.0.0.1:{listen}"
        env = {
            "PATH": os.defpath,
            "HOME": temp,
            "PANEL_DATA_DIR": str(state),
            "PANEL_INSTANCES_DIR": str(servers),
            "PANEL_JAVA_PATH": str(args.java.resolve(strict=True)),
            "PANEL_LISTEN_ADDR": f"127.0.0.1:{listen}",
            "PANEL_PUBLIC_ORIGIN": origin,
            "GOMAXPROCS": "2",
        }
        password = secrets.token_urlsafe(24)
        enroll(old, env, password)
        enrollment = state / "owner-enrollment"
        check(enrollment.stat().st_mode & 0o777 == 0o600, "private baseline enrollment")
        seed = base64.b32decode(enrollment.read_text().strip())
        enrollment.unlink()
        cookie = None

        def request(path, method="GET", payload=None, auth=True):
            headers = {"Sec-Fetch-Site": "same-origin"}
            if method != "GET":
                headers["Origin"] = origin
            if auth and cookie is not None:
                headers["Cookie"] = cookie
            body = None
            if payload is not None:
                headers["Content-Type"] = "application/json"
                body = json.dumps(payload)
            conn = http.client.HTTPConnection("127.0.0.1", listen, timeout=15)
            try:
                conn.request(method, path, body, headers)
                response = conn.getresponse()
                return response.status, dict(response.getheaders()), response.read()
            finally:
                conn.close()

        def expect(label, endpoint, status, method="GET", payload=None, auth=True):
            code, headers, body = request(endpoint, method, payload, auth)
            check(code == status, f"{label} HTTP {code}/{status}")
            return headers, body

        def get(label, endpoint):
            return json.loads(expect(label, endpoint, 200)[1])

        @contextlib.contextmanager
        def daemon(binary, label):
            with (lab / (label + ".log")).open("wb") as log:
                process = subprocess.Popen([binary, "serve"], env=env, stdout=log, stderr=log)
                try:
                    deadline = time.monotonic() + 30
                    while True:
                        if process.poll() is not None:
                            raise RuntimeError(label + " daemon exited before readiness")
                        try:
                            if request("/", auth=False)[0] == 200:
                                break
                        except OSError:
                            pass
                        if time.monotonic() >= deadline:
                            raise RuntimeError(label + " daemon readiness deadline")
                        time.sleep(.2)
                    check(True, label + " private loopback ready")
                    yield
                finally:
                    if process.poll() is None:
                        process.terminate()
                        try:
                            process.wait(timeout=55)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            process.wait()
                            raise RuntimeError(label + " daemon shutdown timeout")
                    check(process.returncode == 0, label + " clean shutdown")

        iid = "qa-offline"
        route = "/api/instances/" + iid
        text = route + "/text"
        legacy_text = text + "?path=configs%2Fexample.txt"
        studio_text = legacy_text + "&view=studio"
        with daemon(old, "old-initial"):
            expect("old anonymous API denied", "/api/shell/health", 401, auth=False)
            raw = hmac.digest(seed, struct.pack(">Q", int(time.time()) // 30), "sha1")
            offset = raw[-1] & 15
            otp = (int.from_bytes(raw[offset:offset+4], "big") & 0x7fffffff) % 1000000
            headers, _ = expect("old generated owner login", "/api/auth/login", 200, "POST",
                                {"username":"release-smoke", "password":password, "totp":f"{otp:06}"}, False)
            cookie = headers["Set-Cookie"].split(";",1)[0]
            check(get("old release health", "/api/shell/health")["version"] == "9.5.0", "exact V9.5 wire identity")
            created = {
                "id":iid, "name":"Disposable QA", "edition":"java", "software":"paper",
                "version":"1.21.8","jar_file":"server.jar","min_ram_mb":64,"max_ram_mb":256,
                "extra_args":[],"port":port(),"exposure":"private","auto_restart":False
            }
            expect("old disposable offline instance", "/api/instances", 201, "POST",created)
            check(get("old instance detail",route)["status"] == "offline", "old instance is offline (no game launch)")
            server = servers / iid
            (server / "configs").mkdir(mode=0o700)
            expect("V9.5 legacy text creation",text,204,"PUT",{"path":"configs/example.txt","content":"legacy content"})
            check(get("old legacy text read",legacy_text) == {"path":"configs/example.txt","content":"legacy content"}, "legacy response shape")
            (server / "world").mkdir(mode=0o700)
            (server / "world" / "level.dat").write_bytes(b"synthetic world marker, not game data")
            (server / "plugins").mkdir(mode=0o700)
            jar = server / "plugins" / "FixturePlugin.jar"
            with zipfile.ZipFile(jar,"w") as bundle:
                bundle.writestr("plugin.yml","name: FixturePlugin\nversion: 1.0.0\n")
            expect("old local archive creation",route+"/backups?view=v6",204,"POST",
                   {"operation":"create","name":"world","confirm_name":"","label":""})
            backups = get("old archive inventory",route+"/backups?view=v6")
            check(len(backups["items"]) == 1, "old archive exists")
            archive = backups["items"][0]

        database = state / "panel.db"
        backup_file = lab / "v95-before-upgrade.db"
        at = stamp((int(time.time())//60 - 5)*60)
        with sqlite3.connect(database) as db:
            check(db.execute("PRAGMA user_version").fetchone() == (6,), "V9.5 schema is version 6")
            check(not table(db,"audit_operation_stages"), "V9.5 has no V10 correlation table")
            for key, value in [("cpu",22.5),("ram",1073741824),("rx",0),("tx",2000)]:
                db.execute("INSERT OR REPLACE INTO telemetry_rollups(bucket_seconds,bucket_start,metric,avg,min,max) VALUES(60,?,?,?,?,?)",
                           (at,key,value,value,value))
                db.execute("INSERT OR REPLACE INTO telemetry_counts(bucket_seconds,bucket_start,metric,n) VALUES(60,?,?,1)",(at,key))
            db.execute("INSERT INTO telemetry_markers VALUES(?,?,?)",(at,"restart","Synthetic recorded marker"))
            db.commit()
            check(integrity(db), "V9.5 DB integrity and foreign keys")
            audit0 = db.execute("SELECT * FROM audit_logs ORDER BY id").fetchall()
            owner0 = db.execute("SELECT * FROM owner").fetchall()
            instance0 = db.execute("SELECT * FROM instances WHERE id=?",(iid,)).fetchall()
            check(len(audit0) > 0 and len(instance0) == 1,"V9.5 checkpoint holds records")
            with sqlite3.connect(backup_file) as backup:
                db.backup(backup)
                check(integrity(backup) and backup.execute("PRAGMA user_version").fetchone()==(6,), "cold V9.5 SQLite backup is readable and intact")
        os.chmod(backup_file,0o600)
        before_hash = digest(backup_file)

        with daemon(candidate,"candidate"):
            check(get("candidate existing-session health","/api/shell/health")["version"] == args.version, "existing V9.5 login survives upgrade")
            _, page = expect("candidate embedded root","/",200,auth=False)
            check(page == (dist/"index.html").read_bytes(),"served index bytes exactly match candidate SPA")
            assets = [p for p in (dist/"assets").rglob("*") if p.is_file()]
            check(bool(assets),"candidate SPA contains built assets")
            public = assets + [f for f in dist.iterdir() if f.is_file() and f.name in
                               {"theme.js", "sw.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"}]
            for f in public:
                status, _, actual = request("/" + urllib.parse.quote(f.relative_to(dist).as_posix()), auth=False)
                check(status == 200 and actual == f.read_bytes(),"embedded asset matches "+f.name)
            check(get("candidate instance detail",route)["status"]=="offline","upgrade does not launch intentionally stopped instance")
            check(get("candidate legacy read",legacy_text)=={"path":"configs/example.txt","content":"legacy content"},"legacy text shape retained")
            snap = get("candidate studio read",studio_text)
            check(snap["content"]=="legacy content" and len(snap["revision"])==64,"studio revision represents original file")
            expect("old revisionless write refused",text,400,"PUT",{"path":snap["path"],"content":"not authorized"})
            update = {"path":snap["path"],"content":"RC updated content","expected_revision":snap["revision"],"create_if_absent":False}
            expect("RC revision-bound update",text,204,"PUT",update)
            expect("RC stale write refused",text,409,"PUT",update)
            request_create={"path":"configs/new.txt","content":"RC created content","expected_revision":"","create_if_absent":True}
            expect("RC atomic creation",text,204,"PUT",request_create)
            expect("RC collision refused",text,409,"PUT",request_create)
            catalogue = get("RC recovery catalogue",route+"/recovery")
            check(any(item["name"]==archive["name"] and item["metadata_state"]=="registered" and item["archive_state"]=="present"
                      for item in catalogue["items"]),"old actual registered archive visible in V10")
            maintenance = get("RC maintenance inventory", route+"/maintenance")
            check(any(item["category"]=="registered-archives" and item["bytes"]==archive["size"]
                      for item in maintenance["items"]), "same registered archive byte total")
            check(get("RC external catalogue default","/api/recovery/catalogue")["enabled"] is False,
                  "external recovery manifest disabled by default")
            inventory = get("RC plugin review",route+"/plugins")
            check(any(item["filename"]==jar.name and item["sha256"]==digest(jar) for item in inventory["items"]),
                  "synthetic plugin hash measured exactly")
            advised = get("RC provider opt-in policy",route+"/plugin-advice?"+urllib.parse.urlencode({"filename":jar.name,"sha256":digest(jar)}))
            check(advised["status"]=="disabled","no external provider contacted")
            history = get("RC historical archive","/api/vps/telemetry/history?range=15m")
            point = next(item for item in history["points"] if item["timestamp"]==at)
            check(point["cpu_avg_percent"]==22.5 and point["ram_used_avg_bytes"]==1073741824
                  and point["net_rx_avg_bps"]==0 and point["net_tx_avg_bps"]==2000,"persisted CPU/RAM/network, including true zero, retained")
            check(any(marker["timestamp"]==at and marker["label"]=="Synthetic recorded marker" for marker in history["markers"]),
                  "recorded startup/history marker retained")
            expect("RC offline console command refused",route+"/command",409,"POST",{"command":"say synthetic offline"})
            grouped = get("RC correlated operations audit","/api/audit?view=operations")
            raw = get("RC raw immutable audit","/api/audit")
            command = [x for x in grouped["items"] if x["action"]=="instance.command" and x["instance_id"]==iid][:2]
            check(len(command)==2 and command[0]["operation_id"]==command[1]["operation_id"] and
                  {x["outcome"] for x in command}=={"requested","failure"},"request and failed outcome share exact correlation")
            check(all("operation_id" not in x for x in raw["items"]),"legacy raw audit omits additive correlation")

        with sqlite3.connect(database) as db:
            check(integrity(db) and db.execute("PRAGMA user_version").fetchone()==(6,), "RC DB integrity and schema version retained")
            check(table(db,"audit_operation_stages"),"RC adds correlation metadata table")
            check(db.execute("SELECT * FROM owner").fetchall()==owner0,"owner credentials and replay state unchanged (no new login)")
            check(db.execute("SELECT * FROM instances WHERE id=?",(iid,)).fetchall()==instance0,"legacy instance configuration unchanged")
            check(db.execute("SELECT * FROM audit_logs WHERE id<=? ORDER BY id",(audit0[-1][0],)).fetchall()==audit0,"legacy audit rows byte-equivalent as SQLite values")
            check(db.execute("SELECT desired_running FROM instance_recovery WHERE instance_id=?",(iid,)).fetchone()==(0,),"offline desired state preserved")
            check(db.execute("SELECT count(*) FROM audit_operation_stages WHERE request_id>0").fetchone()[0]>=2,"RC stage metadata persists after shutdown")

        with daemon(old,"binary-rollback"):
            check(get("rollback existing-session health","/api/shell/health")["version"]=="9.5.0","V9.5 binary accepts additive upgraded DB")
            check(get("rollback legacy text",legacy_text)=={"path":"configs/example.txt","content":"RC updated content"},"binary rollback preserves RC text mutations")
            check(get("rollback instance",route)["status"]=="offline","binary rollback preserves offline intent")
            check(get("rollback backup inventory",route+"/backups?view=v6")["items"][0]["name"]==archive["name"],"legacy backup remains available")
            check(all("operation_id" not in x for x in get("rollback legacy audit","/api/audit")["items"]),"rollback old JSON contracts remain unchanged")
        with sqlite3.connect(database) as db:
            check(integrity(db),"rolled-back DB integrity and foreign keys")
            check(db.execute("SELECT * FROM audit_logs WHERE id<=? ORDER BY id",(audit0[-1][0],)).fetchall()==audit0,"old audit data survives binary rollback")
        with sqlite3.connect(backup_file) as db:
            check(integrity(db) and not table(db,"audit_operation_stages") and db.execute("SELECT * FROM audit_logs ORDER BY id").fetchall()==audit0,
                  "pre-upgrade cold DB checkpoint remains valid and unchanged")
        restored = lab / "restored-checkpoint"
        restored.mkdir(mode=0o700)
        shutil.copyfile(backup_file, restored / "panel.db")
        os.chmod(restored / "panel.db", 0o600)
        env["PANEL_DATA_DIR"] = str(restored)
        with daemon(old, "checkpoint-restore"):
            check(get("restored checkpoint session health","/api/shell/health")["version"]=="9.5.0", "old binary runs from cold DB checkpoint copy")
            check(get("restored checkpoint instance",route)["status"]=="offline","checkpoint restoration preserves offline intent")
            check(get("restored checkpoint backup",route+"/backups?view=v6")["items"][0]["name"]==archive["name"],"checkpoint DB can still access old synthetic archive")
        with sqlite3.connect(restored / "panel.db") as db:
            check(integrity(db) and not table(db,"audit_operation_stages"), "restored cold DB works with exact V9.5 schema")
        check(digest(backup_file)==before_hash,"pre-upgrade checkpoint SHA unchanged")
        print("PASS rehearsal complete; no game process or external provider was started.")
        print("NOTE: binary rollback preserves RC file changes; cold DB checkpoint restored as independent DB copy with same synthetic filesystem, not full filesystem restoration.")


if __name__ == "__main__":
    main()
