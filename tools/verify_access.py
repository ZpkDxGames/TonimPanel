"""Keyboard traversal of the live fixture and isolated rendering probes."""
from playwright.sync_api import expect

def reach(page, locator, name):
    locator.wait_for(timeout=5000)
    for _ in range(90):
        if locator.count()==1 and locator.evaluate("e=>e===document.activeElement"):
            expect(locator).to_have_accessible_name(name)
            assert locator.evaluate("e=>e.matches(':focus-visible') && getComputedStyle(e).outlineStyle==='solid'"), name
            print("Tab + accessible name + focus",name)
            return
        page.keyboard.press("Tab")
    raise AssertionError("Tab unreachable "+name)

def key(page,name,activate=True):
    reach(page,page.get_by_role("button",name=name,exact=True),name)
    if activate:
        page.keyboard.press("Enter")

def controls(page):
    page.context.grant_permissions(["clipboard-read","clipboard-write"])
    key(page,"127.0.0.1:25565 Copy")
    key(page,"Restart")
    key(page,"Cancel")
    key(page,"Stop")
    key(page,"Cancel")
    key(page,"Hold Kill · 1.5s",False)
    key(page,"Type to kill")
    key(page,"Cancel")
    reach(page,page.get_by_label("Search logs"),"Search logs")
    page.keyboard.press("Control+a")
    page.keyboard.type("line 999")
    key(page,"Previous")
    key(page,"Next")
    for level in ("INFO","WARN","ERROR","FATAL","DEBUG"):
        key(page,level)
        page.keyboard.press("Enter")
    key(page,"Jump to latest")
    key(page,"Pause scrolling")
    key(page,"Jump to latest")
    key(page,"Wrap")
    page.keyboard.press("Enter")
    key(page,"Copy logs")
    with page.expect_download() as download:
        key(page,"Download")
    assert download.value.suggested_filename=="fixture.log"
    key(page,"Clear view")
    reach(page,page.get_by_label("Command",exact=True),"Command")
    page.keyboard.press("ArrowUp")
    assert page.get_by_label("Command",exact=True).input_value()=="burst"
    page.keyboard.press("ArrowDown")
    page.keyboard.type("burst")
    page.keyboard.press("Enter")
    page.get_by_text("10000 lines",exact=False).wait_for()
    print("PASS keyboard toolbar, download and command recall")

def render(page):
    # Only this separate page receives synthetic read responses. No test mutation is sent.
    probe=page.context.new_page()
    path="/api/instances/fixture"
    sample=page.evaluate("async path=>(await fetch(path)).json()",path)
    sample.update(name="W"*100,uptime_seconds=999999999, last_crash=None)
    sample["resources"].update(cpu_percent=12800.25,ram_used_bytes=68719476736)
    sample["players"].update(online=0,max=999999)
    probe.route("**"+path,lambda route:route.fulfill(json=sample))
    probe.set_viewport_size({"width":375,"height":860})
    probe.goto(page.url)
    widths=None
    for state in ["starting","online","degraded","stopping","restarting","crashed","offline"]:
        sample.update(status=state,pid=None if state in ("offline","crashed") else 4321)
        probe.locator('.server[data-state="'+state+'"]').wait_for(timeout=6000)
        assert probe.locator(".server strong").first.inner_text()==state
        assert probe.evaluate("document.documentElement.scrollWidth<=innerWidth")
        names=probe.locator(".server .tools button:enabled").all_inner_texts()
        expected=[] if state in ("stopping","restarting") else ["Start"] if sample["pid"] is None else ["Stop"] if state=="starting" else ["Restart","Stop"]
        if sample["pid"]:expected+=["Hold Kill · 1.5s","Type to kill"]
        assert names==expected,(state,names)
        print("PASS isolated 375px rendering",state,names)
        if state=="online":
            metrics=probe.locator(".kpis")
            assert "12800.3%" in metrics.inner_text() and "65536 MiB" in metrics.inner_text()
            widths=metrics.locator(":scope > div").evaluate_all("xs=>xs.map(e=>e.offsetWidth)")
            sample["resources"].update(cpu_percent=0,ram_used_bytes=1048576)
            key(probe,"Stop")
            key(probe,"Confirm stop",False)
            key(probe,"Cancel")
    assert "0.0%" in metrics.inner_text()
    assert widths==metrics.locator(":scope > div").evaluate_all("xs=>xs.map(e=>e.offsetWidth)")
    print("PASS stable KPI widths at 375px, 100-character name, CPU 12800.3% to 0.0%, RSS 65536 to 1 MiB")
    for theme in ["dark","light"]:
        if probe.evaluate("document.documentElement.dataset.theme")!=theme:
            probe.get_by_role("button",name="Switch theme").click()
        probe.wait_for_function("theme=>document.documentElement.dataset.theme===theme",arg=theme)
        ratios=probe.evaluate("""()=>{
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
          const values={}
          const box=document.querySelector('.server')
          for(const s of ['offline','online','starting','stopping','restarting','degraded','crashed']){
            box.dataset.state=s
            values[s]=contrast(box.querySelector('strong'))
          }
          box.dataset.state='offline'
          const row=document.createElement('div'),label=document.createElement('strong')
          document.querySelector('.logs').append(row);row.append(label)
          for(const level of ['DEBUG','INFO','WARN','ERROR','FATAL']){
            row.dataset.severity=label.dataset.level=level
            values[level]=contrast(label)
            values[level+' body']=contrast(row)
          }
          row.remove()
          return values
        }""")
        print(theme,"computed foreground ratios", {k:round(v,2) for k,v in ratios.items()})
        assert min(ratios.values())>=4.5
    probe.close()
