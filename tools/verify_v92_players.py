"""V9.2 Players + shared-roster tests on a disposable authenticated daemon."""
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import json
import os
import re
import struct
import zlib
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
from verify_v81_data_trust import fixture

def player(i, name):
    return {"id": f"00000000-0000-4000-8000-{i:012d}", "name": name}

def png(name):
    # Deterministic, synthetic 8×8 pixel portrait; no external avatar fetch.
    shade=sum(map(ord,name)) % 90
    rows=[]
    for y in range(8):
        row=bytearray([0])
        for x in range(8):
            c=(60+shade,68,82) if y<2 else (203,151+shade//3,110)
            if y==4 and x in (2,5): c=(25,36,42)
            if y==6 and x in (3,4): c=(104,65,56)
            row.extend(c)
        rows.append(bytes(row))
    def chunk(kind,body):
        return struct.pack(">I",len(body))+kind+body+struct.pack(">I",zlib.crc32(kind+body)&0xffffffff)
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",8,8,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(b"".join(rows)))+chunk(b"IEND",b"")

def stamp(): return datetime.now(timezone.utc).isoformat().replace("+00:00","Z")
def check(page, lab, origin, instance):
    assert origin.startswith("https://127.0.0.1:"), "isolated HTTPS only"
    root=Path(os.getenv("QA_V92_EVIDENCE","/tmp/v92-evidence"));root.mkdir(parents=True,exist_ok=True)
    ids=[instance,"smp","towny"]
    names=["Fixture Lobby","Fixture SMP","Fixture Towny"]
    base=fixture("api_instance_summary")
    servers=[]
    for ident,name,software,edition in zip(ids+["velocity","bedrock"],names+["Fixture Velocity","Fixture Bedrock"],["paper","paper","paper","velocity","bds"],["java","java","java","java","bedrock"]):
        row=copy.deepcopy(base);row.update(id=ident,name=name,software=software,edition=edition,status="online")
        row["capabilities"].update(management_protocol=edition=="java" and software!="velocity",deep_metrics_adapter=software=="paper")
        row["players"].update(online=2 if software=="paper" else 99,max=20 if software!="velocity" else 50)
        servers.append(row)
    a,moving,sameA,sameB,builder,invite,ban=[player(i,n) for i,n in enumerate(("Avery","Transit","SharedName","SharedName","Builder","Invitee","Banned"),1)]
    state={"towny_error":False,"smp_disconnected":False,"bulk":False,"stopped":False,"towny_pid":10003}
    counts=Counter(); details_counts=Counter()
    def roster_data(online,allowlist,ops=None,bans=None):
        return {"connected":True,"online":online,"allowlist":allowlist,"operators":ops or [],"bans":bans or [],"history":[]}
    rosters={ids[0]:roster_data([a,moving],[a,invite]), ids[1]:roster_data([moving,sameA],[invite]),ids[2]:roster_data([sameB,builder],[invite,builder],[builder],[ban])}
    def inventory(route):
        out=copy.deepcopy(servers)
        out[2]["pid"]=state["towny_pid"]
        if state["stopped"]:out[2].update(status="offline",pid=None)
        route.fulfill(status=200,json={"instances":out})
    def roster(route):
        ident=route.request.url.split("/")[-2]
        assert route.request.method=="GET","V9.2 must not mutate player access"
        assert ident in ids,f"unexpected proxy/Bedrock roster request: {ident}"
        counts[ident]+=1
        if ident=="towny" and state["towny_error"]:
            return route.fulfill(status=503,json={"error":{"code":"unavailable","message":"Unavailable","request_id":"test"}})
        output=copy.deepcopy(rosters[ident])
        if ident=="smp" and state["smp_disconnected"]:
            output=roster_data([],[]);output["connected"]=False
        if ident=="towny" and state["bulk"]:
            output["allowlist"] += [player(100+i,f"Member{i:04d}") for i in range(180)]
        route.fulfill(status=200,json=output)
    def runtime(route):
        ident=route.request.url.split("/")[-2]
        assert ident in ids
        details_counts[ident]+=1
        d=fixture("api_instance_runtime_details");d["sampled_at"]=stamp();d["players"]=[]
        if ident=="towny":
            d["players"]=[dict(fixture("api_instance_runtime_details")["players"][0],uuid=builder["id"],world_folder="creative",ping_ms=42)]
        route.fulfill(status=200,json=d)
    def avatars(route):
        route.fulfill(status=200,body=png(route.request.url.split("/")[-1]),content_type="image/png")
    def chat(route):
        d=fixture("api_chat");d["messages"]=[]
        d["targets"]=[{"id":ident,"name":name,"connected":True} for ident,name in zip(ids,names)]
        route.fulfill(status=200,json=d)
    page.route(origin+"/api/instances",inventory)
    page.route(origin+"/api/instances/*/players",roster)
    page.route(origin+"/api/instances/*/runtime-details",runtime)
    page.route(origin+"/api/chat/avatar/**",avatars)
    page.route(origin+"/api/chat",chat)
    page.route(origin+"/api/bedrock/status",lambda route:route.fulfill(status=200,body="null",content_type="application/json"))
    page.set_viewport_size({"width":1440,"height":900})
    page.goto(origin+"/#players");page.reload()
    nav=page.get_by_role("navigation",name="Workspace")
    expect(nav.get_by_role("link",name="Players",exact=True)).to_have_attribute("aria-current","page")
    def visit(name):
        nav.get_by_role("link",name=name,exact=True).click()
        expect(page.get_by_role("heading",name=name,exact=True)).to_be_visible()
    def take(name):page.screenshot(path=str(root/f"{name}.png"))
    def summary(label,value):
        expect(page.locator(".directory-summary > div").filter(has_text=label).locator("dd")).to_have_text(str(value),timeout=15000)
    def select(p):
        name=f"Inspect {p['name']} ({p['id']})"
        page.get_by_role("button",name=name,exact=True).click()
    summary("Java players online",5);summary("Roster coverage","3/3");summary("Multiple server observations",1)
    table=page.get_by_role("table",name="Players",exact=True)
    expect(table.locator("tbody tr[data-player-id]")).to_have_count(5)
    expect(table.locator(f"tr[data-player-id='{moving['id']}']")).to_contain_text("Multiple servers")
    expect(table.get_by_text("SharedName",exact=True)).to_have_count(2)
    assert set(counts)==set(ids)
    take("dark-1440-directory")
    verify_v6.report("native JS directory deduplicates UUIDs, flags transitions and does not merge duplicate nicknames; proxy/Bedrock excluded")
    select(builder)
    inspector=page.get_by_role("complementary",name="Player inspector")
    expect(inspector.get_by_text("creative",exact=True)).to_be_visible(timeout=12000)
    expect(inspector.get_by_text("42 ms",exact=True)).to_be_visible()
    expect(inspector.get_by_text("Not collected · Velocity access is separate")).to_be_visible()
    expect(inspector.get_by_text("Not collected · optional permission integration disabled")).to_be_visible()
    button=page.get_by_role("button",name=f"Inspect Builder ({builder['id']})")
    button.click(button="right")
    menu=page.get_by_role("menu",name="Actions")
    expect(menu.get_by_role("menuitem",name="Info")).to_be_visible()
    expect(menu.get_by_role("menuitem",name="Copy UUID")).to_be_visible()
    expect(menu.get_by_role("menuitem",name="Open Fixture Towny players")).to_be_visible()
    take("dark-right-click")
    page.keyboard.press("Escape");expect(button).to_be_focused()
    button.press("Shift+F10");expect(menu).to_be_visible();menu.get_by_role("menuitem",name="Info").click()
    expect(inspector.get_by_text(builder["id"],exact=True)).to_be_visible()
    verify_v6.report("right-click/keyboard Info restores focus, exact fresh Paper detail and explicitly unavailable whitelist/rank")

    # Access records only, never claim the authoritative Velocity list.
    mode=page.get_by_role("radiogroup",name="Player view")
    mode.get_by_role("radio",name="Access records",exact=True).click()
    search=page.get_by_role("searchbox",name="Search players")
    search.fill("invitee")
    expect(table.locator("tbody tr[data-player-id]")).to_have_count(1)
    select(invite)
    expect(inspector.get_by_text("Allowlist entry",exact=True)).to_have_count(3)
    expect(inspector.get_by_text("Not collected · Velocity access is separate")).to_be_visible()
    search.fill("not_a_real_name")
    expect(page.get_by_text("No matching players in the reported records.",exact=True)).to_be_visible()
    page.get_by_role("button",name="Clear filters").click()
    mode.get_by_role("radio",name="Online",exact=True).click()
    select(builder)
    state["towny_error"]=True
    summary("Observed Java players",3)
    expect(inspector.get_by_text("42 ms",exact=True)).to_have_count(0)
    expect(table.locator(f"tr[data-player-id='{builder['id']}']")).to_contain_text("Last reported")
    expect(page.get_by_role("button",name="Fixture Towny Last reported")).to_be_visible()
    state["smp_disconnected"]=True
    summary("Observed Java players",2)
    expect(page.get_by_role("button",name="Fixture SMP Last reported")).to_be_visible()
    state["towny_error"]=False;state["smp_disconnected"]=False
    summary("Java players online",5)
    verify_v6.report("access record search, failed and disconnected feeds retain labeled stale rows without false zero/current location")

    # Stop a backend in the synthetic response; stale previous membership must
    # not count as an online visitor in the default Online view.
    state["stopped"]=True
    summary("Java players online",3)
    expect(table.locator(f"tr[data-player-id='{builder['id']}']")).to_have_count(0)
    expect(page.get_by_role("button",name="Fixture Towny Stopped")).to_be_visible()
    state["towny_pid"]+=1
    state["stopped"]=False
    summary("Java players online",5)
    select(builder)
    # Shared owner cache: fresh roster rows remain available when moving into
    # Chat without a second simultaneous fetch for each server.
    page.get_by_role("button",name="Refresh",exact=True).click()
    page.wait_for_timeout(450)
    previous=dict(counts)
    visit("Chat")
    expect(page.locator(".chat-roster-summary")).to_contain_text("5 online",timeout=10000)
    assert dict(counts)==previous,(previous,counts)
    visit("Players")
    expect(page.get_by_role("button",name=f"Inspect Builder ({builder['id']})")).to_have_attribute("aria-pressed","true")
    visit("Overview")
    page.wait_for_timeout(600)
    before=dict(counts);page.wait_for_timeout(5200)
    assert dict(counts)==before,(before,counts)
    visit("Players")
    summary("Java players online",5)
    verify_v6.report("same owner cache reused across Chat/Players, view selection retained, no roster polling off route")

    state["bulk"]=True
    mode.get_by_role("radio",name="Access records").click()
    expect(page.locator(".directory-scroll")).to_have_attribute("data-virtual","true",timeout=15000)
    assert table.locator("tbody tr[data-player-id]").count()<80
    page.locator(".directory-scroll").evaluate("(e)=>e.scrollTo(0,e.scrollHeight)")
    expect(table.get_by_text("Member0179",exact=True)).to_be_visible(timeout=10000)
    search.fill("Member0179")
    expect(table.locator("tbody tr[data-player-id]")).to_have_count(1)
    expect(table.get_by_text("Member0179",exact=True)).to_be_visible()
    search.clear()
    page.set_viewport_size({"width":375,"height":812})
    expect(page.locator(".directory-cards")).to_be_visible()
    expect(page.locator(".directory-scroll")).to_have_attribute("data-virtual","true")
    assert page.locator(".directory-cards .directory-card").count()<80
    search.fill("Member0179")
    expect(page.locator(".directory-cards .directory-card")).to_have_count(1)
    state["bulk"]=False;search.clear();mode.get_by_role("radio",name="Online",exact=True).click()
    verify_v6.report("180 backend records use measured virtualization on desktop and mobile, with full search access")
    # Themes, navigation variants and responsive layout.
    page.get_by_role("button",name="Profile and settings, lab-owner").click()
    page.get_by_role("button",name="Settings",exact=True).click()
    page.get_by_role("radiogroup",name="Theme",exact=True).get_by_role("radio",name="System").click()
    page.keyboard.press("Escape")
    for theme in ("dark","light"):
        page.emulate_media(color_scheme=theme,reduced_motion="reduce")
        page.wait_for_function("(t)=>document.documentElement.dataset.theme===t",arg=theme)
        for width,height in ((1920,959),(1440,900),(1024,768),(768,900),(375,812),(320,568)):
            page.set_viewport_size({"width":width,"height":height})
            expect(page.get_by_role("heading",name="Players",exact=True)).to_be_visible()
            assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1"), (theme,width)
            links=nav.get_by_role("link").all()
            assert len(links)==6
            first=links[0].bounding_box();last=links[-1].bounding_box()
            assert first["width"]>35 and last["x"]+last["width"]<=width+1,(theme,width,first,last)
            select(builder)
            if width < 1100:
                dialog=page.get_by_role("dialog",name="Player inspector")
                expect(dialog.get_by_text(builder["id"],exact=True)).to_be_visible(timeout=10000)
                if width==375:take(f"{theme}-375-inspector")
                dialog.get_by_role("button",name="Close",exact=True).click()
                expect(dialog).to_have_count(0)
            else:expect(inspector.get_by_text(builder["id"],exact=True)).to_be_visible()
            if width in (1440,375):take(f"{theme}-{width}-players")
        verify_v6.report(theme+" six responsive navigation destinations, player table/cards and adaptive inspector 320–1920px")
    page.set_viewport_size({"width":1440,"height":900})
    for option in ("Sidebar","Rail","Top bar"):
        page.get_by_role("button",name="Profile and settings, lab-owner").click()
        page.get_by_role("button",name="Settings",exact=True).click()
        page.get_by_role("radiogroup",name="Navigation",exact=True).get_by_role("radio",name=option,exact=True).click()
        page.keyboard.press("Escape")
        expect(nav.get_by_role("link",name="Players",exact=True)).to_have_attribute("aria-current","page")
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1")
    page.get_by_role("button",name="Search",exact=True).click()
    page.get_by_role("combobox",name="Search destinations").fill("Players")
    expect(page.get_by_role("option",name=re.compile("Players")) .first).to_be_visible()
    page.keyboard.press("Escape")
    verify_v6.report("Players is discoverable in top navigation, sidebar, rail and command palette")

if __name__=="__main__":
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix="tonimpanel-v92-qa-") as temp:
        verify_v6.run(Path(temp),False,overlays_only=True)
