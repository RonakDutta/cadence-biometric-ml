import { Link } from "../router.jsx";
import { useContinuousVerification } from "../hooks/useContinuousVerification.js";
import {
  CONTINUOUS_STATES,
  MIN_WINDOW_KEYBOARD_EVENTS,
  MIN_WINDOW_MOUSE_EVENTS,
  canSubmitWindow,
} from "../lib/continuous.js";
import { LegacyCapture, LegacyLab, LegacyMeasurements, MissingSignals } from "../enrollment/components/LegacyLab.jsx";

export default function ContinuousVerificationPage() {
  const v = useContinuousVerification();
  const collecting = v.state === CONTINUOUS_STATES.COLLECTING;
  const finished = collecting && v.captureStatus === "stopped";
  const busy = v.state === CONTINUOUS_STATES.VERIFYING || v.submitting;
  const needsReview = v.state === CONTINUOUS_STATES.REVERIFICATION_REQUIRED;
  const scoredMatch = v.state === CONTINUOUS_STATES.VERIFIED
    && (Number.isFinite(v.lastDecision?.distance) || Boolean(v.lastDecision?.lastVerifiedAt));
  const windowGate = finished ? canSubmitWindow(v.captureSession ?? v.window) : null;

  return (
    <LegacyLab
      active="continuous"
      title="Continuous Verification"
      titleId="ctn-card-title"
      description="Run repeat behavioral checks in short windows that you start. The lab can pause its enrollment and one-off verification routes if a window falls outside its matching threshold."
    >
      {scoredMatch || needsReview ? (
        <>
          <h2 id="ctn-result-title">{needsReview ? "Another lab check is required" : "Window matched"}</h2>
          <p className={scoredMatch ? "legacy-message" : "legacy-message legacy-message-warning"} role="status">
            {needsReview
              ? "The last window fell outside the lab threshold. Record a new window to retry the lab check."
              : "The model matched the sample to the practice profile. Lab enrollment and verification are available for this session."}
          </p>
          <LegacyMeasurements result={v.lastDecision} />
          <div className="legacy-actions">
            <button type="button" className="legacy-button" onClick={v.startWindow}>
              {needsReview ? "Record Re-verification Window" : "Start Next Window"}
            </button>
          </div>
        </>
      ) : (
        <>
          <h2>Record a bounded window</h2>
          <LegacyCapture
            status={v.captureStatus}
            keyboardCount={v.keyboardCount}
            mouseCount={v.mouseCount}
            keyboardMinimum={MIN_WINDOW_KEYBOARD_EVENTS}
            mouseMinimum={MIN_WINDOW_MOUSE_EVENTS}
            label="Behavioral window capture area"
            startLabel="Start Window"
            finishLabel="Finish Window Early"
            disabled={busy}
            showControl={!finished}
            onStart={v.startWindow}
            onFinish={v.finishWindow}
          />
          {finished && windowGate.can && (
            <p className="legacy-message" role="status">Window ready. Verify it to submit the sample to the lab.</p>
          )}
          {finished && windowGate.reason === "no-usable-content" && (
            <MissingSignals
              keyboard={v.keyboardCount < MIN_WINDOW_KEYBOARD_EVENTS}
              pointer={v.mouseCount < MIN_WINDOW_MOUSE_EVENTS}
            />
          )}
          {finished && windowGate.reason && windowGate.reason !== "no-usable-content" && (
            <p className="legacy-message legacy-message-warning" role="alert">
              This window reached the capture limit. Start a shorter window and finish as soon as both signals are detected.
            </p>
          )}
          {v.error && <p className="legacy-message legacy-message-error" role="alert">{v.error}</p>}
          <div className="legacy-actions">
            <button
              type="button"
              className="legacy-button"
              disabled={!finished || !windowGate.can || busy}
              onClick={v.submitWindow}
            >
              {busy ? "Comparing window…" : "Verify Window"}
            </button>
            {busy && <span role="status" className="legacy-muted">Comparing with the saved practice profile.</span>}
            {finished && (
              <button type="button" className="legacy-button legacy-button-secondary" onClick={v.startWindow}>
                Discard Window and Start Over
              </button>
            )}
            {v.errorCode === "profile_not_found" && (
              <Link to="/enrollment" className="legacy-button legacy-button-secondary">Continue to Enrollment</Link>
            )}
          </div>
        </>
      )}
    </LegacyLab>
  );
}
