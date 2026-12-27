"""Smoke-test the exact packaged Linux executable with no production data.

Stdlib only; no external network, game processes, or credential dependencies.
The HTTPS origin simulates Caddy's same-origin headers over private loopback;
real TLS/browser behavior remains covered by the existing browser harness.
"""
import argparse
import base64
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import platform
import re
import pty
import secrets
import select
import socket
import sqlite3
import struct
import subprocess
import tempfile
import time


def check(condition, label):
    if not condition:
        raise RuntimeError(label)
    print("PASS", label, flush=True)


def enroll(binary, env, password):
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
                raise RuntimeError("owner initialization prompt timeout")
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
    parser.add_argument("binary", type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--arch", required=True)
    args = parser.parse_args()
    binary = args.binary.resolve(strict=True)
    check(platform.machine() == args.arch, "native architecture " + args.arch)
    print("Artifact SHA-256:", hashlib.sha256(binary.read_bytes()).hexdigest(), flush=True)
    with tempfile.TemporaryDirectory(prefix="tonimpanel-native-") as tmp:
        lab = Path(tmp)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        origin = f"https://127.0.0.1:{port}"
        # Deliberately do not inherit PANEL_* configuration or credentials.
        env = {"PATH": os.defpath, "HOME": tmp,
               "PANEL_DATA_DIR": str(lab / "state"),
               "PANEL_LISTEN_ADDR": f"127.0.0.1:{port}",
               "PANEL_PUBLIC_ORIGIN": origin}
        password = secrets.token_urlsafe(24)
        enroll(binary, env, password)
        enrollment = lab / "state" / "owner-enrollment"
        check(enrollment.stat().st_mode & 0o777 == 0o600, "private enrollment mode")
        seed = base64.b32decode(enrollment.read_text().strip())
        enrollment.unlink()
        with (lab / "daemon.log").open("wb") as log:
            daemon = subprocess.Popen([binary, "serve"], env=env, stdout=log, stderr=log)
            try:
                def request(path, method="GET", payload=None, cookie=None, site="same-origin"):
                    headers = {"Sec-Fetch-Site": site}
                    body = None
                    if method != "GET":
                        headers["Origin"] = origin
                    if payload is not None:
                        body = json.dumps(payload)
                        headers["Content-Type"] = "application/json"
                    if cookie:
                        headers["Cookie"] = cookie
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                    try:
                        conn.request(method, path, body, headers)
                        response = conn.getresponse()
                        return response.status, dict(response.getheaders()), response.read()
                    finally:
                        conn.close()

                deadline = time.monotonic() + 30
                while True:
                    if daemon.poll() is not None:
                        raise RuntimeError("daemon exited before readiness")
                    try:
                        status, _, body = request("/")
                        if status == 200 and b"TonimPanel" in body:
                            break
                    except OSError:
                        pass
                    if time.monotonic() >= deadline:
                        raise RuntimeError("embedded shell readiness timeout")
                    time.sleep(.25)
                check(True, "embedded public shell ready")
                # Ensure the deployed binary actually serves its content-addressed
                # JS/CSS assets, not merely the index shell.
                assets = re.findall(rb'["\x27](/assets/[^"\x27 ]+\.(?:js|css))["\x27]', body)
                check(bool(assets) and any(x.endswith(b".js") for x in assets),
                      "embedded production script/style references")
                for asset in set(assets):
                    status, headers, content = request(asset.decode("ascii"))
                    check(status == 200 and len(content) > 0,
                          "embedded asset served: " + asset.decode("ascii"))
                secured = ["/api/shell/health", "/api/access/capabilities", "/api/vps/tasks/latest"]
                if args.version.startswith(("10.", "11.")):
                    secured.append("/api/recovery/catalogue")
                for endpoint in secured:
                    check(request(endpoint)[0] == 401, endpoint + " rejects anonymous access")
                digest = hmac.digest(seed, struct.pack(">Q", int(time.time()) // 30), "sha1")
                offset = digest[-1] & 15
                code = (int.from_bytes(digest[offset:offset+4], "big") & 0x7fffffff) % 1000000
                status, headers, _ = request("/api/auth/login", "POST",
                    {"username": "release-smoke", "password": password, "totp": f"{code:06}"})
                check(status == 200, "password and TOTP login")
                session = headers.get("Set-Cookie", "")
                check(all(flag in session.lower() for flag in ("secure", "httponly", "samesite=strict")),
                      "secure session cookie flags")
                cookie = session.split(";", 1)[0]
                status, _, body = request("/api/shell/health", cookie=cookie)
                health = json.loads(body)
                check(status == 200 and health["status"] == "running" and health["version"] == args.version,
                      "authenticated release identity " + args.version)
                status, _, body = request("/api/access/capabilities", cookie=cookie)
                check(status == 200 and json.loads(body) == {
                    "whitelist_instance_id": None, "permissions_instance_id": None},
                    "both optional access providers disabled by default")
                if args.version.startswith(("10.", "11.")):
                    status, _, body = request("/api/recovery/catalogue", cookie=cookie)
                    catalogue = json.loads(body)
                    check(status == 200 and catalogue["enabled"] is False and catalogue["items"] == [],
                          "external recovery catalogue disabled by default")
                    check(request("/api/recovery/catalogue", cookie=cookie, site="cross-site")[0] == 403,
                          "cross-site recovery catalogue denied")
                check(request("/api/shell/health", cookie=cookie, site="cross-site")[0] == 403,
                      "cross-site session rejected")
                check(request("/api/auth/logout", "POST", cookie=cookie)[0] == 204,
                      "logout succeeds")
                check(request("/api/shell/health", cookie=cookie)[0] == 401,
                      "logged-out session rejected")
            finally:
                if daemon.poll() is None:
                    daemon.terminate()
                    try:
                        daemon.wait(timeout=30)
                    except subprocess.TimeoutExpired:
                        daemon.kill()
                        daemon.wait()
                        raise RuntimeError("daemon did not shut down cleanly")
                check(daemon.returncode == 0, "clean daemon shutdown")
        with sqlite3.connect(lab / "state" / "panel.db") as db:
            check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)],
                  "SQLite integrity")
            check(db.execute("PRAGMA foreign_key_check").fetchall() == [],
                  "SQLite foreign keys")
            check(db.execute("PRAGMA user_version").fetchone() == (6,),
                  "SQLite schema version 6")
            if args.version.startswith(("10.", "11.")):
                check(db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='audit_operation_stages'").fetchone() ==
                      ("audit_operation_stages",), "additive audit stage table")


if __name__ == "__main__":
    main()
