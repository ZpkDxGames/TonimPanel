"""V9.1 foundation proof in the disposable authenticated HTTPS daemon lab."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
import verify_v81_data_trust

def check(page, lab, origin, instance):
    assert origin.startswith("https://127.0.0.1:"), "isolated HTTPS only"
    state = verify_v81_data_trust.check(page, lab, origin, instance, desktop_setup_only=True)
    evidence = Path(os.getenv("QA_V91_EVIDENCE", "/tmp/v91-evidence"))
    evidence.mkdir(parents=True, exist_ok=True)
    page.set_viewport_size({"width": 1440, "height": 900})
    page.emulate_media(reduced_motion="reduce")
    nav = page.get_by_role("navigation", name="Workspace")
    def visit(label):
        nav.get_by_role("link", name=label, exact=True).click()
        expect(page.get_by_role("heading", name=label, exact=True)).to_be_visible()
    def ready():
        expect(page.locator(".overview-instances .instance")).to_have_count(5, timeout=20000)
        expect(page.locator(".workspace-skeleton")).to_have_count(0)
    def take(name):
        page.screenshot(path=str(evidence / (name + ".png")))
    ready()

    # Hold only the first inventory response. Routes remain synthetic/read-only
    # and delegated to the existing fixture handler when released.
    held = []
    def hold(route):
        held.append(route)
    page.route(origin + "/api/instances", hold, times=1)
    page.reload(wait_until="domcontentloaded")
    placeholder = page.locator(".workspace-skeleton")
    expect(placeholder).to_contain_text("Loading instance inventory…", timeout=15000)
    expect(placeholder).to_have_attribute("aria-busy", "true")
    expect(placeholder.locator("button,a,input")).to_have_count(0)
    expect(placeholder.locator(".sk-kpi")).to_have_count(4)
    skeleton_width = page.locator("main").bounding_box()["width"]
    take("dark-1440-cold-load")
    assert held, "expected delayed inventory request"
    held[0].fallback()
    ready()
    assert abs(page.locator("main").bounding_box()["width"] - skeleton_width) <= 1
    verify_v6.report("cold inventory skeleton is passive and preserves workspace width; actual cards replace it")

    # Failed first load is not an indefinite skeleton or a fabricated empty fleet.
    state["inventory_error"] = True
    page.reload(wait_until="domcontentloaded")
    expect(placeholder.get_by_role("alert")).to_be_visible(timeout=15000)
    expect(placeholder).to_have_attribute("aria-busy", "false")
    expect(placeholder.locator(".sk-instance")).to_have_count(0)
    state["inventory_error"] = False
    placeholder.get_by_role("button", name="Retry connection").click()
    ready()
    verify_v6.report("first inventory failure exposes retry and recovers without fake empty state")

    def settings():
        page.get_by_role("button", name="Profile and settings, lab-owner").click()
        page.get_by_role("button", name="Settings", exact=True).click()
    def scheme():
        settings()
        editor = page.locator("[data-scheme-editor]")
        if editor.get_attribute("open") is None:
            editor.locator("summary").click()
        expect(editor.locator(".scheme-controls")).to_be_visible()
        return editor
    def tokens():
        return page.evaluate("""() => Object.fromEntries(['accent','link','good','warn','bad','memory'].map(n=>[n,getComputedStyle(document.documentElement).getPropertyValue('--'+n).trim()]))""")
    settings()
    page.get_by_role("radiogroup", name="Theme", exact=True).get_by_role("radio", name="System", exact=True).click()
    page.keyboard.press("Escape")
    for theme in ("dark", "light"):
        page.emulate_media(color_scheme=theme, reduced_motion="reduce")
        page.wait_for_function("(theme)=>document.documentElement.dataset.theme===theme",arg=theme)
        for width in (1440, 1920):
            page.set_viewport_size({"width": width, "height": 900 if width == 1440 else 959})
            visit("Metrics")
            footprint = page.locator(".footprint .stack")
            expect(footprint).to_have_count(2)
            a, b = [footprint.nth(i).bounding_box() for i in (0, 1)]
            assert a["width"] > 0 and b["width"] > 0 and abs(a["y"] - b["y"]) <= 1, (theme,width,a,b)
            assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1")
            take(f"{theme}-{width}-metrics")
        visit("Overview")
        page.get_by_role("radiogroup", name="Host series").get_by_role("radio", name="RAM").click()
        kpi = page.locator(".kpi").filter(has_text="Host RAM")
        assert "var(--memory)" in kpi.get_attribute("style")
        assert "var(--memory)" in kpi.locator("svg").first.get_attribute("style")
        assert "var(--memory)" in page.locator(".performance .plot").get_attribute("style")
        take(f"{theme}-overview")
        before = tokens()
        editor = scheme()
        editor.get_by_role("button", name="Ocean", exact=True).click()
        expect(page.locator("html")).to_have_attribute("data-accent-custom", "true")
        after = tokens()
        assert after["accent"] != before["accent"], (before, after)
        assert all(after[n] == before[n] for n in ("good","warn","bad","memory")), (before, after)
        custom = editor.get_by_role("textbox", name="Custom accent hex", exact=True)
        custom.fill("#000000" if theme == "dark" else "#ffffff")
        custom.press("Enter")
        expect(editor.get_by_role("textbox", name="Custom accent hex", exact=True)).to_have_value("#000000" if theme == "dark" else "#FFFFFF")
        editor.get_by_role("button", name="RAM", exact=True).click()
        editor.get_by_role("button", name="Violet RAM graph", exact=True).click()
        assert page.evaluate("JSON.parse(localStorage.getItem('orbit-react-prefs')).graphColors['host:memory'].color") == "#9867ed"
        take(f"{theme}-color-editor")
        page.keyboard.press("Escape")
        page.reload()
        ready()
        expect(page.locator("html")).to_have_attribute("data-accent-custom", "true")
        persisted = page.evaluate("JSON.parse(localStorage.getItem('orbit-react-prefs'))")
        assert persisted["accentColor"] == ("#000000" if theme == "dark" else "#ffffff")
        assert persisted["graphColors"]["host:memory"]["color"] == "#9867ed"
        editor=scheme()
        editor.get_by_role("button", name="Reset color scheme", exact=True).click()
        expect(page.locator("html")).not_to_have_attribute("data-accent-custom", "true")
        assert tokens() == before, (tokens(),before)
        page.keyboard.press("Escape")
        verify_v6.report(theme+" RAM colors, two desktop track baselines, preset/custom/graph persistence and full reset")

    # Selection remains when navigating away, and document offsets are restored
    # without keeping every route mounted and polling.
    page.set_viewport_size({"width": 1440, "height": 900})
    visit("Fleet")
    towny=page.locator(".instance").filter(has_text="Fixture Towny").get_by_role("button",name="Select Fixture Towny")
    towny.click()
    expect(towny).to_have_attribute("aria-pressed", "true")
    visit("Metrics")
    page.evaluate("scrollTo(0, 420)")
    y=page.evaluate("scrollY")
    assert y > 100, y
    # Playwright locator.click() scrolls even a visible sticky nav link into
    # the document's top region before dispatching pointerdown. Use a pointer
    # click on the already-visible link to exercise the actual operator action.
    def pointer_visit(label):
        link = nav.get_by_role("link", name=label, exact=True)
        box = link.bounding_box()
        assert box and 0 <= box["y"] < page.viewport_size["height"], box
        page.mouse.click(box["x"] + box["width"]/2, box["y"] + box["height"]/2)
        expect(page.get_by_role("heading", name=label, exact=True)).to_be_visible()
    page.wait_for_timeout(100)
    pointer_visit("Fleet")
    expect(towny).to_have_attribute("aria-pressed", "true")
    pointer_visit("Metrics")
    restored=page.evaluate("scrollY")
    assert abs(restored-y) <= 3, (y,restored)
    verify_v6.report("Fleet selection and route-specific document offset survive navigation")
    # Mobile geometry and accessible editor without horizontal clipping.
    for width,height in ((768,900),(375,812),(320,568)):
        page.set_viewport_size({"width":width,"height":height})
        visit("Metrics")
        page.evaluate("scrollTo(0,0)")
        a,b=[page.locator(".footprint .stack").nth(i).bounding_box() for i in (0,1)]
        assert b["y"]>a["y"] and b["width"]>0, (width,a,b)
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1"),width
        if width==375: take("light-375-stacked-metrics")
        visit("Overview")
        page.evaluate("scrollTo(0,0)")
        editor=scheme()
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth+1"),width
        expect(editor.get_by_role("button",name="Ocean",exact=True)).to_be_visible()
        if width==375: take("light-375-color-editor")
        page.keyboard.press("Escape")
        verify_v6.report(f"{width}px stacked footprints and color editor without horizontal overflow")

if __name__ == "__main__":
    verify_v7_overlays.check_overlays = check
    with TemporaryDirectory(prefix="tonimpanel-v91-qa-") as temp:
        verify_v6.run(Path(temp),False,overlays_only=True)
