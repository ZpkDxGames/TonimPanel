import subprocess
import time
import zipfile
from verify_access import controls,render,key,reach

def verify(page,lab,env,evidence,rss,reads,posts):
    page.set_default_timeout(8000)
    page.on("pageerror",lambda e:print("page error",str(e)[:150]))
    page.on("response",lambda r:print(r.status,r.url) if r.status>=400 else None)
    page.get_by_role("button",name="Instances",exact=True).click()
    page.get_by_text("Create instance",exact=True).click()
    for field,value in dict(name="Disposable",id="fixture",version="test",min="64",max="256").items():
        page.locator(f'input[name="{field}"]').fill(value)
    page.get_by_text("Create directory").click()
    page.locator(".server[data-state=offline]").wait_for()
    assert page.locator(".trend").get_by_text("Unavailable",exact=True).count()==2
    subprocess.run([env["PANEL_JAVA_PATH"],"-m","jdk.compiler/com.sun.tools.javac.Main","-d",str(lab),"tools/Fixture.java"],check=True)
    with zipfile.ZipFile(lab/"instances/fixture/server.jar","w") as jar:
        jar.writestr("META-INF/MANIFEST.MF","Manifest-Version: 1.0\nMain-Class: Fixture\n\n")
        jar.write(lab/"Fixture.class","Fixture.class")
    button=lambda name:page.get_by_role("button",name=name,exact=True)
    state=lambda value:page.locator(f'.server[data-state="{value}"]').wait_for()
    key(page,"Start")
    state("online")
    page.get_by_role("link",name="Console").click()
    cmd=page.get_by_label("Command",exact=True)
    cmd.fill("burst")
    start=time.monotonic()
    cmd.press("Enter")
    page.get_by_text("10000 lines",exact=False).wait_for()
    page.get_by_text("§aFixture line 9999",exact=False).or_(page.get_by_text("Fixture line 9999",exact=False)).first.wait_for()
    print("10k fixture burst seconds",round(time.monotonic()-start,3),"rendered",page.locator("[data-index]").count(),rss())
    assert 0<page.locator("[data-index]").count()<100
    start=time.monotonic()
    page.get_by_label("Search logs").fill("line 1234")
    button("Next").click()
    page.get_by_text("Fixture line 1234",exact=False).first.wait_for()
    print("search and jump ms",round((time.monotonic()-start)*1000))
    button("Jump to latest").click()
    page.wait_for_function("document.querySelectorAll('.trend svg line').length>=2",timeout=12000)
    assert page.locator(".trend svg").count()==2
    for trend in page.locator(".trend").all():
        trend.locator("summary").press("Enter")
        assert 2<=trend.locator("tbody tr").count()<=30
        trend.locator("summary").press("Enter")
    print("PASS idle unavailable, real CPU and RSS trends with keyboard tables")
    for theme in ["dark","light"]:
        if page.evaluate("document.documentElement.dataset.theme")!=theme:
            button("Switch theme").click()
        for width in [1440,1024,768,375]:
            page.set_viewport_size({"width":width,"height":860})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
            assert page.evaluate("document.documentElement.dataset.theme")==theme
            page.evaluate("window.scrollTo(0,0)")
            page.locator(".logs").get_by_text("Fixture line 9999",exact=False).first.wait_for()
            page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
            page.screenshot(full_page=True,mask_color="slategray",mask=[page.locator(".host"),page.locator(".crumb")],path=str(evidence/f"console-{theme}-{width}.png"))
    controls(page)
    page.evaluate("document.querySelector('.console').dataset.lifecycle='same'")
    cmd.fill("crash")
    cmd.press("Enter")
    state("crashed")
    assert page.locator(".console").get_attribute("data-lifecycle")=="same"
    print("PASS console retained on PID exit")
    page.get_by_text("Exit 42",exact=False).wait_for()
    page.evaluate("window.scrollTo(0,0)")
    page.get_by_text("10000 lines",exact=False).wait_for()
    page.screenshot(full_page=True,mask_color="slategray",mask=[page.locator(".host"),page.locator(".crumb")],path=str(evidence/"crash.png"))
    key(page,"Copy report")
    key(page,"Restart")
    state("online")
    key(page,"Type to kill")
    reach(page,page.get_by_label("Type Disposable"),"Type Disposable to force exit")
    page.keyboard.type("incorrect")
    key(page,"Confirm kill")
    state("online")
    key(page,"Cancel")
    kill=button("Hold Kill · 1.5s")
    key(page,"Hold Kill · 1.5s",False)
    page.keyboard.press("Space")
    page.wait_for_timeout(1700)
    state("online")
    page.keyboard.down("Enter")
    page.wait_for_timeout(1650)
    page.keyboard.up("Enter")
    state("offline")
    assert reads and all(reads) and posts and all(posts)
    print("PASS native GET absent Origin + same-origin",len(reads),"strict POST",len(posts),"crash, restart, wrong name, short Space, Enter hold, 8 layouts")
    key(page,"Start",False)
    page.keyboard.press("Enter")
    state("online")
    key(page,"Stop",False)
    page.keyboard.press("Enter")
    assert button("Cancel").evaluate("e=>document.activeElement===e")
    reach(page,page.get_by_label("Countdown seconds"),"Countdown seconds")
    page.keyboard.press("Control+a")
    page.keyboard.type("4")
    key(page,"Confirm stop",False)
    page.keyboard.press("Enter")
    state("stopping")
    state("offline")
    key(page,"Start")
    state("online")
    key(page,"Type to kill")
    reach(page,page.get_by_label("Type Disposable"),"Type Disposable to force exit")
    page.keyboard.type("Disposable")
    page.keyboard.press("Enter")
    state("offline")
    render(page)
    def mutate(method,body):
        return page.evaluate("""async ([method,body]) => (await fetch('/api/instances/fixture',
            {method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}})).status""",[method,body])
    assert mutate("PATCH",dict(name="Renamed",min_ram_mb=64,max_ram_mb=256,auto_restart=False))==204
    assert mutate("DELETE",dict(confirm_name="Disposable"))==409
    assert mutate("DELETE",dict(confirm_name="Renamed"))==204
    assert list((lab/"instances").glob(".retired-fixture-*/server.jar"))
    assert all(posts)
    print("PASS keyboard countdown, Cancel focus, typed kill, PATCH, wrong-name refusal, DELETE retirement, strict mutation headers")
