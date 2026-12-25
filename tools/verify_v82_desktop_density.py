"""V8.2 visual regression on the disposable authenticated V8.1 fixture lab.
All game/Drive/power operations remain isolated; no production requests.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
import verify_v81_data_trust

def check(page,lab,origin,instance):
    state=verify_v81_data_trust.check(page,lab,origin,instance,desktop_setup_only=bool(os.getenv("QA_V82_QUICK")))
    state["pilot"]=True
    root=Path(os.environ.get("QA_V82_EVIDENCE","/tmp/v82-evidence"))
    root.mkdir(parents=True,exist_ok=True)
    page.set_viewport_size({"width":1920,"height":959})
    page.goto(origin+"/#overview")
    page.reload()
    expect(page.locator(".overview-instances .instance")).to_have_count(5,timeout=15000)
    page.get_by_role("button",name="Retry connection",exact=True).wait_for(state="hidden",timeout=20000)
    nav=page.get_by_role("navigation",name="Workspace")
    def visit(label):
        nav.get_by_role("link",name=label,exact=True).click()
        page.get_by_role("heading",name=label,exact=True).wait_for()
    def settings(label,option):
        page.get_by_role("button",name="Profile and settings, lab-owner").click()
        page.get_by_role("button",name="Settings",exact=True).click()
        page.get_by_role("radiogroup",name=label,exact=True).get_by_role("radio",name=option,exact=True).click()
        page.keyboard.press("Escape")
    def take(name):
        page.screenshot(path=str(root/(name+".png")))
    def overview_geometry():
        page.evaluate("scrollTo(0,0)")
        return page.evaluate("""() => {
          const cards=[...document.querySelectorAll('.overview-instances .instance')];
          const r=cards.map(c=>c.getBoundingClientRect());
          const m=document.querySelector('main').getBoundingClientRect();
          return {width:m.width,cards:r.map(a=>({x:a.x,y:a.y,bottom:a.bottom,width:a.width})),
            overflow:document.documentElement.scrollWidth>innerWidth+1,
            viewport:innerHeight,height:document.documentElement.scrollHeight,scrollY:scrollY,
            controls: cards.every(c=>[...c.querySelectorAll('a.square')].length>=2),
            clipped: cards.some(c=>c.scrollWidth>c.clientWidth+1)};
        }""")
    settings("Theme","System")
    for theme in ("dark","light"):
      page.emulate_media(color_scheme=theme,reduced_motion="reduce")
      page.wait_for_function("(t)=>document.documentElement.dataset.theme===t",arg=theme)
      for density in ("Comfortable","Compact"):
        visit("Overview")
        choice=page.get_by_role("radiogroup",name="Workspace density").get_by_role("radio",name=density,exact=True)
        choice.click()
        expect(choice).to_have_attribute("aria-checked","true")
        expect(page.locator(".overview-instances .instance")).to_have_count(5)
        geometry=overview_geometry()
        take(f"{theme}-1920-{density}-Overview")
        assert abs(geometry["width"]-1600)<2,geometry
        assert len(geometry["cards"])==5 and len({round(c["y"]) for c in geometry["cards"]})==1,geometry
        assert max(c["bottom"] for c in geometry["cards"])<=959,geometry
        assert geometry["scrollY"]==0 and not geometry["overflow"] and not geometry["clipped"] and geometry["controls"],geometry
        print("PASS",theme,density,"1920x959, workspace",round(geometry["width"]),"card bottom",round(max(c["bottom"] for c in geometry["cards"])),flush=True)
        take(f"{theme}-1920-{density}-Overview")
      # Density is the existing global preference, not a second state.
      page.reload()
      expect(page.get_by_role("radiogroup",name="Workspace density").get_by_role("radio",name="Compact")).to_have_attribute("aria-checked","true")
      page.get_by_role("radiogroup",name="Workspace density").get_by_role("radio",name="Comfortable").click()
      expect(page.get_by_role("button",name="Search",exact=True).locator(".desktop-search-label")).to_be_visible()
      page.get_by_role("button",name="Search",exact=True).click()
      expect(page.get_by_role("combobox",name="Search destinations")).to_be_focused()
      page.keyboard.press("Escape")
      expect(page.get_by_role("button",name="Search",exact=True)).to_be_focused()
      # All desktop routes use the same content cap and center.
      reference=page.locator("main").bounding_box()
      for route in ("Fleet","Metrics","Activity","Chat"):
        visit(route)
        actual=page.locator("main").bounding_box()
        assert abs(actual["width"]-reference["width"])<2 and abs(actual["x"]-reference["x"])<2,(route,actual,reference)
        if route=="Fleet":
          page.locator(".instance").filter(has_text="Disposable v6 Java").get_by_role("button",name="Select Disposable v6 Java").click()
          expect(page.locator(".desktop-inspector .resource-trend")).to_have_count(2)
          expect(page.locator(".desktop-inspector .resource-trend").first).to_contain_text("Peak")
          expect(page.locator(".desktop-inspector .resource-trend").first).to_contain_text("Δ sampled")
          expect(page.locator(".desktop-inspector .resource-trend").first).to_contain_text("up to 15m window")
          expect(page.locator(".desktop-inspector .resource-trend").first.locator("svg").first).to_be_visible(timeout=10000)
          boxes=page.locator(".fleet-workspace .instances .instance").evaluate_all("(els)=>els.map(e=>e.getBoundingClientRect().toJSON())")
          assert len(boxes)==5 and len({round(x["y"]) for x in boxes})==2,boxes
          assert page.locator(".desktop-inspector").bounding_box()["width"]<=460
        elif route=="Activity":
          expect(page.locator(".tv-split")).to_be_visible(timeout=12000)
          expect(page.locator(".tv-split")).to_have_attribute("data-short-list","true")
          bottom=page.locator(".tv-list").bounding_box()
          last=page.locator(".tv-scroll tbody tr").last.bounding_box()
          assert bottom["y"]+bottom["height"]-last["y"]-last["height"]<90,(bottom,last)
        elif route=="Chat":
          stream=page.locator(".chat-stream").bounding_box()
          composer=page.locator(".chat-composer").bounding_box()
          panel=page.locator(".chat-panel").bounding_box()
          assert stream["height"]>410 and composer["y"]+composer["height"]<=959,(stream,composer,panel)
          assert panel["height"]>=780,panel
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth + 1"),route
        take(f"{theme}-1920-{route}")
      verify_v6.report(theme+" wide shared width, fleet 3-column cards and real mini-chart scope, naturally sized activity, desktop chat composer")
    # User's sidebar and rail preferences remain actual alternate navigations.
    for option in ("Sidebar","Rail","Top bar"):
        visit("Overview")
        settings("Navigation",option)
        expect(page.locator("html")).to_have_attribute("data-navigation",{"Sidebar":"sidebar","Rail":"compact","Top bar":"top"}[option])
        geometry=overview_geometry()
        assert not geometry["overflow"] and len(geometry["cards"])==5 and geometry["controls"],geometry
    verify_v6.report("top bar, sidebar, rail persistence and complete card controls")
    page.set_viewport_size({"width":1440,"height":900})
    visit("Overview")
    page.get_by_role("radiogroup",name="Workspace density").get_by_role("radio",name="Compact").click()
    geometry=overview_geometry()
    assert len({round(c["y"]) for c in geometry["cards"]})==1 and max(c["bottom"] for c in geometry["cards"])<=900 and not geometry["clipped"],geometry
    take("light-1440-Compact-Overview")
    verify_v6.report("1440x900 Compact fits all five full cards above the fold")

if __name__=="__main__":
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix="tonimpanel-v82-qa-") as temp:
        verify_v6.run(Path(temp),False,overlays_only=True)
