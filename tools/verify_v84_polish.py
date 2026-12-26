"""Verify V8.4 in the existing authenticated disposable HTTPS lab only."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import os
import sqlite3
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
from verify_v81_data_trust import fixture, stamp

def check(page, lab, origin, instance):
    assert origin.startswith("https://127.0.0.1:")
    root=Path(os.getenv("QA_V84_EVIDENCE","/tmp/v84-evidence"))
    root.mkdir(parents=True,exist_ok=True)
    now=datetime.now(timezone.utc)
    def ts(delta=timedelta()): return (now+delta).isoformat().replace("+00:00","Z")
    # Only disposable DB and synthetic read fixtures. No production data or writes.
    with sqlite3.connect(lab / "state" / "panel.db") as db:
        db.executemany("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES (?,?,?,?,?)",
            [(ts(timedelta(days=-d)),instance,"instance.start",f"QA event day {d}","success") for d in (0,1,2)])
    history=fixture("api_telemetry_history")
    history["range"]="1h"; history["markers"]=[]
    p=history["points"][0]
    p.update(timestamp=ts(timedelta(minutes=-4)),cpu_avg_percent=5,cpu_min_percent=1,cpu_max_percent=43)
    history["points"][1]["timestamp"]=ts(timedelta(minutes=-3))
    page.route(origin+"/api/vps/telemetry/history?range=1h",lambda r:r.fulfill(status=200,json=history))
    chat=fixture("api_chat")
    chat["messages"][0]["at"]=ts(timedelta(days=-1))
    msg=copy.deepcopy(chat["messages"][0]); msg["id"]="BBBBBBBBBBBBBBBBBBBBBBBBBB";msg["at"]=ts();msg["segments"][0]["text"]="New day fixture"
    chat["messages"].append(msg)
    status={"other":True}
    def roster(r):
        data=fixture("api_players")
        if r.request.url.endswith("/survival/players"):
            if not status["other"]: return r.fulfill(status=503,json={"error":"unavailable"})
            data["online"].append({"id":"00000000-0000-4000-8000-000000000003","name":"Second"})
        r.fulfill(status=200,json=data)
    page.route(origin+"/api/chat",lambda r:r.fulfill(status=200,json=chat))
    page.route(origin+"/api/instances/lobby/players",roster)
    page.route(origin+"/api/instances/survival/players",roster)
    page.goto(origin+"/#overview");page.reload()
    page.get_by_role("button",name="Retry connection",exact=True).wait_for(state="hidden",timeout=20000)
    page.get_by_role("button",name="Profile and settings, lab-owner").click()
    page.get_by_role("button",name="Settings",exact=True).click()
    page.get_by_role("radiogroup",name="Theme",exact=True).get_by_role("radio",name="System").click()
    page.keyboard.press("Escape")
    nav=page.get_by_role("navigation",name="Workspace")
    def visit(route):
        nav.get_by_role("link",name=route,exact=True).click()
        expect(page.get_by_role("heading",name=route,exact=True)).to_be_visible()
    for theme in ("dark","light"):
        page.emulate_media(color_scheme=theme,reduced_motion="reduce")
        page.wait_for_function("(t)=>document.documentElement.dataset.theme===t",arg=theme)
        for width,height in ((1440,900),(375,812),(320,568)):
            page.set_viewport_size({"width":width,"height":height})
            visit("Metrics")
            page.get_by_role("radiogroup",name="Timeframe").get_by_role("radio",name="5 min",exact=True).click()
            plot=page.locator(".trend .plot").first
            expect(plot.locator(".chart-scale")).to_contain_text("Full scale")
            expect(plot.locator(".chart-extrema")).to_have_count(1,timeout=15000)
            assert plot.locator(".gap").count() > 0
            assert plot.locator(".gap").first.evaluate("(e)=>Number(e.getAttribute('x2'))>Number(e.getAttribute('x1'))")
            zoom=plot.get_by_role("button",name="CPU utilization zoom to readings")
            zoom.press("Enter")
            expect(plot.locator(".chart-scale")).to_contain_text("Zoomed")
            plot.get_by_role("button",name="CPU utilization reset full scale").press("Enter")
            expect(plot.locator(".chart-scale")).to_contain_text("Full scale")
            table=plot.get_by_role("button",name="View CPU utilization as table")
            table.press("Enter")
            modal=page.get_by_role("dialog",name="CPU utilization · samples")
            expect(modal).to_be_visible()
            expect(modal.get_by_role("cell",name="43.0%",exact=True)).to_be_visible()
            expect(modal.get_by_role("cell",name="Not collected").first).to_be_visible()
            assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1")
            if width!=320: page.screenshot(path=str(root/f"{theme}-{width}-chart-table.png"))
            page.keyboard.press("Escape")
            expect(modal).to_have_count(0)
            expect(table).to_be_focused()
            if width!=320: page.screenshot(path=str(root/f"{theme}-{width}-metrics.png"))
            visit("Chat")
            expect(page.locator(".chat-date-divider")).to_have_count(2)
            if not page.locator(".chat-roster-summary").is_visible():
                page.get_by_role("button",name="Show players",exact=True).click()
            expect(page.locator(".chat-roster-summary")).to_contain_text("2 online",timeout=15000)
            if width!=320: page.screenshot(path=str(root/f"{theme}-{width}-chat.png"))
            assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1")
            bell=page.get_by_role("button",name="Notifications,",exact=False)
            bell.click()
            dialog=page.get_by_role("dialog",name="Notifications")
            expect(dialog.locator(".tv-date-group")).to_have_count(3)
            expect(dialog.get_by_text("QA event day 2",exact=True)).to_be_visible()
            if width!=320: page.screenshot(path=str(root/f"{theme}-{width}-notifications.png"))
            page.keyboard.press("Escape")
            expect(bell).to_be_focused()
            verify_v6.report(f"{theme} {width}: keyboard scale and sample table, reported extrema/gaps, deduplicated roster, grouped history")
    # Missing one server must not become a total or false zero.
    status["other"]=False
    expect(page.locator(".chat-roster-summary")).to_contain_text("1 observed online · 1/2 targets reporting",timeout=15000)
    verify_v6.report("partial roster explicitly labeled; last reported rows not counted as current")
    # User-visible inbox grouping changes no audit semantics.
    page.get_by_role("button",name="Notifications,",exact=False).click()
    dialog=page.get_by_role("dialog",name="Notifications")
    dialog.get_by_role("button",name="Mark all read").click()
    dialog.get_by_role("button",name="Clear read").click()
    expect(dialog.get_by_text("No notifications",exact=True)).to_be_visible()
    dialog.get_by_role("radio",name="Event history").click()
    expect(dialog.get_by_text("QA event day 2",exact=True)).to_be_visible()
    verify_v6.report("clear inbox retains all grouped audit events in history")
    page.keyboard.press("Escape")
    # Rapid route changes with normal and reduced motion: no old page snapshots.
    for motion in ("no-preference","reduce"):
        page.emulate_media(reduced_motion=motion)
        page.evaluate("location.hash='#metrics';location.hash='#fleet';location.hash='#overview'")
        expect(page.get_by_role("heading",name="Overview",exact=True)).to_be_visible()
        assert page.locator("main .route").count()==1
        assert page.evaluate("getComputedStyle(document.querySelector('.route')).viewTransitionName")=="none"
    verify_v6.report("rapid route navigation does not retain rasterized page ghosts")

if __name__=="__main__":
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix="tonimpanel-v84-qa-") as temp:
        verify_v6.run(Path(temp),False,overlays_only=True)
