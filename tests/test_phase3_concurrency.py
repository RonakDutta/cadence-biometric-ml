from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
from threading import BoundedSemaphore, Event
from time import time
from types import SimpleNamespace
from uuid import uuid4

import pytest

from backend.app.errors import AppError


def test_native_timeout_holds_capacity_until_work_really_finishes():
    pytest.importorskip("webauthn")
    from backend.app.routes.browser_pilot import Pilot

    pilot = Pilot.__new__(Pilot)
    pilot.settings = SimpleNamespace(browser_inference_timeout_ms=50)
    pilot.slots = BoundedSemaphore(1)
    entered, allow_finish = Event(), Event()
    released = Event()

    class ObservableSlots:
        def acquire(self, blocking):
            return pilot.limit.acquire(blocking=blocking)

        def release(self):
            pilot.limit.release()
            released.set()

    pilot.limit = pilot.slots
    pilot.slots = ObservableSlots()

    def native():
        entered.set()
        allow_finish.wait(3)
        return .42

    with ThreadPoolExecutor(1) as executor:
        pilot.executor = executor
        try:
            with pytest.raises(AppError) as deadline:
                pilot.infer(native)
            assert deadline.value.code == "risk_inference_timeout"
            assert entered.is_set() and not released.is_set()
            with pytest.raises(AppError) as busy:
                pilot.infer(lambda: "never ran")
            assert busy.value.code == "risk_inference_busy"
        finally:
            allow_finish.set()
        assert released.wait(2)
        assert pilot.infer(lambda: .75) == .75


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires disposable PostgreSQL")
def test_sessions_rotation_and_atomic_window_races():
    import psycopg
    from backend.app.auth.dependencies import CurrentUser
    from backend.app.repositories.browser_pilot import PilotRepository
    from backend.app.repositories.postgres_user_repository import PostgresUserRepository

    url = os.environ["TEST_DATABASE_URL"]
    account = str(uuid4())
    exp = int(time()) + 300
    first = CurrentUser(account, account, uuid4().hex * 2, exp)
    second = CurrentUser(account, account, uuid4().hex * 2, exp)
    bundle = "3" * 64
    migration = Path(__file__).parents[1] / "db/migrations"
    with psycopg.connect(url, autocommit=True) as connection:
        for file in ("002_create_users.sql", "004_browser_risk_pilot.sql"):
            connection.execute((migration / file).read_text(encoding="utf-8"))
        connection.execute("INSERT INTO users VALUES (%s, %s, 'phase3', now(), now())", (account, account))
    repo, users = PilotRepository(url), PostgresUserRepository(url)
    def credential(tag):
        return SimpleNamespace(credential_id=(account + tag).encode(), credential_public_key=b"fixture", sign_count=0)
    def rejected(expected, operation, *args, **kwargs):
        with pytest.raises(AppError) as failure:
            operation(*args, **kwargs)
        if isinstance(expected, int):
            assert failure.value.status_code == expected
        else:
            assert failure.value.code == expected
    try:
        old, new = credential("old"), credential("new")
        repo.add_passkey(first, old)
        revision = repo.save_profile(first, bundle, b"first", 5, None, expected_key=old.credential_id)
        pending = repo.authorize_passkey_action(first, old.credential_id, 0, 0, "profile_write")
        outstanding = repo.authorize_passkey_action(second, old.credential_id, 0, 0, "profile_delete")
        old_assertion = repo.issue(second, "webauthn:security_summary", 90,
                                   b"0" * 32 + old.credential_id, expected_key=old.credential_id)
        active_proof = repo.consume(first, "grant:profile_write", pending)
        repo.rotate_passkey(second, old.credential_id, new)
        rejected("fresh_proof_required", repo.consume, second, "grant:profile_delete", outstanding)
        rejected("fresh_proof_required", repo.consume, second, "webauthn:security_summary", old_assertion)
        rejected("passkey_changed", repo.save_profile, first, bundle, b"stale", 5, revision,
                 expected_key=active_proof)
        assert repo.profile(first, bundle) == (revision, b"first")
        assert repo.passkey(second)[0] == new.credential_id

        def pause_and_commit(credential, prior_revision, digest, changes, resume):
            changes.set()
            assert resume.wait(3)
            return repo.observe(credential, bundle, prior_revision, "suspicious", .25, [digest])

        with ThreadPoolExecutor(2) as pool:
            paused, resume = Event(), Event()
            pending = pool.submit(pause_and_commit, first, revision, b"logged-out", paused, resume)
            try:
                assert paused.wait(3)
                users.revoke_session(first.id, first.session_id, first.expires_at)
            finally:
                resume.set()
            rejected(401, pending.result)
            assert repo.issue(second, "capture", 90)

            paused, resume = Event(), Event()
            stale = pool.submit(pause_and_commit, second, revision, b"outdated", paused, resume)
            try:
                assert paused.wait(3)
                updated = repo.save_profile(second, bundle, b"replacement", 5, revision,
                                            expected_key=new.credential_id)
            finally:
                resume.set()
            rejected("profile_changed", stale.result)

        # Failure after digest insertion rolls back both. A fresh request may
        # retry, with exactly one scored window. Replay on a second login is rejected.
        with pytest.raises(psycopg.errors.CheckViolation):
            repo.observe(second, bundle, updated, "genuine_like", 2., [b"outdated"])
        repo.observe(second, bundle, updated, "genuine_like", .8, [b"outdated"])
        third = CurrentUser(account, account, uuid4().hex * 2, exp)
        rejected("duplicate_recording", repo.observe, third, bundle, updated, "genuine_like", .8, [b"outdated"])
        with psycopg.connect(url) as connection:
            rows = connection.execute("SELECT count(*) FROM browser_risk_windows WHERE user_id=%s",
                                      (account,)).fetchone()
            digests = connection.execute("SELECT digest FROM browser_recording_digests WHERE user_id=%s",
                                         (account,)).fetchall()
        assert rows == (1,) and digests == [(b"outdated",)]
    finally:
        users.close()
        repo.pool.close()
        with psycopg.connect(url, autocommit=True) as connection:
            connection.execute("DELETE FROM users WHERE id=%s", (account,))
