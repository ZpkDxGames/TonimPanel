"""Run from the checkout root with Python Playwright, pexpect, Chromium and OpenSSL installed."""
import base64
import hashlib
import hmac
import http.client
import http.server
import os
from pathlib import Path
import platform
import secrets
import json

import select
import socket
import ssl
import struct
import subprocess
import tempfile
import threading
import time
import shutil

import pexpect
from playwright.sync_api import sync_playwright

import sys
final="--final" in sys.argv
files="--files" in sys.argv
management="--management" in sys.argv
instances="--slice7" in sys.argv or final or files or management or "--instances" in sys.argv
reads,posts=[],[]
binary = Path(os.getenv("QA_BINARY","apps/daemon/mcpanel")).resolve()
evidence = Path("qa-output") / ("final" if final else "files" if files else "management" if management else "console" if instances else "overview")
evidence.mkdir(parents=True,exist_ok=True)
with tempfile.TemporaryDirectory() as temp:
    lab = Path(temp)
    local = socket.socket()
    local.bind(("127.0.0.1", 0))
    port = local.getsockname()[1]
    local.close()

    interrupt_stream=threading.Event()
    pause_frames=threading.Event()
    class Proxy(http.server.BaseHTTPRequestHandler):
        def forward(self):
            if self.headers.get("Upgrade","").lower()=="websocket":
                if interrupt_stream.is_set():
                    self.send_error(503);return
                with socket.create_connection(("127.0.0.1",port)) as backend:
                    backend.sendall((f"GET {self.path} HTTP/1.1\r\n"+"".join(f"{k}: {v}\r\n" for k,v in self.headers.items())+"\r\n").encode("latin1"))
                    print("WS handshake fetch metadata", self.headers.get("Sec-Fetch-Site","absent"),flush=True)
                    while not interrupt_stream.is_set():
                        readable,_,_=select.select([self.connection,backend],[],[],10)
                        if not readable: return
                        for source in readable:
                            data=source.recv(65536)
                            while source is backend and pause_frames.is_set(): time.sleep(0.05)
                            if not data:return
                            (backend if source is self.connection else self.connection).sendall(data)
                return
            if self.path.startswith(("/api/instances","/api/audit")):
                site=self.headers.get_all("Sec-Fetch-Site")==["same-origin"]
                if self.command=="GET": reads.append(site and "Origin" not in self.headers)
                else: posts.append(site and self.headers.get_all("Origin")==[origin])
            upstream = http.client.HTTPConnection("127.0.0.1", port)
            body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            upstream.request(self.command, self.path, body, dict(self.headers))
            response = upstream.getresponse()
            self.send_response(response.status)
            for name, value in response.getheaders():
                if name.lower() not in ("transfer-encoding", "connection"):
                    self.send_header(name, value)
            if "--slice7" in sys.argv:
                self.send_header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self' wss://"+self.headers["Host"]+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(response.read())
            upstream.close()

        do_PUT = do_GET = do_POST = do_PATCH = do_DELETE = forward

        def log_message(self, *args):
            pass

    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
    origin = f"https://127.0.0.1:{proxy.server_port}"
    cert, key = lab / "cert", lab / "key"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert], check=True, capture_output=True)
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key)
    proxy.socket = tls.wrap_socket(proxy.socket, server_side=True)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    env = dict(os.environ, PANEL_DATA_DIR=str(lab / "state"), PANEL_LISTEN_ADDR=f"127.0.0.1:{port}", PANEL_PUBLIC_ORIGIN=origin)
    if instances:
        (lab/"instances").mkdir(mode=0o700)
        env.update(PANEL_INSTANCES_DIR=str(lab/"instances"),PANEL_JAVA_PATH=str(Path(shutil.which("java")).resolve()))
    if final:
        with socket.socket() as adapter:
            adapter.bind(("127.0.0.1",0))
            env["PANEL_ADAPTER_PORT"]=str(adapter.getsockname()[1])
    password = secrets.token_urlsafe(24)
    child = pexpect.spawn(str(binary), ["init-owner", "lab-owner"], env=env, encoding="utf-8")
    child.expect_exact("Password (12 or more characters): ")
    child.sendline(password)
    child.expect(pexpect.EOF)
    child.close()
    assert child.exitstatus == 0
    enrollment=lab/"state"/"owner-enrollment"
    assert enrollment.stat().st_mode & 0o777 == 0o600
    seed=base64.b32decode(enrollment.read_text().strip())
    enrollment.unlink()
    proc = subprocess.Popen([binary, "serve"], env=env)
    try:
        time.sleep(2)
        def rss():
            return next(line for line in Path(f"/proc/{proc.pid}/status").read_text().splitlines() if line.startswith("VmRSS:"))
        print(platform.machine(), "single daemon, two seconds after startup, zero clients", rss(), flush=True)
        with sync_playwright() as driver:
            pub=subprocess.check_output(["openssl","x509","-in",cert,"-pubkey","-noout"])
            der=subprocess.check_output(["openssl","pkey","-pubin","-outform","DER"],input=pub)
            pin=base64.b64encode(hashlib.sha256(der).digest()).decode()
            browser = driver.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium"), args=["--no-sandbox","--ignore-certificate-errors-spki-list="+pin])
            ctx = browser.new_context(ignore_https_errors=False, reduced_motion="reduce")
            page = ctx.new_page()
            frames=[]
            sockets=[]
            totals=[]
            polls=[]
            def watch_socket(ws):
                if ws.url==origin.replace("https://","wss://")+"/ws/telemetry":
                    sockets.append(ws)
                    def receive(data):
                        sample=json.loads(data)
                        if sample["type"]=="vps.telemetry":
                            totals.append(sample["payload"]["instances_summary"])
                            frames.append((sample["timestamp"],time.monotonic()))
                    ws.on("framereceived",receive)
            page.on("websocket",watch_socket)
            page.on("request",lambda req: polls.append(time.monotonic()) if req.url.endswith("/api/vps/telemetry/latest") else None)
            violations=[]
            if "--slice7" in sys.argv:
                page.on("console",lambda m: violations.append(m.type) if "content security policy" in m.text.lower() else None)
                page.on("request",lambda r: violations.append("external") if not r.url.startswith(origin+"/") else None)
                page.on("pageerror",lambda e:violations.append(type(e).__name__))
            page.goto(origin+"/overview")
            page.get_by_label("Username").fill("lab-owner")
            page.get_by_label("Password").fill(password)
            digest = hmac.digest(seed, struct.pack(">Q", int(time.time()) // 30), hashlib.sha1)
            start = digest[-1] & 15
            code = (int.from_bytes(digest[start:start+4], "big") & 0x7fffffff) % 1000000
            page.get_by_label("Authenticator code").fill(f"{code:06}")
            page.keyboard.press("Enter")
            page.get_by_text("Running", exact=True).wait_for()
            if "--slice7" in sys.argv:
                from verify_seven import check
                check(page,origin,ctx,violations,sockets,frames,lab,pause_frames,interrupt_stream)
                browser.close()
                sys.exit(0)
            if "--stale" in sys.argv:
                host=page.locator(".host")
                host.get_by_text("connected · Live",exact=True).wait_for()
                pause_frames.set()
                try: host.get_by_text("connected · Stale",exact=True).wait_for(timeout=6500)
                finally: pause_frames.clear()
                host.get_by_text("connected · Live",exact=True).wait_for()
                assert len(sockets)==1 and not polls
                print("PASS held local frames, observed connected stale and live recovery with one socket")
                browser.close()
                sys.exit(0)
            if final:
                from verify_final import verify
                verify(page,lab,env,evidence,rss,reads,posts,sockets,totals,binary)
                browser.close()
                sys.exit(0)
            if management or files:
                if files: from verify_files import verify
                else: from verify_management import verify
                verify(page,lab,env,evidence,rss,reads,posts,sockets,totals)
                browser.close()
                sys.exit(0)
            if instances:
                from verify_instances import verify
                verify(page,lab,env,evidence,rss,reads,posts)
                browser.close()
                sys.exit(0)
            page.get_by_role("heading",name="How has CPU load changed?").wait_for()
            page.get_by_label("History range").select_option("7d")
            page.get_by_role("button",name="View as table").click()
            assert page.locator("tbody tr").count()==168
            page.get_by_role("button",name="Hide table").click()
            deadline=time.monotonic()+85
            while len(frames)<66 and time.monotonic()<deadline: page.wait_for_timeout(200)
            assert len(frames)>=66 and len(set(v[0] for v in frames))>=66
            assert not polls, "unexpected polling during healthy WebSocket"
            print(platform.machine(),"one Chromium native WebSocket; 66 distinct frames in",round(frames[65][1]-frames[0][1],2),"seconds; zero latest-sample polls;",rss(),flush=True)
            interrupt_stream.set()
            page.locator(".host").get_by_text("HTTPS polling · Live",exact=True).wait_for()
            assert polls
            interrupt_stream.clear()
            page.locator(".host").get_by_text("connected · Live",exact=True).wait_for()
            baseline=len(polls);count=len(frames);page.wait_for_timeout(3500)
            assert len(frames)>=count+2 and len(polls)==baseline
            print("PASS induced WebSocket outage produced",baseline,"fallback polls; direct frames resumed and polling stopped",flush=True)
            assert ctx.cookies()[0]["secure"] and ctx.cookies()[0]["httpOnly"]
            page.set_viewport_size({"width":1440,"height":860})
            page.get_by_label("History range").select_option("15m")
            page.get_by_role("button",name="View as table").click()
            page.wait_for_function("Array.from(document.querySelectorAll('tbody tr')).some(r=>r.children[1]?.textContent!=='—')")
            page.get_by_role("button",name="Hide table").click()
            toggle=page.get_by_role("button",name="Toggle sidebar")
            page.keyboard.press("Tab")
            toggle.focus()
            assert toggle.evaluate("e=>getComputedStyle(e).outlineStyle=='solid'")
            page.keyboard.press("Enter")
            assert page.locator(".shell.compact").count()==1
            page.keyboard.press("Enter")
            for theme in ("dark", "light"):
                if theme == "light":
                    page.get_by_role("button", name="Switch theme").click()
                for width in (1440, 1024, 768, 375):
                    page.set_viewport_size({"width":width, "height":860})
                    page.wait_for_function("document.documentElement.scrollWidth <= innerWidth",timeout=4000)
                    assert page.evaluate("document.documentElement.dataset.theme") == theme
                    assert page.evaluate("matchMedia('(prefers-reduced-motion:reduce)').matches")
                    ratios=page.evaluate("""() => {
                      const css=getComputedStyle(document.documentElement);
                      function lum(key){let h=css.getPropertyValue(key).trim().slice(1);if(h.length===3)h=h.split("").map(x=>x+x).join("");
                        const c=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
                        return .2126*c[0]+.7152*c[1]+.0722*c[2]}
                      return [['--text-1','--bg-surface'],['--text-2','--bg-surface'],['--on-accent','--accent'],['--line-control','--bg-inset'],['--accent','--bg-raised']].map(pair=>{
                        const [a,b]=pair.map(lum);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)})}""")
                    assert min(ratios[:3])>=4.5 and min(ratios[3:])>=3,ratios
                    assert page.locator(".numeric").first.evaluate("e=>getComputedStyle(e).fontVariantNumeric.includes('tabular-nums')")
                    page.evaluate("window.scrollTo(0,0)")
                    page.screenshot(full_page=True,mask_color="slategray",mask=[page.locator(".hero h2"),page.locator(".host"),page.locator(".crumb")],path=str(evidence / f"{theme}-{width}.png"))
                    print("PASS", theme, width, "no horizontal overflow; reduced motion")
            page.keyboard.press("Control+k")
            page.get_by_label("Find a page").fill("health")
            page.keyboard.press("Tab")
            page.keyboard.press("Enter")
            page.get_by_role("heading", name="Daemon health", exact=True).wait_for()
            assert page.url.endswith("/health")
            page.reload()
            page.get_by_role("heading",name="Daemon health",exact=True).wait_for()
            page.go_back()
            page.get_by_role("heading",name="Overview",exact=True).wait_for()
            page.go_forward()
            page.get_by_role("heading",name="Daemon health",exact=True).wait_for()
            page.get_by_role("button",name="Open navigation").focus()
            page.keyboard.press("Enter")
            assert page.get_by_role("dialog",name="Navigation").is_visible()
            page.keyboard.press("Escape")
            assert page.get_by_role("button",name="Open navigation").evaluate("e=>e===document.activeElement")
            for route, status, cache in (("/review",200,"no-cache"),("/assets/missing.js",404,None),("/api/missing",403,None)):
                response=ctx.request.get(origin+route)
                assert response.status==status
                if cache: assert response.headers["cache-control"]==cache
                else: assert "text/html" not in response.headers["content-type"]
            asset=page.locator('script[src]').get_attribute('src')
            assert ctx.request.get(origin+asset).headers['cache-control']=="public, max-age=31536000, immutable"
            page.get_by_role("button",name="Sign out").focus()
            page.keyboard.press("Enter")
            page.get_by_role("heading",name="Owner sign-in").wait_for()
            assert ctx.request.get(origin+"/api/auth/me").status==401
            browser.close()
        print("PASS real CLI, HTTPS login, health, navigation, cache policy and logout")
        time.sleep(10)
        print(platform.machine(), "ten seconds idle after real login/logout, browser closed", rss())
    finally:
        proc.terminate()
        proc.wait()
        proxy.shutdown()
