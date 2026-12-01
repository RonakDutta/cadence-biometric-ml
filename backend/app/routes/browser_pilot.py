"""Browser behavior scoring and independently protected passkey actions."""
from concurrent.futures import ThreadPoolExecutor
import json
import logging
from hashlib import sha256
from hmac import digest as hmac_digest
from pathlib import Path
from secrets import token_bytes
from threading import BoundedSemaphore, Lock
from time import monotonic
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

import anyio
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends
from psycopg import Error as DatabaseError
from psycopg_pool import PoolTimeout
from pydantic import Field, SecretStr
from webauthn import (
    generate_authentication_options, generate_registration_options, verify_authentication_response,
    verify_registration_response, options_to_json,
)
from webauthn.helpers import base64url_to_bytes
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria, PublicKeyCredentialDescriptor, ResidentKeyRequirement,
    UserVerificationRequirement,
)

from backend.app.auth.dependencies import CurrentUser, get_current_user
from backend.app.auth.security import verify_password
from backend.app.dependencies import get_user_repository
from backend.app.errors import AppError, error_response
from backend.app.repositories.browser_pilot import PilotRepository
from ml.browser_v1.decision import outcome
from ml.browser_v1.events import Recording, StrictModel
from ml.browser_v1.session_risk import RiskPolicy, WINDOW_SECONDS

logger = logging.getLogger(__name__)
Token = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_\-]{43}$")]
Purpose = Literal["profile_write", "profile_delete", "security_summary", "passkey_rotate", "session_restore", "study_export"]
Authenticated = Annotated[CurrentUser, Depends(get_current_user)]


class Password(StrictModel):
    password: SecretStr = Field(min_length=1, max_length=128)


class Ceremony(StrictModel):
    ticket: Token
    credential: dict


class Grant(StrictModel):
    grant: Token


class Ticket(StrictModel):
    ticket: Token


class Enrollment(Grant):
    consent: Literal[True]
    expected_revision: int | None = Field(default=None, ge=1, le=2**53-1)
    recordings: list[Recording] = Field(min_length=1, max_length=12)
    sequence_consent: bool = False


class Window(StrictModel):
    consent: Literal[True]
    ticket: Token
    recording: Recording


def recommendation(observations):
    if observations.count("suspicious") >= 2:
        return "step_up_suggested"
    if observations.count("genuine_like") >= 2 and observations[0] == "genuine_like":
        return "low_risk"
    return "collect_more"


class Pilot:
    def __init__(self, settings):
        self.settings = settings
        self.adaptive = settings.browser_bundle_path == "personal"
        self.mode = "adaptive" if self.adaptive else "shadow"
        self.neural = None
        if self.adaptive:
            from backend.app.repositories.browser_adaptive import AdaptiveRepository
            from ml.browser_v1.personal import PersonalBrowserModel

            path = settings.browser_risk_policy_path
            self.policy = RiskPolicy.model_validate_json(Path(path).read_bytes()) if path else RiskPolicy()
            self.store = AdaptiveRepository(settings.database_url)
            self.model = PersonalBrowserModel()
            if settings.browser_neural_path:
                from ml.browser_v1.neural import load_candidate

                modes = (True, False) if settings.browser_neural_promote else (False,)
                for promote in modes:
                    try:
                        self.neural = load_candidate(settings.browser_neural_path, promote, settings.browser_neural_shadow_arm)
                        break
                    except (OSError, ValueError, KeyError, TypeError, RuntimeError, EOFError) as exc:
                        logger.warning("browser_neural_unavailable promote=%s error_type=%s", promote, type(exc).__name__)
        else:
            self.store = PilotRepository(settings.database_url)
            self.model = None
        self.cipher = Fernet(settings.browser_profile_key)
        self.slots = BoundedSemaphore(settings.browser_inference_slots)
        self.executor = ThreadPoolExecutor(max_workers=settings.browser_inference_slots,
                                           thread_name_prefix="browser-inference")
        self.lock = Lock()
        self.retry_after = 0.0

    def get_bundle(self):
        if self.model is not None:
            return self.model
        with self.lock:
            if self.model is None and monotonic() >= self.retry_after:
                try:
                    from ml.browser_v1.bundle import ShadowBrowserBundle

                    self.model = ShadowBrowserBundle(self.settings.browser_bundle_path)
                except Exception as exc:
                    self.retry_after = monotonic() + 30
                    logger.warning("browser_bundle_unavailable error_type=%s", type(exc).__name__)
        if self.model is None:
            raise AppError("risk_model_unavailable", "Behavioral scoring is unavailable.", 503)
        return self.model

    def infer(self, operation):
        if not self.slots.acquire(blocking=False):
            raise AppError("risk_inference_busy", "Behavioral scoring is busy. Try again.", 503)
        try:
            future = self.executor.submit(operation)
        except RuntimeError:
            self.slots.release()
            raise AppError("risk_model_unavailable", "Behavioral scoring is unavailable.", 503) from None
        future.add_done_callback(lambda _: self.slots.release())
        try:
            return future.result(timeout=self.settings.browser_inference_timeout_ms / 1000)
        except TimeoutError:
            future.cancel()
            raise AppError("risk_inference_timeout", "Behavioral scoring timed out.", 503) from None
        except ValueError:
            raise AppError("insufficient_evidence", "Provide eligible behavioral samples.", 422) from None
        except RuntimeError:
            logger.warning("browser_inference_failed")
            raise AppError("risk_model_unavailable", "Behavioral scoring is unavailable.", 503) from None

    def close(self):
        self.executor.shutdown(wait=False, cancel_futures=True)
        self.store.pool.close()

    def seal(self, user, bundle, centroid):
        from ml.browser_v1.bundle import canonical

        return self.cipher.encrypt(canonical({"user": user.id, "bundle": bundle.id,
                                              "reference": centroid.tolist()}))

    def seal_study(self, binding, data):
        from ml.browser_v1.bundle import canonical

        return self.cipher.encrypt(canonical({"binding": binding, "data": data}))

    def open_study(self, sealed, binding):
        try:
            payload = json.loads(self.cipher.decrypt(sealed))
            if payload["binding"] != binding:
                raise ValueError("sequence binding mismatch")
            return payload["data"]
        except (InvalidToken, ValueError, KeyError, TypeError):
            raise AppError("sequence_unavailable", "The encrypted study sequence could not be opened.", 503) from None

    def scorer_for(self, user, revision):
        neural = self.neural
        sealed = self.store.neural_profile(user, revision, neural.id) if neural else None
        if sealed and neural.policy:
            return sealed, neural.scorer, neural.policy
        return sealed, "statistical", self.policy

    def unseal(self, user, bundle, sealed):
        from torch import float64, tensor

        try:
            decoded = json.loads(self.cipher.decrypt(sealed))
            if decoded["user"] != user.id or decoded["bundle"] != bundle.id:
                raise ValueError("profile binding mismatch")
            return tensor(decoded["reference"], dtype=float64)
        except (InvalidToken, ValueError, KeyError, TypeError):
            raise AppError("profile_unavailable", "The behavioral profile could not be opened.", 503) from None


def digests(recordings):
    from ml.browser_v1.bundle import canonical

    return [sha256(canonical(recording.model_dump())).digest()
            for recording in recordings if recording.keyboard or recording.pointer]


class BoundedPilotBody:
    """Cap bytes even for streaming/chunked requests before JSON parsing."""

    def __init__(self, app, prefix):
        self.app = app
        self.prefix = prefix + "/"

    async def __call__(self, scope, receive, send):
        if (scope["type"] != "http" or not scope["path"].startswith(self.prefix)
                or scope["method"] != "POST"):
            await self.app(scope, receive, send)
            return
        data = bytearray()
        try:
            with anyio.fail_after(8):
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    data.extend(message.get("body", b""))
                    if len(data) > 1_048_576:
                        await error_response(413, "body_too_large", "The request exceeds the byte limit.")(
                            scope, receive, send)
                        return
                    if not message.get("more_body", False):
                        break
        except TimeoutError:
            await error_response(408, "body_timeout", "The request body timed out.")(scope, receive, send)
            return

        sent = False

        async def replay():
            nonlocal sent
            if sent:
                return await receive()
            sent = True
            return {"type": "http.request", "body": bytes(data), "more_body": False}

        await self.app(scope, replay, send)


def build_router(settings, pilot):
    api = APIRouter(prefix=settings.api_prefix + "/browser-v1", tags=["browser-authentication"])
    origin = settings.browser_origin
    rp_id = urlsplit(origin).hostname
    store = pilot.store
    uv = UserVerificationRequirement.REQUIRED
    password_slots = BoundedSemaphore(2)

    @api.get("/status")
    def status(user: Authenticated):
        has_passkey = store.passkey(user) is not None
        try:
            bundle = pilot.get_bundle()
        except AppError:
            return {"mode": "shadow", "has_passkey": has_passkey, "model_ready": False}
        if pilot.adaptive:
            live_status = store.live_status(user, bundle.id, pilot.policy)
            sealed, scorer, _ = pilot.scorer_for(user, live_status["revision"])
            return {"mode": pilot.mode, "has_passkey": has_passkey, "model_ready": True,
                    "evidence": bundle.manifest.evidence, "minimum_samples": bundle.manifest.calibration.k,
                    "window_seconds": WINDOW_SECONDS, "neural": ("enrollment_required" if not sealed else
                    "shadow" if scorer == "statistical" else "enforced") if pilot.neural else None,
                    "neural_arm": pilot.neural.arm if pilot.neural else None,
                    "neural_evidence": pilot.neural.bundle.manifest.evidence if pilot.neural else None, **live_status}
        profile = store.profile(user, bundle.id)
        return {"mode": "shadow", "has_passkey": has_passkey, "model_ready": True,
                "evidence": bundle.manifest.evidence, "minimum_samples": bundle.manifest.calibration.k,
                "revision": profile[0] if profile else None}

    @api.get("/activity")
    def activity(user: Authenticated):
        bundle = pilot.get_bundle()
        if pilot.adaptive:
            return store.live_activity(user, bundle.id)
        return {"observations": [
            {"observation": outcome_name, "recorded_at": timestamp.isoformat()}
            for outcome_name, timestamp in store.recent_observations(user, bundle.id)
        ]}

    @api.post("/passkey/options")
    def registration_options(body: Password, user: Authenticated, users=Depends(get_user_repository)):
        store.rate(user, "passkey-registration", 4, 600)
        if store.passkey(user) is not None:
            raise AppError("passkey_exists", "A passkey is already registered.", 409)
        if not password_slots.acquire(blocking=False):
            raise AppError("auth_busy", "Try the authentication request again.", 503)
        try:
            account = users.get_by_id(user.id)
            verified = account and verify_password(body.password.get_secret_value(), account.password_hash)
        finally:
            password_slots.release()
        if not verified:
            raise AppError("invalid_credentials", "Password confirmation failed.", 401)
        options = generate_registration_options(
            rp_id=rp_id, rp_name="Behavioral Biometrics", user_name=user.username,
            user_id=UUID(user.id).bytes, timeout=60_000,
            authenticator_selection=AuthenticatorSelectionCriteria(
                user_verification=uv, resident_key=ResidentKeyRequirement.PREFERRED,
            ),
        )
        ticket = store.issue(user, "register-passkey", 90, options.challenge)
        return {"ticket": ticket, "options": json.loads(options_to_json(options))}

    @api.post("/passkey/verify")
    def registration_verify(body: Ceremony, user: Authenticated):
        challenge = store.consume(user, "register-passkey", body.ticket)
        try:
            verified = verify_registration_response(
                credential=body.credential, expected_challenge=challenge, expected_origin=origin,
                expected_rp_id=rp_id, require_user_verification=True,
            )
        except (WebAuthnException, ValueError, TypeError, KeyError):
            raise AppError("invalid_passkey", "Passkey verification failed.", 403) from None
        store.add_passkey(user, verified)
        return {"registered": True}

    @api.post("/step-up/{purpose}/options")
    def step_up_options(purpose: Purpose, user: Authenticated):
        store.rate(user, "step-up", 12, 300)
        key = store.passkey(user)
        if key is None:
            raise AppError("passkey_required", "Register a passkey first.", 403)
        options = generate_authentication_options(
            rp_id=rp_id, user_verification=uv, timeout=60_000, challenge=token_bytes(32),
            allow_credentials=[PublicKeyCredentialDescriptor(id=key[0])],
        )
        if purpose == "session_restore":
            if not pilot.adaptive:
                raise AppError("adaptive_unavailable", "Adaptive sessions are unavailable.", 404)
            ticket = store.issue_restore(user, options.challenge, key[0])
        else:
            ticket = store.issue(user, f"webauthn:{purpose}", 90, options.challenge + key[0], expected_key=key[0])
        return {"ticket": ticket, "options": json.loads(options_to_json(options))}

    @api.post("/step-up/{purpose}/verify")
    def step_up_verify(purpose: Purpose, body: Ceremony, user: Authenticated):
        pending = None
        if purpose == "session_restore":
            if not pilot.adaptive:
                raise AppError("adaptive_unavailable", "Adaptive sessions are unavailable.", 404)
            proof, pending = store.consume_restore(user, body.ticket)
        else:
            proof = store.consume(user, f"webauthn:{purpose}", body.ticket)
        key = store.passkey(user)
        if key is None or proof is None or key[0] != proof[32:]:
            if pending is not None:
                store.finish_restore(user, pending)
            raise AppError("passkey_changed", "Verify the current passkey again.", 409)
        challenge = proof[:32]
        try:
            handle = body.credential.get("response", {}).get("userHandle")
            if handle is not None and base64url_to_bytes(handle) != UUID(user.id).bytes:
                raise ValueError("wrong user handle")
            verified = verify_authentication_response(
                credential=body.credential, expected_challenge=challenge, expected_origin=origin,
                expected_rp_id=rp_id, require_user_verification=True,
                credential_public_key=key[1], credential_current_sign_count=key[2],
            )
            if verified.credential_id != key[0]:
                raise ValueError("wrong credential id")
        except (WebAuthnException, ValueError, TypeError, KeyError, AttributeError):
            if pending is not None:
                store.finish_restore(user, pending)
            raise AppError("invalid_passkey", "Passkey verification failed.", 403) from None
        if pending is not None:
            store.finish_restore(user, pending, (key[0], key[2], verified.new_sign_count))
            return {"restored": True}
        return {"grant": store.authorize_passkey_action(user, key[0], key[2], verified.new_sign_count, purpose)}

    @api.post("/passkey/rotate/options")
    def rotation_options(body: Grant, user: Authenticated):
        previously_verified = store.consume(user, "grant:passkey_rotate", body.grant)
        store.rate(user, "passkey-rotation", 4, 600)
        current = store.passkey(user)
        if current is None or current[0] != previously_verified:
            raise AppError("passkey_changed", "Verify the current passkey again.", 409)
        options = generate_registration_options(
            rp_id=rp_id, rp_name="Behavioral Biometrics", user_name=user.username,
            user_id=UUID(user.id).bytes, challenge=token_bytes(32), timeout=60_000,
            authenticator_selection=AuthenticatorSelectionCriteria(
                user_verification=uv, resident_key=ResidentKeyRequirement.DISCOURAGED,
            ),
        )
        ticket = store.issue(user, "rotate-passkey", 90, options.challenge + previously_verified, expected_key=previously_verified)
        return {"ticket": ticket, "options": json.loads(options_to_json(options))}

    @api.post("/passkey/rotate/verify")
    def rotation_verify(body: Ceremony, user: Authenticated):
        challenge_and_old_key = store.consume(user, "rotate-passkey", body.ticket)
        challenge, previous_key = challenge_and_old_key[:32], challenge_and_old_key[32:]
        try:
            verified = verify_registration_response(
                credential=body.credential, expected_challenge=challenge,
                expected_origin=origin, expected_rp_id=rp_id, require_user_verification=True,
            )
        except (WebAuthnException, ValueError, TypeError, KeyError):
            raise AppError("invalid_passkey", "Passkey verification failed.", 403) from None
        store.rotate_passkey(user, previous_key, verified)
        return {"rotated": True}

    def action_key(user, purpose, grant):
        key = store.consume(user, "grant:" + purpose, grant)
        if not key:
            raise AppError("fresh_proof_required", "Verify the current passkey again.", 403)
        return key

    @api.post("/profile")
    def enrollment(body: Enrollment, user: Authenticated):
        bundle = pilot.get_bundle()
        if body.sequence_consent and (not pilot.adaptive or len(body.recordings) != 5):
            raise AppError("sequence_enrollment_required", "Sequence studies require exactly five adaptive enrollment samples.", 422)
        current_key = action_key(user, "profile_write", body.grant)
        store.rate(user, "profile-write", 5, 600)
        centroid = pilot.infer(lambda: bundle.enroll(body.recordings))
        neural = pilot.neural
        candidate = None
        if neural and len(body.recordings) == 5:
            try:
                candidate = pilot.infer(lambda: neural.enroll_live(body.recordings))
            except AppError as exc:
                logger.warning("browser_neural_enrollment_unavailable code=%s", exc.code)

        def save_auxiliary(connection, revision):
            if candidate is not None:
                connection.execute("INSERT INTO browser_neural_profiles VALUES (%s, %s, %s, %s)",
                                   (user.id, revision, neural.id, pilot.seal(user, neural, candidate)))
            if body.sequence_consent:
                encrypted = pilot.seal_study(f"enrollment:{user.id}:{revision}",
                                             [row.model_dump() for row in body.recordings])
                connection.execute("INSERT INTO browser_study_enrollment (user_id, revision, recordings) VALUES (%s, %s, %s)",
                                   (user.id, revision, encrypted))

        revision = store.save_profile(user, bundle.id, pilot.seal(user, bundle, centroid),
                                      len(body.recordings), body.expected_revision, digests(body.recordings),
                                      expected_key=current_key, save_auxiliary=save_auxiliary if pilot.adaptive else None)
        return {"revision": revision, "mode": pilot.mode}

    @api.post("/profile/delete")
    def delete(body: Grant, user: Authenticated):
        current_key = action_key(user, "profile_delete", body.grant)
        store.delete_profiles(user, expected_key=current_key)
        return {"deleted": True}

    @api.post("/window/options")
    def window_options(user: Authenticated):
        store.rate(user, "capture-ticket", 16, 60)
        if pilot.adaptive:
            return {"ticket": store.issue_capture(user, pilot.get_bundle().id)}
        return {"ticket": store.issue(user, "capture", 90)}

    @api.post("/window")
    def window(body: Window, user: Authenticated):
        bundle = pilot.get_bundle()
        if pilot.adaptive:
            return live_window(pilot, user, body, bundle)
        profile = store.consume_capture(user, body.ticket, bundle.id)
        if profile is None:
            return {"mode": "shadow", "observation": "insufficient", "recommendation": "collect_more"}
        revision, sealed = profile
        centroid = pilot.unseal(user, bundle, sealed)
        score = pilot.infer(lambda: bundle.score(body.recording, centroid))
        observation = outcome(score, bundle.manifest.calibration.threshold)
        history = store.observe(user, bundle.id, revision, observation, score, digests([body.recording]))
        suggested = recommendation(history)
        if observation == "insufficient" and suggested == "low_risk":
            suggested = "collect_more"
        return {"mode": "shadow", "observation": observation, "recommendation": suggested}

    @api.post("/security-summary")
    def summary(body: Grant, user: Authenticated):
        if pilot.adaptive:
            store.confirm_action(user, "grant:security_summary", body.grant)
            return {"step_up": "passkey_verified", "biometric_enforcement": True}
        action_key(user, "security_summary", body.grant)
        return {"step_up": "passkey_verified", "biometric_enforcement": False}

    if pilot.adaptive:
        adaptive_routes(api, pilot)
    return api


def live_window(pilot, user, body, bundle):
    from ml.browser_v1.neural import compose_score

    recording = body.recording
    times = [key.end_ms for key in recording.keyboard] + [point.at_ms for point in recording.pointer]
    if times and max(times) > WINDOW_SECONDS * 1000 + 250:
        raise AppError("capture_timing", "The events exceed the live capture window.", 422)
    revision, sealed, started, finished = pilot.store.consume_live_capture(user, body.ticket, bundle.id)
    profile = pilot.unseal(user, bundle, sealed)
    baseline, quality = pilot.infer(lambda: bundle.infer(recording, profile))
    sealed_neural, scorer, policy = pilot.scorer_for(user, revision)
    candidate_score = None
    preview = None
    if sealed_neural and (quality["keyboard"] or quality["pointer"] or
                          (pilot.neural.separate_evidence and (recording.keyboard or recording.pointer))):
        try:
            neural_profile = pilot.unseal(user, pilot.neural, sealed_neural)
            candidate_score, preview = pilot.infer(lambda: pilot.neural.score_live(recording, neural_profile, quality))
        except AppError as exc:
            logger.warning("browser_neural_window_unavailable code=%s", exc.code)
    arm = scorer.split(":", 1)[0]
    score = compose_score(arm, baseline, candidate_score)
    result = pilot.store.observe_live(user, bundle.id, revision, score, quality,
                                    len({min(int(at / 1000), WINDOW_SECONDS - 1) for at in times}),
                                    started, finished, policy, digests([recording]), scorer=scorer,
                                    neural_score=candidate_score, seal_recording=lambda run, window:
                                    pilot.seal_study(f"window:{run}:{window}", recording.model_dump()))
    if preview is not None:
        result["neural_matches" if pilot.neural.separate_evidence else "neural_preview"] = preview
    return result


Participant = Annotated[str, Field(pattern=r"^p-[a-z0-9]{4,32}$")]


class TakeoverAssignment(StrictModel):
    consent: Literal[True]
    owner: Participant
    takeover_actor: Participant | None = None
    split: Literal["fit", "calibration", "test"]
    sequence_consent: bool = False


class Sample(StrictModel):
    consent: Literal[True]
    recording: Recording


class WorkspaceNote(StrictModel):
    note: str = Field(max_length=2000, pattern=r"^[^\x00]*$")


def adaptive_routes(api, pilot):
    store = pilot.store

    @api.post("/step-up/session_restore/abandon")
    def abandon(body: Ticket, user: Authenticated):
        store.consume_restore(user, body.ticket, abandon=True)
        return {"abandoned": True}

    @api.post("/sample-quality")
    def sample(body: Sample, user: Authenticated):
        store.rate(user, "sample-quality", 18, 180)
        _, quality = pilot.infer(lambda: pilot.get_bundle().feature_vector(body.recording))
        return quality

    @api.get("/workspace")
    def workspace(user: Authenticated):
        return store.workspace(user)

    @api.post("/workspace")
    def save_workspace(body: WorkspaceNote, user: Authenticated):
        return store.workspace(user, body.note)

    @api.get("/takeover")
    def get_study(user: Authenticated):
        return store.study(user, pilot.get_bundle().id, pilot.policy)

    @api.post("/takeover/start")
    def start_study(body: TakeoverAssignment, user: Authenticated):
        if body.owner == body.takeover_actor:
            raise AppError("distinct_participants", "Use a different participant code for the takeover.", 422)
        if body.split == "fit" and not body.sequence_consent:
            raise AppError("sequence_consent_required", "Training runs require consented sequence export.", 422)
        assignment = body.model_dump(exclude={"consent"})
        assignment["account_ref"] = hmac_digest(pilot.settings.browser_profile_key.encode(),
                                                b"cadence-study-account:" + UUID(user.id).bytes, "sha256").hex()
        bundle_id = pilot.get_bundle().id
        profile = store.profile(user, bundle_id)
        _, assignment["scorer"], policy = pilot.scorer_for(user, profile[0] if profile else None)
        assignment["source"] = pilot.settings.browser_study_source
        return store.study(user, bundle_id, policy, "start", assignment)

    @api.post("/takeover/sequences")
    def export_sequences(body: Grant, user: Authenticated):
        store.confirm_action(user, "grant:study_export", body.grant)
        return store.study(user, pilot.get_bundle().id, pilot.policy, "sequences", decrypt=pilot.open_study)

    @api.post("/takeover/{operation}")
    def study_marker(operation: Literal["handover", "finish", "export", "withdraw"], user: Authenticated):
        return store.study(user, pilot.get_bundle().id, pilot.policy, operation)


def install(app, settings):
    pilot = Pilot(settings)
    app.state.browser_pilot = pilot
    app.add_middleware(BoundedPilotBody, prefix=settings.api_prefix + "/browser-v1")
    app.include_router(build_router(settings, pilot))

    async def unavailable(request, exc):
        logger.warning("database_operation_failed error_type=%s", type(exc).__name__)
        return error_response(503, "database_unavailable", "The request could not reach the database.")

    app.add_exception_handler(DatabaseError, unavailable)
    app.add_exception_handler(PoolTimeout, unavailable)
