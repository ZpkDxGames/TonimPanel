"""Disposable live-daemon browser UI test with only Drive endpoints mocked.

Run with QA_BINARY pointing at a disposable build that embeds the candidate UI.
No real Google connection, files, credentials, or public network are used.
"""
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit, parse_qs

from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays


def check_drive_ui(page, lab, origin, fixture):
    world = lab / "instances" / fixture / "world"
    world.mkdir(mode=0o700)
    (world / "level.dat").write_bytes(b"disposable-drive-ui-world")
    vault = origin + "/api/instances/" + fixture + "/backups?view=v6"
    state = {"available": False, "connected": False, "folder": "", "message": ""}
    jobs = {}
    writes = []
    reads = []
    headers = {"Origin": origin, "Sec-Fetch-Site": "same-origin"}

    # The real candidate deliberately starts with Drive disabled. Browser route
    # substitution below tests UI only; this first check exercises real daemon.
    disabled = page.request.get(origin + "/api/drive/status", headers=headers)
    assert disabled.status == 200 and disabled.json()["available"] is False
    assert disabled.json()["connected"] is False

    def local_inventory():
        response = page.request.get(vault, headers=headers)
        assert response.status == 200, response.status
        return response.json()["items"]

    def local_snapshot():
        before = {item["name"] for item in local_inventory()}
        response = page.request.post(vault, headers=headers, data={
            "operation": "create", "name": "world", "confirm_name": "", "label": "",
        })
        assert response.status == 204, response.status
        created = [item for item in local_inventory() if item["name"] not in before]
        assert len(created) == 1 and created[0]["verified_at"]
        return created[0]

    def update_job(archive, status, total_bytes, uploaded=0):
        job = {
            "instance_id": fixture, "archive": archive, "state": status,
            "total_bytes": total_bytes, "uploaded_bytes": uploaded, "error": "",
            "updated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        jobs[archive] = job
        return job

    def handler(route):
        req = route.request
        url = urlsplit(req.url)
        assert req.url.startswith(origin + "/api/drive/")
        if req.method == "GET":
            reads.append(url.path)
        else:
            writes.append((url.path, req.post_data))
        if url.path == "/api/drive/status" and req.method == "GET":
            return route.fulfill(status=200, json=state)
        if url.path == "/api/drive/jobs" and req.method == "GET":
            assert parse_qs(url.query) == {"instance_id": [fixture]}
            return route.fulfill(status=200, json={"jobs": list(jobs.values())})
        if url.path == "/api/drive/connect" and req.method == "POST":
            assert req.post_data in (None, "")
            state.update(connected=True, folder="TonimPanel Backups")
            return route.fulfill(status=303, headers={"Location": "/?drive=connected#preferences"})
        if url.path == "/api/drive/disconnect" and req.method == "POST":
            assert req.post_data_json == {"confirm": True}
            state.update(connected=False, folder="")
            return route.fulfill(status=204)
        if url.path == "/api/drive/create" and req.method == "POST":
            assert req.post_data_json == {"instance_id": fixture, "world": "world"}
            archive = local_snapshot()
            return route.fulfill(status=202, json=update_job(archive["name"], "queued", archive["size"]))
        if url.path == "/api/drive/upload" and req.method == "POST":
            body = req.post_data_json
            assert body == {"instance_id": fixture, "archive": body["archive"]}
            archive = next(item for item in local_inventory() if item["name"] == body["archive"])
            assert archive["verified_at"]
            return route.fulfill(status=202, json=update_job(archive["name"], "queued", archive["size"]))
        raise AssertionError(f"Unexpected request {req.method} {url.path}")

    page.route("**/api/drive/**", handler)
    page.goto(origin + f"/#server/{fixture}/backups")
    page.get_by_role("heading", name="Backup snapshots", exact=True).wait_for()
    page.get_by_role("button", name="Back up world", exact=True).wait_for()
    page.get_by_role("button", name="Retry connection", exact=True).wait_for(state="hidden", timeout=15000)

    def create_modal():
        page.get_by_role("button", name="Back up world", exact=True).click()
        modal = page.get_by_role("dialog", name="Create VPS snapshot?", exact=True)
        expect(modal).to_be_visible()
        return modal

    # Unavailable Drive: existing local backup path remains the default, no cloud action.
    modal = create_modal()
    expect(modal.get_by_text("Local VPS", exact=True)).to_be_visible()
    assert not modal.get_by_role("radio", name="VPS + Google Drive").count()
    with page.expect_response(lambda r: r.url == vault and r.request.method == "POST") as result:
        modal.get_by_role("button", name="Create snapshot", exact=True).click()
    assert result.value.status == 204
    assert len(local_inventory()) == 1 and not writes

    # Connect separate Drive permission and verify empty form body.
    state.update(available=True)
    page.goto(origin + "/#preferences")
    page.get_by_role("heading", name="Google Drive backups", exact=True).wait_for()
    page.get_by_role("button", name="Connect Google Drive", exact=True).click()
    expect(page.get_by_role("button", name="Disconnect Drive", exact=True)).to_be_visible()
    expect(page.get_by_text("TonimPanel Backups", exact=True)).to_be_visible()
    assert writes == [("/api/drive/connect", None)] or writes == [("/api/drive/connect", "")]

    page.goto(origin + f"/#server/{fixture}/backups")
    page.get_by_text("Google Drive connected", exact=False).wait_for()
    modal = create_modal()
    expect(modal.get_by_role("radio", name="Local VPS", exact=True)).to_have_attribute("aria-checked", "true")
    count_before = len(writes)
    with page.expect_response(lambda r: r.url == vault and r.request.method == "POST") as result:
        modal.get_by_role("button", name="Create snapshot", exact=True).click()
    assert result.value.status == 204
    assert len(local_inventory()) == 2 and len(writes) == count_before

    # Verify/upload an existing local archive. Mock failure and retry via the same immutable ID.
    archive = local_inventory()[0]
    card = page.locator("article.archive").filter(has=page.get_by_role("heading", name=archive["name"], exact=True))
    expect(card).to_be_visible()
    with page.expect_response(lambda r: r.url == vault and r.request.method == "POST") as result:
        card.get_by_role("button", name="Verify", exact=True).click()
    assert result.value.status == 204
    card.get_by_role("button", name="Upload to Drive", exact=True).click()
    confirmation = page.get_by_role("dialog", name="Copy backup to Google Drive?", exact=True)
    confirmation.get_by_role("button", name="Upload backup", exact=True).click()
    expect(card.get_by_text("Queued", exact=True)).to_be_visible()
    assert not card.get_by_role("button", name="Upload to Drive", exact=True).count()
    assert not card.get_by_role("button", name="Retry upload", exact=True).count()
    update_job(archive["name"], "uploading", archive["size"], archive["size"] // 2)
    expect(card.get_by_role("progressbar", name="Google Drive upload progress")).to_be_visible(timeout=8000)
    update_job(archive["name"], "failed", archive["size"])
    expect(card.get_by_text("Upload failed", exact=True)).to_be_visible(timeout=8000)
    expect(card.get_by_text("The local snapshot is not removed by upload failure.", exact=False)).to_be_visible()
    assert any(item["name"] == archive["name"] for item in local_inventory())
    card.get_by_role("button", name="Retry upload", exact=True).click()
    confirmation.get_by_role("button", name="Retry upload", exact=True).click()
    expect(card.get_by_text("Queued", exact=True)).to_be_visible()
    update_job(archive["name"], "uploaded", archive["size"], archive["size"])
    expect(card.get_by_text("Uploaded", exact=True)).to_be_visible(timeout=8000)

    # Explicit combined destination calls only the new create endpoint; mock service creates the actual local archive.
    modal = create_modal()
    expect(modal.get_by_role("radio", name="Local VPS", exact=True)).to_have_attribute("aria-checked", "true")
    modal.get_by_role("radio", name="VPS + Google Drive", exact=True).click()
    with page.expect_response(origin + "/api/drive/create") as result:
        modal.get_by_role("button", name="Create snapshot", exact=True).click()
    assert result.value.status == 202
    new_job = result.value.json()
    new_card = page.locator("article.archive").filter(has=page.get_by_role("heading", name=new_job["archive"], exact=True))
    expect(new_card.get_by_text("Queued", exact=True)).to_be_visible()
    assert len(local_inventory()) == 3
    update_job(new_job["archive"], "uploaded", new_job["total_bytes"], new_job["total_bytes"])
    expect(new_card.get_by_text("Uploaded", exact=True)).to_be_visible(timeout=8000)

    # Desktop and phone viewport no overflow; modal remains keyboard accessible.
    for width, height in ((1440, 900), (375, 667), (320, 568)):
        page.set_viewport_size({"width": width, "height": height})
        modal = create_modal()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert modal.bounding_box()["width"] <= width
        page.keyboard.press("Escape")
        expect(modal).not_to_be_visible()

    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(origin + "/#preferences")
    page.get_by_role("button", name="Disconnect Drive", exact=True).click()
    modal = page.get_by_role("dialog", name="Disconnect Google Drive?", exact=True)
    modal.get_by_role("button", name="Cancel", exact=True).click()
    expect(modal).not_to_be_visible()
    assert state["connected"]
    page.get_by_role("button", name="Disconnect Drive", exact=True).click()
    modal.get_by_role("button", name="Disconnect Drive", exact=True).click()
    expect(page.get_by_role("button", name="Connect Google Drive", exact=True)).to_be_visible()
    assert not state["connected"]
    assert len(local_inventory()) == 3
    jobs_reads = reads.count("/api/drive/jobs")
    page.wait_for_timeout(2500)
    assert reads.count("/api/drive/jobs") == jobs_reads
    assert [path for path, _ in writes] == [
        "/api/drive/connect", "/api/drive/upload", "/api/drive/upload",
        "/api/drive/create", "/api/drive/disconnect",
    ]
    print("PASS Drive UI on real disposable daemon: unavailable/local default, explicit connect/upload/create, progress/failure/retry, cancel/confirm disconnect, no route background polling or local archive loss", flush=True)
    page.unroute("**/api/drive/**")


if __name__ == "__main__":
    # Reuse only the isolated HTTPS daemon/bootstrap and its existing assertions
    # for off-origin requests, CSP and browser errors; do not change that harness.
    verify_v7_overlays.check_overlays = check_drive_ui
    with TemporaryDirectory(prefix="tonim-v7-drive-ui-") as directory:
        verify_v6.run(Path(directory), False, overlays_only=True)
