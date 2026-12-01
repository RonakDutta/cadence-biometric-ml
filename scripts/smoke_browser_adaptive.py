"""Exercise live Cadence in Chromium with scripted behavior and a virtual passkey."""
import argparse
import json
from pathlib import Path
from uuid import uuid4

import httpx
from playwright.sync_api import expect, sync_playwright

from ml.browser_v1.takeover_evaluation import Run, measure


def interact(page, label, index, *, different=False, typing_only=False, focus_only=False):
    field = page.get_by_role("textbox", name=label, exact=True)
    field.scroll_into_view_if_needed()
    if focus_only:
        field.focus()
    else:
        field.click()
    phrase = ("these are the plans", "this is a short note", "here is a quick plan")[index % 3]
    for key in phrase:
        page.keyboard.down(key)
        page.wait_for_timeout(245 if different else 56 + index)
        page.keyboard.up(key)
        page.wait_for_timeout(80 if different else 57)
    if typing_only:
        return
    move_pointer(page.locator(".cadence-editor"), different=different)


def move_pointer(area, *, different=False):
    area.scroll_into_view_if_needed()
    editor = area.bounding_box()
    for step in range(26):
        x = (.08 if step % 2 else .92) if different else .15 + (step % 10) * .061
        y = .70 if different else .22 + (step % 13) * .030
        area.page.mouse.move(editor["x"] + x * editor["width"], editor["y"] + y * editor["height"])
        area.page.wait_for_timeout(34)


def smoke(origin, api, headed, sequence_dir=None, expect_neural=False, expect_human=False):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=not headed)
        context = browser.new_context(viewport={"width": 1440, "height": 1040})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        cdp = context.new_cdp_session(page)
        cdp.send("WebAuthn.enable")
        cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "transport": "internal", "hasResidentKey": True,
            "hasUserVerification": True, "isUserVerified": True, "automaticPresenceSimulation": True,
        }})
        username = "cadence-adaptive-" + uuid4().hex[:10]
        password = "Local-" + uuid4().hex
        with httpx.Client(base_url=api, timeout=10) as server:
            assert server.post("/auth/register", json={"username": username, "password": password}).status_code == 201

            def login():
                page.goto(origin + "/login")
                page.locator("#lgn-username").fill(username)
                page.locator("#lgn-password").fill(password)
                page.get_by_role("button", name="Sign in", exact=True).click()
                expect(page.get_by_role("heading", name="Set up Cadence").or_(
                    page.get_by_role("heading", name="Security overview"))).to_be_visible(timeout=25_000)
                login_state = page.evaluate('JSON.parse(sessionStorage.getItem("bba.session.v1"))')
                server.headers["Authorization"] = "Bearer " + login_state["accessToken"]

            login()
            page.get_by_label("Confirm account password").fill(password)
            page.get_by_role("button", name="Register passkey").click()
            expect(page.get_by_text("Passkey registered.", exact=True)).to_be_visible(timeout=20_000)
            if sequence_dir:
                page.get_by_text("Privacy and study options", exact=True).click()
                page.get_by_text("Keep an encrypted copy", exact=False).click()
            page.get_by_role("button", name="Agree and start practice").click()
            expect(page.get_by_role("textbox", name="Type your practice words")).to_be_focused()
            expect(page.get_by_role("heading", name="Move your mouse here")).to_have_count(0)
            page.get_by_role("button", name="Cancel this round").click()
            expect(page.get_by_text("0 of 5 rounds done", exact=True)).to_be_visible()
            for index in range(5):
                page.get_by_role("button", name=f"Start round {index + 1}").click()
                interact(page, "Type your practice words", index, typing_only=True)
                expect(page.get_by_role("heading", name="Move your mouse here")).to_be_focused()
                expect(page.get_by_role("textbox", name="Type your practice words")).to_have_count(0)
                if index == 0:
                    page.wait_for_timeout(16_000)
                    expect(page.get_by_text("0 of 5 rounds done", exact=True)).to_be_visible()
                move_pointer(page.locator(".rhythm-track"))
                expect(page.get_by_text(f"{index + 1} of 5 rounds done", exact=True)).to_be_visible()
            page.get_by_role("button", name="Finish with passkey").click()
            expect(page.get_by_text("Setup complete. Cadence knows your rhythm.", exact=True)).to_be_visible(timeout=20_000)
            assert server.get("/browser-v1/status").json()["sample_count"] == 5
            print("Guided practice, automatic saves and passkey setup passed.", flush=True)
            page.get_by_role("button", name="Log Out", exact=True).click()
            expect(page).to_have_url(origin + "/login")
            login()
            if expect_neural:
                status = server.get("/browser-v1/status").json()
                assert status["neural"] == "shadow", status
                if expect_human:
                    assert status["neural_evidence"] == "human-public-pretrained"

            play = page.get_by_role("button", name="Start checking my rhythm")
            tickets = []
            def track_ticket(request):
                if request.method == "POST" and request.url.endswith("/browser-v1/window/options"):
                    tickets.append(request.url)

            page.on("request", track_ticket)
            page.mouse.move(2, 2)
            play.focus()
            page.keyboard.press("Enter")
            expect(page.get_by_text("Waiting for activity", exact=True)).to_be_visible()
            page.wait_for_timeout(1200)
            assert not tickets, tickets
            with page.expect_response(lambda reply: reply.url.endswith("/browser-v1/window"), timeout=26_000) as response:
                interact(page, "Workspace note", 0, typing_only=True, focus_only=True)
            partial = response.value.json()
            assert partial["observation"] == "insufficient" and not partial["step_up_required"], partial
            assert partial["quality"]["keyboard"] and not partial["quality"]["pointer"]
            if expect_neural:
                assert partial["neural_score"] is None
                page.get_by_text("See match scores", exact=True).click()
                if expect_human:
                    assert 0 <= partial["neural_matches"]["keyboard"] <= 1
                    assert partial["neural_matches"]["pointer"] is None and partial["neural_matches"]["fused"] is None
                    expect(page.get_by_text("AI typing match", exact=False)).to_be_visible()
                else:
                    assert partial["neural_preview"]["modality"] == "keyboard"
                    assert 0 <= partial["neural_preview"]["score"] <= 1
                    expect(page.get_by_text("Experimental typing-only AI match", exact=False)).to_be_visible()
            expect(page.get_by_text("Waiting for activity", exact=True)).to_be_visible()
            assert len(tickets) == 1, tickets
            if expect_human:
                with page.expect_response(lambda reply: reply.url.endswith("/browser-v1/window"), timeout=26_000) as response:
                    move_pointer(page.locator(".cadence-editor"))
                pointer = response.value.json()
                assert pointer["score"] is None and pointer["neural_matches"]["keyboard"] is None
                assert 0 <= pointer["neural_matches"]["pointer"] <= 1 and pointer["neural_matches"]["fused"] is None
                assert not pointer["step_up_required"]
            page.remove_listener("request", track_ticket)
            page.get_by_role("button", name="Log Out", exact=True).click()
            expect(page).to_have_url(origin + "/login")
            login()
            print("Idle monitoring stayed quiet and typing alone produced a shadow AI preview.", flush=True)

            assert server.get("/continuous-verification/state").status_code == 410
            page.get_by_role("textbox", name="Workspace note", exact=True).fill("Cadence smoke note")
            page.get_by_role("button", name="Save workspace note").click()
            expect(page.get_by_text("Workspace note saved.", exact=True)).to_be_visible()
            assert server.get("/browser-v1/workspace").json()["note"] == "Cadence smoke note"
            page.get_by_text("Record a takeover study", exact=True).click()
            page.get_by_label("Enrolled participant code").fill("p-smokeowner")
            page.get_by_label("Takeover participant code").fill("p-smokeguest")
            page.get_by_text("All assigned participants have agreed", exact=False).click()
            if sequence_dir:
                page.get_by_text("Everyone also consents", exact=False).click()
            page.get_by_role("button", name="Start study run").click()
            expect(page.get_by_text("Run started.", exact=False)).to_be_visible()

            def capture(index, label=None, *, different=False, start=None):
                with page.expect_response(lambda reply: reply.url.endswith("/browser-v1/window"), timeout=28_000) as response:
                    if start:
                        start()
                    expect(page.get_by_text("Collecting activity", exact=True).or_(
                        page.get_by_text("Passkey needed", exact=True))).to_be_visible(timeout=10_000)
                    if label:
                        interact(page, label, index, different=different)
                reply = response.value
                assert reply.ok, reply.text()
                return reply.json()

            play = page.get_by_role("button", name="Start checking my rhythm")
            empty = capture(0, start=play.click)
            assert empty["score"] is None and empty["risk"] == "insufficient"
            assert empty["neural_score"] is None
            qualified = [capture(index, "Workspace note") for index in range(2)]
            assert all(row["observation"] == "genuine_like" for row in qualified), qualified
            assert qualified[-1]["risk"] == "genuine_like"

            page.get_by_role("button", name="Pause checking").click()
            # Mark the handover while the loop is paused at a clean window boundary.
            page.get_by_role("button", name="Mark handover now").click()
            expect(page.get_by_text("Handover recorded at", exact=False)).to_be_visible()
            different = [capture(0, "Workspace note", different=True, start=play.click)]
            assert different[0]["observation"] == "suspicious" and not different[0]["step_up_required"], different
            for index in (1, 2):
                different.append(capture(index, "Workspace note", different=True))
            assert all(row["observation"] == "suspicious" for row in different), different
            assert not different[1]["step_up_required"] and different[2]["step_up_required"]
            if expect_neural:
                assert all(0 <= row["neural_score"] <= 1 and row["scorer"] == "statistical" for row in qualified + different)
                page.get_by_text("See match scores", exact=True).click()
                expect(page.get_by_text("Combined AI match" if expect_human else "AI match", exact=False)).to_be_visible()
                if expect_human:
                    assert all(0 <= row["neural_matches"][stream] <= 1 for row in qualified + different
                               for stream in ("keyboard", "pointer", "fused"))
            unlock = page.get_by_role("button", name="Verify passkey to resume")
            expect(unlock).to_be_visible()
            assert server.get("/browser-v1/workspace").status_code == 403
            assert server.post("/browser-v1/workspace", json={"note": "unverified change"}).status_code == 403
            assert server.post("/browser-v1/security-summary", json={"grant": "a" * 43}).json()["error"]["code"] == "session_step_up_required"
            still_locked = capture(0)
            assert still_locked["score"] is None and still_locked["step_up_required"]

            page.get_by_role("button", name="Finish study run").click()
            expect(page.get_by_text("Run finished.", exact=True)).to_be_visible()
            with page.expect_download() as download:
                page.get_by_role("button", name="Download study results").click()
            run = Run.model_validate_json(download.value.path().read_bytes())
            scores = measure([run], run.policy, observed=True)
            assert scores["detected_takeovers"] == 1 and scores["evidence"]["takeover"]["predictions"] == 3

            page.reload()
            expect(unlock).to_be_visible()
            page.get_by_text("Show recent checks", exact=True).click()
            expect(page.get_by_role("textbox", name="Workspace note", exact=True)).to_have_count(0)
            # Abandon the browser prompt and verify that a real server rejection also preserves the restriction.
            page.evaluate("""() => {
              const get = navigator.credentials.get.bind(navigator.credentials);
              navigator.credentials.get = () => {
                navigator.credentials.get = get;
                return Promise.reject(new DOMException('Cancelled', 'NotAllowedError'));
              };
            }""")
            unlock.click()
            expect(page.get_by_text("Prompt abandoned", exact=True)).to_be_visible()
            ticket = server.post("/browser-v1/step-up/session_restore/options").json()["ticket"]
            assert server.post("/browser-v1/step-up/session_restore/verify", json={"ticket": ticket, "credential": {}}).status_code == 403
            assert server.get("/browser-v1/workspace").status_code == 403
            unlock.click()
            expect(page.get_by_text("Passkey verified. Session access restored.", exact=True)).to_be_visible(timeout=15_000)
            expect(page.get_by_role("textbox", name="Workspace note", exact=True)).to_have_value("Cadence smoke note")
            restored = server.get("/browser-v1/status").json()
            assert restored["verified_at"] and restored["risk"] == "insufficient" and not restored["step_up_required"]
            assert server.post("/browser-v1/security-summary", json={"grant": "a" * 43}).status_code == 403
            page.get_by_role("button", name="Open security summary").click()
            expect(page.get_by_text("Security summary opened", exact=True)).to_be_visible()
            assert {event["outcome"] for event in server.get("/browser-v1/activity").json()["step_ups"]} == {
                "required", "requested", "abandoned", "failed", "verified"}
            if sequence_dir:
                from ml.browser_v1.neural_study import SequenceRun

                with page.expect_download() as sequence_download:
                    page.get_by_role("button", name="Download study sequences").click()
                blob = sequence_download.value.path().read_bytes()
                sequences = SequenceRun.model_validate_json(blob)
                assert sequences.source == "scripted-fixture"
                assert len(sequences.enrollment) == 5 and len(sequences.windows) == len(run.windows)
                assert sequences.handover_at == run.handover_at
                assert set(sequences.enrollment[0].keyboard[0].model_dump()) == {"start_ms", "end_ms"}
                sequence_dir.mkdir(parents=True, exist_ok=True)
                (sequence_dir / f"sequence-{sequences.run_id}.json").write_bytes(blob)
            page.get_by_role("button", name="Withdraw run").click()
            expect(page.get_by_role("button", name="Start study run")).to_be_visible()
            assert server.get("/browser-v1/takeover").json() is None
            assert not errors, errors
            print(json.dumps({"genuine_scores": [row["score"] for row in qualified],
                              "changed_behavior_scores": [row["score"] for row in different],
                              "live_neural_scores": [row["neural_score"] for row in qualified + different],
                              "scripted_detection_delay_seconds": scores["detection_delay_seconds"]["median"],
                              "checks": "enrollment, scoring, abstention, restriction, export, recovery, sensitive action"}))
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default="http://localhost:5193")
    parser.add_argument("--api", default="http://127.0.0.1:8019/api/v1")
    parser.add_argument("--headed", action="store_true")
    parser.add_argument("--sequence-dir", type=Path)
    expectation = parser.add_mutually_exclusive_group()
    expectation.add_argument("--expect-neural", action="store_true", help="expect the legacy scripted candidate")
    expectation.add_argument("--expect-human", action="store_true", help="expect the public human candidate")
    args = parser.parse_args()
    smoke(args.origin, args.api, args.headed, args.sequence_dir, args.expect_neural or args.expect_human, args.expect_human)
