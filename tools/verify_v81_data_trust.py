"""V8.1 browser checks in the existing disposable HTTPS daemon lab.
Auth, native shell, WebSocket and created fixture are real. Selected read
contracts and power responses are substituted only in the test browser to
exercise deterministic mixed-fleet, unavailable and hold-to-confirm states.
Never run against a public or production panel.
"""
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import json
import os
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays

FIXTURES = Path(__file__).resolve().parents[1] / "contracts" / "fixtures"

def fixture(name):
    return json.loads((FIXTURES / (name + ".json")).read_text())

def stamp():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

def check(page, lab, origin, instance, desktop_setup_only=False):
    assert origin.startswith("https://127.0.0.1:"), "isolated HTTPS only"
    base = fixture("api_instance_summary")
    names = [(instance, "Disposable v6 Java", 1, 10), ("smp", "Fixture SMP", 0, 20),
             ("towny", "Fixture Towny", 0, 20), ("velocity", "Fixture Velocity", 4, 50)]
    rows = []
    for index, (ident, name, players, maximum) in enumerate(names):
        row = copy.deepcopy(base)
        row.update(id=ident, name=name, status="online", address="127.0.0.1:25565", software="velocity" if index == 3 else "paper")
        row["players"] = {"online": players, "max": maximum}
        row["resources"]["cpu_percent"] = 8 if index != 1 else None
        row["game_metrics"].update(tps=20 if index < 3 else None, mspt_avg=.14 if index < 3 else None)
        rows.append(row)
    state = {"pilot":True, "missing_players":False, "partial_cpu":False, "inventory_error":False}
    powers = []
    def instances(route):
        assert route.request.method == "GET"
        if state["inventory_error"]:
            return route.fulfill(status=503,json={"error":"unavailable"})
        output = copy.deepcopy(rows)
        if state["missing_players"]:
            output[1]["players"]["online"] = None
        route.fulfill(status=200,json={"instances":output})
    def pilot(route):
        if not state["pilot"]:
            return route.fulfill(status=200,body="null",content_type="application/json")
        data = fixture("api_bedrock_pilot")
        data["observed_at"] = stamp()
        route.fulfill(status=200,json=data)
    def container(route):
        data = fixture("api_bedrock_telemetry")
        data.update(sampled_at=stamp(), memory_bytes=2684354560, memory_limit_bytes=6442450944, cpu_percent=6.76)
        route.fulfill(status=200,json=data)
    def storage(route):
        item=fixture("api_instance_storage")["instances"][0]
        route.fulfill(status=200,json={"instances":[dict(item,instance_id=r["id"],sampled_at=stamp()) for r in rows]})
    def cpu(route):
        d=dict(sampled_at=stamp(),window_seconds=10,host_percent=8,
               instances=[dict(instance_id=r["id"],cpu_percent=.5 if i!=1 or not state["partial_cpu"] else None) for i,r in enumerate(rows)],
               untracked_percent=None if state["partial_cpu"] else 6,complete=not state["partial_cpu"])
        route.fulfill(status=200,json=d)
    def task(route):
        d=fixture("api_vps_tasks_latest"); now=stamp()
        d.update(sampled_at=now,stale_age_ms=0,stale=False)
        for row in d["rows"]:
            if row["observed_at"]: row["observed_at"]=now
        route.fulfill(status=200,json=d)
    def power(route):
        assert route.request.method=="POST"
        powers.append(route.request.post_data_json)
        route.fulfill(status=204)
    page.route(origin+"/api/instances",instances)
    page.route(origin+"/api/bedrock/status",pilot)
    page.route(origin+"/api/bedrock/telemetry",container)
    page.route(origin+"/api/vps/instances/storage",storage)
    page.route(origin+"/api/vps/instances/cpu-footprint",cpu)
    page.route(origin+"/api/vps/tasks/latest",task)
    page.route(origin+"/api/instances/"+instance+"/action",power)
    page.goto(origin+"/#overview")
    page.reload()
    if desktop_setup_only:
        return state
    scope = "5 instances · 4 managed + 1 private pilot"
    expect(page.get_by_text(scope, exact=True)).to_be_visible(timeout=20000)
    expect(page.locator(".instance")).to_have_count(5)
    expect(page.locator(".instance").filter(has_text="Fixture SMP")).to_contain_text("0.1")
    expect(page.locator(".instance").filter(has_text="Fixture SMP")).to_contain_text("CPU · host")
    expect(page.locator(".instance").filter(has_text="Fixture SMP").locator(".metric-missing").first).to_be_visible()
    expect(page.locator(".instance").filter(has_text="TonimBedrock")).to_contain_text("Private pilot")
    expect(page.locator(".kpi").filter(has_text="Managed players online").locator(".kpi-number")).to_have_text("1")
    verify_v6.report("mixed four-managed + independent pilot inventory, proxy exclusion and one-decimal MSPT")
    evidence = os.getenv("QA_V81_EVIDENCE")
    profile=page.get_by_role("button", name="Profile and settings, lab-owner")
    profile.click()
    page.get_by_role("button",name="Settings",exact=True).click()
    page.get_by_role("radiogroup",name="Theme",exact=True).get_by_role("radio",name="System",exact=True).click()
    page.keyboard.press("Escape")
    failures=[]
    for theme in ("dark","light"):
        page.emulate_media(color_scheme=theme,reduced_motion="reduce")
        page.wait_for_function("(t)=>document.documentElement.dataset.theme===t",arg=theme)
        for width,height in ((1920,959),(1440,900),(1024,768),(768,900),(375,667),(320,568)):
            page.set_viewport_size({"width":width,"height":height})
            for label in ("Overview","Fleet","Metrics","Activity","Chat"):
                page.get_by_role("navigation",name="Workspace").get_by_role("link",name=label,exact=True).click()
                page.get_by_role("heading",name=label,exact=True).wait_for()
                expect(page.locator("main")).to_contain_text(scope,timeout=15000)
                if label=="Metrics":
                    expect(page.locator(".footprint")).to_contain_text("Private pilot · container RAM")
                    expect(page.locator(".footprint")).to_contain_text("exact other-process memory is not collected")
                    expect(page.locator(".cpu-capacity-track")).to_have_count(1)
                    expect(page.locator(".footprint")).to_contain_text("Same 10.0 s window")
                overflow=page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
                if overflow: failures.append(f"{theme} {width} {label} page overflow")
                if evidence and width in (1440,375):
                    page.screenshot(path=str(Path(evidence)/f"{theme}-{width}-{label}.png"))
            verify_v6.report(f"{theme} {width}px: all five routes, regression scope, private pilot memory and single CPU bar")
    assert not failures, failures
    page.set_viewport_size({"width":1440,"height":900})
    state["partial_cpu"]=True
    page.get_by_role("navigation",name="Workspace").get_by_role("link",name="Metrics",exact=True).click()
    expect(page.locator(".footprint")).to_contain_text("Managed CPU reconciliation is unavailable",timeout=12000)
    state["missing_players"]=True
    page.get_by_role("navigation",name="Workspace").get_by_role("link",name="Overview",exact=True).click()
    expect(page.locator(".kpi").filter(has_text="Managed players online").locator(".kpi-number")).to_contain_text("—",timeout=12000)
    verify_v6.report("partial aligned CPU has no remainder; missing player count is not zero")
    state["missing_players"]=False
    page.goto(origin+"/#server/"+instance)
    page.get_by_role("button",name="Restart",exact=True).first.click()
    dialog=page.get_by_role("dialog",name="Restart Disposable v6 Java?")
    expect(dialog).to_contain_text("1 players reported online")
    expect(dialog.get_by_role("button",name="Cancel")).to_be_focused()
    dialog.get_by_label("Warn in chat and wait 30 seconds before stopping").check()
    dialog.get_by_role("button",name="Restart",exact=True).click()
    page.wait_for_function("!document.querySelector('dialog[open]')")
    assert powers[-1]["countdown_seconds"]==30 and powers[-1]["action"]=="restart",powers
    def kill_dialog():
        page.get_by_role("button",name="Search",exact=True).click()
        page.get_by_role("combobox",name="Search destinations").fill("Kill task Disposable")
        page.get_by_role("option",name="Kill task · Disposable v6 Java Power",exact=True).click()
        d=page.get_by_role("dialog",name="Force kill Disposable v6 Java?")
        expect(d).to_be_visible()
        return d
    d=kill_dialog()
    hold=d.get_by_role("button",name="Hold Force kill for 1.5 seconds, or type the exact name below")
    hold.focus(); page.keyboard.down("Space");page.wait_for_timeout(250);page.keyboard.up("Space")
    page.wait_for_timeout(1500)
    assert len(powers)==1
    d.get_by_role("textbox").fill("wrong")
    expect(d.get_by_role("button",name="Force kill",exact=True)).to_be_disabled()
    d.get_by_role("button",name="Cancel",exact=True).click()
    assert len(powers)==1
    d=kill_dialog()
    d.get_by_role("textbox").fill("Disposable v6 Java")
    d.get_by_role("button",name="Force kill",exact=True).click()
    page.wait_for_timeout(350)
    assert len(powers)==2 and powers[-1]["confirm_name"]=="Disposable v6 Java" and powers[-1]["action"]=="kill"
    d=kill_dialog()
    hold=d.get_by_role("button",name="Hold Force kill for 1.5 seconds, or type the exact name below")
    hold.focus(); page.keyboard.down("Space");page.wait_for_timeout(1700);page.keyboard.up("Space")
    page.wait_for_timeout(250)
    assert len(powers)==3 and powers[-1]["confirm_name"]=="Disposable v6 Java"
    d=kill_dialog()
    hold=d.get_by_role("button",name="Hold Force kill for 1.5 seconds, or type the exact name below")
    rect=hold.bounding_box()
    assert rect
    page.mouse.move(rect["x"]+rect["width"]/2,rect["y"]+rect["height"]/2)
    page.mouse.down();page.wait_for_timeout(200);page.mouse.up()
    page.wait_for_timeout(1600)
    assert len(powers)==3
    page.mouse.down();page.wait_for_timeout(1700);page.mouse.up()
    page.wait_for_timeout(250)
    assert len(powers)==4 and powers[-1]["confirm_name"]=="Disposable v6 Java"
    verify_v6.report("countdown, cancel, short holds, wrong name, typed fallback and keyboard/pointer hold checked; no real power actions")
    # Retained instance state is not permission to submit power after a failed refresh.
    page.get_by_role("button",name="Restart",exact=True).first.click()
    dialog=page.get_by_role("dialog",name="Restart Disposable v6 Java?")
    state["inventory_error"]=True
    expect(page.get_by_role("button",name="Retry connection",exact=True)).to_be_visible(timeout=12000)
    dialog.get_by_role("button",name="Restart",exact=True).click()
    page.wait_for_timeout(500)
    assert len(powers)==4
    expect(page.get_by_role("button",name="Restart",exact=True).first).to_be_disabled()
    state["inventory_error"]=False
    page.get_by_role("button",name="Retry connection",exact=True).click()
    verify_v6.report("failed instance refresh blocks a previously opened power confirmation")
    state["pilot"]=False
    page.reload()
    page.get_by_role("navigation",name="Workspace").get_by_role("link",name="Overview",exact=True).click()
    expect(page.get_by_text("4 managed instances",exact=True)).to_be_visible(timeout=12000)
    expect(page.locator(".instance")).to_have_count(4)
    verify_v6.report("disabled private pilot excluded without duplicate card")
    return state

if __name__=="__main__":
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix="tonimpanel-v81-qa-") as temp:
        verify_v6.run(Path(temp), False, overlays_only=True)
