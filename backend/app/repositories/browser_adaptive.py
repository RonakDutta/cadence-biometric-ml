"""Live risk, WebAuthn recovery and takeover runs under the login-session lock."""
from datetime import timedelta
from uuid import uuid4

from psycopg.types.json import Jsonb

from backend.app.errors import AppError
from backend.app.repositories.browser_pilot import PilotRepository
from backend.app.repositories.postgres_profile_repository import iso_timestamp
from ml.browser_v1.session_risk import WINDOW_SECONDS


def iso(value):
    return iso_timestamp(value) if value is not None else None


class AdaptiveRepository(PilotRepository):
    def _session(self, connection, user):
        return connection.execute(
            """SELECT pending_since, verified_at, last_window_at, last_capture_end, last_revision, state
                 FROM browser_live_sessions WHERE user_id = %s AND session_id = %s""",
            (user.id, user.session_id),
        ).fetchone() or (None, None, None, None, None, "insufficient")

    def _require_unrestricted(self, connection, user):
        if self._session(connection, user)[0] is not None:
            raise AppError("session_step_up_required", "Verify your passkey to resume this session.", 403)

    def _event(self, connection, user, result, recorded_at=None):
        connection.execute(
            """INSERT INTO browser_step_up_events (user_id, session_id, outcome, recorded_at)
               VALUES (%s, %s, %s, COALESCE(%s, clock_timestamp()))""",
            (user.id, user.session_id, result, recorded_at),
        )

    def live_status(self, user, bundle_id, policy):
        with self._active(user) as connection:
            pending, verified, last, _, last_revision, state = self._session(connection, user)
            profile = connection.execute(
                "SELECT revision, sample_count FROM browser_profiles WHERE user_id = %s AND bundle_id = %s",
                (user.id, bundle_id),
            ).fetchone()
            now, = connection.execute("SELECT clock_timestamp()").fetchone()
            fresh = last is not None and now - last < timedelta(seconds=policy.horizon_seconds)
            return {"revision": profile[0] if profile else None, "sample_count": profile[1] if profile else 0,
                    "risk": "suspicious" if pending else state if fresh and profile and last_revision == profile[0]
                    else "insufficient", "step_up_required": pending is not None, "verified_at": iso(verified)}

    def live_activity(self, user, bundle_id):
        with self._active(user) as connection:
            observations = connection.execute(
                """SELECT w.observation, w.score, w.quality, w.received_at, w.scorer, w.neural_score
                   FROM browser_risk_windows w JOIN browser_profiles p USING (user_id, bundle_id, revision)
                   WHERE w.user_id = %s AND w.session_id = %s AND w.bundle_id = %s
                   ORDER BY w.id DESC LIMIT 10""", (user.id, user.session_id, bundle_id),
            ).fetchall()
            events = connection.execute(
                """SELECT outcome, recorded_at FROM browser_step_up_events
                   WHERE user_id = %s AND session_id = %s ORDER BY id DESC LIMIT 10""",
                (user.id, user.session_id),
            ).fetchall()
        return {"observations": [{"observation": name, "score": score, "quality": quality, "recorded_at": iso(at),
                                  "scorer": scorer, "neural_score": neural}
                                 for name, score, quality, at, scorer, neural in observations],
                "step_ups": [{"outcome": result, "recorded_at": iso(at)} for result, at in events]}

    def issue_capture(self, user, bundle_id):
        with self._active(user) as connection:
            profile = connection.execute(
                "SELECT revision FROM browser_profiles WHERE user_id = %s AND bundle_id = %s",
                (user.id, bundle_id),
            ).fetchone()
            if profile is None:
                raise AppError("profile_required", "Enroll a behavioral profile first.", 409)
            return self._issue(connection, user, "capture-live", 90, str(profile[0]).encode())

    def consume_live_capture(self, user, token, bundle_id):
        with self._active(user) as connection:
            revision, expires = self._consume(connection, user, "capture-live", token)
            started = expires - timedelta(seconds=90)
            finished, = connection.execute("SELECT clock_timestamp()").fetchone()
            if not WINDOW_SECONDS - 1 <= (finished - started).total_seconds() <= WINDOW_SECONDS + 10:
                raise AppError("capture_timing", "Wait for a complete live capture window.", 409)
            profile = connection.execute(
                "SELECT revision, ciphertext FROM browser_profiles WHERE user_id = %s AND bundle_id = %s",
                (user.id, bundle_id),
            ).fetchone()
            if profile is None or str(profile[0]).encode() != revision:
                raise AppError("profile_changed", "The profile changed during capture.", 409)
        return *profile, started, finished

    def observe_live(self, user, bundle_id, revision, score, quality, active_seconds, started, finished, policy,
                     digests, seal_recording=None, scorer="statistical", neural_score=None):
        with self._active(user) as connection:
            current = connection.execute(
                "SELECT revision FROM browser_profiles WHERE user_id = %s AND bundle_id = %s FOR UPDATE",
                (user.id, bundle_id),
            ).fetchone()
            if current != (revision,):
                raise AppError("profile_changed", "The profile changed during scoring.", 409)
            pending, verified, last, last_end, last_revision, previous = self._session(connection, user)
            if (last_end and started < last_end) or (last and started < last) or (verified and started < verified):
                raise AppError("capture_stale", "This window overlaps a completed capture or passkey check.", 409)
            run = self._run(connection, user)
            if run and run[5] is None and (run[1] != bundle_id or run[2] != revision or run[7] != policy.model_dump()
                    or run[6].get("scorer", "statistical") != scorer):
                raise AppError("study_changed", "The study profile or policy changed. Withdraw this run and sign in again.", 409)
            if run and run[5] is None and started < run[3]:
                raise AppError("capture_stale", "This window started before the study run.", 409)
            self._claim_recordings(connection, user, digests)
            observation = policy.observation(score)
            at, window_id = connection.execute(
                """INSERT INTO browser_risk_windows (user_id, session_id, bundle_id, revision, observation, score,
                          received_at, captured_from, captured_until, quality, active_seconds, scorer, neural_score)
                   VALUES (%s, %s, %s, %s, %s, %s, clock_timestamp(), %s, %s, %s, %s, %s, %s)
                   RETURNING received_at, id""",
                (user.id, user.session_id, bundle_id, revision, observation, score, started, finished,
                 Jsonb(quality), active_seconds, scorer, neural_score),
            ).fetchone()
            if run and run[5] is None and run[6].get("sequence_consent"):
                connection.execute("INSERT INTO browser_study_sequences VALUES (%s, %s, %s)",
                                   (run[0], window_id, seal_recording(run[0], window_id)))
            if not pending:
                cutoff = at - timedelta(seconds=policy.horizon_seconds)
                if verified:
                    cutoff = max(cutoff, verified)
                rows = connection.execute(
                    """SELECT received_at, score FROM browser_risk_windows AS w
                       WHERE user_id = %s AND session_id = %s AND bundle_id = %s AND revision = %s AND scorer = %s
                         AND received_at > %s AND (score IS NOT NULL OR id = %s)
                         AND id > COALESCE((SELECT max(other.id) FROM browser_risk_windows AS other
                           WHERE other.user_id = w.user_id AND other.session_id = w.session_id
                             AND other.bundle_id = w.bundle_id AND other.revision = w.revision
                             AND other.received_at > %s AND other.scorer <> w.scorer), 0)
                       ORDER BY id DESC LIMIT %s""",
                    (user.id, user.session_id, bundle_id, revision, scorer, cutoff, window_id, cutoff, policy.history_size),
                ).fetchall()
                warm = last and last > cutoff and last_revision == revision and len(rows) > 1
                state = policy.decide([(stamp.timestamp(), value) for stamp, value in reversed(rows)], at.timestamp(),
                                      previous if warm else "insufficient")
                if state == "suspicious":
                    pending = at
                    self._event(connection, user, "required", at)
            else:
                state = "suspicious"
            connection.execute(
                """INSERT INTO browser_live_sessions (user_id, session_id, expires_at, pending_since, state,
                          last_window_at, last_capture_end, last_revision)
                   VALUES (%s, %s, to_timestamp(%s), %s, %s, %s, %s, %s)
                   ON CONFLICT (user_id, session_id) DO UPDATE SET pending_since = excluded.pending_since,
                       state = excluded.state, last_window_at = excluded.last_window_at,
                       last_capture_end = excluded.last_capture_end, last_revision = excluded.last_revision""",
                (user.id, user.session_id, user.expires_at, pending, state, at, finished, revision),
            )
        return {"mode": "adaptive", "observation": observation, "score": score, "quality": quality, "risk": state,
                "scorer": scorer, "neural_score": neural_score, "active_seconds": active_seconds,
                "step_up_required": pending is not None, "recorded_at": iso(at)}

    def issue_restore(self, user, challenge, key):
        with self._active(user) as connection:
            self._pending(connection, user)
            self._require_current_key(connection, user, key)
            self._event(connection, user, "requested")
            return self._issue(connection, user, "webauthn:session_restore", 90, challenge + key)

    def _pending(self, connection, user, expected=None):
        pending = self._session(connection, user)[0]
        if pending is None or (expected is not None and pending != expected):
            raise AppError("session_check_changed", "The session check changed. Refresh security status.", 409)
        return pending

    def consume_restore(self, user, token, abandon=False):
        with self._active(user) as connection:
            pending = self._pending(connection, user)
            proof, _ = self._consume(connection, user, "webauthn:session_restore", token)
            if abandon:
                self._event(connection, user, "abandoned")
        return proof, pending

    def finish_restore(self, user, pending, verified_key=None):
        with self._active(user) as connection:
            self._pending(connection, user, pending)
            if verified_key is None:
                self._event(connection, user, "failed")
                return
            self._update_sign_count(connection, user, *verified_key)
            connection.execute(
                """UPDATE browser_live_sessions SET pending_since = NULL, verified_at = clock_timestamp(),
                     last_window_at = NULL, state = 'insufficient' WHERE user_id = %s AND session_id = %s""",
                (user.id, user.session_id),
            )
            connection.execute(
                "DELETE FROM browser_tokens WHERE user_id = %s AND session_id = %s",
                (user.id, user.session_id),
            )
            self._event(connection, user, "verified")

    def workspace(self, user, note=None):
        with self._active(user) as connection:
            self._require_unrestricted(connection, user)
            if note is not None:
                connection.execute(
                    """INSERT INTO browser_workspace_notes (user_id, note) VALUES (%s, %s)
                       ON CONFLICT (user_id) DO UPDATE SET note = excluded.note""", (user.id, note),
                )
            saved = connection.execute("SELECT note FROM browser_workspace_notes WHERE user_id = %s",
                                       (user.id,)).fetchone()
        return {"note": saved[0] if saved else ""}

    def _delete_related_profiles(self, connection, user):
        connection.execute("DELETE FROM browser_takeover_runs WHERE user_id = %s", (user.id,))
        connection.execute("DELETE FROM browser_step_up_events WHERE user_id = %s", (user.id,))
        connection.execute("DELETE FROM browser_study_enrollment WHERE user_id = %s", (user.id,))
        connection.execute("DELETE FROM browser_neural_profiles WHERE user_id = %s", (user.id,))

    def neural_profile(self, user, revision, model_id):
        if not revision or not model_id:
            return None
        with self.pool.connection() as connection:
            row = connection.execute("SELECT centroid FROM browser_neural_profiles WHERE user_id = %s AND revision = %s AND model_id = %s",
                                     (user.id, revision, model_id)).fetchone()
        return row[0] if row else None

    def _run(self, connection, user):
        return connection.execute(
            """SELECT id, bundle_id, revision, started_at, handover_at, ended_at, assignment, policy
               FROM browser_takeover_runs WHERE user_id = %s AND session_id = %s""", (user.id, user.session_id),
        ).fetchone()

    def study(self, user, bundle_id, policy, operation=None, assignment=None, decrypt=None):
        with self._active(user) as connection:
            run = self._run(connection, user)
            if operation == "withdraw":
                connection.execute("DELETE FROM browser_takeover_runs WHERE user_id = %s AND session_id = %s",
                                   (user.id, user.session_id))
                return None
            if operation == "start":
                self._require_unrestricted(connection, user)
                if run or self._session(connection, user)[3]:
                    raise AppError("fresh_study_session", "Sign in again before starting a new study run.", 409)
                profile = connection.execute(
                    "SELECT revision FROM browser_profiles WHERE user_id = %s AND bundle_id = %s",
                    (user.id, bundle_id),
                ).fetchone()
                if profile is None:
                    raise AppError("profile_required", "Enroll a behavioral profile first.", 409)
                if assignment.get("sequence_consent") and not connection.execute(
                    "SELECT 1 FROM browser_study_enrollment WHERE user_id = %s AND revision = %s", (user.id, profile[0]),
                ).fetchone():
                    raise AppError("sequence_enrollment_required", "Enroll again with study sequence consent enabled.", 409)
                connection.execute(
                    """INSERT INTO browser_takeover_runs (id, user_id, session_id, bundle_id, revision, assignment, policy)
                       VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                    (uuid4(), user.id, user.session_id, bundle_id, profile[0], Jsonb(assignment), Jsonb(policy.model_dump())),
                )
                connection.execute("DELETE FROM browser_tokens WHERE user_id = %s AND session_id = %s AND purpose = 'capture-live'",
                                   (user.id, user.session_id))
            if operation in {"handover", "finish"}:
                if (run is None or run[5] is not None or (operation == "handover"
                        and (run[4] is not None or not run[6]["takeover_actor"]))):
                    raise AppError("study_state", "That study marker is unavailable for this run.", 409)
                column = "handover_at" if operation == "handover" else "ended_at"
                connection.execute(f"UPDATE browser_takeover_runs SET {column} = clock_timestamp() WHERE id = %s", (run[0],))
            run = self._run(connection, user)
            if run is None:
                return None
            run_id, model, revision, start, handover, end, saved, frozen = run
            result = {"run_id": str(run_id), "started_at": iso(start), "handover_at": iso(handover),
                      "ended_at": iso(end), "control": saved["takeover_actor"] is None}
            if operation not in {"export", "sequences"}:
                genuine_windows, = connection.execute(
                    """SELECT count(*) FROM browser_risk_windows
                       WHERE user_id = %s AND session_id = %s AND bundle_id = %s AND revision = %s
                         AND captured_from >= %s AND active_seconds > 0
                         AND captured_until <= COALESCE(%s, %s, clock_timestamp())""",
                    (user.id, user.session_id, model, revision, start, handover, end),
                ).fetchone()
                return {**result, "sequence_consent": saved.get("sequence_consent", False), "split": saved["split"],
                        "genuine_windows": genuine_windows}
            if end is None:
                raise AppError("study_state", "Finish the run before exporting it.", 409)
            if operation == "sequences":
                self._require_unrestricted(connection, user)
                if not saved.get("sequence_consent"):
                    raise AppError("sequence_consent_required", "This run did not collect sequences.", 409)
                if connection.execute(
                    """SELECT 1 FROM browser_step_up_events WHERE user_id = %s AND session_id = %s
                       AND outcome = 'verified' AND recorded_at BETWEEN %s AND %s LIMIT 1""",
                    (user.id, user.session_id, start, end),
                ).fetchone():
                    raise AppError("study_recovery_overlap", "Finish a study run before restoring access to keep its labels valid.", 409)
                enrollment = connection.execute("SELECT recordings FROM browser_study_enrollment WHERE user_id = %s AND revision = %s",
                                                (user.id, revision)).fetchone()
                if enrollment is None:
                    raise AppError("sequence_enrollment_required", "The consented enrollment sequences expired.", 409)
                sequence_rows = connection.execute(
                    """SELECT w.id, w.received_at, w.captured_from, w.captured_until, w.active_seconds, seq.recording
                       FROM browser_study_sequences seq JOIN browser_risk_windows w ON w.id = seq.window_id
                       WHERE seq.run_id = %s ORDER BY w.id""", (run_id,),
                ).fetchall()
                return {"schema": "cadence-sequences-v1", **result, "owner": saved["owner"],
                        "account_ref": saved["account_ref"], "takeover_actor": saved["takeover_actor"],
                        "split": saved["split"], "source": saved["source"],
                        "enrollment": decrypt(enrollment[0], f"enrollment:{user.id}:{revision}"),
                        "windows": [{"recorded_at": iso(at), "from": iso(first), "until": iso(last), "active_seconds": active,
                                     "recording": decrypt(sealed, f"window:{run_id}:{key}")}
                                    for key, at, first, last, active, sealed in sequence_rows]}
            rows = connection.execute(
                """SELECT score, received_at, captured_from, captured_until, active_seconds
                   FROM browser_risk_windows WHERE user_id = %s AND session_id = %s AND bundle_id = %s
                     AND revision = %s AND captured_from >= %s AND received_at <= %s ORDER BY id""",
                (user.id, user.session_id, model, revision, start, end),
            ).fetchall()
            events = connection.execute(
                """SELECT outcome, recorded_at FROM browser_step_up_events WHERE user_id = %s AND session_id = %s
                   AND recorded_at >= %s AND recorded_at <= %s ORDER BY id""", (user.id, user.session_id, start, end),
            ).fetchall()
            public_assignment = {key: saved[key] for key in ("owner", "account_ref", "takeover_actor", "split")}
            if saved["split"] == "fit":
                raise AppError("sequence_export_required", "Download the sequence study export for this run.", 409)
            return {"schema": "cadence-takeover-v1", **result, **public_assignment, "model": model, "policy": frozen,
                    "windows": [{"score": score, "recorded_at": iso(at), "from": iso(first), "until": iso(last),
                                 "active_seconds": active} for score, at, first, last, active in rows],
                    "step_ups": [{"outcome": outcome, "recorded_at": iso(at)} for outcome, at in events]}
