from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import os
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from backend.app.auth.security import create_access_token
from backend.app.config import Settings
from backend.app.main import create_app

SECRET = "auth-regression-signing-key-for-local-tests"


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_logout_is_session_scoped_and_rejects_old_bearer():
    app = create_app(Settings(environment="test", jwt_secret_key=SECRET))
    with TestClient(app) as client:
        account = {"username": "logout-test", "password": "local-test-password-123"}
        assert client.post("/api/v1/auth/register", json=account).status_code == 201
        one, two = [client.post("/api/v1/auth/login", json=account).json()["access_token"] for _ in range(2)]
        path = "/api/v1/continuous-verification/state"
        assert client.get(path, headers=auth(one)).status_code == 200
        assert client.post("/api/v1/auth/logout", headers=auth(one)).status_code == 204
        assert client.get(path, headers=auth(one)).status_code == 401
        assert client.get(path, headers=auth(two)).status_code == 200


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires isolated PostgreSQL")
def test_persisted_logout_and_passkey_rotation_boundaries():
    import psycopg
    from backend.app.auth.dependencies import CurrentUser, _session_id_from_token
    from backend.app.errors import AppError
    from backend.app.repositories.browser_pilot import PilotRepository

    user_id, another_id = str(uuid4()), str(uuid4())
    url = os.environ["TEST_DATABASE_URL"]
    settings = Settings(environment="test", database_url=url, jwt_secret_key=SECRET)
    token = create_access_token(settings, user_id)
    active = CurrentUser(user_id, user_id, _session_id_from_token(token))
    other_session = CurrentUser(user_id, user_id, "1" * 64)
    another = CurrentUser(another_id, another_id, active.session_id)
    with psycopg.connect(url, autocommit=True) as connection:
        for name in ("002_create_users.sql", "004_browser_risk_pilot.sql"):
            connection.execute((Path(__file__).parents[1] / "db/migrations" / name).read_text(encoding="utf-8"))
        for identifier in (user_id, another_id):
            now = datetime.now(timezone.utc)
            connection.execute("INSERT INTO users VALUES (%s, %s, 'fixture', %s, %s)",
                               (identifier, identifier, now, now))

    def key(name):
        return SimpleNamespace(credential_id=user_id.encode() + name,
                               credential_public_key=b"fixture", sign_count=0)

    store = PilotRepository(url)
    try:
        ticket = store.issue(active, "capture", 30)
        with pytest.raises(AppError):
            store.consume(another, "capture", ticket)
        with pytest.raises(AppError):
            store.consume(other_session, "capture", ticket)

        old = key(b"old-key")
        store.add_passkey(active, old)
        proof = store.authorize_passkey_action(active, old.credential_id, 0, 1, "passkey_rotate")
        assert store.consume(active, "grant:passkey_rotate", proof) == old.credential_id
        grant = store.authorize_passkey_action(active, old.credential_id, 1, 2, "profile_write")

        def replace(value):
            try:
                store.rotate_passkey(active, old.credential_id, key(value))
                return True
            except AppError as error:
                assert error.code == "passkey_changed"
                return False

        with ThreadPoolExecutor(2) as pool:
            assert list(pool.map(replace, (b"new-one", b"new-two"))).count(True) == 1
        with pytest.raises(AppError):
            store.consume(active, "grant:profile_write", grant)
        with pytest.raises(AppError):
            store.authorize_passkey_action(active, old.credential_id, 2, 3, "security_summary")

        late_ticket = store.issue(active, "capture", 30)
        with TestClient(create_app(settings)) as client:
            response = client.post("/api/v1/auth/logout", headers=auth(token))
            assert response.status_code == 204
        with TestClient(create_app(settings)) as restarted:
            assert restarted.get("/api/v1/continuous-verification/state", headers=auth(token)).status_code == 401
        with pytest.raises(AppError):
            store.consume(active, "capture", late_ticket)
    finally:
        store.pool.close()
        with psycopg.connect(url, autocommit=True) as connection:
            connection.execute("DELETE FROM users WHERE id IN (%s, %s)", (user_id, another_id))
