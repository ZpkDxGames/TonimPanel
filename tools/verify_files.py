"""HTTPS browser exercise using a private synthetic world and a disposable Java fixture."""
import hashlib
import sqlite3
import subprocess
import zipfile
from playwright.sync_api import expect
from verify_access import reach

def verify(page,lab,env,evidence,rss,reads,posts,sockets,totals):
    page.set_default_timeout(8500)
    button=lambda name:page.get_by_role("button",name=name,exact=True)
    tab=lambda name:page.get_by_role("link",name=name,exact=True).press("Enter")
    def capture(title):
        for theme in ("dark","light"):
            if page.evaluate("document.documentElement.dataset.theme")!=theme:button("Switch theme").click()
            minimum=page.evaluate("""()=>{
          const rgb=s=>s.match(/[0-9.]+/g).map(Number)
          const lum=c=>c.slice(0,3).map(n=>n/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)
          function contrast(el){
            let bg=[255,255,255],parents=[]
            for(let p=el;p;p=p.parentElement)parents.unshift(p)
            for(const p of parents){
              const [r,g,b,a=1]=rgb(getComputedStyle(p).backgroundColor)
              bg=[r,g,b].map((v,i)=>v*a+bg[i]*(1-a))
            }
            let a=lum(bg),b=lum(rgb(getComputedStyle(el).color))
            return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
          }
            const nodes=document.querySelectorAll(".fleet .server:first-of-type :is(label,button:enabled,code,small,p,summary,h2,h3,input,select),.fleet .tools a")
            return Math.min(...Array.from(nodes,contrast))
            }""")
            print(title,theme,"minimum sampled text contrast",round(minimum,2))
            assert minimum>=4.5
            for width in (1440,1024,768,375):
                page.set_viewport_size(dict(width=width,height=900))
                page.evaluate("window.scrollTo(0,0)")
                page.wait_for_timeout(150)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(title,width)
                assert page.evaluate("document.documentElement.dataset.theme")==theme
                page.screenshot(full_page=True,mask_color="slategray",mask=[page.locator(".host"),page.locator(".crumb")],path=str(evidence/f"{title}-{theme}-{width}.png"))
        print("PASS",title,"both themes 1440 1024 768 375 no horizontal scroll")
        page.set_viewport_size(dict(width=1280,height=900))
    page.evaluate("window.auditDocument=42")
    button("Instances").click()
    page.get_by_text("Create instance",exact=True).click()
    for field,value in dict(name="Local fixture",id="local",version="26.1",min="64",max="256",port="25566").items():
        page.locator(f'input[name="{field}"]').fill(value)
    page.locator("select[name=software]").select_option("paper")
    button("Create directory").click()
    page.locator(".server[data-state=offline]").wait_for()
    d=lab/"instances/local"
    world=d/"world"
    world.mkdir()
    level=world/"level.dat"
    level.write_bytes(b"initial")
    props=d/"server.properties"
    managed=lambda:[line for line in props.read_text().splitlines() if line.startswith(("management-server-","server-port=","server-ip="))]
    before=managed()
    secret=next(x.split("=",1)[1] for x in before if x.startswith("management-server-secret="))
    assert len(secret)==40
    tab("Settings")
    page.get_by_role("checkbox",name="I agree to the Minecraft EULA").check()
    button("Accept EULA").press("Enter")
    page.get_by_text("EULA accepted",exact=True).wait_for()
    page.get_by_label("view-distance",exact=True).fill("99")
    assert not page.locator("#view-distance").evaluate("el=>el.checkValidity()")
    page.locator("#view-distance").fill("12")
    page.locator("#motd").fill("Fixture world")
    page.keyboard.press("Control+s")
    button("Save changes").wait_for(state="detached")
    assert before==managed() and "motd=Fixture world" in props.read_text()
    page.get_by_text("Raw file · editable keys only").press("Enter")
    assert secret not in page.content() and "management-server-secret=" not in page.content()
    for k in ("motd","max-players","white-list","view-distance","simulation-distance","spawn-protection","gamemode","difficulty","pvp","allow-flight"):
        reach(page,page.get_by_label(k,exact=True),k)
    capture("settings")
    tab("Mods & files")
    subprocess.run([env["PANEL_JAVA_PATH"],"-m","jdk.compiler/com.sun.tools.javac.Main","-d",str(lab),"tools/Fixture.java"],check=True)
    with zipfile.ZipFile(lab/"server.jar","w") as jar:
        jar.writestr("META-INF/MANIFEST.MF","Manifest-Version: 1.0\nMain-Class: Fixture\n\n")
        jar.write(lab/"Fixture.class","Fixture.class")
    with zipfile.ZipFile(lab/"sample.jar","w") as jar:
        jar.writestr("plugin.yml","version: 2.4\n")
    for name in ("server.jar","sample.jar"):
        page.get_by_label("Upload JAR").set_input_files(lab/name)
        button(name+" · Enabled").wait_for()
    assert (d/"server.jar").stat().st_mode&0o777==0o600
    page.get_by_label("New text file").fill("notes.txt")
    button("New file").press("Enter")
    page.locator("textarea").fill("fixture note")
    button("Save file").press("Enter")
    button("notes.txt").wait_for()
    button("notes.txt").press("Enter")
    page.get_by_text("Opened",exact=True).wait_for()
    assert page.locator("textarea").input_value()=="fixture note"
    button("Delete file").press("Enter")
    expect(button("Cancel")).to_be_focused()
    button("Confirm deletion").press("Enter")
    button("notes.txt").wait_for(state="detached")
    button("Start").click()
    page.get_by_text("online",exact=True).wait_for()
    page.get_by_label("Search JARs").fill("sample")
    button("sample.jar · Enabled").press("Enter")
    expect(button("Cancel")).to_be_focused()
    page.get_by_text("Version 2.4",exact=False).wait_for()
    button("Disable").press("Enter")
    page.get_by_text("Restart required",exact=True).wait_for()
    assert (d/"plugins/sample.jar.disabled").exists()
    assert secret not in page.content() and "management.p12" not in page.content()
    for k in ("Upload JAR","Search JARs","New text file"):
        reach(page,page.get_by_label(k,exact=True),k)
    capture("mods")
    tab("Worlds")
    button("Back up world").press("Enter")
    expect(button("Restore")).to_be_disabled()
    button("Stop").click()
    page.get_by_label("Countdown seconds").fill("0")
    button("Confirm stop").click()
    page.locator(".server[data-state=offline]").wait_for()
    button("Verify").press("Enter")
    expect(button("Download")).to_be_enabled()
    with page.expect_download() as result:
        button("Download").press("Enter")
    dl=result.value
    assert hashlib.sha256(dl.path().read_bytes()).hexdigest() in page.locator("article code").last.inner_text()
    for k in ("Back up world","Verify","Download","Restore","Delete"):
        reach(page,button(k),k)
    capture("worlds")
    level.write_bytes(b"changed")
    for op,confirm,match in [("Restore","Restore world","Local fixture"),("Delete","Delete backup",dl.suggested_filename)]:
        button(op).press("Enter")
        expect(button("Cancel")).to_be_focused()
        page.keyboard.press("Tab")
        expect(page.get_by_label("Type "+match)).to_be_focused()
        page.keyboard.type("wrong")
        expect(button(confirm)).to_be_disabled()
        page.get_by_label("Type "+match).fill(match)
        page.keyboard.press("Tab")
        expect(button(confirm)).to_be_focused()
        assert button(confirm).evaluate("e=>getComputedStyle(e).outlineStyle!=='none'")
        page.keyboard.press("Enter")
        expect(button("Back up world")).to_be_enabled()
        assert level.read_bytes()==b"initial"
    page.get_by_text("No snapshots yet.").wait_for()
    assert reads and posts and all(reads) and all(posts)
    assert len(sockets)==1 and not sockets[0].is_closed() and page.evaluate("window.auditDocument===42")
    with sqlite3.connect(lab/"state/panel.db") as db:
        logs=db.execute("select action,summary,outcome from audit_logs").fetchall()
        assert secret not in str(logs) and "fixture note" not in str(logs)
        assert all(any(a=="files.backups."+op and result=="success" for a,_,result in logs) for op in ["create","verify","restore","delete"])
    print("PASS synthetic Java fixture, settings revision, managed values preserved, EULA, JAR upload/toggle, text CRUD, restart indicator, checksum download, offline restore, typed confirmations, audit")
    print("PASS Chromium",page.context.browser.version,len(reads),"same-origin reads without Origin including fetch download,",len(posts),"strict mutations; one live socket",len(totals),"samples",rss())
