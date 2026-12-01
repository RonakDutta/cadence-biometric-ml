import { useEffect, useRef, useState } from "react";
import { Link } from "../router.jsx";
import { useCollector } from "../hooks/useCollector.js";
import { useAuth, expireSession } from "../auth.js";
import { verifySession } from "../api.js";
import {
  MIN_KEYBOARD_EVENTS,
  MIN_MOUSE_EVENTS,
  hasUsableContent,
  sessionEventCounts,
  buildVerificationPayload,
} from "../lib/enrollment.js";
import { LegacyCapture, LegacyLab, LegacyMeasurements, MissingSignals } from "../enrollment/components/LegacyLab.jsx";
import { useLegacyRequest } from "../enrollment/useLegacyRequest.js";

function probeErrorText(result) {
  if (result.status === 401) return "Your session expired. Sign in again to continue.";
  if (result.code === "reverification_required") {
    return "The lab session needs another continuous check before it can compare this sample.";
  }
  if (result.code === "profile_not_found") {
    return "This account has no practice profile yet. Enroll in the lab before running a comparison.";
  }
  if (result.status === 422) {
    return "The lab could not use this sample. Record fresh typing and pointer movement and try again.";
  }
  if (result.status === 429 || result.status === 503) {
    return "The lab is temporarily unavailable. Give it a moment and try again.";
  }
  if (result.status === 0) return "Could not reach the lab. Check your connection and try again.";
  return "The lab could not compare this sample. Try again.";
}

export default function VerificationPage() {
  const token = useAuth()?.token;
  const send = useLegacyRequest(token);
  const collector = useCollector();
  const [probe, setProbe] = useState(null);
  const [missing, setMissing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [result, setResult] = useState(null);
  const processed = useRef(null);

  useEffect(() => {
    const session = collector.session;
    if (collector.status !== "stopped" || !session || processed.current === session.session_id) return;
    processed.current = session.session_id;

    if (hasUsableContent(session)) {
      setMissing(null);
      setProbe(session);
    } else {
      const counts = sessionEventCounts(session);
      setMissing({ keyboard: counts.keyboard < MIN_KEYBOARD_EVENTS, pointer: counts.mouse < MIN_MOUSE_EVENTS });
    }
    collector.clear();
  }, [collector.status, collector.session, collector.clear]);

  function handleStart() {
    if (busy) return;
    setMissing(null);
    setSubmitError(null);
    setProbe(null);
    collector.start();
  }

  async function handleVerify() {
    if (busy || collector.status !== "idle" || !probe) return;
    setBusy(true);
    setSubmitError(null);
    const outcome = await send((signal) => verifySession({
      session: buildVerificationPayload(probe).session,
      token,
      signal,
    }));
    if (!outcome) return;
    setBusy(false);
    if (outcome.ok) {
      setResult(outcome.result);
      setProbe(null);
      return;
    }
    if (outcome.status === 401) expireSession(token);
    else setSubmitError(outcome);
  }

  const matched = result?.decision === "VERIFIED";
  const outside = result?.decision === "SUSPICIOUS";

  return (
    <LegacyLab
      active="verification"
      title="Verification"
      titleId="vfy-card-title"
      description="Compare one new typing and pointer sample with the practice profile saved in the lab."
    >
      {result ? (
        <>
          <h2 id="vfy-result-title">{matched ? "Sample matched" : outside ? "Sample did not match" : "Comparison unavailable"}</h2>
          <p className={matched ? "legacy-message" : "legacy-message legacy-message-warning"} role="status">
            {matched
              ? "The sample fell within the lab model’s matching threshold."
              : outside
                ? "The sample fell outside the lab model’s matching threshold. You can record another sample and compare again."
                : "The lab returned no recognized comparison result. You can record and try again."}
          </p>
          <LegacyMeasurements result={result} />
          <div className="legacy-actions">
            <button type="button" className="legacy-button" onClick={() => setResult(null)}>Verify Again</button>
          </div>
        </>
      ) : (
        <>
          <h2>Record a comparison sample</h2>
          <LegacyCapture
            status={collector.status}
            keyboardCount={collector.keyboardCount}
            mouseCount={collector.mouseCount}
            keyboardMinimum={MIN_KEYBOARD_EVENTS}
            mouseMinimum={MIN_MOUSE_EVENTS}
            label="Behavioral probe capture area"
            startLabel="Start Probe"
            finishLabel="Finish Probe"
            disabled={busy}
            onStart={handleStart}
            onFinish={collector.stop}
          />
          {missing && <MissingSignals {...missing} />}
          <p className={probe ? "legacy-message" : "legacy-muted"} role="status">
            {probe ? "Sample ready. Run verification to submit it to the lab." : "A finished sample with both types of input is required to run verification."}
          </p>
          {submitError && <p className="legacy-message legacy-message-error" role="alert">{probeErrorText(submitError)}</p>}
          <div className="legacy-actions">
            <button
              type="button"
              className="legacy-button"
              disabled={busy || collector.status !== "idle" || !probe}
              onClick={handleVerify}
            >
              {busy ? "Comparing sample…" : "Run Verification"}
            </button>
            {busy && <span role="status" className="legacy-muted">Comparing with the saved practice profile.</span>}
            {submitError?.code === "profile_not_found" && (
              <Link to="/enrollment" className="legacy-button legacy-button-secondary">Continue to Enrollment</Link>
            )}
            {submitError?.code === "reverification_required" && (
              <Link to="/continuous" className="legacy-button legacy-button-secondary">Go to Continuous Verification</Link>
            )}
          </div>
        </>
      )}
    </LegacyLab>
  );
}
