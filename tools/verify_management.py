"""Disposable TLS mock for Java 1.21.11 OpenRPC. No live game connection."""
import hashlib
import json
import sqlite3
import ssl
import subprocess
import threading
import time
import zipfile
from cryptography.hazmat.primitives.serialization import pkcs12, Encoding, PrivateFormat, NoEncryption
from websockets.sync.server import serve
from playwright.sync_api import expect

def verify(page,lab,env,evidence,rss,reads,posts,sockets,totals):
    page.set_default_timeout(12000)
    page.on("pageerror",lambda e:print("unexpected page error",type(e).__name__))
    button=lambda name:page.get_by_role("button",name=name,exact=True)
    tab=lambda name:page.get_by_role("link",name=name,exact=True).click()
    page.evaluate("window.auditDocument=42")
    button("Instances").click()
    page.get_by_text("Create instance",exact=True).click()
    for field,value in dict(name="Local fixture",id="local",version="1.21.11",min="64",max="256",port="25566").items():
        page.locator(f'input[name="{field}"]').fill(value)
    button("Create directory").click()
    page.locator(".server[data-state=offline]").wait_for()
    tab("Players")
    page.get_by_text("Players · Not connected",exact=True).wait_for()
    directory=lab/"instances/local"
    properties=dict(line.split("=",1) for line in (directory/"server.properties").read_text().splitlines())
    assert properties["management-server-host"]=="127.0.0.1" and properties["management-server-tls-enabled"]=="true"
    secret=properties["management-server-secret"]
    assert len(secret)==40 and secret.isalnum()
    password=hashlib.sha256(("keystore:"+secret).encode()).hexdigest().encode()
    private,cert,_=pkcs12.load_key_and_certificates((directory/"management.p12").read_bytes(),password)
    pem=lab/"mock.pem"
    pem.touch(mode=0o600)
    pem.write_bytes(cert.public_bytes(Encoding.PEM)+private.private_bytes(Encoding.PEM,PrivateFormat.PKCS8,NoEncryption()))
    tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(pem)
    pem.unlink()
    subprocess.run([env["PANEL_JAVA_PATH"],"-m","jdk.compiler/com.sun.tools.javac.Main","-d",str(lab),"tools/Fixture.java"],check=True)
    with zipfile.ZipFile(directory/"server.jar","w") as jar:
        jar.writestr("META-INF/MANIFEST.MF","Manifest-Version: 1.0\nMain-Class: Fixture\n\n")
        jar.write(lab/"Fixture.class","Fixture.class")
    players=[dict(id=f"00000000-0000-4000-8000-{i:012x}",name=f"Guest{i}") for i in range(250)]
    rule=dict(key="minecraft:keep_inventory",type="boolean",value=False)
    data={"players":players,"bans":[],"allowlist":[],"operators":[],"gamerules":[rule],"serversettings/max_players":300}
    writes=[]
    auth=[]
    def handle(ws):
        auth.append(ws.request.headers.get("Authorization")=="Bearer "+secret and ws.request.path=="/")
        if not all(auth):return
        for frame in ws:
            obj=json.loads(frame)
            assert obj["jsonrpc"]=="2.0" and obj["method"].startswith("minecraft:")
            method=obj["method"][10:]
            params=obj["params"]
            if method in data:
                assert params==[]
                result=data[method]
            elif method=="gamerules/update":
                assert params==[dict(key=rule["key"],value=True)]
                rule.update(params[0])
                writes.append(method)
                result=rule
            else:
                group,verb=method.split("/")
                arg=params[0][0]
                assert len(params)==len(params[0])==1
                if verb=="kick":
                    data[group].remove(arg["player"])
                    result=[arg["player"]]
                elif verb=="add":
                    if group!="allowlist":assert "player" in arg
                    data[group].append(arg)
                    result=data[group]
                else:
                    assert verb=="remove"
                    data[group].remove(arg if group=="allowlist" else {"player":arg})
                    result=data[group]
                writes.append(method)
            ws.send(json.dumps(dict(jsonrpc="2.0",id=obj["id"],result=result)))
    with serve(handle,"127.0.0.1",int(properties["management-server-port"]),ssl=tls) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        button("Start").click()
        button("Online players · 250").wait_for()
        assert 0<page.locator(".roster tbody tr").count()<40
        page.get_by_label("Search players").fill("Guest249")
        button("Actions for Guest249").wait_for()
        page.get_by_label("Search players").fill("")
        print("PASS TLS mock, bearer, 250 rows, search, mounted",page.locator(".roster tbody tr").count())
        page.get_by_label("Player count over 15 minutes").wait_for()
        button("Actions for Guest0").press("Enter")
        expect(button("Kick")).to_be_focused()
        page.keyboard.press("Enter")
        expect(button("Cancel")).to_be_focused()
        page.keyboard.press("Escape")
        expect(button("Kick")).to_be_focused()
        button("Actions for Guest0").press("Enter")
        assert not writes
        print("PASS keyboard row actions, Cancel and focus restoration")
        for theme in ["dark","light"]:
            if page.evaluate("document.documentElement.dataset.theme")!=theme:button("Switch theme").click()
            for width in [1440,1024,768,375]:
                page.set_viewport_size({"width":width,"height":860})
                page.evaluate("window.scrollTo(0,0)")
                page.wait_for_function("document.documentElement.scrollWidth<=innerWidth")
                assert page.evaluate("document.documentElement.dataset.theme")==theme
                page.screenshot(full_page=True,mask_color="slategray",mask=[page.locator(".host"),page.locator(".crumb")],path=str(evidence/f"{theme}-{width}.png"))
                print("PASS Players",theme,width)
        page.set_viewport_size({"width":1440,"height":860})
        def action(label,result,guest="Guest0"):
            button("Actions for "+guest).click()
            button(label).click()
            dialog=page.get_by_role("dialog")
            expect(dialog.get_by_text("Cancel",exact=True)).to_be_focused()
            dialog.get_by_role("button",name=label,exact=True).click()
            button(result).wait_for()
            print("PASS",label,result)
        action("Op","Operators · 1")
        action("Deop","Operators · 0")
        action("Add to allowlist","Allowlist · 1")
        action("Remove from allowlist","Allowlist · 0")
        button("Undo · Add to allowlist Guest0").click()
        page.get_by_role("dialog").get_by_text("Add to allowlist",exact=True).click()
        button("Allowlist · 1").wait_for()
        action("Ban","Bans · 1")
        button("Bans · 1").click()
        action("Unban","Bans · 0")
        button("Online players · 250").click()
        action("Kick","Online players · 249")
        page.get_by_text("Gamerules",exact=True).click()
        page.locator("#rule-value").select_option("true")
        button("Update rule").click()
        page.get_by_text("Rule update accepted").wait_for()
        assert rule["value"] and len(writes)==9
        tab("Dashboard")
        page.get_by_label("Player count over 15 minutes").wait_for()
        button("Stop").click()
        page.get_by_text("249 online",exact=True).wait_for()
        button("Cancel").click()
        tab("Console")
        page.get_by_text("Done (0.1s)!",exact=False).first.wait_for()
        tab("Library")
        page.locator(".cards a").first.click()
        page.go_back()
        page.locator(".cards a").first.wait_for()
        page.go_forward()
        tab("Players")
        button("Online players · 249").wait_for()
        assert len(sockets)==1 and not sockets[0].is_closed() and page.evaluate("window.auditDocument===42")
        assert any(x and x["online"]==1 and x["total_players"]==249 for x in totals)
        print("PASS WSS operations, rule, live stop count, supervisor totals, single SPA document and WebSocket",rss())
        button("Stop").click()
        page.get_by_label("Countdown seconds").fill("0")
        button("Confirm stop").click()
        page.locator(".server[data-state=offline]").wait_for()
        page.get_by_text("Players · Not connected",exact=True).wait_for()
        assert all(auth) and all(reads) and all(posts)
        with sqlite3.connect(lab/"state/panel.db") as db:
            logs=db.execute("SELECT action,summary,outcome FROM audit_logs").fetchall()
            assert secret not in str(logs)
            assert sum(a.startswith(("player.","gamerule.")) and o=="success" for a,_,o in logs)==9
        assert secret not in page.content()
        print("PASS nine mutation audits and offline degradation")
        server.shutdown()
