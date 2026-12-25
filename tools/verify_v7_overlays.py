"""Test against the embedded UI and a disposable real daemon, never production."""
from datetime import datetime, timezone
from pathlib import Path
import os
import sqlite3
from playwright.sync_api import expect


def check_overlays(page, lab, origin, fixture):
    # Only the isolated test DB: enough genuine audit rows to exercise overflow.
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    with sqlite3.connect(lab / "state" / "panel.db") as db:
        db.executemany(
            "INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES (?,?,?,?,?)",
            [(now, fixture, "instance.start", f"Disposable event {i}", "success" if i % 2 else "failure")
             for i in range(25)],
        )
    page.goto(origin + "/#overview")
    page.reload()
    page.get_by_role("heading", name="Overview", exact=True).wait_for()
    page.get_by_role("button", name="Retry connection", exact=True).wait_for(state="hidden", timeout=15000)
    page.get_by_role("button", name="Profile and settings, lab-owner").click()
    page.get_by_role("button", name="Settings", exact=True).click()
    page.get_by_role("radiogroup", name="Theme", exact=True).get_by_role("radio", name="System", exact=True).click()
    page.keyboard.press("Escape")
    bell = page.get_by_role("button", name="Notifications,", exact=False)
    evidence = os.environ.get("QA_OVERLAY_EVIDENCE")
    for mode in ("dark", "light"):
        page.emulate_media(color_scheme=mode, reduced_motion="reduce")
        page.wait_for_function("(mode) => document.documentElement.dataset.theme === mode", arg=mode)
        for width, height in ((1440,900),(1024,768),(768,900),(375,667),(320,568)):
            page.set_viewport_size({"width": width, "height": height})
            bell.click()
            dialog = page.get_by_role("dialog", name="Notifications", exact=True)
            expect(dialog).to_be_visible()
            expect(dialog.get_by_text("Disposable event 24", exact=True)).to_be_visible()
            severity = dialog.get_by_role("button", name="Severity, All severities")
            severity.press("Enter")
            menu = dialog.get_by_role("menu")
            expect(menu).to_be_visible()
            expect(menu.get_by_role("menuitemradio", name="All severities")).to_have_attribute("aria-checked", "true")
            rect = menu.bounding_box()
            assert rect and rect["x"] >= -1 and rect["y"] >= -1, rect
            assert rect["x"] + rect["width"] <= width + 1 and rect["y"] + rect["height"] <= height + 1, rect
            if evidence and width in (1440,375):
                page.screenshot(path=str(Path(evidence) / f"{mode}-{width}-picker.png"))
            # Radix keyboard roving focus and Escape restore focus, not close the drawer.
            page.keyboard.press("Escape")
            expect(menu).not_to_be_visible()
            expect(dialog).to_be_visible()
            expect(severity).to_be_focused()
            severity.click()
            menu.get_by_role("menuitemradio", name="Warning", exact=True).click()
            expect(dialog.get_by_role("button", name="Severity, Warning")).to_be_visible()
            assert not dialog.get_by_text("Disposable event 23", exact=True).count()
            expect(dialog.get_by_text("Disposable event 24", exact=True)).to_be_visible()
            dialog.get_by_role("button", name="Severity, Warning").click()
            menu.get_by_role("menuitemradio", name="All severities", exact=True).click()
            # Other menu variants share the same primitive: check their actual filters.
            for label, initial, selected, option in (
                ("Source", "All sources", "Disposable v6 Java", "Disposable v6 Java"),
                ("Category", "All categories", "Operations", "Operations"),
                ("Urgency", "All priorities", "High", "High"),
            ):
                dialog.get_by_role("button", name=f"{label}, {initial}").click()
                expect(menu).to_be_visible()
                menu.get_by_role("menuitemradio", name=option, exact=True).click()
                expect(dialog.get_by_role("button", name=f"{label}, {selected}")).to_be_visible()
                dialog.get_by_role("button", name=f"{label}, {selected}").click()
                menu.get_by_role("menuitemradio", name=initial, exact=True).click()
            feed = dialog.locator(".tv-feed")
            assert feed.evaluate("(el) => el.scrollHeight > el.clientHeight")
            feed.evaluate("(el) => { el.scrollTop = el.scrollHeight; }")
            assert feed.evaluate("(el) => el.scrollTop > 0")
            assert feed.evaluate("(el) => getComputedStyle(el).scrollbarColor !== 'auto'")
            assert not page.locator(".scroll-thumb").count()
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if evidence and width == 1440:
                page.screenshot(path=str(Path(evidence) / f"{mode}-{width}-drawer.png"))
            page.keyboard.press("Escape")
            expect(dialog).not_to_be_visible()
            expect(bell).to_be_focused()
    print("PASS notification picker and scroll tests in both themes and five viewport sizes", flush=True)
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(origin + "/#fleet")
    expect(page.get_by_role("heading", name="Fleet", exact=True)).to_be_visible()
    tile = page.locator(".instance").first
    tile.click(button="right")
    menu = page.get_by_role("menu", name="Actions", exact=True)
    expect(menu).to_be_visible()
    if evidence:
        page.screenshot(path=str(Path(evidence) / "context-menu.png"))
    page.keyboard.press("Escape")
    expect(menu).not_to_be_visible()
    page.goto(origin + "/#overview")
    page.get_by_role("button", name="Customize Host CPU graph", exact=True).click()
    graph = page.get_by_role("dialog", name="Graph colors", exact=True)
    expect(graph).to_be_visible()
    assert not graph.locator('input[type="color"]').count()
    hex_input = graph.get_by_role("textbox", name="Custom graph color")
    hex_input.fill("#123456")
    expect(hex_input).to_have_value("#123456".upper())
    hex_input.fill("#oops")
    expect(hex_input).to_have_attribute("aria-invalid", "true")
    hex_input.press("Enter")
    expect(hex_input).to_have_value("#123456".upper())
    graph.get_by_text("Fine-tune RGB", exact=True).click()
    slider = graph.get_by_role("slider", name="Red channel")
    slider.focus()
    slider.press("End")
    expect(hex_input).to_have_value("#FF3456")
    if evidence:
        page.screenshot(path=str(Path(evidence) / "custom-color.png"))
    graph.get_by_role("button", name="Reset graph defaults").click()
    page.keyboard.press("Escape")
    expect(graph).not_to_be_visible()
    print("PASS themed native scrolling; four notification filters use shared overlays; focus, Escape and collision bounds across 10 desktop/mobile layouts; right-click menu", flush=True)
