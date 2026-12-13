"""Private, synthetic loopback checks only. No credential ever enters the browser."""
import http.client
import json
import sqlite3
import subprocess
import zipfile
import time
from playwright.sync_api import expect
from verify_access import reach

def verify(page,lab,env,evidence,rss,reads,posts,sockets,totals,binary):
    page.set_default_timeout(12000)
    button=lambda n:page.get_by_role("button",name=n,exact=True)
    field=page.get_by_label("Find a page")
    def palette(q):
        page.keyboard.press("Control+k")
        expect(field).to_be_focused()
        field.fill(q)
        result=page.locator("button[data-result]")
        expect(result).to_have_count(1)
        page.keyboard.press("ArrowDown")
        expect(result).to_be_focused()
        page.keyboard.press("Enter")
    def capture(title):
        for theme in ["dark","light"]:
            if page.evaluate("document.documentElement.dataset.theme")!=theme:
                if title=="palette":page.keyboard.press("Escape")
                button("Switch theme").click()
                if title=="palette":
                    page.keyboard.press("Control+k")
                    field.fill("proxytest")
                    expect(page.locator("button[data-result]")).to_have_count(6)
            for width in [1440,1024,768,375]:
                page.set_viewport_size(dict(width=width,height=860))
                page.evaluate("window.scrollTo(0,0)")
                page.wait_for_timeout(130)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(title,width)
                assert page.evaluate("document.documentElement.dataset.theme")==theme
                page.screenshot(full_page=True,mask_color="slategray",mask=[page.locator(".hero h2"),page.locator(".host"),page.locator(".crumb")],path=str(evidence/f"{title}-{theme}-{width}.png"))
        print("PASS",title,"dark light 1440 1024 768 375")
        page.set_viewport_size(dict(width=1280,height=860))
    def create(profile,id,port,exposure):
        palette("Instances")
        page.get_by_text("Create instance",exact=True).click()
        for key,value in dict(name=id,id=id,version="3.4" if profile=="velocity" else "1.21.11",min="64",max="256",port=port).items():
            page.locator(f'input[name="{key}"]').fill(value)
        page.locator("select[name=software]").select_option(profile)
        page.locator("select[name=exposure]").select_option(exposure)
        button("Create directory").click()
        page.locator(".server[data-state=offline]").wait_for()
    page.evaluate("window.auditDocument=6")
    button("Search navigation").focus()
    page.keyboard.press("Control+k")
    page.keyboard.press("Escape")
    expect(button("Search navigation")).to_be_focused()
    palette("Daemon health")
    page.get_by_text("Signed in as").wait_for()
    capture("health")
    palette("Preferences")
    wrap=page.get_by_label("Wrap console lines by default")
    wrap.wait_for()

    reach(page,wrap,"Wrap console lines by default")
    page.keyboard.press("Space")
    page.get_by_label("Compact sidebar by default").check()
    page.get_by_role("combobox",name="Theme").select_option("Dark")
    capture("preferences")
    page.get_by_label("Compact sidebar by default").uncheck()
    create("paper","publiclab","25572","public")
    palette("publiclab settings")
    page.locator("#online-mode").select_option("false")
    page.get_by_text("Public server with authentication disabled.",exact=False).wait_for()
    button("Save changes").wait_for()
    assert "online-mode=false" not in (lab/"instances/publiclab/server.properties").read_text()
    print("PASS public warning visible before save, no public game listener launched")
    button("Discard").click()
    create("velocity","proxytest","25573","private")
    d=lab/"instances/proxytest"
    assert not any((d/n).exists() for n in ["server.properties","management.p12","eula.txt"])
    palette("proxytest settings")
    page.get_by_text("Locked proxy bind",exact=False).wait_for()
    palette("proxytest mods")
    subprocess.run([env["PANEL_JAVA_PATH"],"-m","jdk.compiler/com.sun.tools.javac.Main","-d",str(lab),"tools/ProxyFixture.java"],check=True)
    with zipfile.ZipFile(lab/"server.jar","w") as jar:
        jar.writestr("META-INF/MANIFEST.MF","Manifest-Version: 1.0\nMain-Class: ProxyFixture\n\n")
        jar.write(lab/"ProxyFixture.class","ProxyFixture.class")
    page.get_by_label("Upload JAR").set_input_files(lab/"server.jar")
    button("server.jar · Enabled").wait_for()
    palette("proxytest dashboard")
    button("Start").click()
    page.get_by_text("online",exact=True).wait_for()
    subprocess.run([binary,"init-adapter","proxytest"],env=env,check=True)
    enrollment=lab/"state/adapter-proxytest.secret"
    assert enrollment.stat().st_mode&0o777==0o600
    key=enrollment.read_text()
    path="/api/internal/adapter/metrics"
    assert page.evaluate("async p=>(await fetch(p,{method:'POST'})).status",path)==404
    def push(auth):
        conn=http.client.HTTPConnection("127.0.0.1",int(env["PANEL_ADAPTER_PORT"]),timeout=4)
        conn.request("POST",path,json.dumps(dict(instance_id="proxytest",tps=19.8,mspt_avg=24.5,mspt_p95=33.2,loaded_chunks=630,entity_count=148)),{"Authorization":"Bearer "+auth,"Content-Type":"application/json"})
        status=conn.getresponse().status
        conn.close()
        return status
    assert push("invalid")==403 and push(key)==204
    t=time.monotonic()
    for value in ["19.8","24.5 ms","33.2 ms","630","148"]:
        page.locator(".kpis strong").get_by_text(value,exact=True).or_(page.get_by_text(value,exact=True)).first.wait_for()
    capture("velocity")
    expect(page.get_by_text("— Not collected",exact=True)).to_have_count(5,timeout=15000)
    elapsed=time.monotonic()-t
    assert elapsed>=9.9
    print("PASS dedicated listener invalid 403 valid 204 public mux 404, five KPIs then expired after",round(elapsed,2),"s",rss())
    for name in ("players","worlds","console"):
        palette("proxytest "+name)
        page.wait_for_url("**/instances/proxytest/"+name)
    expect(button("Wrap")).to_have_attribute("aria-pressed","true")
    button("Stop").click()
    button("Confirm stop").click()
    page.locator(".server[data-state=offline]").wait_for()
    assert (d/"ended.txt").read_text()=="ok"
    palette("Instances")
    page.get_by_text("Create instance",exact=True).wait_for()
    capture("library")
    palette("Activity")
    page.locator(".admin tbody tr").first.wait_for()
    action=page.get_by_role("textbox",name="Action",exact=True)
    reach(page,action,"Action")
    action.fill("missing")
    button("Apply filters").press("Enter")
    page.get_by_text("No matching activity.",exact=False).wait_for()
    action.fill("instance.stop")
    button("Apply filters").press("Enter")
    page.locator(".admin tbody tr").first.wait_for()
    assert "instance.stop" in page.locator(".admin tbody").inner_text()
    capture("activity")
    page.keyboard.press("Control+k")
    field.fill("proxytest")
    expect(page.locator("button[data-result]")).to_have_count(6)
    capture("palette")
    page.keyboard.press("ArrowUp")
    expect(page.locator("button[data-result]").last).to_be_focused()
    page.keyboard.press("Escape")
    with sqlite3.connect(lab/"state/panel.db") as db:
        assert key not in str(db.execute("select * from audit_logs").fetchall())
    assert reads and posts and all(reads) and all(posts)
    assert len(sockets)==1 and not sockets[0].is_closed() and page.evaluate("window.auditDocument===6")
    print("PASS Velocity disposable Java args/readiness/end, all palette destinations, filters, preferences, focus return, one socket",len(totals),"frames",rss())
