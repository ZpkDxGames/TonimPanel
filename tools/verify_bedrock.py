"""Isolated subprocess contract fixture for verify_v6.py --bedrock-only."""

import hashlib
import json
import os
import platform
import shutil
import socket
import subprocess
import time
from pathlib import Path
from playwright.sync_api import expect


def prepare_bedrock(lab, env, reject=False):
    root = lab / "runtime"
    for folder in ("behavior_packs", "resource_packs"):
        (root / folder).mkdir(parents=True)
        (root / folder / "fixture.json").write_text("{}")
    binary = root / "bedrock_server"
    subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-o", str(binary), "tools/BedrockFixture.go"], check=True)
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    # Never execute real BDS or an arbitrary program in this fixture harness.
    if not reject:
        approved = os.getenv("QA_BEDROCK_FIXTURE_DIR")
        assert approved, "Set QA_BEDROCK_FIXTURE_DIR to the system-managed fixture in the staging guide"
        root = Path(approved)
        assert hashlib.sha256((root / "bedrock_server").read_bytes()).hexdigest() == digest
    ports = []
    while len(ports) < 2:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as a, socket.socket(
            socket.AF_INET6, socket.SOCK_DGRAM
        ) as b:
            a.bind(("", 0))
            n = a.getsockname()[1]
            if n > 65534 or any(abs(n - p) < 2 for p in ports):
                continue
            try:
                b.bind(("::", n + 1))
            except OSError:
                continue
            ports.append(n)
    ports.sort()
    env.update(
        PANEL_BEDROCK_DIR=str(root),
        PANEL_BEDROCK_VERSION="1.26.60.1",
        PANEL_BEDROCK_SHA256=digest,
        PANEL_BEDROCK_PORTS=",".join(map(str, ports)),
    )
    if platform.machine() != "x86_64" or os.getenv("QA_INTERPRETER") == "1":
        shim = root / "interpreter-fixture"
        if reject:
            shutil.copy(binary, shim)
        assert hashlib.sha256(shim.read_bytes()).hexdigest() == digest
        env.update(
            PANEL_BEDROCK_BOX64=str(shim), PANEL_BEDROCK_BOX64_SHA256=env["PANEL_BEDROCK_SHA256"]
        )
    return ports


def check_bedrock(page, origin, instances, pairs, api, java):
    def call(path, method="GET", body=None, expected=200):
        value = api("/api/" + path, method, body)
        assert 400 <= value["status"] < 500 if expected == 0 else value["status"] == expected, (
            path,
            value,
        )
        return value["body"]

    def status(id, target):
        deadline = time.monotonic() + 18
        while time.monotonic() < deadline:
            state = call("instances/" + id)
            if state["status"] == target:
                return
            page.wait_for_timeout(350)
        raise AssertionError((id, target, state))

    def power(id, action):
        call(
            "instances/" + id + "/action",
            "POST",
            dict(action=action, confirm=True, confirm_name=None, countdown_seconds=0, reason="QA"),
            204,
        )

    def goto(route):
        page.goto(origin + "/#" + route)

    def layout():
        for mode in ("light", "dark"):
            page.emulate_media(color_scheme=mode, reduced_motion="reduce")
            page.wait_for_function(
                "(mode) => document.documentElement.dataset.theme === mode", arg=mode
            )
            for width in (1440, 1024, 768, 375, 320):
                page.set_viewport_size(dict(width=width, height=900))
                page.wait_for_timeout(200)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                    page.url,
                    width,
                    mode,
                )
                if os.getenv("QA_SHOTS") and width in (1440, 375):
                    name = page.url.split("#")[-1].replace("/", "-")
                    page.screenshot(
                        path=str(Path(os.environ["QA_SHOTS"]) / f"{name}-{mode}-{width}.png")
                    )
        page.set_viewport_size(dict(width=1440, height=900))

    assert call("instance-profiles")["bedrock_ports"] == pairs
    base = json.loads(Path("contracts/fixtures/api_instance_bedrock.json").read_text())
    one, two = base["id"], "bedrock-two"
    path = "instances/" + one
    base["port"] = pairs[0]
    for bad in (
        dict(jar_file="server.jar"),
        dict(port=pairs[0] + 1),
        dict(version="1.2.3"),
        dict(exposure="private"),
        dict(extra_args=["-XX:+UseG1GC"]),
    ):
        call("instances", "POST", base | bad, 503 if "port" in bad or "version" in bad else 400)
    page.get_by_role("button", name="Profile and settings, lab-owner", exact=True).click()
    page.get_by_role("button", name="Settings", exact=True).click()
    page.get_by_role("radiogroup", name="Theme", exact=True).get_by_role(
        "radio", name="System", exact=True
    ).click()
    page.keyboard.press("Escape")
    goto("create")
    page.get_by_role("radio", name="Java Edition").press("ArrowRight")
    expect(page.get_by_role("radio", name="Bedrock Edition")).to_be_focused()
    expect(page.locator("input[type=hidden][name=port]")).to_have_value(str(pairs[0]))
    assert not page.locator("input[name=min]").count()
    page.locator("input[name=name]").fill(base["name"])
    page.locator("input[name=id]").fill(one)
    page.locator("input[name=confirm_udp]").check()
    layout()
    with page.expect_response(
        lambda r: r.url == origin + "/api/instances" and r.request.method == "POST"
    ) as r:
        page.get_by_role("button", name="Create instance", exact=True).click()
    assert r.value.status == 201, r.value.text()
    page.wait_for_function("() => location.hash==='#server/bedrock-one'")
    page.locator(".powerbar").get_by_role("button", name="Start", exact=True).click()
    status(one, "online")
    print("PASS shared browser creation, real subprocess start and UDP discovery", flush=True)
    second = base | dict(id=two, name="Bedrock Two")
    call("instances", "POST", second, 0)
    call("instances", "POST", second | dict(port=pairs[1]), 201)
    assert not call("instance-profiles")["bedrock_ports"]
    power(two, "start")
    status(two, "online")
    assert {i["id"] for i in call("instances")["instances"]} == {java, one, two}
    assert call(path)["players"] == dict(online=3, max=10), call(path)["players"]
    pid = call("instances/" + two)["pid"]
    assert pid != call(path)["pid"]
    assert (instances / one / "behavior_packs/fixture.json").exists()
    assert not (instances / one / "server.jar").exists()
    goto("fleet")
    expect(page.locator(".instances")).to_contain_text("Bedrock One")
    expect(page.locator(".instances")).to_contain_text("Disposable v6 Java")
    layout()
    goto("server/" + one)
    page.locator(".powerbar").wait_for()
    layout()
    goto("server/" + one + "/worlds")
    page.get_by_role("heading", name="Bedrock level", exact=True).wait_for(timeout=18000)
    layout()
    goto("server/" + one + "/players")
    page.get_by_text("Run list", exact=False).first.wait_for()
    layout()
    goto("server/" + one + "/console")
    field = page.get_by_label("Console command", exact=True)
    expect(field).to_be_enabled(timeout=15000)
    field.fill("list")
    field.press("Enter")
    output = page.get_by_role("region", name="Console output")
    expect(output).to_contain_text("Received list at " + str(pairs[0]))
    print(
        "PASS two Bedrock processes alongside Java, shared Fleet, console and responsive layout",
        flush=True,
    )
    call(path + "/command", "POST", dict(command="mute"), 204)
    status(one, "degraded")
    assert call(path)["players"]["online"] is None
    call(path + "/command", "POST", dict(command="resume"), 204)
    status(one, "online")
    vault = path + "/backups"
    create = dict(operation="create", name="Bedrock level", confirm_name="")
    call(vault, "POST", create, 0)
    power(one, "stop")
    status(one, "offline")
    call(path + "/mods", expected=403)
    settings = call(path + "/settings")
    assert "server-portv6" in settings["locked"]
    call(
        path + "/settings",
        "PATCH",
        dict(revision=settings["revision"], changes=[dict(key="server-port", value="19132")]),
        0,
    )
    goto("server/" + one + "/settings")
    page.locator("#setting-max-players").fill("14")
    page.get_by_role("button", name="Save changes", exact=True).click()
    page.get_by_text("Settings saved.", exact=True).first.wait_for()
    assert "max-players=14" in (instances / one / "server.properties").read_text()
    assert "max-players=10" in (instances / two / "server.properties").read_text()
    layout()
    goto("server/" + one + "/files")
    page.get_by_text("worlds/", exact=True).first.wait_for()
    layout()
    call(vault, "POST", create, 204)
    bid = call(vault + "?view=v6")["items"][0]["name"]
    call(vault, "POST", dict(operation="verify", name=bid, confirm_name=""), 204)
    chunk = Path("worlds/Bedrock level/db/000001.ldb")
    (instances / one / chunk).write_bytes(b"changed")
    restore = dict(operation="restore", name=bid, confirm_name="wrong")
    call(vault, "POST", restore, 0)
    goto("server/" + one + "/backups")
    restore_button = page.get_by_role("button", name="Restore", exact=True)
    expect(restore_button).to_be_enabled(timeout=15000)
    layout()
    restore_button.click()
    dialog = page.get_by_role("dialog", name="Restore Bedrock world?")
    dialog.locator("input").fill(base["name"])
    with page.expect_response(
        lambda r: r.url == origin + "/api/" + vault and r.request.method == "POST"
    ) as response:
        dialog.get_by_role("button", name="Restore world", exact=True).click()
    assert response.value.status == 204
    assert (instances / one / chunk).read_text() == str(pairs[0])
    assert (instances / two / chunk).read_text() == str(pairs[1])
    assert call("instances/" + two)["pid"] == pid
    power(one, "start")
    status(one, "online")
    assert call(path)["players"]["max"] == 14
    before = call(path)["pid"]
    power(one, "restart")
    status(one, "online")
    assert call(path)["pid"] != before
    assert call("instances/" + two)["pid"] == pid
    power(one, "stop")
    status(one, "offline")
    print(
        "PASS settings persistence, protected network keys, file browser and independent restart",
        flush=True,
    )
    call("instances/" + two + "/command", "POST", dict(command="crash"), 204)
    status(two, "crashed")
    assert call("instances/" + two)["last_crash"]
    power(two, "start")
    status(two, "online")
    power(two, "stop")
    status(two, "offline")
    print("PASS crash record and manual recovery", flush=True)
    print(
        "PASS unavailable counts, recovery, live snapshot denial, verified offline restore and isolation",
        flush=True,
    )
