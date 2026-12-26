"""Disposable HTTPS QA of mobile layout. Only synthetic task/chat contracts.
Never use this script against the real server.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import os
import re
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
import verify_v81_data_trust as fixtures
import verify_v82_desktop_density

def check(page, lab, origin, instance):
    verify_v82_desktop_density.check(page,lab,origin,instance)
    root=Path(os.environ.get("QA_V83_EVIDENCE","/tmp/v83-evidence"))
    root.mkdir(parents=True,exist_ok=True)
    data=fixtures.fixture("api_vps_tasks_latest")
    process=next(r for r in data["rows"] if r["kind"]=="process")
    for i in range(180):
        row=copy.deepcopy(process)
        row.update(task_id=f"process:{20000+i}:{5000+i}",pid=20000+i,start_ticks=5000+i,
                   label=f"QA process {i:03d}",instance_id=None,parent_id=None,service_id=None,
                   cpu_host_percent=i/100)
        data["rows"].append(row)
    data["process_count"]+=180
    def tasks(route):
        assert route.request.method=="GET"
        now=fixtures.stamp()
        d=copy.deepcopy(data)
        d.update(sampled_at=now,stale_age_ms=0,stale=False)
        for row in d["rows"]:
            if row["observed_at"]: row["observed_at"]=now
        route.fulfill(status=200,json=d)
    def chat(route):
        assert route.request.method=="GET"
        route.fulfill(status=200,json=fixtures.fixture("api_chat"))
    page.unroute(origin+"/api/vps/tasks/latest")
    page.route(origin+"/api/vps/tasks/latest",tasks)
    page.route(origin+"/api/chat",chat)
    nav=page.get_by_role("navigation",name="Workspace")
    def visit(label):
        nav.get_by_role("link",name=label,exact=True).click()
        page.get_by_role("heading",name=label,exact=True).wait_for()
    def overflow():
        return page.evaluate("""() => {
          const els=[...document.querySelectorAll('.tv-card-scroll,.tv-card,.chat-panel,.chat-conversation,.chat-send')];
          return {page:document.documentElement.scrollWidth>innerWidth+1,
                  internal:els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth,e.clientWidth])}
        }""")
    previous_scope=False
    for theme in ("dark","light"):
        page.emulate_media(color_scheme=theme,reduced_motion="reduce")
        page.wait_for_function("(t)=>document.documentElement.dataset.theme===t",arg=theme)
        for width,height in ((320,568),(375,812),(640,900),(768,900),(667,375)):
            page.set_viewport_size({"width":width,"height":height})
            visit("Activity")
            if previous_scope:
                # V9.4 intentionally retains the chosen scope across routes.
                expect(page.get_by_role("radio",name="System services")).to_have_attribute("aria-checked","true")
                page.get_by_role("radio",name="Minecraft",exact=True).click()
            previous_scope=True
            expect(page.locator(".tv-card")).to_have_count(5,timeout=10000)
            expect(page.locator(".tv-scroll table")).to_have_count(0)
            expect(page.locator(".tv-card").first).to_contain_text("Host CPU")
            expect(page.locator(".tv-card").filter(has_text="TonimBedrock")).to_contain_text("Container memory")
            assert overflow()=={"page":False,"internal":[]},overflow()
            sizes=page.locator(".tv-card .tv-select,.tv-card .tv-expand,.tv-controls button,.tv-controls input").evaluate_all("(els)=>els.map(e=>[e.textContent,e.getBoundingClientRect().width,e.getBoundingClientRect().height])")
            assert all(h>=44 and w>=44 for _,w,h in sizes),sizes
            if width==375:
                page.locator(".tv-list").scroll_into_view_if_needed()
                page.screenshot(path=str(root/f"{theme}-375-activity.png"))
            expand=page.get_by_role("button",name=re.compile(r"^Expand Lobby"))
            expand.click()
            expect(page.locator('.tv-card[data-child="true"]')).to_have_count(1)
            expand=page.get_by_role("button",name=re.compile(r"^Collapse Lobby"))
            expand.click()
            expect(page.locator('.tv-card[data-child="true"]')).to_have_count(0)
            lobby=page.locator(".tv-card .tv-select").filter(has_text="Lobby")
            lobby.click()
            inspector=page.get_by_role("dialog",name="Task inspector")
            expect(inspector).to_be_visible()
            expect(inspector).to_contain_text("Lobby")
            if width==375: page.screenshot(path=str(root/f"{theme}-375-inspector.png"))
            page.keyboard.press("Escape")
            expect(inspector).to_have_count(0)
            expect(lobby).to_be_focused()
            # Sort and search use the exact existing controls and selectors.
            page.get_by_role("button",name=re.compile("^Sort by,")).click()
            page.get_by_role("menuitemradio",name="CPU",exact=True).click()
            expect(page.locator(".tv-card").first).to_contain_text("TonimSMP")
            search=page.get_by_role("searchbox",name="Search tasks")
            search.fill("Towny")
            expect(page.locator(".tv-card")).to_have_count(1)
            expect(page.locator(".tv-card").first).to_contain_text("Towny")
            search.fill("nothing-expected")
            expect(page.get_by_text("No matching tasks",exact=True)).to_be_visible()
            page.get_by_role("button",name="Clear filters").click()
            expect(page.locator(".tv-card")).to_have_count(5)
            page.get_by_role("radio",name="All processes").click()
            page.wait_for_function("() => document.querySelector('.tv-cards li[aria-setsize=\"186\"]')")
            assert page.locator(".tv-card").count()<40
            for _ in range(5):
                page.locator(".tv-card-scroll").evaluate("(el)=>{el.scrollTop=el.scrollHeight}")
                page.wait_for_timeout(130)
                if page.locator('.tv-cards li[aria-posinset="186"]').count():
                    break
            page.wait_for_function("() => Array.from(document.querySelectorAll('.tv-cards li')).some(e=>e.getAttribute('aria-posinset')==='186')")
            assert page.locator(".tv-card").count()<40
            assert overflow()=={"page":False,"internal":[]},overflow()
            page.get_by_role("radio",name="System services").click()
            expect(page.locator(".tv-card")).to_have_count(5)
            expect(page.locator(".tv-card").first).to_contain_text("Restarts")
            visit("Chat")
            expect(page.locator(".chat-stream")).to_contain_text("Good evening")
            message=page.get_by_role("textbox",name="Message",exact=True)
            message.fill("Preserve this draft")
            expect(message).to_have_value("Preserve this draft")
            page.locator(".chat-send").scroll_into_view_if_needed()
            assert overflow()=={"page":False,"internal":[]},overflow()
            assert page.get_by_role("button",name="Send",exact=True).bounding_box()["height"]>=44
            if width<=640:
                box=page.locator(".navigation").bounding_box()
                pill=page.locator(".chat-send").bounding_box()
                # Scroll through to the last content rather than leaving it beneath the dock.
                page.evaluate("scrollTo(0,document.documentElement.scrollHeight)")
                pill=page.locator(".chat-send").bounding_box()
                assert pill["y"]+pill["height"] <= box["y"]+1,(pill,box)
            if width==375:
                page.screenshot(path=str(root/f"{theme}-375-chat.png"))
                message.focus()
                page.set_viewport_size({"width":375,"height":420})
                expect(page.locator("html")).to_have_attribute("data-chat-keyboard","true")
                expect(page.locator(".navigation")).not_to_be_visible()
                page.wait_for_function("() => document.querySelector('.chat-send').getBoundingClientRect().bottom <= innerHeight")
                expect(message).to_have_value("Preserve this draft")
                page.screenshot(path=str(root/f"{theme}-375-keyboard.png"))
                message.blur()
                page.set_viewport_size({"width":375,"height":812})
                expect(page.locator("html")).not_to_have_attribute("data-chat-keyboard","true")
                expect(page.locator(".navigation")).to_be_visible()
                # Test touch event modality with real CDP touch; keyboard and mouse still show tooltip.
                page.evaluate("scrollTo(0,0)")
                link=nav.get_by_role("link",name="Activity",exact=True)
                r=link.bounding_box()
                cdp=page.context.new_cdp_session(page)
                cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":r["x"]+r["width"]/2,"y":r["y"]+r["height"]/2}]})
                cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
                expect(page.get_by_role("heading",name="Activity",exact=True)).to_be_visible()
                page.wait_for_timeout(220)
                expect(page.locator("#hint")).to_have_count(0)
                page.keyboard.press("Tab")
                link.focus()
                expect(page.locator("#hint")).to_contain_text("Activity")
                page.mouse.move(0,0)
                link.hover()
                expect(page.locator("#hint")).to_contain_text("Activity")
                cdp.detach()
            if page.locator(".chat-panel").count(): message.blur()
            verify_v6.report(f"{theme} mobile {width}x{height}: cards, filters, detail, virtual list, chat and no overflow")
    # Renderer switches at breakpoint without losing the selected mode.
    visit("Activity")
    page.set_viewport_size({"width":1024,"height":768})
    expect(page.locator(".tv-scroll table")).to_be_visible()
    expect(page.locator(".tv-cards")).to_have_count(0)
    expect(page.get_by_role("radio",name="System services")).to_have_attribute("aria-checked","true")
    verify_v6.report("mobile-to-desktop task renderer switch preserves selected scope")

if __name__=="__main__":
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix="tonimpanel-v83-qa-") as temp:
        verify_v6.run(Path(temp),False,overlays_only=True)
