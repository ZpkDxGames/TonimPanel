"""Disposable end-to-end browser + daemon chat check; synthetic Paper peers only."""
import http.client
import json
import re
import secrets
import uuid

from playwright.sync_api import expect


def prepare_chat(lab, port, env):
    names = {"lobby": "QA Lobby", "smp": "QA SMP"}
    keys = {name: "tpchat_" + secrets.token_hex(32) for name in names}
    cfg = lab / "chat-fixture.json"
    cfg.touch(mode=0o600)
    cfg.write_text(json.dumps({
        "avatars": False,  # Never send fixture identities to a third party.
        "targets": [
            {"id": name, "name": label, "token": keys[name], "send": True, "announce": True}
            for name, label in names.items()
        ],
    }), encoding="utf-8")
    env.update(PANEL_CHAT_CONFIG_FILE=str(cfg), PANEL_CHAT_PORT=str(port))
    return keys


def check_chat(page, origin, port, keys, api):
    def sync(name, events=None, receipts=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.request("POST", "/v1/chat/sync",
                         json.dumps({"events": events or [], "receipts": receipts or []}),
                         {"Authorization": "Bearer " + keys[name], "X-Chat-Instance": name,
                          "Content-Type": "application/json"})
            reply = conn.getresponse()
            assert reply.status == 200, (name, reply.status)
            return json.loads(reply.read())["commands"]
        finally:
            conn.close()

    def last_message(kind):
        response = api("/api/chat")
        assert response["status"] == 200, response["status"]
        return next(row for row in reversed(response["body"]["messages"]) if row["kind"] == kind)

    def statuses(message):
        return {row["id"]: row["status"] for row in message["destinations"]}

    def player_event():
        return {
            "id": str(uuid.uuid4()), "uuid": str(uuid.uuid4()), "name": "FixtureAlice",
            "channel": "universal",
            "segments": [
                {"text":"A formatted public line", "color":"#55ff55", "bold":True,
                 "italic":False, "underlined":False, "strikethrough":False}
            ]
        }

    # Simulated listeners, real loopback endpoint and real authenticated browser.
    ev = player_event()
    assert sync("lobby", [ev]) == []
    assert sync("lobby", [ev]) == []  # A retry must not duplicate the message.
    assert sync("smp") == []
    assert api("/api/chat")["status"] == 200
    page.goto(origin + "/chat")
    expect(page.get_by_role("heading", name="Chat", exact=True)).to_be_visible()
    incoming = page.locator(".chat-line--player")
    expect(incoming).to_have_count(1)
    expect(incoming.get_by_text("QA Lobby", exact=True)).to_be_visible()
    expect(incoming.get_by_text("[U]", exact=True)).to_be_visible()
    expect(incoming.get_by_text("A formatted public line", exact=True)).to_have_css("font-weight", "700")
    expect(incoming.get_by_role("img", name="FixtureAlice avatar")).to_be_visible()

    page.get_by_role("button", name=re.compile(r"^Destination,")).click()
    page.get_by_role("menuitemradio", name="QA SMP", exact=True).click()
    page.get_by_role("textbox", name="Message", exact=True).fill("<green>Only SMP</green>")
    page.get_by_role("button", name="Send", exact=True).click()
    outgoing = page.locator(".chat-line--dashboard")
    expect(outgoing.get_by_text("lab-owner", exact=True)).to_be_visible()
    expect(outgoing.get_by_text("[Dashboard]", exact=True)).to_be_visible()
    expect(outgoing.get_by_text("»", exact=True)).to_be_visible()
    expect(outgoing.get_by_text("Only SMP", exact=False)).to_be_visible()
    assert sync("lobby") == []
    rows = sync("smp")
    assert len(rows) == 1 and rows[0]["target"] == "smp" and rows[0]["author"] == "lab-owner"
    assert rows[0]["source"] == "<green>Only SMP</green>"
    final_spans = [{"text":"Only SMP", "color":"#55ff55", "bold":False,
                    "italic":False, "underlined":False, "strikethrough":False}]
    assert sync("smp", receipts=[{"id": rows[0]["id"], "delivered": True, "status": "delivered", "segments": final_spans}]) == []
    expect(outgoing.get_by_text("Delivered", exact=True)).to_be_visible(timeout=8000)
    assert statuses(last_message("dashboard")) == {"smp": "delivered"}
    expect(page.get_by_role("button", name="Chat actions", exact=True)).to_have_count(0)
    expect(page.get_by_role("button", name="Delivery actions", exact=True)).to_have_count(0)
    expect(page.get_by_text("Delivery by server", exact=True)).to_have_count(0)
    row_box = outgoing.bounding_box()
    stream_box = page.locator(".chat-stream").bounding_box()
    assert row_box and stream_box and row_box["x"] - stream_box["x"] > 16
    page.mouse.click(stream_box["x"] + 8, row_box["y"] + row_box["height"] / 2, button="right")
    expect(page.get_by_role("menuitem", name="Info", exact=True)).to_have_count(0)
    page.keyboard.press("Escape")
    outgoing.locator(".chat-bubble").click(button="right")
    page.get_by_role("menuitem", name="Info", exact=True).click()
    info = page.get_by_role("dialog", name=re.compile("info", re.I))
    expect(info).to_be_visible()
    expect(info.get_by_text("Delivery by server", exact=True)).to_be_visible()
    expect(info.get_by_text("QA SMP", exact=False).first).to_be_visible()
    expect(info.get_by_text(re.compile("Delivered", re.I)).first).to_be_visible()
    info.press("Escape")
    expect(info).to_have_count(0)
    print("PASS per-server delivery is available through message Info, not inline controls", flush=True)
    assert last_message("dashboard")["retryable"] is False
    print("PASS real daemon mirrors styled Universal game chat once, and targets a single server", flush=True)

    # A bridge can be connected with nobody in-game. Show that separately and
    # retry the same immutable message after the player chooses Resend.
    composer = page.get_by_role("textbox", name="Message", exact=True)
    composer.fill("Test a currently empty server")
    page.get_by_role("button", name="Send", exact=True).click()
    undelivered = outgoing.filter(has_text="Test a currently empty server")
    expect(undelivered).to_be_visible()
    old_delivery = sync("smp")
    assert len(old_delivery) == 1 and sync("lobby") == []
    sync("smp", receipts=[{"id": old_delivery[0]["id"], "delivered": False, "status": "no_recipients", "segments": None}])
    start = last_message("dashboard")
    assert start["delivery"] == "no_recipients" and start["retryable"] is True, start
    expect(undelivered.get_by_text(re.compile(r"No (?:eligible )?(?:players|recipients)", re.I)).first).to_be_visible(timeout=8000)
    undelivered.locator(".chat-bubble").click(button="right")
    page.get_by_role("menuitem", name=re.compile("Resend", re.I)).click()
    expect(undelivered.get_by_text(re.compile(r"Queued|Sending", re.I)).first).to_be_visible(timeout=8000)
    replay = sync("smp")
    assert len(replay) == 1 and replay[0]["id"] != old_delivery[0]["id"] and sync("lobby") == []
    assert replay[0]["source"] == old_delivery[0]["source"] and replay[0]["author"] == old_delivery[0]["author"]
    sync("smp", receipts=[{"id": replay[0]["id"], "delivered": True, "status": "delivered", "segments": None}])
    expect(undelivered.get_by_text("Delivered", exact=True)).to_be_visible(timeout=8000)
    done = last_message("dashboard")
    assert done["id"] == start["id"] and done["retryable"] is False
    expect(undelivered).to_have_count(1)
    print("PASS empty destination is not a transport failure; context Resend reuses the message without duplicating it", flush=True)

    page.get_by_role("button", name=re.compile(r"^Destination,")).click()
    page.get_by_role("menuitemradio", name="Universal", exact=True).click()
    page.get_by_role("button", name=re.compile(r"^Message type,")).click()
    page.get_by_role("menuitemradio", name="Announcement", exact=True).click()
    composer = page.get_by_role("textbox", name="Message", exact=True)
    composer.fill("Planned maintenance in 10 minutes")
    page.get_by_role("button", name="Announce", exact=True).click()
    modal = page.get_by_role("dialog", name="Send a universal announcement?")
    expect(modal).to_be_visible()
    modal.get_by_role("button", name="Cancel", exact=True).click()
    expect(composer).to_have_value("Planned maintenance in 10 minutes")
    assert sync("lobby") == [] and sync("smp") == []
    page.get_by_role("button", name="Announce", exact=True).click()
    modal.get_by_role("button", name="Send announcement", exact=True).click()
    system = page.locator(".chat-line--announcement")
    expect(system.get_by_text("System message", exact=True)).to_be_visible()
    first, second = sync("lobby"), sync("smp")
    assert len(first) == len(second) == 1
    assert first[0]["kind"] == second[0]["kind"] == "announcement"
    assert first[0]["target"] == second[0]["target"] == "universal"
    sync("lobby", receipts=[{"id": first[0]["id"], "delivered": True, "status": "delivered", "segments": None}])
    sync("smp", receipts=[{"id": second[0]["id"], "delivered": False, "status": "no_recipients", "segments": None}])
    expect(system.get_by_text(re.compile(r"^Delivered", re.I)).first).to_be_visible(timeout=8000)
    final = last_message("announcement")
    assert final["delivery"] == "delivered" and final["retryable"] is False
    assert statuses(final) == {"lobby": "delivered", "smp": "no_recipients"}
    print("PASS Universal announcement is delivered when remaining destinations are empty", flush=True)

    # Unknown means an attempt was handed to a peer but it may already have
    # delivered. A retry cannot safely replay that destination.
    page.get_by_role("button", name=re.compile(r"^Message type,")).click()
    page.get_by_role("menuitemradio", name="Chat message", exact=True).click()
    composer.fill("One peer could not confirm the result")
    page.get_by_role("button", name="Send", exact=True).click()
    uncertain = outgoing.filter(has_text="One peer could not confirm the result")
    expect(uncertain).to_be_visible()
    l, r = sync("lobby"), sync("smp")
    assert len(l) == len(r) == 1
    sync("lobby", receipts=[{"id": l[0]["id"], "delivered": True, "status": "delivered", "segments": None}])
    sync("smp", receipts=[{"id": r[0]["id"], "delivered": False, "status": "unknown", "segments": None}])
    final = last_message("dashboard")
    assert final["delivery"] == "partial" and final["retryable"] is False
    assert statuses(final) == {"lobby": "delivered", "smp": "unknown"}
    retry = api("/api/chat/" + final["id"] + "/retry", "POST")
    assert retry["status"] in (400, 403, 404, 409), retry
    assert sync("lobby") == [] and sync("smp") == []
    print("PASS a claimed but unconfirmed destination cannot be replayed", flush=True)

    historic = api("/api/chat")["body"]["messages"]
    assert len(historic) >= 4
    # Use the same context action as a mouse user; cancel first to check safety.
    composer.fill("Keep this separate draft")
    uncertain.locator(".chat-bubble").click(button="right")
    page.get_by_role("menuitem", name="Clear chat history", exact=True).click()
    clear_dialog = page.get_by_role("dialog", name=re.compile("Clear chat history", re.I))
    expect(clear_dialog).to_be_visible()
    clear_dialog.get_by_role("button", name="Cancel", exact=True).click()
    expect(composer).to_have_value("Keep this separate draft")
    assert len(api("/api/chat")["body"]["messages"]) == len(historic)
    uncertain.locator(".chat-bubble").click(button="right")
    page.get_by_role("menuitem", name="Clear chat history", exact=True).click()
    clear_dialog.get_by_role("button", name=re.compile("Clear", re.I)).click()
    expect(page.locator(".chat-line")).to_have_count(0, timeout=8000)
    expect(composer).to_have_value("Keep this separate draft")
    post_clear = api("/api/chat")["body"]
    assert post_clear["messages"] == [] and len(post_clear["targets"]) == 2
    fresh = player_event()
    fresh["segments"][0]["text"] = "Only new chat appears"
    sync("lobby", [ev, fresh])  # Replay old event; the parser must still deduplicate.
    expect(page.get_by_text("Only new chat appears", exact=True)).to_be_visible(timeout=8000)
    expect(page.get_by_text("A formatted public line", exact=True)).to_have_count(0)
    print("PASS confirmed clear removes dashboard history only, preserves drafts and peer dedup, and new chat continues", flush=True)
