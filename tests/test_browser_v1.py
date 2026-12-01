from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import os

import numpy as np
import pytest
import torch
from pydantic import ValidationError

from ml.browser_v1.bundle import Architecture, BrowserBundle, Calibration, encode, export_bundle, reference, similarity
from ml.browser_v1.events import Recording, batch_features
from ml.browser_v1.study import assign, partition


def recording(key_count=12, pointer_count=0):
    return Recording.model_validate({
        "schema_version": "browser-timing-v1",
        "keyboard": [{"start_ms": i * 73., "end_ms": i * 73. + 43.} for i in range(key_count)],
        "pointer": [{"at_ms": i * 29., "x": i / 60, "y": .5, "kind": "move"} for i in range(pointer_count)],
    })


def test_padding_variable_length_and_missing_modalities():
    torch.manual_seed(100)
    model = Architecture(width=8).create().eval()
    key, point, kl, ml = batch_features([recording(12, 0), recording(30, 25)])
    baseline = model(key, point, kl, ml)
    padded = torch.cat((key, torch.full((2, 7, 3), float("nan"))), dim=1)
    key[0, 12:] = float("nan")
    point[0, :] = float("nan")
    output = model(torch.cat((key, padded[:, -7:]), dim=1), point, kl, ml)
    torch.testing.assert_close(baseline, output)
    single, = encode(model, [recording(12, 0)])
    torch.testing.assert_close(single.float(), baseline[0], atol=1e-6, rtol=1e-5)
    assert encode(model, [recording(2, 2)]) == [None]
    assert encode(model, [recording(0, 25)])[0] is not None


def test_wire_privacy_and_monotonicity():
    row = recording().model_dump()
    row["keyboard"][0]["key"] = "x"
    with pytest.raises(ValidationError):
        Recording.model_validate(row)
    row = recording().model_dump()
    row["keyboard"][1]["start_ms"] = 0
    with pytest.raises(ValidationError):
        Recording.model_validate(row)


def test_exact_preprocessing_repeat_and_bundle_parity(tmp_path):
    arch = Architecture(width=8)
    model = arch.create().eval()
    input_records = [recording(8, 0), recording(12, 14), recording(22, 25)]
    for left, right in zip(batch_features(input_records), batch_features(input_records)):
        torch.testing.assert_close(left, right, rtol=0, atol=0)
    expected = encode(model, input_records[:2])
    centroid = reference(expected)
    expected_score = similarity(encode(model, input_records[2:])[0], centroid)
    root = tmp_path / "pilot"
    bundle = export_bundle(root, model, arch, Calibration(k=2, target_far=.05, threshold=.5, impostor_count=20),
                           "a" * 64, "synthetic-smoke", {}, {})
    torch.testing.assert_close(bundle.enroll(input_records[:2]), centroid, rtol=0, atol=0)
    assert bundle.score(input_records[2], centroid) == expected_score
    assert bundle.score(recording(0, 0), centroid) is None
    with pytest.raises(ValueError, match="insufficient enrollment"):
        bundle.enroll(input_records[:1])
    with pytest.raises(ValueError, match="incompatible"):
        bundle.score(input_records[2], centroid[:3])
    with pytest.raises(FileExistsError):
        export_bundle(root, model, arch, bundle.manifest.calibration, "a" * 64, "synthetic-smoke", {}, {})
    manifest_path = root / "manifest.json"
    payload = json.loads(manifest_path.read_bytes())
    payload["pointer_columns"][0] = "incompatible"
    manifest_path.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(ValueError, match="feature columns"):
        BrowserBundle(root)


def test_calibration_enforces_ties_and_reports_missing_attempts():
    pytest.importorskip("sklearn")
    from ml.browser_v1.protocol import metrics, operating_threshold

    threshold = operating_threshold([.8, .8, .2, .1], .25)
    assert threshold > .8
    result = metrics([("a", True, .9), ("a", True, np.nan), ("a", False, .8)], threshold)
    assert result["far"] == 0
    assert result["genuine_step_up"] == .5
    assert result["genuine_attempts"] == 2


def test_planned_split_rejects_cross_partition_actor():
    people = [f"p-{i:08x}" for i in range(12)]
    plan = assign(people, 42)
    rows = [SimpleNamespace(typist=person, account=person) for person in people]
    rows.append(SimpleNamespace(typist=people[0], account=next(p for p in people if plan[p] != plan[people[0]])))
    with pytest.raises(ValueError, match="partition boundary"):
        partition(rows, plan)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires isolated test PostgreSQL")
def test_postgres_pilot_revision_replay_and_transactions():
    pytest.importorskip("webauthn")
    import psycopg
    from backend.app.errors import AppError
    from backend.app.repositories.browser_pilot import PilotRepository
    from backend.app.routes.browser_pilot import recommendation

    url = os.environ["TEST_DATABASE_URL"]
    user = SimpleNamespace(id=str(uuid4()), session_id="login-a")
    different = SimpleNamespace(id=user.id, session_id="login-b")
    with psycopg.connect(url, autocommit=True) as connection:
        for number in ("002_create_users.sql", "004_browser_risk_pilot.sql"):
            connection.execute((Path(__file__).parents[1] / "db/migrations" / number).read_text(encoding="utf-8"))
        connection.execute("INSERT INTO users VALUES (%s, %s, 'fixture', now(), now())", (user.id, user.id))
    repository = PilotRepository(url)
    key = "a" * 64

    def safe_write(revision):
        try:
            return repository.save_profile(user, key, b"test", 5, revision)
        except AppError as error:
            return error.code

    try:
        ticket = repository.issue(user, "capture", 90)
        with pytest.raises(AppError, match="fresh"):
            repository.consume(different, "capture", ticket)
        repository.consume(user, "capture", ticket)
        with pytest.raises(AppError, match="fresh"):
            repository.consume(user, "capture", ticket)
        replay_digest = sha256(b"fixture-window").digest()
        repository.claim_recordings(user, [replay_digest])
        with pytest.raises(AppError, match="already submitted"):
            repository.claim_recordings(user, [replay_digest])
        with ThreadPoolExecutor(2) as executor:
            inserted = list(executor.map(safe_write, [None, None]))
        revision, = [item for item in inserted if isinstance(item, int)]
        assert inserted.count("profile_changed") == 1
        assert repository.profile(user, "b" * 64) is None
        capture = repository.issue(user, "capture", 90)
        with pytest.raises(AppError, match="fresh"):
            repository.consume_capture(different, capture, key)
        assert repository.consume_capture(user, capture, key) == (revision, b"test")
        with pytest.raises(AppError, match="fresh"):
            repository.consume_capture(user, capture, key)
        assert recommendation(repository.observe(user, key, revision, "suspicious", .1)) == "collect_more"
        assert recommendation(repository.observe(user, key, revision, "suspicious", .1)) == "step_up_suggested"
        assert recommendation(repository.observe(user, key, revision, "insufficient", None)) == "step_up_suggested"
        new_revision = safe_write(revision)
        with pytest.raises(AppError, match="profile changed"):
            repository.observe(user, key, revision, "genuine_like", .99)
        repository.delete_profiles(user)
        assert repository.profile(user, key) is None
        assert safe_write(None) > new_revision
    finally:
        repository.pool.close()
        with psycopg.connect(url, autocommit=True) as connection:
            connection.execute("DELETE FROM users WHERE id = %s", (user.id,))


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires isolated test PostgreSQL")
def test_api_offline_parity_and_independent_degraded_step_up(tmp_path, monkeypatch):
    pytest.importorskip("webauthn")
    import psycopg
    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from backend.app.auth.dependencies import CurrentUser, _session_id_from_token
    from backend.app.auth.security import create_access_token
    from backend.app.config import Settings
    from backend.app.errors import AppError
    from backend.app.main import create_app

    url = os.environ["TEST_DATABASE_URL"]
    user_id = str(uuid4())
    with psycopg.connect(url, autocommit=True) as connection:
        for number in ("002_create_users.sql", "004_browser_risk_pilot.sql"):
            connection.execute((Path(__file__).parents[1] / "db/migrations" / number).read_text(encoding="utf-8"))
        connection.execute("INSERT INTO users VALUES (%s, %s, 'fixture', now(), now())", (user_id, user_id))
    arch = Architecture(width=8)
    seed_records = [recording(10, 16), recording(13, 14)]
    probe = recording(18, 25)
    path = tmp_path / "api-bundle"
    bundle = export_bundle(path, arch.create(), arch, Calibration(k=2, target_far=.05, threshold=.5,
                                                                  impostor_count=20),
                           "a" * 64, "synthetic-smoke", {}, {})
    expected = bundle.score(probe, bundle.enroll(seed_records))
    settings = Settings(environment="test", database_url=url, jwt_secret_key="test-signing-key-for-browser-tests-123",
                        browser_profile_key=Fernet.generate_key().decode(),
                        browser_origin="http://localhost:5173", browser_bundle_path=str(path))
    token = create_access_token(settings, user_id)
    actor = CurrentUser(user_id, user_id, _session_id_from_token(token))
    app = create_app(settings)
    pilot = app.state.browser_pilot
    try:
        with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
            def call(endpoint, payload=None):
                return client.post("/api/v1/browser-v1/" + endpoint, json=payload)

            fixture_key = actor.id.encode()
            pilot.store.add_passkey(actor, SimpleNamespace(
                credential_id=fixture_key, credential_public_key=b"local test fixture", sign_count=0))
            pilot.store.save_profile(actor, bundle.id, pilot.seal(actor, bundle, bundle.enroll(seed_records)), 2, None)
            assert client.get("/api/v1/browser-v1/status").json()["revision"] is None
            weak_grant = pilot.store.issue(actor, "grant:profile_write", 60, fixture_key)
            weak_samples = [recording(10, 0).model_dump(), recording(0, 19).model_dump()]
            assert call("profile", {"grant": weak_grant, "recordings": weak_samples, "consent": True}).status_code == 422
            write_grant = pilot.store.issue(actor, "grant:profile_write", 60, fixture_key)
            payload = {"grant": write_grant, "recordings": [r.model_dump() for r in seed_records]}
            assert call("profile", payload).status_code == 422
            assert call("profile", {**payload, "consent": True}).status_code == 200
            ticket = call("window/options").json()["ticket"]
            payload = {"ticket": ticket, "recording": probe.model_dump(), "consent": True}
            for _ in range(settings.browser_inference_slots):
                assert pilot.slots.acquire(blocking=False)
            try:
                assert call("window", payload).status_code == 503
            finally:
                for _ in range(settings.browser_inference_slots):
                    pilot.slots.release()
            assert call("window", payload).status_code == 403
            ticket = call("window/options").json()["ticket"]
            response = call("window", {**payload, "ticket": ticket})
            assert response.status_code == 200
            assert "score" not in response.json()
            with psycopg.connect(url) as connection:
                score, = connection.execute(
                    "SELECT score FROM browser_risk_windows WHERE user_id = %s", (user_id,)
                ).fetchone()
            assert score == pytest.approx(expected, abs=1e-12)
            activity = client.get("/api/v1/browser-v1/activity").json()["observations"]
            assert len(activity) == 1 and set(activity[0]) == {"observation", "recorded_at"}
            assert activity[0]["recorded_at"]
            alternate_token = create_access_token(settings, user_id)
            assert client.get("/api/v1/browser-v1/activity",
                              headers={"Authorization": f"Bearer {alternate_token}"}).json() == {"observations": []}
            assert client.get("/api/v1/browser-v1/activity", headers={"Authorization": "Bearer invalid"}).status_code == 401
            assert call("window", {**payload, "ticket": ticket}).status_code == 403
            fresh = call("window/options").json()["ticket"]
            assert call("window", {**payload, "ticket": fresh}).status_code == 409
            latest = pilot.get_bundle()
            revision, _ = pilot.store.profile(actor, latest.id)
            pilot.store.observe(actor, latest.id, revision, "genuine_like", .99)
            pilot.store.observe(actor, latest.id, revision, "genuine_like", .99)
            for single_stream in (recording(26, 0), recording(0, 20), recording(3, 3)):
                ticket = call("window/options").json()["ticket"]
                response = call("window", {"ticket": ticket, "recording": single_stream.model_dump(), "consent": True})
                assert response.json() == {"mode": "shadow", "observation": "insufficient", "recommendation": "collect_more"}

            def unavailable():
                raise AppError("risk_model_unavailable", "unavailable", 503)

            monkeypatch.setattr(pilot, "get_bundle", unavailable)
            assert not client.get("/api/v1/browser-v1/status").json()["model_ready"]
            assert call("security-summary", {"grant": write_grant}).status_code == 403
            grant = pilot.store.issue(actor, "grant:security_summary", 60, fixture_key)
            assert call("security-summary", {"grant": grant}).json()["step_up"] == "passkey_verified"
            assert call("security-summary", {"grant": grant}).status_code == 403
            too_large = client.post("/api/v1/browser-v1/window", content=b"z" * 1_048_577)
            assert too_large.status_code == 413

            def database_down(*args, **kwargs):
                raise psycopg.OperationalError("internal connection details")
            monkeypatch.setattr(pilot.store, "profile", database_down)
            monkeypatch.setattr(pilot, "get_bundle", lambda: bundle)
            response = client.get("/api/v1/browser-v1/status")
            assert response.status_code == 503
            assert "internal connection details" not in response.text
    finally:
        with psycopg.connect(url, autocommit=True) as connection:
            connection.execute("DELETE FROM users WHERE id = %s", (user_id,))
