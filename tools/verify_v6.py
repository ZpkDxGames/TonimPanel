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
from urllib.parse import urlsplit

import pexpect
from playwright.sync_api import TimeoutError as BrowserTimeout, expect, sync_playwright


def port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def report(name):
    print("PASS", name, flush=True)


def run(lab, logout_only, telemetry_only=False, chat_only=False, bedrock_only=False, rejected=False, overlays_only=False):
    binary = Path(os.getenv("QA_BINARY", "apps/daemon/mcpanel")).resolve()
    assert binary.is_file(), "build the native daemon with the embedded production frontend"
    backend_port = port()
    outage = threading.Event()
    frames = []
    active_streams = set()
    streams_lock = threading.Lock()

    def active_stream_count():
        with streams_lock:
            return len(active_streams)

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
                        with streams_lock:
                            active_streams.add(self.connection)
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
                finally:
                    with streams_lock:
                        active_streams.discard(self.connection)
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
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", key, "-out", cert], check=True, capture_output=True)
    # Chromium loads service workers outside the page's certificate override.
    # Trust only this run's freshly generated loopback key in the test browser.
    pem = subprocess.check_output(["openssl", "x509", "-in", cert, "-pubkey", "-noout"])
    der = subprocess.check_output(["openssl", "pkey", "-pubin", "-outform", "DER"], input=pem)
    loopback_pin = base64.b64encode(hashlib.sha256(der).digest()).decode("ascii")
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
    if bedrock_only or rejected:
        from verify_bedrock import prepare_bedrock
        pairs = prepare_bedrock(lab, env, rejected)
    adapter_port = port() if telemetry_only else None
    if adapter_port is not None:
        env["PANEL_ADAPTER_PORT"] = str(adapter_port)
    if chat_only:
        from verify_v6_chat import prepare_chat
        chat_port = port()
        chat_peers = prepare_chat(lab, chat_port, env)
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
                args=["--no-sandbox", "--disable-dev-shm-usage",
                      "--ignore-certificate-errors-spki-list=" + loopback_pin])
            ctx = browser.new_context(ignore_https_errors=True, reduced_motion="reduce")
            external, js_errors, csp, sockets = [], [], [], []
            legacy_assets = []

            def route(request):
                if request.request.url.startswith(origin + "/"):
                    request.continue_()
                else:
                    external.append(request.request.url.split(":", 1)[0])
                    request.abort()

            ctx.route("**/*", route)
            page = ctx.new_page()
            page.set_default_timeout(9000)
            avatar_loads = []
            page.on("request", lambda request: avatar_loads.append(request.resource_type)
                    if urlsplit(request.url).path == "/api/auth/avatar" else None)
            page.add_init_script("""document.addEventListener('securitypolicyviolation', e => {
              console.error('V6_CSP:' + JSON.stringify([e.violatedDirective, e.blockedURI, e.sourceFile, e.lineNumber]));
            });""")
            page.on("pageerror", lambda e: js_errors.append(str(e)))
            page.on("request", lambda request: legacy_assets.append(urlsplit(request.url).path)
                    if "/assets/legacy-entry-" in request.url else None)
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
            assert not avatar_loads, "signed-out shell must not request the owner's avatar"
            if bedrock_only or rejected:
                assert api("/api/instance-profiles")["status"] == 401
            assert api("/api/auth/me")["status"] == 401
            assert api("/api/auth/avatar")["status"] == 401
            if chat_only:
                assert api("/api/chat")["status"] == 401
                assert api("/api/chat/avatar/MHF_Steve")["status"] == 401
            if telemetry_only:
                for path in ("/api/vps/instances/runtime", "/api/vps/instances/storage",
                             "/api/vps/instances/cpu-footprint",
                             "/api/instances/v6-disposable/runtime-details"):
                    assert api(path)["status"] == 401, path
                report("all telemetry detail endpoints reject unauthenticated requests")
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
            profile = page.get_by_role("button", name="Profile and settings, lab-owner", exact=True)
            expect(profile.locator(".account-portrait")).to_have_text("LA")
            assert api("/api/auth/avatar")["status"] == 404, "Google-off panel serves no avatar"
            report("avatar protected without owner session and initials shown when Google is off")

            if chat_only:
                from verify_v6_chat import check_chat
                check_chat(page, origin, chat_port, chat_peers, api)
                assert not external and not js_errors and not csp, (external, js_errors, csp)
                report("no off-origin browser requests, page exceptions or CSP violations during chat")
                browser.close()
                return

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

            if rejected:
                profile.click()
                page.get_by_role("button", name="Settings", exact=True).click()
                page.get_by_role("radiogroup", name="Theme", exact=True).get_by_role("radio",name="System",exact=True).click()
                page.keyboard.press("Escape")

            # Provision and populate only an isolated fixture, never a live instance.
            fixture = "v6-disposable"
            assert page.goto(origin + "/instances/new").ok
            expect(page.get_by_role("heading", name="Create instance", exact=True)).to_be_visible()
            assert urlsplit(page.url).fragment == "create"
            if not bedrock_only:
                page.get_by_role("radio", name="Bedrock Edition").click()
                if rejected:
                    assert has_status(api("/api/instance-profiles")) == {
                        "bedrock_version": "", "bedrock_ports": [], "bedrock_rejected": True}
                    message = page.get_by_text("Bedrock setup failed host checks", exact=False)
                    expect(message).to_be_visible()
                    assert str(lab) not in page.locator("body").inner_text()
                    with page.expect_response("**/api/instance-profiles"):
                        page.get_by_role("button", name="Check again").click()
                    expect(message).to_be_visible()
                    for mode in ("light", "dark"):
                        for width in (1440,1024,768,375,320):
                            page.emulate_media(color_scheme=mode, reduced_motion="reduce")
                            page.wait_for_function("(mode) => document.documentElement.dataset.theme === mode", arg=mode)
                            page.set_viewport_size({"width":width,"height":900})
                            page.wait_for_timeout(150)
                            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
                    page.set_viewport_size({"width":1440,"height":900})
                    report("rejected service-owned installation exposes no ports or paths, retry and layout pass")
                else:
                    page.get_by_text("Bedrock needs a verified server installation", exact=False).wait_for()
                expect(page.get_by_role("button", name="Create instance", exact=True)).to_be_disabled()
                page.get_by_role("radio", name="Java Edition").click()
                report("unavailable Bedrock runtime leaves Java available and Bedrock creation disabled")
            if overlays_only:
                software = page.get_by_role("button", name="Server software, Paper")
                software.press("Enter")
                page.get_by_role("menuitemradio", name="Vanilla", exact=True).click()
                expect(page.locator('input[name="software"]')).to_have_value("vanilla")
                page.get_by_role("button", name="Server software, Vanilla").press("Enter")
                page.get_by_role("menuitemradio", name="Paper", exact=True).click()
                expect(page.locator('input[name="software"]')).to_have_value("paper")
                binding = page.get_by_role("button", name="Binding, Private (loopback)")
                binding.click()
                page.get_by_role("menuitemradio", name="Public", exact=True).click()
                expect(page.locator('input[name="exposure"]')).to_have_value("public")
                page.get_by_role("button", name="Binding, Public").press("Enter")
                page.get_by_role("menuitemradio", name="Private (loopback)", exact=True).click()
                expect(page.locator('input[name="exposure"]')).to_have_value("private")
                assert not page.locator('select').count()
                report("custom form pickers keyboard and pointer update real FormData without submitting")
            for label, value in {
                "Display name": "Disposable v6 Java", "Instance ID": fixture, "Version": "test",
                "Minimum RAM (MiB)": "64", "Maximum RAM (MiB)": "256", "Game port": str(port()),
            }.items():
                page.get_by_label(label, exact=True).fill(value)
            submit = page.get_by_role("button", name="Create instance", exact=True)
            expect(submit).to_be_enabled()
            with page.expect_response(lambda r: r.url == origin + "/api/instances" and
                                      r.request.method == "POST") as response:
                submit.click()
            assert response.value.status == 201, response.value.status
            page.wait_for_function("(id) => location.hash === '#server/' + id + '/files'", arg=fixture)
            report("Create instance alias and real v6 create form provisioned a disposable fixture")
            if overlays_only:
                from verify_v7_overlays import check_overlays
                check_overlays(page, lab, origin, fixture)
                assert not external and not js_errors and not csp, (external, js_errors, csp)
                report("no off-origin requests, page exceptions or CSP violations during overlay checks")
                browser.close()
                return
            if rejected:
                assert not external and not js_errors and not csp, (external, js_errors, csp)
                browser.close()
                return
            folder = instances / fixture
            assert folder.is_dir()
            world = folder / "world"
            world.mkdir(mode=0o700)
            (world / "level.dat").write_bytes(b"disposable-v6-verification-world")
            if telemetry_only:
                with (world / "fixture-chunk-data").open("wb") as allocated:
                    os.posix_fallocate(allocated.fileno(), 0, 12 * 1024 * 1024)
            subprocess.run([java, "-m", "jdk.compiler/com.sun.tools.javac.Main", "-d", str(lab),
                            "tools/Fixture.java"], check=True, capture_output=True)
            with zipfile.ZipFile(folder / "server.jar", "w") as jar:
                jar.writestr("META-INF/MANIFEST.MF", "Manifest-Version: 1.0\nMain-Class: Fixture\n\n")
                jar.write(lab / "Fixture.class", "Fixture.class")

            def status(target):
                page.wait_for_function("""async ([id,status]) => {
                  const r = await fetch('/api/instances/' + id);
                  return r.ok && (await r.json()).status === status;
                }""", arg=[fixture, target], timeout=15000)

            if bedrock_only:
                from verify_bedrock import check_bedrock
                check_bedrock(page, origin, instances, pairs, api, fixture)
                assert not external and not js_errors and not csp, (external, js_errors, csp)
                report("no off-origin requests, page exceptions or CSP violations")
                browser.close()
                return

            if adapter_port is not None:
                from verify_v6_telemetry import check_telemetry
                check_telemetry(page, lab, env, binary, origin, fixture, adapter_port, api, status)
                assert not external and not js_errors and not csp, (external, js_errors, csp)
                report("no off-origin requests, page exceptions or production CSP violations")
                browser.close()
                return

            sockets.clear()
            frames.clear()
            page.goto(origin + "/instances")
            page.get_by_text("Disposable v6 Java", exact=True).first.wait_for()
            assert not page.get_by_text("Survival", exact=True).count()
            page.wait_for_timeout(3000)
            assert frames, "the embedded UI did not receive a real host telemetry frame"
            open_sockets = active_stream_count()
            assert open_sockets == 1, f"expected one active shared socket after load, saw {open_sockets}"
            report("authoritative Fleet discovered fixture ID; real host stream received")

            # The overview card's full-tile link remains keyboard/language accessible,
            # while the visual card must not render its screen-reader label.
            page.goto(origin + "/overview")
            offline = page.locator("article.instance").filter(has=page.get_by_role(
                "heading", name="Disposable v6 Java", exact=True)).first
            expect(offline).to_be_visible()
            cover = offline.get_by_role("link", name="View Disposable v6 Java", exact=True)
            expect(cover).to_have_attribute("href", f"#server/{fixture}")
            assert cover.evaluate("""a => [...a.querySelectorAll('*')].every(el => {
              if (!el.textContent.trim()) return true;
              const s = getComputedStyle(el), b = el.getBoundingClientRect();
              return s.visibility === 'hidden' || s.display === 'none' ||
                (b.width <= 1 && b.height <= 1 && (s.clip !== 'auto' || s.clipPath !== 'none'));
            }) && [...a.childNodes].every(n => n.nodeType !== Node.TEXT_NODE || !n.textContent.trim())"""),                 "View ... leaked onto an offline instance card"
            visible_values = offline.evaluate("""el => Object.fromEntries(
              [...el.querySelectorAll('.readout, .memory')].map(metric => {
                const value=metric.querySelector('b').cloneNode(true);
                for(const hidden of value.querySelectorAll('.visually-hidden')) hidden.remove();
                return [metric.querySelector('small').textContent, value.textContent.trim()];
              }))""")
            assert visible_values["CPU · host"] == "—", visible_values
            assert visible_values["Players"].startswith("—"), visible_values
            assert visible_values["TPS · MSPT"] == "— · —", visible_values
            assert visible_values["RAM · RSS"].startswith("— / ") and visible_values["RAM · RSS"].endswith("GiB"), visible_values
            report("offline card uses compact unknown-value dashes and a nonvisual accessible View link")

            option_writes = []
            def track_options(request):
                if request.method != "GET" and "/api/instances" in request.url:
                    option_writes.append(request.url)
            page.on("request", track_options)
            cover.scroll_into_view_if_needed()
            cover.press("Shift+F10")
            page.get_by_role("menuitem", name="Change icon", exact=False).press("Enter")
            icon = page.get_by_role("dialog", name="Disposable v6 Java icon", exact=True)
            icon.get_by_role("button", name="Gear", exact=True).click()
            icon.get_by_role("button", name="Save", exact=True).click()
            icon.wait_for(state="hidden")
            cover.scroll_into_view_if_needed()
            cover.press("Shift+F10")
            page.get_by_role("menuitem", name="Disk warning", exact=False).press("Enter")
            threshold = page.get_by_role("dialog", name="Disposable v6 Java disk warning", exact=True)
            threshold.get_by_label("Reference size (GiB)", exact=True).fill("42")
            threshold.get_by_role("button", name="Save", exact=True).click()
            threshold.wait_for(state="hidden")
            page.reload()
            cover.wait_for()
            page.wait_for_function("""(id) => {
              const option = JSON.parse(localStorage.getItem('tonim-v6-instance-options') || '{}')[id];
              return option?.artwork === 'settings' && option?.threshold === 42;
            }""", arg=fixture)
            assert not option_writes, "local card customization made server writes"
            page.remove_listener("request", track_options)
            report("live card Change icon and Disk warning persist locally with no instance writes")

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
            expect(kill.get_by_role("button", name="Force kill", exact=True)).to_be_disabled()
            kill.get_by_role("button", name="Cancel", exact=True).click()
            kill.wait_for(state="hidden")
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

            def assert_shell(expected_hash):
                page.wait_for_function("""expected =>
                  location.pathname === '/' && location.hash === expected &&
                  document.querySelectorAll('.bar.glass > .inner').length === 1 &&
                  document.querySelectorAll('main#content > .route').length === 1""",
                  arg=expected_hash)
                assert not legacy_assets, legacy_assets

            # Real direct loads must canonicalize into the same v6 shell, not
            # merely show an HTML 200 or a fallback panel of the old app.
            page.set_viewport_size({"width": 1024, "height": 900})
            base = f"/instances/{fixture}"
            tops = {"/": ("#overview", "Overview"), "/overview": ("#overview", "Overview"),
                    "/instances": ("#fleet", "Fleet"), "/activity": ("#activity", "Activity"),
                    "/history": ("#metrics", "Metrics")}
            for entry, (route_hash, title) in tops.items():
                assert page.goto(origin + entry).ok
                assert_shell(route_hash)
                expect(page.get_by_role("heading", name=title, exact=True, level=1)).to_be_visible()
            sections = {"console": ("Console", "Console"), "settings": ("Settings", "Server settings"),
                        "worlds": ("Worlds", "Worlds"), "files": ("Files", "Files"),
                        "mods": ("Mods", "Mods & plugins"), "gamerules": ("Gamerules", "Gamerules")}
            for tab, (nav_name, title) in sections.items():
                assert page.goto(origin + base + "/" + tab).ok
                assert_shell(f"#server/{fixture}/{tab}")
                expect(page.get_by_role("navigation", name="Instance sections")
                       .get_by_role("link", name=nav_name, exact=False)).to_have_attribute("aria-current", "page")
                expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible()
                if tab == "console":
                    expect(page.get_by_label("Console command", exact=True)).to_be_disabled()
                elif tab == "settings":
                    expect(page.get_by_label("motd", exact=True)).to_be_visible()
                elif tab == "worlds":
                    expect(page.get_by_role("heading", name="world", exact=True)).to_be_visible()
                elif tab == "files":
                    expect(page.get_by_role("list", name="Directory contents")
                           .get_by_text("server.jar", exact=True)).to_be_visible()
                elif tab == "mods":
                    expect(page.get_by_label("Upload JAR", exact=True)).to_be_visible()
                elif tab == "gamerules":
                    expect(page.get_by_text("The native management connection is unavailable.", exact=True)).to_be_visible()
            page.reload()
            assert_shell(f"#server/{fixture}/gamerules")
            expect(page.get_by_role("heading", name="Gamerules", exact=True)).to_be_visible()
            assert page.goto(origin + "/preferences").ok
            assert_shell("#preferences")
            expect(page.get_by_role("heading", name="This device", exact=True)).to_be_visible()
            page.evaluate("() => { document.documentElement.dataset.qaDocument = 'v6-one-shell'; }")
            top_nav = page.get_by_role("navigation", name="Workspace")
            top_nav.get_by_role("link", name="Activity", exact=True).click()
            assert_shell("#activity")
            page.go_back()
            assert_shell("#preferences")
            expect(page.get_by_role("heading", name="This device", exact=True)).to_be_visible()
            assert page.evaluate("""() => document.documentElement.dataset.theme === 'light'
              && document.documentElement.dataset.qaDocument === 'v6-one-shell'""")
            report("12 direct route entries use one v6 shell, no legacy bundles; route, theme, back and reload are stable")

            # A direct document load starts a fresh transport. Let it reach live
            # first, or a still-connecting banner could masquerade as the outage.
            retry = page.get_by_text("Retry connection", exact=True)
            retry.wait_for(state="hidden", timeout=15000)
            def await_fresh_stream_after(previous_stamp):
                deadline = time.monotonic() + 8
                while (not frames or frames[-1]["timestamp"] == previous_stamp) and time.monotonic() < deadline:
                    page.wait_for_timeout(100)
                assert frames and frames[-1]["timestamp"] != previous_stamp, "host telemetry did not resume"
                return frames[-1]["timestamp"]

            before = await_fresh_stream_after(frames[-1]["timestamp"] if frames else None)
            old = len(sockets)
            outage.set()
            retry.wait_for(timeout=10000)
            outage.clear()
            retry.wait_for(state="hidden", timeout=20000)
            await_fresh_stream_after(before)
            assert len(sockets) > old
            assert active_stream_count() == 1
            report("live WebSocket disconnect is visible and recovers into one active transport")
            page.get_by_role("button", name="Profile and settings, lab-owner", exact=True).click()
            page.get_by_role("link", name="Manage active sessions", exact=False).click()
            page.get_by_role("heading", name="This device", exact=True).wait_for()
            assert_shell("#preferences")
            report("schema-6 active sessions link, current device visible in v6 Preferences")
            page.goto(origin + "/#overview")
            page.get_by_role("navigation", name="Workspace").wait_for()
            # The installed v4 worker may survive deployment. The served v6
            # retirement worker must target old panel caches, not other data.
            assert page.evaluate("""async () => {
              await caches.open('tonim-static-7');
              await caches.open('v6-qa-unrelated');
              return (await caches.keys()).includes('tonim-static-7');
            }""")
            page.evaluate("async () => { await navigator.serviceWorker.register('/sw.js'); }")
            page.wait_for_function("""async () =>
              !(await navigator.serviceWorker.getRegistration()) &&
              !(await caches.keys()).includes('tonim-static-7') &&
              (await caches.keys()).includes('v6-qa-unrelated')""")
            report("retirement worker unregisters and deletes only the old TonimPanel cache")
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
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--logout-only", action="store_true", help="check explicit logout on a fresh isolated session")
    modes.add_argument("--telemetry-only", action="store_true", help="check real local telemetry, charts and disposable adapter integration")
    modes.add_argument("--chat-only", action="store_true", help="check production chat through local HTTPS and disposable bridge peers")
    modes.add_argument("--bedrock-only", action="store_true", help="run two isolated Bedrock process fixtures with Java")
    modes.add_argument("--bedrock-rejected", action="store_true", help="reject a service-owned BDS fixture and create Java")
    modes.add_argument("--overlays-only", action="store_true", help="test shared pickers, scroll regions and overlay interactions")
    parsed = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="tonimpanel-v6-qa-") as temp:
        run(Path(temp), parsed.logout_only, parsed.telemetry_only, parsed.chat_only, parsed.bedrock_only, parsed.bedrock_rejected, parsed.overlays_only)
