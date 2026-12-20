"""V6 browser + real daemon on a disposable, HTTPS loopback-only workspace.

From the checkout root, build the embedded production frontend and native daemon.
Set QA_BINARY and optionally CHROMIUM_EXECUTABLE. Requires Python Playwright,
pexpect, Chromium, OpenSSL and a JDK with the compiler module.
"""
import argparse
import base64
import hashlib
import hmac
import http.client
import http.server
import json
import os
import secrets
import select
import shutil
import socket
import sqlite3
import ssl
import struct
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path

import pexpect
from playwright.sync_api import TimeoutError as BrowserTimeout, expect, sync_playwright


def port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def report(name):
    print("PASS", name, flush=True)


def run(lab, logout_only):
    binary = Path(os.getenv("QA_BINARY", "apps/daemon/mcpanel")).resolve()
    assert binary.is_file(), "build the native daemon with the embedded production frontend"
    backend_port = port()
    outage = threading.Event()
    frames = []

    class Proxy(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def forward(self):
            if self.headers.get("Upgrade", "").lower() == "websocket":
                if outage.is_set():
                    self.send_error(503)
                    return
                try:
                    with socket.create_connection(("127.0.0.1", backend_port)) as upstream:
                        upstream.sendall((f"GET {self.path} HTTP/1.1\r\n" +
                                          "".join(f"{k}: {v}\r\n" for k, v in self.headers.items()) +
                                          "\r\n").encode("latin1"))
                        while not outage.is_set():
                            sources, _, _ = select.select([self.connection, upstream], [], [], .25)
                            for source in sources:
                                data = source.recv(65536)
                                if not data:
                                    return
                                (upstream if source is self.connection else self.connection).sendall(data)
                        self.connection.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                return
            try:
                with_backend = http.client.HTTPConnection("127.0.0.1", backend_port, timeout=15)
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    with_backend.request(self.command, self.path, self.rfile.read(length), dict(self.headers))
                    response = with_backend.getresponse()
                    payload = response.read()
                    self.send_response(response.status)
                    for name, value in response.getheaders():
                        if name.lower() not in ("transfer-encoding", "connection", "content-length"):
                            self.send_header(name, value)
                    self.send_header("Content-Length", str(len(payload)))
                    self.send_header("Content-Security-Policy",
                                     "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                                     f"img-src 'self' data:; connect-src 'self' wss://127.0.0.1:{proxy.server_port}; "
                                     "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
                    self.end_headers()
                    self.wfile.write(payload)
                finally:
                    with_backend.close()
            except (OSError, http.client.HTTPException):
                self.close_connection = True

        do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = do_HEAD = forward

    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
    proxy.daemon_threads = True
    origin = f"https://127.0.0.1:{proxy.server_port}"
    cert, key = lab / "cert", lab / "key"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=localhost", "-keyout", key, "-out", cert],
                   check=True, capture_output=True)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    proxy.socket = context.wrap_socket(proxy.socket, server_side=True)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    instances = lab / "instances"
    instances.mkdir(mode=0o700)
    java = shutil.which("java")
    assert java is not None, "install a JDK"
    env = {k: v for k, v in os.environ.items() if not k.startswith("PANEL_")}
    env.update(PANEL_DATA_DIR=str(lab / "state"), PANEL_INSTANCES_DIR=str(instances),
               PANEL_LISTEN_ADDR=f"127.0.0.1:{backend_port}", PANEL_PUBLIC_ORIGIN=origin,
               PANEL_JAVA_PATH=str(Path(java).resolve()), PANEL_COOKIE_SECURE="true")
    password = secrets.token_urlsafe(24)
    child = pexpect.spawn(str(binary), ["init-owner", "lab-owner"], env=env, encoding="utf-8")
    try:
        child.expect_exact("Password (12 or more characters): ")
        child.sendline(password)
        child.expect(pexpect.EOF)
    finally:
        child.close()
    assert child.exitstatus == 0, "disposable owner creation failed"
    enrollment = lab / "state" / "owner-enrollment"
    assert enrollment.stat().st_mode & 0o777 == 0o600
    seed = base64.b32decode(enrollment.read_text().strip())
    enrollment.unlink()
    proc = subprocess.Popen([str(binary), "serve"], env=env)
    try:
        for _ in range(70):
            assert proc.poll() is None, "daemon terminated before browser session"
            try:
                with socket.create_connection(("127.0.0.1", backend_port), timeout=.2):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("loopback listener not ready")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.getenv("CHROMIUM_EXECUTABLE") or shutil.which("chromium"),
                args=["--no-sandbox", "--disable-dev-shm-usage"])
            ctx = browser.new_context(ignore_https_errors=True, reduced_motion="reduce")
            external, js_errors, csp, sockets = [], [], [], []

            def route(request):
                if request.request.url.startswith(origin + "/"):
                    request.continue_()
                else:
                    external.append(request.request.url.split(":", 1)[0])
                    request.abort()

            ctx.route("**/*", route)
            page = ctx.new_page()
            page.set_default_timeout(9000)
            page.add_init_script("""document.addEventListener('securitypolicyviolation', e => {
              console.error('V6_CSP:' + JSON.stringify([e.violatedDirective, e.blockedURI, e.sourceFile, e.lineNumber]));
            });""")
            page.on("pageerror", lambda e: js_errors.append(str(e)))
            page.on("console", lambda msg: csp.append(msg.text) if msg.text.startswith("V6_CSP:") else None)

            def socket_opened(ws):
                assert ws.url == origin.replace("https:", "wss:") + "/ws/telemetry", ws.url
                sockets.append(ws)

                def received(data):
                    value = json.loads(data)
                    if value.get("type") == "vps.telemetry":
                        frames.append(value)
                        if len(frames) > 15:
                            del frames[:-15]

                ws.on("framereceived", received)

            page.on("websocket", socket_opened)

            def api(path, method="GET", body=None):
                return page.evaluate("""async ([path,method,body]) => {
                  const options = {method};
                  if (body !== null) {
                    options.body = JSON.stringify(body);
                    options.headers = {'Content-Type':'application/json'};
                  }
                  const r = await fetch(path, options);
                  return {status:r.status, body:r.status===204 ? null : await r.json()};
                }""", [path, method, body])

            def has_status(value, state=200):
                assert value["status"] == state, (state, value["status"])
                return value["body"]

            page.goto(origin + "/?demo=1")
            page.get_by_label("Username").wait_for()
            assert api("/api/auth/me")["status"] == 401
            assert not page.get_by_text("Alex Morgan", exact=True).count()
            page.get_by_label("Username").fill("lab-owner")
            page.get_by_label("Password").fill(password)
            step = int(time.time()) // 30
            digest = hmac.digest(seed, struct.pack(">Q", step), hashlib.sha1)
            offset = digest[-1] & 15
            code = (int.from_bytes(digest[offset:offset+4], "big") & 0x7fffffff) % 1000000
            page.get_by_label("Authenticator code").fill(f"{code:06}")
            page.get_by_role("button", name="Sign in", exact=True).click()
            page.get_by_role("navigation", name="Workspace").wait_for(timeout=15000)
            assert has_status(api("/api/auth/me"))["username"] == "lab-owner"
            auth_cookie = next(c for c in ctx.cookies() if c["name"] == "mcpanel_session")
            assert auth_cookie["secure"] and auth_cookie["httpOnly"] and auth_cookie["sameSite"] == "Strict"
            has_status(api("/api/shell/health"))
            report("production login, authoritative owner, strict secure cookie, no demo override")

            if logout_only:
                page.get_by_role("button", name="Profile and settings, lab-owner", exact=True).click()
                page.get_by_role("button", name="Sign out", exact=True).click()
                page.get_by_label("Username").wait_for()
                assert api("/api/auth/me")["status"] == 401
                assert not any(cookie["name"] == "mcpanel_session" for cookie in ctx.cookies())
                assert not external and not js_errors and not csp, (external, js_errors, csp)
                report("explicit browser sign-out invalidates session and clears secure cookie")
                browser.close()
                return

            # Provision and populate only an isolated fixture, never a live instance.
            fixture = "v6-disposable"
            create = dict(id=fixture, name="Disposable v6 Java", edition="java", software="paper",
                          version="test", jar_file="server.jar", min_ram_mb=64, max_ram_mb=256,
                          extra_args=[], port=port(), exposure="private", auto_restart=False)
            has_status(api("/api/instances", "POST", create), 201)
            folder = instances / fixture
            assert folder.is_dir()
            subprocess.run([java, "-m", "jdk.compiler/com.sun.tools.javac.Main", "-d", str(lab),
                            "tools/Fixture.java"], check=True, capture_output=True)
            with zipfile.ZipFile(folder / "server.jar", "w") as jar:
                jar.writestr("META-INF/MANIFEST.MF", "Manifest-Version: 1.0\nMain-Class: Fixture\n\n")
                jar.write(lab / "Fixture.class", "Fixture.class")
            world = folder / "world"
            world.mkdir(mode=0o700)
            (world / "level.dat").write_bytes(b"disposable-v6-verification-world")

            def status(target):
                page.wait_for_function("""async ([id,status]) => {
                  const r = await fetch('/api/instances/' + id);
                  return r.ok && (await r.json()).status === status;
                }""", arg=[fixture, target], timeout=15000)

            sockets.clear()
            frames.clear()
            page.goto(origin + "/#fleet")
            page.get_by_text("Disposable v6 Java", exact=True).first.wait_for()
            assert not page.get_by_text("Survival", exact=True).count()
            page.wait_for_timeout(3000)
            assert frames, "the embedded UI did not receive a real host telemetry frame"
            assert len(sockets) == 1, f"expected one shared socket after reload, saw {len(sockets)} since login"
            report("authoritative Fleet discovered fixture ID; real host stream received")

            action = dict(action="start", confirm=True, confirm_name=None, countdown_seconds=0, reason="QA")
            has_status(api("/api/instances/" + fixture + "/action", "POST", action), 204)
            status("online")
            page.goto(origin + "/#server/" + fixture + "/console")
            field = page.get_by_label("Console command", exact=True)
            expect(field).to_be_enabled(timeout=15000)
            field.fill("burst")
            with page.expect_response(f"**/api/instances/{fixture}/command") as response:
                field.press("Enter")
            assert response.value.status == 204
            page.get_by_text("Fixture line 9999", exact=False).last.wait_for(timeout=25000)
            row_count = page.get_by_role("region", name="Console output").locator("[tabindex='0']").count()
            assert 0 < row_count <= 150, f"burst mounted {row_count} rows instead of a bounded virtual viewport"
            report(f"disposable Java power, browser console command and bounded stream (10,000 emitted; {row_count} rendered)")
            line = page.locator(".console-log-row").filter(has_text="Fixture line 9999").last
            line.press("Shift+F10")
            page.get_by_role("menuitem", name="Copy log line", exact=False).wait_for()
            page.keyboard.press("Escape")
            page.get_by_role("menuitem", name="Copy log line", exact=False).wait_for(state="hidden")

            power_writes = []
            def track_power(request):
                if request.method == "POST" and request.url.endswith(f"/api/instances/{fixture}/action"):
                    power_writes.append(request.url)
            page.on("request", track_power)
            page.get_by_role("button", name="Search", exact=True).click()
            search = page.get_by_role("combobox", name="Search destinations")
            search.fill("kill task")
            page.get_by_role("option", name="Kill task · Disposable v6 Java", exact=False).click()
            kill = page.get_by_role("dialog", name="Force kill Disposable v6 Java?", exact=True)
            kill.get_by_label("Exact instance name", exact=True).fill("Disposable v6 Java ")
            kill.get_by_role("button", name="Force kill", exact=True).click()
            kill.wait_for(state="hidden")
            page.get_by_text("Instance name does not match", exact=True).wait_for()
            status("online")
            assert not power_writes, "wrong-name force kill reached the server"
            report("force-kill exact-name mismatch was rejected without a server request")

            stop = page.get_by_role("button", name="Stop", exact=True)
            stop.click()
            confirm = page.get_by_role("dialog", name="Stop Disposable v6 Java?", exact=True)
            confirm.get_by_role("button", name="Cancel", exact=True).click()
            confirm.wait_for(state="hidden")
            status("online")
            stop.click()
            with page.expect_response(f"**/api/instances/{fixture}/action") as response:
                confirm.get_by_role("button", name="Stop", exact=True).click()
            assert response.value.status == 204 and len(power_writes) == 1
            page.remove_listener("request", track_power)
            report("keyboard console context menu and real stop dialog cancel/confirm")
            status("offline")

            vault = "/api/instances/" + fixture + "/backups?view=v6"
            def backup(operation, name, confirmation="", label="", result=204):
                has_status(api(vault, "POST", dict(operation=operation, name=name,
                                                  confirm_name=confirmation, label=label)), result)

            backup("create", "world")
            saved = has_status(api(vault))["items"][0]
            bid = saved["name"]
            backup("rename", bid, bid, "Verified fixture")
            backup("verify", bid)
            backup("clone", bid, bid, "Disposable copy")
            items = has_status(api(vault))["items"]
            original, copy = next(i for i in items if i["name"] == bid), next(i for i in items if i["name"] != bid)
            assert original["label"] == "Verified fixture" and copy["label"] == "Disposable copy"
            assert original["sha256"] == copy["sha256"] and original["size"] == copy["size"]
            backup("delete", copy["name"], copy["name"])
            page.goto(origin + "/#server/" + fixture + "/backups")
            page.get_by_role("button", name="Refresh", exact=True).click()
            page.get_by_text("Verified fixture", exact=True).wait_for()
            report("real v6 backup create, rename, verify, clone, disposable delete and browser inventory")

            page.set_viewport_size({"width": 1440, "height": 900})
            def open_settings():
                profile = page.get_by_role("button", name="Profile and settings, lab-owner", exact=True)
                profile.click()
                page.get_by_role("button", name="Settings", exact=True).click()
                settings = page.get_by_role("dialog", name="Settings", exact=True)
                settings.wait_for()
                return settings

            settings = open_settings()
            settings.get_by_role("radio", name="Rail", exact=True).click()
            page.wait_for_function("() => document.documentElement.dataset.navigation === 'compact'")
            page.keyboard.press("Escape")
            page.reload()
            page.get_by_role("navigation", name="Workspace").wait_for()
            page.wait_for_function("() => document.documentElement.dataset.navigation === 'compact'")
            settings = open_settings()
            settings.get_by_role("radio", name="Sidebar", exact=True).click()
            page.wait_for_function("() => document.documentElement.dataset.navigation === 'sidebar'")
            settings.get_by_role("radio", name="Top bar", exact=True).click()
            page.wait_for_function("() => document.documentElement.dataset.navigation === 'top'")
            settings.get_by_role("radiogroup", name="Theme", exact=True).get_by_role("radio", name="System", exact=True).click()
            page.keyboard.press("Escape")
            report("Top, Sidebar, Rail and settings persistence")

            for mode in ("dark", "light"):
                page.emulate_media(color_scheme=mode, reduced_motion="reduce")
                page.wait_for_function("(mode) => document.documentElement.dataset.theme === mode", arg=mode)
                for width in (1440, 1024, 768, 375, 320):
                    page.set_viewport_size({"width": width, "height": 900})
                    for destination in ("overview", "fleet", "metrics", "activity"):
                        page.evaluate("path => location.hash = path", destination)
                        page.get_by_role("heading", name=destination.title(), exact=True, level=1).wait_for()
                        try:
                            page.wait_for_function("() => document.documentElement.scrollWidth <= innerWidth", timeout=3500)
                        except BrowserTimeout as e:
                            bounds = page.evaluate("""() => [...document.querySelectorAll('main *')]
                              .filter(e => e.getBoundingClientRect().right > innerWidth + 1)
                              .slice(0,10).map(e => [e.tagName, e.getAttribute('class'), Math.round(e.getBoundingClientRect().right)])""")
                            raise AssertionError(f"{mode} {destination} at {width}px overflow: {bounds}") from e
                        assert page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
            report("four live routes, five widths, dark/light and reduced motion; no page overflow")

            old = len(sockets)
            outage.set()
            page.get_by_text("Retry connection", exact=True).wait_for(timeout=10000)
            outage.clear()
            page.get_by_text("Retry connection", exact=True).wait_for(state="hidden", timeout=20000)
            assert len(sockets) > old
            report("live WebSocket disconnect is visible and recovers")
            page.get_by_role("button", name="Profile and settings, lab-owner", exact=True).click()
            page.get_by_role("link", name="Manage active sessions", exact=False).click()
            page.get_by_role("heading", name="This device", exact=True).wait_for()
            assert page.url.endswith("/preferences")
            report("schema-6 active sessions link, current device visible in legacy Preferences")
            page.goto(origin + "/#overview")
            page.get_by_role("navigation", name="Workspace").wait_for()
            # Delete only the disposable session. Exercise normal server rejection and UI recovery.
            with sqlite3.connect(lab / "state" / "panel.db") as db:
                db.execute("DELETE FROM sessions")
            page.get_by_label("Username").wait_for(timeout=25000)
            assert api("/api/auth/me")["status"] == 401
            report("expired/revoked active session returns to sign-in")
            assert not external and not js_errors and not csp, (external, js_errors, csp)
            report("no off-origin requests, page exceptions or CSP violations")
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=50)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        proxy.shutdown()
        proxy.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--logout-only", action="store_true", help="check explicit logout on a fresh isolated session")
    parsed = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="tonimpanel-v6-qa-") as temp:
        run(Path(temp), parsed.logout_only)
