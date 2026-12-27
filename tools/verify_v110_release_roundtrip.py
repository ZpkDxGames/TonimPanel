"""Disposable native compatibility rehearsal: exact stable -> V11 candidate -> stable.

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
    parser.add_argument("--old-version", required=True)
    parser.add_argument("--candidate-dist", required=True, type=Path)
    parser.add_argument("--stable-dist", required=True, type=Path)
    parser.add_argument("--java", default=Path("/usr/bin/java"), type=Path,
                        help="Approved system-managed Java path for offline registration; never launched")
    args = parser.parse_args()
    old, candidate = args.old.resolve(strict=True), args.candidate.resolve(strict=True)
    dist = args.candidate_dist.resolve(strict=True)
    print("V10.5 binary SHA-256:", digest(old))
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

        def verify_disabled(label):
            me = get(label + " native owner", "/api/auth/me")
            check(me == {"username":"release-smoke"}, label + " exact native owner binding")
            drive = get(label + " Drive status", "/api/drive/status")
            check(drive["available"] is False and drive["connected"] is False,
                  label + " Drive provider remains explicitly unconfigured")
            jobs = get(label + " Drive jobs", "/api/drive/jobs?instance_id=qa-offline")
            check(jobs == {"jobs":[]}, label + " disabled Drive does not expose queued work")
            caps = get(label + " access capabilities", "/api/access/capabilities")
            check(caps == {"whitelist_instance_id":None,"permissions_instance_id":None},
                  label + " access capability binding counts whitelist=0 permissions=0")
            whitelist = get(label + " whitelist", "/api/access/whitelist")
            check(whitelist["players"] == [] and whitelist["instance_id"] is None,
                  label + " disabled whitelist returns no player records")
            permissions = get(label + " LuckPerms", "/api/access/permissions?" +
                              urllib.parse.urlencode({"instance_id":"qa-offline",
                              "uuid":"123e4567-e89b-12d3-a456-426614174000","name":"Synthetic"}))
            check(permissions["status"] == "unsupported" and permissions["role"] is None
                  and permissions["nodes"] == [], label + " disabled permission bridge does not infer roles")
            check(get(label + " external catalogue", "/api/recovery/catalogue")["enabled"] is False,
                  label + " external recovery metadata provider remains disabled")

        iid = "qa-offline"
        route = "/api/instances/" + iid
        text = route + "/text"
        legacy_text = text + "?path=configs%2Fexample.txt"
        studio_text = legacy_text + "&view=studio"
        with daemon(old, "old-initial"):
            check(request("/", auth=False)[2]==(args.stable_dist/"index.html").read_bytes(),"stable root serves exact stable SPA")
            expect("old anonymous API denied", "/api/shell/health", 401, auth=False)
            raw = hmac.digest(seed, struct.pack(">Q", int(time.time()) // 30), "sha1")
            offset = raw[-1] & 15
            otp = (int.from_bytes(raw[offset:offset+4], "big") & 0x7fffffff) % 1000000
            headers, _ = expect("old generated owner login", "/api/auth/login", 200, "POST",
                                {"username":"release-smoke", "password":password, "totp":f"{otp:06}"}, False)
            cookie = headers["Set-Cookie"].split(";",1)[0]
            check(get("old release health", "/api/shell/health")["version"] == args.old_version, "exact V10.5 wire identity")
            created = {
                "id":iid, "name":"Disposable QA", "edition":"java", "software":"paper",
                "version":"1.21.8","jar_file":"server.jar","min_ram_mb":64,"max_ram_mb":256,
                "extra_args":[],"port":port(),"exposure":"private","auto_restart":False
            }
            expect("old disposable offline instance", "/api/instances", 201, "POST",created)
            check(get("old instance detail",route)["status"] == "offline", "old instance is offline (no game launch)")
            server = servers / iid
            (server / "configs").mkdir(mode=0o700)
            expect("V10.5 revision-bound text creation",text,204,"PUT",{"path":"configs/example.txt","content":"legacy content","expected_revision":"","create_if_absent":True})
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
            verify_disabled("stable")

        database = state / "panel.db"
        backup_file = lab / "v105-before-audit.db"
        at = stamp((int(time.time())//60 - 5)*60)
        with contextlib.closing(sqlite3.connect(database)) as db, db:
            check(db.execute("PRAGMA user_version").fetchone() == (6,), "V10.5 schema is version 6")
            check(table(db,"audit_operation_stages"), "V10.5 has existing correlation metadata")
            for key, value in [("cpu",22.5),("ram",1073741824),("rx",0),("tx",2000)]:
                db.execute("INSERT OR REPLACE INTO telemetry_rollups(bucket_seconds,bucket_start,metric,avg,min,max) VALUES(60,?,?,?,?,?)",
                           (at,key,value,value,value))
                db.execute("INSERT OR REPLACE INTO telemetry_counts(bucket_seconds,bucket_start,metric,n) VALUES(60,?,?,1)",(at,key))
            db.execute("INSERT INTO telemetry_markers VALUES(?,?,?)",(at,"restart","Synthetic recorded marker"))
            # Exact optional table shapes from V10.5. Seed synthetic opaque rows
            # with providers *disabled*, not via consent, token exchange or upload.
            db.executescript("""CREATE TABLE IF NOT EXISTS owner_google_identity (
                owner_id INTEGER PRIMARY KEY REFERENCES owner(id) CHECK(owner_id=1),
                subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 255));
                CREATE TABLE IF NOT EXISTS owner_google_avatar (
                owner_id INTEGER PRIMARY KEY REFERENCES owner(id) CHECK(owner_id=1),
                subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
                png BLOB NOT NULL CHECK(length(png) BETWEEN 1 AND 307200),cached_at INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS drive_connection (
                owner_id INTEGER PRIMARY KEY CHECK(owner_id=1) REFERENCES owner(id),
                subject TEXT NOT NULL, folder TEXT NOT NULL, refresh BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS drive_jobs (
                instance_id TEXT NOT NULL, archive TEXT NOT NULL, hash TEXT NOT NULL,
                remote TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK(state IN ('queued','uploading','uploaded','failed','interrupted')),
                uploaded_bytes INTEGER NOT NULL, total_bytes INTEGER NOT NULL, error TEXT NOT NULL,
                updated_at TEXT NOT NULL, PRIMARY KEY(instance_id,archive));""")
            sub = "synthetic-offline-owner"
            db.execute("INSERT INTO owner_google_identity VALUES(1,?)",(sub,))
            db.execute("INSERT INTO owner_google_avatar VALUES(1,?,?,?)",
                       (sub,base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j80EAAAAASUVORK5CYII="),int(time.time())))
            db.execute("INSERT INTO drive_connection VALUES(1,?,?,?)",
                       (sub,"synthetic-folder",secrets.token_bytes(64)))
            db.execute("INSERT INTO drive_jobs VALUES(?,?,?,?,?,?,?,?,?)",
                       (iid,archive["name"],"0"*64,"synthetic-remote","failed",0,archive["size"],"Synthetic terminal record",at))
            db.commit()
            check(integrity(db), "V10.5 DB integrity and foreign keys")
            binding_names=("owner_google_identity","owner_google_avatar","drive_connection","drive_jobs")
            bindings0={name:db.execute("SELECT * FROM "+name).fetchall() for name in binding_names}
            check(all(len(rows)==1 for rows in bindings0.values()),
                  "synthetic binding counts: identity=1 avatar=1 Drive connection=1 terminal job=1")
            session0=db.execute("SELECT hash,owner_id,expires FROM sessions").fetchall()
            check(len(session0)==1,"native authenticated session count=1")
            check((state/"panel.db-wal").is_file() and (state/"panel.db-shm").is_file()
                  and (state/"panel.db-wal").stat().st_size>0,
                  "real SQLite source WAL and SHM exist during committed synthetic insert")
            def check_bindings(db,label):
                check(all(db.execute("SELECT * FROM "+name).fetchall()==rows
                          for name,rows in bindings0.items()),label+" exact optional row values and counts preserved")
                check(db.execute("SELECT hash,owner_id,expires FROM sessions").fetchall()==session0,
                      label+" native session hash binding and absolute expiry preserved")
            audit0 = db.execute("SELECT * FROM audit_logs ORDER BY id").fetchall()
            owner0 = db.execute("SELECT * FROM owner").fetchall()
            stages0 = db.execute("SELECT * FROM audit_operation_stages ORDER BY audit_id").fetchall()
            instance0 = db.execute("SELECT * FROM instances WHERE id=?",(iid,)).fetchall()
            check(len(audit0) > 0 and len(instance0) == 1,"V10.5 checkpoint holds records")
            with contextlib.closing(sqlite3.connect(backup_file)) as backup, backup:
                db.backup(backup)
                check(integrity(backup) and backup.execute("PRAGMA user_version").fetchone()==(6,), "cold V10.5 SQLite backup is readable and intact")
                check_bindings(backup,"consistent checkpoint copied from source WAL")
                check(backup.execute("PRAGMA journal_mode=DELETE").fetchone()[0]=="delete",
                      "checkpoint uses portable standalone journal mode")
            check(db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0]==0,
                  "source WAL checkpoint succeeds with no conflicting writer")
        check(not any(Path(str(database)+suffix).exists() for suffix in ("-wal","-shm","-journal")),
              "closed source DB has no live or unmatched sidecars before candidate")
        check(not any(Path(str(backup_file)+suffix).exists() for suffix in ("-wal","-shm","-journal")),
              "closed checkpoint has no live or unmatched sidecars")
        os.chmod(backup_file,0o600)
        before_hash = digest(backup_file)

        with daemon(candidate,"candidate"):
            check(get("candidate existing-session health","/api/shell/health")["version"] == args.version, "existing stable login survives upgrade")
            verify_disabled("candidate")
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
            # Atlas consumes these existing routes, never a new topology API.
            for endpoint in ("/api/instances", "/api/vps/instances/runtime",
                             "/api/vps/instances/storage", "/api/vps/telemetry/latest",
                             "/api/vps/telemetry/history?range=15m", "/api/shell/health"):
                expect("anonymous Atlas data denied " + endpoint, endpoint, 401, auth=False)
            fleet = get("Atlas existing fleet list", "/api/instances")
            check(set(fleet) == {"instances"} and len(fleet["instances"]) == 1,
                  "fleet enumerates exactly the registered isolated instance")
            row = fleet["instances"][0]
            check(row["id"] == iid and row["status"] == "offline" and row["pid"] is None
                  and row["edition"] == "java" and row["software"] == "paper",
                  "fleet identity and intentional offline state remain truthful")
            check(row["resources"]["ram_allocated_bytes"] == 256 * 1024 * 1024,
                  "configured RAM capacity retained without live process")
            runtime = get("Atlas existing runtime", "/api/vps/instances/runtime")
            check(len(runtime["instances"]) == 1 and runtime["instances"][0]["instance_id"] == iid,
                  "runtime response matches registered instance identity")
            item = runtime["instances"][0]
            check(item["jvm_launch_flags"] == ["-Xms64M", "-Xmx256M"]
                  and item["java_version"] is None and item["proxy_status"] is None
                  and item["bedrock_status"] is None,
                  "offline runtime never invents a measured version or proxy status")
            storage = get("Atlas existing storage", "/api/vps/instances/storage")
            check(len(storage["instances"]) == 1 and storage["instances"][0]["instance_id"] == iid,
                  "storage response matches registered instance identity")
            reading = storage["instances"][0]
            check(set(reading) == {"instance_id", "sampled_at", "size_bytes",
                                  "filesystem_available_bytes", "worlds"},
                  "storage response includes explicit nullable measurement fields")
            for _ in range(20):
                code, _, body = request("/api/vps/telemetry/latest")
                if code == 200:
                    break
                check(code == 204, "telemetry before first sample is unavailable, not fabricated")
                time.sleep(.2)
            check(code == 200, "Atlas existing current host telemetry became available")
            latest = json.loads(body)
            check(latest["type"] == "vps.telemetry"
                  and {"hostname", "cpu", "memory", "disk", "network", "instances_summary"}
                  <= set(latest["payload"]),
                  "telemetry envelope and host fields retained")
            check(get("Atlas authenticated shell health", "/api/shell/health")["status"] == "running",
                  "authenticated shell health is running")
            check(get("candidate legacy read",legacy_text)=={"path":"configs/example.txt","content":"legacy content"},"legacy text shape retained")
            snap = get("candidate studio read",studio_text)
            check(snap["content"]=="legacy content" and len(snap["revision"])==64,"studio revision represents original file")
            expect("old revisionless write refused",text,400,"PUT",{"path":snap["path"],"content":"not authorized"})
            update = {"path":snap["path"],"content":"audit candidate updated content","expected_revision":snap["revision"],"create_if_absent":False}
            expect("candidate revision-bound update",text,204,"PUT",update)
            expect("candidate stale write refused",text,409,"PUT",update)
            request_create={"path":"configs/new.txt","content":"audit candidate created content","expected_revision":"","create_if_absent":True}
            expect("candidate atomic creation",text,204,"PUT",request_create)
            expect("candidate collision refused",text,409,"PUT",request_create)
            catalogue = get("candidate recovery catalogue",route+"/recovery")
            check(any(item["name"]==archive["name"] and item["metadata_state"]=="registered" and item["archive_state"]=="present"
                      for item in catalogue["items"]),"old actual registered archive visible in V10")
            maintenance = get("candidate maintenance inventory", route+"/maintenance")
            check(any(item["category"]=="registered-archives" and item["bytes"]==archive["size"]
                      for item in maintenance["items"]), "same registered archive byte total")
            check(get("candidate external catalogue default","/api/recovery/catalogue")["enabled"] is False,
                  "external recovery manifest disabled by default")
            inventory = get("candidate plugin review",route+"/plugins")
            check(any(item["filename"]==jar.name and item["sha256"]==digest(jar) for item in inventory["items"]),
                  "synthetic plugin hash measured exactly")
            advised = get("candidate provider opt-in policy",route+"/plugin-advice?"+urllib.parse.urlencode({"filename":jar.name,"sha256":digest(jar)}))
            check(advised["status"]=="disabled","no external provider contacted")
            history = get("candidate historical archive","/api/vps/telemetry/history?range=15m")
            point = next(item for item in history["points"] if item["timestamp"]==at)
            check(point["cpu_avg_percent"]==22.5 and point["ram_used_avg_bytes"]==1073741824
                  and point["net_rx_avg_bps"]==0 and point["net_tx_avg_bps"]==2000,"persisted CPU/RAM/network, including true zero, retained")
            check(any(marker["timestamp"]==at and marker["label"]=="Synthetic recorded marker" for marker in history["markers"]),
                  "recorded startup/history marker retained")
            expect("candidate offline console command refused",route+"/command",409,"POST",{"command":"say synthetic offline"})
            grouped = get("candidate correlated operations audit","/api/audit?view=operations")
            raw = get("candidate raw immutable audit","/api/audit")
            command = [x for x in grouped["items"] if x["action"]=="instance.command" and x["instance_id"]==iid][:2]
            check(len(command)==2 and command[0]["operation_id"]==command[1]["operation_id"] and
                  {x["outcome"] for x in command}=={"requested","failure"},"request and failed outcome share exact correlation")
            check(all("operation_id" not in x for x in raw["items"]),"legacy raw audit omits additive correlation")

        with contextlib.closing(sqlite3.connect(database)) as db, db:
            check(integrity(db) and db.execute("PRAGMA user_version").fetchone()==(6,), "candidate DB integrity and schema version retained")
            check_bindings(db,"candidate")
            check(table(db,"audit_operation_stages"),"candidate preserves correlation metadata table")
            check(db.execute("SELECT * FROM audit_operation_stages WHERE audit_id<=? ORDER BY audit_id",(audit0[-1][0],)).fetchall()==stages0,"existing operation stage rows preserved")
            check(db.execute("SELECT * FROM owner").fetchall()==owner0,"owner credentials and replay state unchanged (no new login)")
            check(db.execute("SELECT * FROM instances WHERE id=?",(iid,)).fetchall()==instance0,"legacy instance configuration unchanged")
            check(db.execute("SELECT * FROM audit_logs WHERE id<=? ORDER BY id",(audit0[-1][0],)).fetchall()==audit0,"legacy audit rows byte-equivalent as SQLite values")
            check(db.execute("SELECT desired_running FROM instance_recovery WHERE instance_id=?",(iid,)).fetchone()==(0,),"offline desired state preserved")
            check(db.execute("SELECT count(*) FROM audit_operation_stages WHERE request_id>0").fetchone()[0]>=2,"candidate stage metadata persists after shutdown")

        with daemon(old,"binary-rollback"):
            check(request("/", auth=False)[2]==(args.stable_dist/"index.html").read_bytes(),"rollback root serves exact stable SPA")
            check(get("rollback existing-session health","/api/shell/health")["version"]==args.old_version,"stable binary accepts candidate schema-6 DB")
            verify_disabled("rollback")
            check(get("rollback legacy text",legacy_text)=={"path":"configs/example.txt","content":"audit candidate updated content"},"binary rollback preserves candidate text mutations")
            check(get("rollback instance",route)["status"]=="offline","binary rollback preserves offline intent")
            check(get("rollback backup inventory",route+"/backups?view=v6")["items"][0]["name"]==archive["name"],"legacy backup remains available")
            check(all("operation_id" not in x for x in get("rollback legacy audit","/api/audit")["items"]),"rollback old JSON contracts remain unchanged")
        with contextlib.closing(sqlite3.connect(database)) as db, db:
            check(integrity(db),"rolled-back DB integrity and foreign keys")
            check_bindings(db,"rolled-back live DB")
            check(db.execute("SELECT * FROM audit_logs WHERE id<=? ORDER BY id",(audit0[-1][0],)).fetchall()==audit0,"old audit data survives binary rollback")
        with contextlib.closing(sqlite3.connect(f"file:{backup_file}?mode=ro", uri=True)) as db, db:
            check_bindings(db,"read-only old checkpoint")
            check(integrity(db) and table(db,"audit_operation_stages") and db.execute("SELECT * FROM audit_logs ORDER BY id").fetchall()==audit0,
                  "pre-upgrade cold DB checkpoint remains valid and unchanged")
        restored = lab / "restored-checkpoint"
        restored.mkdir(mode=0o700)
        shutil.copyfile(backup_file, restored / "panel.db")
        os.chmod(restored / "panel.db", 0o600)
        check(not any(Path(str(restored/"panel.db")+suffix).exists() for suffix in ("-wal","-shm","-journal")),
              "restored isolated DB contains no candidate-generation WAL/SHM")
        env["PANEL_DATA_DIR"] = str(restored)
        with daemon(old, "checkpoint-restore"):
            check(get("restored checkpoint session health","/api/shell/health")["version"]==args.old_version, "old binary runs from cold DB checkpoint copy")
            verify_disabled("checkpoint rollback")
            check(get("restored checkpoint instance",route)["status"]=="offline","checkpoint restoration preserves offline intent")
            check(get("restored checkpoint backup",route+"/backups?view=v6")["items"][0]["name"]==archive["name"],"checkpoint DB can still access old synthetic archive")
        with contextlib.closing(sqlite3.connect(restored / "panel.db")) as db, db:
            check(integrity(db) and table(db,"audit_operation_stages"), "restored cold DB works with exact V10.5 schema")
            check_bindings(db,"restored checkpoint DB")
        check(digest(backup_file)==before_hash,"pre-upgrade checkpoint SHA unchanged")
        print("PASS rehearsal complete; no game process or external provider was started.")
        print("NOTE: binary rollback preserves candidate file changes; the cold SQLite checkpoint is a standalone consistent copy, with no mixed sidecars. This is not a full state-directory or world restoration. Synthetic provider rows prove preservation, not provider authentication or external service connectivity; all optional integrations disabled and access bindings zero.")


if __name__ == "__main__":
    main()
