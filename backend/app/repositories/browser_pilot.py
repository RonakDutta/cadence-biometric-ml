"""Transactional PostgreSQL state for the browser-risk pilot."""
from contextlib import contextmanager
from hashlib import sha256
from secrets import token_urlsafe

from psycopg.errors import UniqueViolation
from psycopg_pool import ConnectionPool

from backend.app.errors import AppError
from backend.app.repositories.session_guard import assert_active


class PilotRepository:
    def __init__(self, database_url):
        self.pool = ConnectionPool(database_url, min_size=0, max_size=4, timeout=3, open=True,
                                   kwargs={"options": "-c statement_timeout=3000 -c lock_timeout=2000"})

    @contextmanager
    def _active(self, user):
        with self.pool.connection() as connection:
            assert_active(connection, user)
            yield connection

    @staticmethod
    def _require_current_key(connection, user, expected):
        if expected is None:
            return
        key = connection.execute(
            "SELECT credential_id FROM browser_passkeys WHERE user_id = %s FOR SHARE",
            (user.id,),
        ).fetchone()
        if key != (expected,):
            raise AppError("passkey_changed", "Verify the current passkey again.", 409)

    def _require_unrestricted(self, connection, user):
        pass

    def rate(self, user, scope, count, seconds):
        with self.pool.connection() as connection:
            row = connection.execute(
                """
                INSERT INTO browser_limits (user_id, scope, until_at, uses)
                VALUES (%s, %s, now() + make_interval(secs => %s), 1)
                ON CONFLICT (user_id, scope) DO UPDATE SET
                  uses = CASE WHEN browser_limits.until_at <= now() THEN 1 ELSE browser_limits.uses + 1 END,
                  until_at = CASE WHEN browser_limits.until_at <= now() THEN excluded.until_at
                                  ELSE browser_limits.until_at END
                WHERE browser_limits.until_at <= now() OR browser_limits.uses < %s
                RETURNING uses
                """, (user.id, scope, seconds, count)
            ).fetchone()
        if row is None:
            raise AppError("rate_limited", "Try again after the request limit resets.", 429)

    def _issue(self, connection, user, purpose, seconds, challenge=None):
        token = token_urlsafe(32)
        connection.execute(
            """
            INSERT INTO browser_tokens (digest, user_id, session_id, purpose, expires_at, challenge)
            VALUES (%s, %s, %s, %s, clock_timestamp() + make_interval(secs => %s), %s)
            ON CONFLICT (user_id, session_id, purpose) DO UPDATE SET
              digest = excluded.digest, challenge = excluded.challenge, expires_at = excluded.expires_at
            """, (sha256(token.encode()).digest(), user.id, user.session_id, purpose, seconds, challenge)
        )
        return token

    def issue(self, user, purpose, seconds, challenge=None, expected_key=None):
        with self._active(user) as connection:
            self._require_current_key(connection, user, expected_key)
            return self._issue(connection, user, purpose, seconds, challenge)

    @staticmethod
    def _consume(connection, user, purpose, token):
        row = connection.execute(
            """
            DELETE FROM browser_tokens
            WHERE digest = %s AND user_id = %s AND session_id = %s AND purpose = %s
              AND expires_at > clock_timestamp()
            RETURNING challenge, expires_at
            """, (sha256(token.encode()).digest(), user.id, user.session_id, purpose)
        ).fetchone()
        if row is None:
            raise AppError("fresh_proof_required", "A fresh, action-specific proof is required.", 403)
        return row

    def consume(self, user, purpose, token, unrestricted=False):
        with self._active(user) as connection:
            if unrestricted:
                self._require_unrestricted(connection, user)
            return self._consume(connection, user, purpose, token)[0]

    def confirm_action(self, user, purpose, token):
        with self._active(user) as connection:
            self._require_unrestricted(connection, user)
            key, _ = self._consume(connection, user, purpose, token)
            self._require_current_key(connection, user, key)
            return key

    def consume_capture(self, user, token, bundle_id):
        # The guard runs first under READ COMMITTED. Keep the token burn and
        # profile read in this transaction, then release it before inference.
        with self._active(user) as connection:
            row = connection.execute(
                """
                WITH consumed AS (
                  DELETE FROM browser_tokens
                  WHERE digest = %s AND user_id = %s AND session_id = %s AND purpose = 'capture'
                    AND expires_at > clock_timestamp()
                  RETURNING user_id
                )
                SELECT profile.revision, profile.ciphertext
                FROM consumed
                LEFT JOIN browser_profiles AS profile
                  ON profile.user_id = consumed.user_id AND profile.bundle_id = %s
                """, (sha256(token.encode()).digest(), user.id, user.session_id, bundle_id)
            ).fetchone()
        if row is None:
            raise AppError("fresh_proof_required", "A fresh, action-specific proof is required.", 403)
        return row if row[0] is not None else None

    def passkey(self, user):
        with self.pool.connection() as connection:
            return connection.execute(
                "SELECT credential_id, public_key, sign_count FROM browser_passkeys WHERE user_id = %s",
                (user.id,)
            ).fetchone()

    def add_passkey(self, user, verified):
        with self._active(user) as connection:
            row = connection.execute(
                """
                INSERT INTO browser_passkeys (user_id, credential_id, public_key, sign_count)
                VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING RETURNING user_id
                """, (user.id, verified.credential_id, verified.credential_public_key, verified.sign_count)
            ).fetchone()
        if row is None:
            raise AppError("passkey_exists", "A passkey is already registered.", 409)

    def authorize_passkey_action(self, user, key_id, old_count, new_count, purpose):
        with self._active(user) as connection:
            self._update_sign_count(connection, user, key_id, old_count, new_count)
            return self._issue(connection, user, f"grant:{purpose}", 120, key_id)

    @staticmethod
    def _update_sign_count(connection, user, key_id, old_count, new_count):
        row = connection.execute(
            """
            UPDATE browser_passkeys SET sign_count = %s
            WHERE user_id = %s AND credential_id = %s AND sign_count = %s RETURNING user_id
            """, (new_count, user.id, key_id, old_count)
        ).fetchone()
        if row is None:
            raise AppError("passkey_changed", "Start a new passkey request.", 409)

    def rotate_passkey(self, user, previous_key, verified):
        if previous_key == verified.credential_id:
            raise AppError("passkey_unchanged", "Register a distinct passkey.", 409)
        try:
            with self._active(user) as connection:
                self._require_unrestricted(connection, user)
                row = connection.execute(
                    """
                    UPDATE browser_passkeys SET credential_id = %s, public_key = %s, sign_count = %s,
                      created_at = now()
                    WHERE user_id = %s AND credential_id = %s RETURNING user_id
                    """, (verified.credential_id, verified.credential_public_key,
                          verified.sign_count, user.id, previous_key)
                ).fetchone()
                if row is None:
                    raise AppError("passkey_changed", "Start a new passkey request.", 409)
                connection.execute("DELETE FROM browser_tokens WHERE user_id = %s", (user.id,))
        except UniqueViolation:
            raise AppError("passkey_exists", "This passkey is already registered.", 409) from None

    def _claim_recordings(self, connection, user, digests):
        if len(set(digests)) != len(digests):
            raise AppError("duplicate_recording", "Provide distinct recordings.", 409)
        for digest in sorted(digests):
            row = connection.execute(
                """
                INSERT INTO browser_recording_digests (user_id, digest) VALUES (%s, %s)
                ON CONFLICT (user_id, digest) DO UPDATE SET received_at = now()
                WHERE browser_recording_digests.received_at <= now() - interval '24 hours'
                RETURNING digest
                """, (user.id, digest)
            ).fetchone()
            if row is None:
                raise AppError("duplicate_recording", "This recording was already submitted.", 409)

    def claim_recordings(self, user, digests):
        with self.pool.connection() as connection:
            self._claim_recordings(connection, user, digests)

    def profile(self, user, bundle_id):
        with self.pool.connection() as connection:
            return connection.execute(
                "SELECT revision, ciphertext FROM browser_profiles WHERE user_id = %s AND bundle_id = %s",
                (user.id, bundle_id)
            ).fetchone()

    def recent_observations(self, user, bundle_id):
        with self.pool.connection() as connection:
            return connection.execute(
                """
                SELECT obs.observation, obs.received_at
                FROM browser_profiles AS profile
                JOIN browser_risk_windows AS obs
                  ON obs.user_id = profile.user_id AND obs.bundle_id = profile.bundle_id
                  AND obs.revision = profile.revision
                WHERE profile.user_id = %s AND profile.bundle_id = %s AND obs.session_id = %s
                ORDER BY obs.id DESC LIMIT 10
                """, (user.id, bundle_id, user.session_id)
            ).fetchall()

    def save_profile(self, user, bundle_id, ciphertext, count, expected_revision, digests=(), expected_key=None,
                     save_auxiliary=None):
        with self._active(user) as connection:
            self._require_unrestricted(connection, user)
            self._require_current_key(connection, user, expected_key)
            if expected_revision is None:
                row = connection.execute(
                    """
                    INSERT INTO browser_profiles (user_id, bundle_id, revision, ciphertext, sample_count)
                    VALUES (%s, %s, nextval('browser_profile_revision'), %s, %s) ON CONFLICT DO NOTHING RETURNING revision
                    """, (user.id, bundle_id, ciphertext, count)
                ).fetchone()
            else:
                row = connection.execute(
                    """
                    UPDATE browser_profiles SET revision = nextval('browser_profile_revision'), ciphertext = %s,
                      sample_count = %s, updated_at = now()
                    WHERE user_id = %s AND bundle_id = %s AND revision = %s RETURNING revision
                    """, (ciphertext, count, user.id, bundle_id, expected_revision)
                ).fetchone()
            if row is None:
                raise AppError("profile_changed", "Reload the current profile before trying again.", 409)
            self._claim_recordings(connection, user, digests)
            if save_auxiliary:
                save_auxiliary(connection, row[0])
            return row[0]

    def delete_profiles(self, user, expected_key=None):
        with self._active(user) as connection:
            self._require_unrestricted(connection, user)
            self._require_current_key(connection, user, expected_key)
            connection.execute("SELECT id FROM users WHERE id = %s FOR UPDATE", (user.id,))
            connection.execute("DELETE FROM browser_profiles WHERE user_id = %s", (user.id,))
            connection.execute("DELETE FROM browser_risk_windows WHERE user_id = %s", (user.id,))
            connection.execute("DELETE FROM browser_recording_digests WHERE user_id = %s", (user.id,))
            self._delete_related_profiles(connection, user)

    def _delete_related_profiles(self, connection, user):
        pass

    def observe(self, user, bundle_id, revision, observation, score, digests=()):
        with self._active(user) as connection:
            current = connection.execute(
                """
                SELECT revision FROM browser_profiles
                WHERE user_id = %s AND bundle_id = %s FOR UPDATE
                """, (user.id, bundle_id)
            ).fetchone()
            if current != (revision,):
                raise AppError("profile_changed", "The profile changed during scoring. Try again.", 409)
            self._claim_recordings(connection, user, digests)
            connection.execute(
                """
                INSERT INTO browser_risk_windows
                  (user_id, session_id, bundle_id, revision, observation, score)
                  VALUES (%s, %s, %s, %s, %s, %s)
                """, (user.id, user.session_id, bundle_id, revision, observation, score)
            )
            return [row[0] for row in connection.execute(
                """
                SELECT observation FROM browser_risk_windows
                WHERE user_id = %s AND session_id = %s AND bundle_id = %s AND revision = %s
                  AND observation <> 'insufficient' AND received_at > now() - interval '10 minutes'
                ORDER BY id DESC LIMIT 3
                """, (user.id, user.session_id, bundle_id, revision)
            )]
