"""Local Chromium smoke and optional responsive screenshots for Cadence."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import random
from time import perf_counter
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import numpy as np
from playwright.sync_api import expect, sync_playwright


VIEWPORTS = (("desktop", 1440, 1000), ("tablet", 834, 1112), ("mobile", 390, 844))


def move_pointer(page):
    left = page.get_by_role("button", name="Left target", exact=True)
    left.scroll_into_view_if_needed()
    points = (left.bounding_box(), page.get_by_role("button", name="Right target", exact=True).bounding_box())
    for index in range(20):
        box = points[index % 2]
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(28)


def enter_practice(page, mode):
    if mode in ("both", "keyboard"):
        field = page.get_by_label("Practice phrase", exact=True)
        expect(field).to_be_enabled()
        field.press_sequentially("The blue train leaves at nine", delay=9)
    if mode in ("both", "pointer"):
        move_pointer(page)
    page.get_by_role("button", name="Finish", exact=True).click()


def play(args):
    with sync_playwright() as engine:
        browser = engine.chromium.launch(headless=True, **({"channel": "chrome"} if args.chrome else {}))
        desktop = {"width": VIEWPORTS[0][1], "height": VIEWPORTS[0][2]}
        context = browser.new_context(accept_downloads=True, viewport=desktop)
        page = context.new_page()
        visible_failures = []
        page.on("pageerror", lambda error: visible_failures.append(str(error)))
        measurements = []
        if args.screenshots:
            args.screenshots.mkdir(parents=True, exist_ok=False)

        def shot(name):
            if not args.screenshots:
                return
            for label, width, height in VIEWPORTS:
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate("await_fonts => document.fonts.ready.then(() => window.scrollTo(0, 0))")
                page.screenshot(path=args.screenshots / f"{name}-{label}.png", full_page=True, animations="disabled")
                measured = page.evaluate("""() => ({
                  width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
                  height: document.documentElement.scrollHeight, title: document.querySelector('h1')?.innerText
                })""")
                assert measured["scrollWidth"] <= width, (name, label, measured)
                measurements.append({"screen": name, "viewport": label, **measured})
            page.set_viewport_size(desktop)

        def open_page(route):
            page.goto(args.origin + route)
            expect(page.locator("h1").first).to_be_visible(timeout=30_000)

        cdp = context.new_cdp_session(page)
        cdp.send("WebAuthn.enable")
        cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "transport": "internal", "hasResidentKey": True,
            "hasUserVerification": True, "isUserVerified": True, "automaticPresenceSimulation": True,
        }})
        username = "cadence-demo-" + uuid4().hex[:8]
        password = "Local-only-" + uuid4().hex
        credentials = {"username": username, "password": password}
        api = args.api.rstrip("/")
        for route, name in (("/", "landing"), ("/login", "login"), ("/register", "register"), ("/collector", "collector"), ("/study", "study")):
            open_page(route)
            shot(name)
        open_page("/login")
        page.get_by_role("button", name="Sign in", exact=True).click()
        expect(page.locator("#lgn-username")).to_be_focused()
        shot("login-error")
        open_page("/register")
        page.locator("#reg-username").fill(username)
        page.locator("#reg-password").fill(password)
        page.locator("#reg-confirm").fill(password)
        with page.expect_response(lambda reply: reply.url.endswith("/auth/register")) as registration:
            page.locator("form button[type=submit]").click()
        assert registration.value.status == 201
        expect(page.get_by_role("heading", name="Account created")).to_be_visible()
        page.get_by_role("link", name="Continue to sign in").click()
        page.locator("#lgn-username").fill(username)
        page.locator("#lgn-password").fill(password)
        page.get_by_role("button", name="Sign in", exact=True).click()
        expect(page).to_have_url(args.origin + "/risk-pilot")
        expect(page.get_by_text("This pilot uses a synthetic test model.", exact=False)).to_be_visible(timeout=30_000)
        shot("risk-empty")

        for route in ("/enrollment", "/verification", "/continuous"):
            open_page(route)
            shot(route[1:])
        open_page("/risk-pilot")

        field = page.get_by_label("Confirm account password")
        field.fill("Incorrect-local-fixture")
        page.get_by_role("button", name="Register passkey").click()
        expect(page.get_by_text("Password confirmation failed.", exact=True)).to_be_visible()
        expect(page).to_have_url(args.origin + "/risk-pilot")
        field.fill(password)
        page.get_by_role("button", name="Register passkey").click()
        expect(page.get_by_text("Passkey registered.", exact=True)).to_be_visible(timeout=20_000)

        summary = page.get_by_role("button", name="Open security summary", exact=True)
        page.evaluate("""() => {
          const credentials = navigator.credentials;
          const native = credentials.get.bind(credentials);
          credentials.get = (options) => {
            credentials.get = native;
            return Promise.reject(new DOMException('Test cancellation', 'NotAllowedError'));
          };
        }""")
        summary.click()
        expect(page.get_by_text("The passkey prompt ended before verification.", exact=False)).to_be_visible()
        summary.click()
        expect(page.get_by_text("Security summary opened", exact=False)).to_be_visible(timeout=20_000)
        shot("passkey-summary")
        page.get_by_role("button", name="Replace passkey", exact=True).click()
        page.get_by_role("button", name="Continue passkey replacement").click()
        expect(page.get_by_text("Passkey replaced.", exact=True)).to_be_visible(timeout=20_000)

        page.get_by_role("checkbox").check()
        page.get_by_role("button", name="Start capture").click()
        enter_practice(page, "keyboard")
        expect(page.get_by_text("Sample wasn’t saved.", exact=False)).to_be_visible()
        shot("enrollment-quality")

        def record_batch():
            for index in range(5):
                page.get_by_role("button", name="Start capture").click()
                enter_practice(page, "both")
                expect(page.get_by_text(f"{index + 1} recorded of 5 required")).to_be_visible()

        record_batch()
        page.get_by_role("button", name="Enroll with passkey", exact=True).click()
        expect(page.get_by_text("Behavioral profile saved for shadow scoring.", exact=False)).to_be_visible(timeout=20_000)
        shot("risk-enrolled")

        page.get_by_role("button", name="Start capture").click()
        enter_practice(page, "pointer")
        expect(page.locator(".security-result").get_by_text("Insufficient evidence", exact=True)).to_be_visible()
        expect(page.locator(".security-activity-list").get_by_text("Insufficient evidence", exact=True)).to_be_visible()
        shot("risk-insufficient")

        page.get_by_role("button", name="Start capture").click()
        enter_practice(page, "both")
        expect(page.locator(".security-result").get_by_text("This window", exact=False)).to_be_visible()
        expect(page.locator(".security-activity-list li")).to_have_count(2)
        shot("risk-assessment")

        # Inject a failure response to exercise copy without simulating a successful security result.
        page.route("**/browser-v1/window", lambda route: route.fulfill(
            status=503, json={"error": {"code": "risk_inference_busy", "message": "Fixture busy response"}}))
        page.get_by_role("button", name="Start capture").click()
        enter_practice(page, "both")
        expect(page.get_by_text("The assessment service is busy.", exact=False)).to_be_visible()
        expect(page.locator(".security-result")).to_have_count(0)
        shot("risk-busy")
        page.unroute("**/browser-v1/window")

        page.get_by_role("button", name="Prepare replacement samples").click()
        record_batch()
        page.get_by_role("button", name="Replace profile with passkey", exact=True).click()
        expect(page.get_by_text("Behavioral profile saved for shadow scoring.", exact=False)).to_be_visible()
        expect(page.locator(".security-activity-list li")).to_have_count(0)
        if args.load:
            load_windows(api, credentials, args.load)
        assert httpx.post(api + "/browser-v1/security-summary", json={"grant": "a" * 43}).status_code == 401

        stored = page.evaluate('sessionStorage.getItem("bba.session.v1")')
        if args.screenshots:
            phone = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            phone.add_init_script(f"sessionStorage.setItem('bba.session.v1', {json.dumps(stored)});")
            touch = phone.new_page()
            touch.goto(args.origin + "/risk-pilot")
            expect(touch.get_by_text("This device reports touch input.", exact=False)).to_be_visible()
            touch.screenshot(path=args.screenshots / "risk-touch-mobile.png", full_page=True, animations="disabled")
            phone.close()
        page.get_by_role("button", name="Delete pilot profiles", exact=True).click()
        page.get_by_role("button", name="Confirm profile deletion", exact=True).click()
        expect(page.get_by_text("Pilot templates and associated scores deleted.", exact=True)).to_be_visible()

        secondary = context.new_page()
        secondary.goto(args.origin)
        secondary.evaluate("(value) => sessionStorage.setItem('bba.session.v1', value)", stored)
        secondary.goto(args.origin + "/risk-pilot")
        expect(secondary.get_by_role("heading", name="Security overview")).to_be_visible()
        page.get_by_role("button", name="Log Out", exact=True).click()
        expect(page).to_have_url(args.origin + "/login")
        expect(secondary).to_have_url(args.origin + "/login")
        expect(secondary.get_by_text("This session was signed out in another tab.", exact=True)).to_be_visible()
        secondary.close()
        page.bring_to_front()
        token = json.loads(stored)["accessToken"]
        assert httpx.get(api + "/browser-v1/activity", headers={"Authorization": "Bearer " + token}).status_code == 401

        open_page("/study")
        card_input = page.get_by_label("Study task card")
        card_input.set_input_files({"name": "invalid.json", "mimeType": "application/json", "buffer": b"{}"})
        expect(page.get_by_role("alert")).to_be_visible()
        shot("study-error")
        task = {"format": "browser-study-task-card-v1", "typist": "p-auditsmoke", "tasks": [
            {"visit": 2, "account": "p-auditsmoke", "phase": "enrollment",
             "condition": "keyboard", "attempts": 1, "assignment_id": "a" * 24},
            {"visit": 2, "account": "p-auditsmoke", "phase": "enrollment",
             "condition": "pointer", "attempts": 1, "assignment_id": "b" * 24},
        ]}
        card_input.set_input_files({"name": "participant.task.json", "mimeType": "application/json",
                                    "buffer": json.dumps(task).encode()})
        expect(page.get_by_label("Assigned task")).to_be_visible()
        page.get_by_role("checkbox").check()
        shot("study-assigned")
        for index, mode in enumerate(("keyboard", "pointer")):
            for _ in range(2):
                page.get_by_role("button", name="Practice", exact=True).click()
                enter_practice(page, mode)
            page.get_by_role("button", name="Record study attempt", exact=True).click()
            enter_practice(page, mode)
            if index == 0:
                page.get_by_role("button", name="Next task", exact=True).click()
        with page.expect_download() as downloaded:
            page.get_by_role("button", name="Download study recordings (2)", exact=True).click()
        rows = [json.loads(line) for line in downloaded.value.path().read_text(encoding="utf-8").splitlines()]
        assert [row["assignment_id"] for row in rows] == ["a" * 24, "b" * 24]
        assert all(row["study_visit"] == 2 for row in rows)
        assert set(rows[0]["recording"]["keyboard"][0]) == {"start_ms", "end_ms"}
        assert rows[1]["recording"]["keyboard"] == []
        shot("study-completed")
        assert not visible_failures, visible_failures
        if args.screenshots:
            (args.screenshots / "layout-results.json").write_text(json.dumps(measurements, indent=2), encoding="utf-8")
        browser.close()
    print("PASS Chromium account setup, passkey prompts, shadow scores/history, profile replacement/deletion, cross-tab sign-out, and study completion")


def load_windows(api, credentials, count):
    from ml.browser_v1.smoke_data import recording_for

    tokens = [httpx.post(api + "/auth/login", json=credentials).json()["access_token"] for _ in range(2)]

    def stream(worker):
        latency = []
        headers = {"Authorization": "Bearer " + tokens[worker]}
        with httpx.Client(headers=headers, timeout=12, trust_env=False) as client:
            for index in range(worker, count, 2):
                recording = recording_for("p-00000001", random.Random(f"{credentials['username']}:{index}"), "desktop")
                started = perf_counter()
                ticket = client.post(api + "/browser-v1/window/options")
                assert ticket.status_code == 200, ticket.status_code
                body = {"recording": recording, "ticket": ticket.json()["ticket"], "consent": True}
                result = client.post(api + "/browser-v1/window", json=body)
                latency.append((perf_counter() - started) * 1000)
                assert result.status_code == 200, result.status_code
                if index < 2:
                    replay = client.post(api + "/browser-v1/window", json=body)
                    assert replay.status_code == 403, replay.status_code
        return latency

    with ThreadPoolExecutor(2) as pool:
        latency = [elapsed for group in pool.map(stream, range(2)) for elapsed in group]
    print(json.dumps({"window_request_pairs": count, "workers": 2,
                      "round_trip_ms_p50_p95": np.quantile(latency, [.50, .95]).tolist()}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default="http://localhost:5189")
    parser.add_argument("--api", default="http://127.0.0.1:8019/api/v1")
    parser.add_argument("--chrome", action="store_true", help="use installed Chrome")
    parser.add_argument("--load", type=int, choices=range(0, 13), default=0)
    parser.add_argument("--screenshots", type=Path, help="fresh directory for viewport screenshots")
    config = parser.parse_args()
    if any(urlsplit(value).hostname not in {"127.0.0.1", "localhost"} for value in (config.origin, config.api)):
        parser.error("the smoke test creates accounts and requires loopback URLs")
    play(config)
