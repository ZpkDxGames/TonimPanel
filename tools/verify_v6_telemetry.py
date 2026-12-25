"""Authenticated real-daemon telemetry checks. Run via verify_v6.py --telemetry-only."""
import http.client
import json
import re
import sqlite3
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

from playwright.sync_api import expect


def passed(message):
    print("PASS", message, flush=True)


def expect_status(api, path, code=200, method="GET", body=None):
    response = api(path, method, body)
    assert response["status"] == code, (path, response["status"], code)
    return response["body"]


def fact(section, name):
    return section.locator("dl > div").filter(has_text=re.compile("^" + re.escape(name))).locator("dd")


def check_telemetry(page, lab, env, binary, origin, instance, adapter_port, api, status):
    base = "/api/instances/" + instance
    runtime = "/api/vps/instances/runtime"
    storage = "/api/vps/instances/storage"
    cpu_footprint = "/api/vps/instances/cpu-footprint"
    detail = base + "/runtime-details"

    def only(path):
        return next(row for row in expect_status(api, path)["instances"] if row["instance_id"] == instance)

    def timestamp(value):
        assert value and value.endswith("Z")
        datetime.fromisoformat(value.replace("Z", "+00:00"))

    offline = only(runtime)
    assert offline["java_version"] is None and offline["proxy_status"] is None, offline
    assert offline["jvm_launch_flags"] == ["-Xms64M", "-Xmx256M"], offline
    assert expect_status(api, detail) == {"sampled_at": None, "worlds_complete": False, "worlds": [], "players": []}
    passed("offline Java/version and native details are explicitly absent; approved JVM flags remain available")

    expected = (lab / "instances" / instance / "world" / "fixture-chunk-data").stat().st_blocks * 512
    assert expected >= 12 * 1024 * 1024
    # A create can occasionally race the initial storage discovery tick. If so,
    # allow the configured 90-second rescan; HTTP reads do not trigger a scan.
    deadline = time.monotonic() + 105
    recorded = 0
    while time.monotonic() < deadline:
        sample = only(storage)
        if sample["worlds"] is not None:
            recorded = next((w["size_bytes"] for w in sample["worlds"] if w["name"] == "world"), 0) or 0
            if recorded >= expected:
                break
        page.wait_for_timeout(500)
    else:
        raise AssertionError(f"storage sampler did not report the actual {expected} allocated fixture bytes")
    timestamp(sample["sampled_at"])
    assert sample["size_bytes"] >= recorded and sample["filesystem_available_bytes"] > 0, sample
    passed("allocated storage sampler sees real world blocks, containing instance and available filesystem")

    expect_status(api, base + "/action", 204, "POST", dict(
        action="start", confirm=True, confirm_name=None, countdown_seconds=0, reason="disposable telemetry QA"))
    status("online")
    online = only(runtime)
    assert online["jvm_launch_flags"] == ["-Xms64M", "-Xmx256M"] and online["proxy_status"] is None
    release = Path(env["PANEL_JAVA_PATH"]).parent.parent / "release"
    installed = re.search(r'^JAVA_VERSION="([^"]+)"$', release.read_text(), flags=re.MULTILINE)
    assert installed, "the disposable JDK release manifest lacks a version"
    trusted = release.stat().st_uid == 0 and release.stat().st_mode & 0o022 == 0 and not release.is_symlink()
    expected_java = installed.group(1) if trusted else None
    assert online["java_version"] == expected_java, online
    passed("supervised runtime reports approved launch flags; " +
           ("Java release matches root-owned system manifest" if trusted else "untrusted JDK manifest is explicitly unavailable"))

    # Actual daemon and supervised Java. The dedicated CPU response must use
    # one window for host and process shares, including the remainder.
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        footprint = expect_status(api, cpu_footprint)
        if footprint["complete"]:
            break
        page.wait_for_timeout(250)
    else:
        raise AssertionError(f"CPU footprint did not produce a complete measured window: {footprint}")
    timestamp(footprint["sampled_at"])
    assert 0 < footprint["window_seconds"] <= 30, footprint
    assert 0 <= footprint["host_percent"] <= 100 and footprint["untracked_percent"] >= 0, footprint
    assert [row["instance_id"] for row in footprint["instances"]] == [instance], footprint
    tracked = sum(row["cpu_percent"] for row in footprint["instances"])
    assert abs(tracked + footprint["untracked_percent"] - footprint["host_percent"]) < 0.01, footprint
    passed("live synchronized CPU footprint accounts for tracked processes and the host remainder")

    # A brand new disposable enroll token, created by the same native daemon.
    subprocess.run([str(binary), "init-adapter", instance], env=env, check=True, capture_output=True)
    token_path = lab / "state" / ("adapter-" + instance + ".secret")
    assert token_path.stat().st_mode & 0o777 == 0o600
    token = token_path.read_text().strip()
    assert len(token) == 69
    metrics = dict(instance_id=instance, tps=19.8, mspt_avg=24.5, mspt_p95=33.2,
                   loaded_chunks=160, entity_count=3)
    observation = dict(instance_id=instance, worlds_complete=True,
                       worlds=[dict(folder="world", dimension="minecraft:overworld",
                                    loaded_chunks=128, players=0),
                               dict(folder="world", dimension="minecraft:the_nether",
                                    loaded_chunks=32, players=0)], players=[])
    assert api("/api/internal/adapter/metrics", "POST", metrics)["status"] == 404

    def publish(path, payload):
        conn = http.client.HTTPConnection("127.0.0.1", adapter_port, timeout=4)
        try:
            conn.request("POST", "/api/internal/adapter/" + path, json.dumps(payload),
                         {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
            result = conn.getresponse()
            result.read()
            return result.status
        finally:
            conn.close()

    duplicate = dict(observation, worlds=observation["worlds"] + [observation["worlds"][0]])
    assert publish("metrics", metrics) == 204 and publish("details", observation) == 204
    assert publish("details", duplicate) == 400
    errors, stop = [], threading.Event()

    def sender():
        while not stop.wait(2):
            try:
                for path, payload in [("metrics", metrics), ("details", observation)]:
                    result = publish(path, payload)
                    if result != 204:
                        errors.append((path, result))
            except OSError as exc:
                errors.append(type(exc).__name__)

    worker = threading.Thread(target=sender, daemon=True)
    worker.start()
    try:
        current = expect_status(api, detail)
        timestamp(current["sampled_at"])
        assert current["worlds_complete"] and current["worlds"] == observation["worlds"] and current["players"] == []
        summary = expect_status(api, base)
        deep = summary["game_metrics"]
        assert (deep["tps"], deep["mspt_avg"], deep["mspt_p95"], deep["loaded_chunks"]) == (19.8, 24.5, 33.2, 160)
        passed("real authenticated six-key metrics; distinct dimensions share one folder; duplicate dimensions rejected")

        page.goto(origin + "/#server/" + instance)
        telemetry = page.locator("section.performance").filter(has=page.get_by_role("heading", name="Instance telemetry"))
        expect(telemetry.get_by_text("19.8 TPS", exact=True)).to_be_visible(timeout=15000)
        expect(page.get_by_text("24.5 ms per tick (mean)", exact=True)).to_be_visible()
        runtime_panel = page.locator("section.runtime")
        expect(fact(runtime_panel, "Java version")).to_have_text(expected_java or "Not available")
        expect(fact(runtime_panel, "JVM launch flags")).to_have_text("-Xms64M · -Xmx256M")
        chart = telemetry.get_by_role("slider", name="Tick rate history")
        expect(chart).to_be_visible(timeout=15000)
        chart.press("ArrowLeft")
        toolbar = telemetry.get_by_role("radiogroup", name="Instance series")
        toolbar.get_by_role("radio", name="CPU · host", exact=True).click()
        expect(telemetry.get_by_role("slider", name="CPU · host capacity history")).to_be_visible()
        toolbar.get_by_role("radio", name="Memory", exact=True).click()
        expect(telemetry.get_by_role("slider", name="Memory history")).to_be_visible()
        telemetry.get_by_role("button", name=re.compile("^Time window,")).click()
        page.get_by_role("menuitemradio", name="30s", exact=True).click()
        expect(telemetry.get_by_role("button", name="Time window, 30s")).to_be_visible()

        page.goto(origin + "/#overview")
        host = page.locator("section.performance").filter(has=page.get_by_role("heading", name="Host performance"))
        host.get_by_role("radiogroup", name="Host series").get_by_role("radio", name="Network", exact=True).click()
        expect(host.get_by_role("slider", name=re.compile("^(?:Network|Total) history$"))).to_be_visible()
        assert host.get_by_label(re.compile("^Received ")).count() and host.get_by_label(re.compile("^Sent ")).count()
        passed("live graph series, keyboard exploration, time-window picker and directional host traffic labels")

        # The instance options dialog displays a rounded measurement, while
        # its reference remains a local warning and not a filesystem quota.
        expected_disk = only(storage)["size_bytes"] / (1024 ** 3)
        # A fresh document drops the empty storage sample cached while the
        # disposable instance was being provisioned.
        page.goto(origin + "/fleet")
        expect(page.locator(".inspector .disk").get_by_text(
            f"{expected_disk:.2f} GiB", exact=True)).to_be_visible(timeout=15000)
        cover = page.get_by_role("button", name="Select Disposable v6 Java", exact=True)
        cover.scroll_into_view_if_needed()
        cover.press("Shift+F10")
        page.get_by_role("menuitem", name="Disk warning", exact=False).press("Enter")
        dialog = page.get_by_role("dialog", name="Disposable v6 Java disk warning", exact=True)
        expect(dialog.get_by_text(f"{expected_disk:.2f} GiB used.", exact=False)).to_be_visible()
        expect(dialog.get_by_label("Reference size (GiB)", exact=True)).to_be_visible()
        dialog.get_by_role("button", name="Cancel", exact=True).click()
        passed("measured allocated instance disk is rendered to two GiB decimals in Disk warning")

        # Start a clean document once the asynchronous storage sample is known.
        # The existing workspace may still retain its previous 30-second inventory.
        page.goto(origin + "/instances/" + instance + "/worlds")
        world = page.locator("article.panel").filter(has=page.get_by_role("heading", name="world", exact=True))
        expect(world.get_by_text("Loaded", exact=True)).to_be_visible(timeout=15000)
        expect(fact(world, "Allocated world files")).to_have_text("0.01 GiB")
        expect(fact(world, "Chunks loaded")).to_have_text("160")
        expect(fact(world, "Players")).to_have_text("0")
        expect(world.get_by_text("minecraft:overworld", exact=True)).to_be_visible()
        expect(world.get_by_text("minecraft:the_nether", exact=True)).to_be_visible()
        passed("Worlds joins allocated bytes to the logical folder and shows aggregate and individual dimensions")
    finally:
        stop.set()
        worker.join(6)
    assert not errors, errors

    partial = dict(observation, worlds_complete=False, worlds=observation["worlds"][:1])
    assert publish("details", partial) == 204
    page.reload()
    expect(fact(world, "Chunks loaded")).to_have_text("128 (partial)", timeout=12000)
    expect(fact(world, "Players")).to_have_text("0 (partial)")
    expect(world.get_by_text("minecraft:the_nether", exact=True)).to_have_count(0)
    passed("incomplete reports show only observed subtotals, never imply the omitted dimension is unloaded")

    # An ended process clears the sample immediately, not a stale world drawn as loaded.
    expect_status(api, base + "/action", 204, "POST", dict(
        action="stop", confirm=True, confirm_name=None, countdown_seconds=0, reason="disposable telemetry QA"))
    status("offline")
    assert only(runtime)["java_version"] is None
    assert expect_status(api, detail)["sampled_at"] is None
    page.reload()
    expect(page.get_by_text("Not reported", exact=True)).to_be_visible(timeout=15000)
    passed("stopped process clears runtime facts; on-disk world no longer displays loaded")

    with sqlite3.connect(lab / "state" / "panel.db") as db:
        db.execute("UPDATE sessions SET expires=0")
    for path in (runtime, storage, cpu_footprint, detail):
        assert api(path)["status"] == 401, path
    page.get_by_label("Username").wait_for(timeout=25000)
    passed("expired session cannot read runtime, storage, or detail and v6 returns to sign-in")
