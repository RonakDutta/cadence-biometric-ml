import { useEffect, useRef, useState } from "react";
import { Link } from "../router.jsx";
import { useCollector } from "../hooks/useCollector.js";
import { useAuth, expireSession } from "../auth.js";
import { enrollSessions } from "../api.js";
import {
  MAX_ENROLLMENT_SESSIONS,
  MIN_KEYBOARD_EVENTS,
  MIN_MOUSE_EVENTS,
  hasReachedMaxSessions,
  hasUsableContent,
  sessionEventCounts,
  buildEnrollmentPayload,
} from "../lib/enrollment.js";
import { canExportSessions, exportSessionsLocally } from "../lib/sessionExport.js";
import { LegacyCapture, LegacyLab, MissingSignals } from "./components/LegacyLab.jsx";
import { useLegacyRequest } from "./useLegacyRequest.js";

function submitErrorText(result) {
  if (result.status === 401) return "Your session expired. Sign in again to continue.";
  if (result.code === "reverification_required") {
    return "The lab session needs another continuous check before it can save your profile.";
  }
  if (result.code === "profile_exists") {
    return "This account already has a practice profile. Continue to verification to use it.";
  }
  if (result.status === 422) {
    return "The lab could not use these samples. Record fresh typing and pointer movement and try again.";
  }
  if (result.status === 429 || result.status === 503) {
    return "The lab is temporarily unavailable. Give it a moment and try again.";
  }
  if (result.status === 0) return "Could not reach the lab. Check your connection and try again.";
  return "The lab could not save your profile. Try again.";
}

export default function EnrollmentPage() {
  const token = useAuth()?.token;
  const send = useLegacyRequest(token);
  const collector = useCollector();
  const [sessions, setSessions] = useState([]);
  const [missing, setMissing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [result, setResult] = useState(null);
  const [exportNotice, setExportNotice] = useState(null);
  const processed = useRef(null);

  useEffect(() => {
    const session = collector.session;
    if (collector.status !== "stopped" || !session || processed.current === session.session_id) return;
    processed.current = session.session_id;

    if (hasUsableContent(session)) {
      setMissing(null);
      setSessions((previous) => hasReachedMaxSessions(previous.length) ? previous : [...previous, session]);
    } else {
      const counts = sessionEventCounts(session);
      setMissing({ keyboard: counts.keyboard < MIN_KEYBOARD_EVENTS, pointer: counts.mouse < MIN_MOUSE_EVENTS });
    }
    collector.clear();
  }, [collector.status, collector.session, collector.clear]);

  function handleStart() {
    if (busy || hasReachedMaxSessions(sessions.length)) return;
    setMissing(null);
    setSubmitError(null);
    setExportNotice(null);
    collector.start();
  }

  function handleExport() {
    const outcome = exportSessionsLocally(sessions);
    if (!outcome.ok) {
      setExportNotice({ ok: false, message: "The download could not start. Check browser download permissions and retry." });
      return;
    }
    setExportNotice({ ok: true, message: "Download started: " + outcome.filename });
  }

  async function handleSubmit() {
    if (busy || collector.status !== "idle" || sessions.length === 0) return;
    setBusy(true);
    setSubmitError(null);
    const outcome = await send((signal) => enrollSessions({
      sessions: buildEnrollmentPayload(sessions).sessions,
      token,
      signal,
    }));
    if (!outcome) return;
    setBusy(false);
    if (outcome.ok) {
      setResult(outcome.result);
      setSessions([]);
      return;
    }
    if (outcome.status === 401) expireSession(token);
    else setSubmitError(outcome);
  }

  return (
    <LegacyLab
      active="enrollment"
      title="Enrollment"
      titleId="enr-card-title"
      description="Record and save a practice profile for the lab’s one-off and continuous checks."
    >
      {result ? (
        <>
          <h2 id="enr-success-title">Practice profile saved</h2>
          <p className="legacy-message" role="status">
            The lab created an aggregate profile from {result.session_count} {result.session_count === 1 ? "sample" : "samples"}.
          </p>
          <p className="legacy-muted">Your profile is ready for a model comparison in this lab.</p>
          <div className="legacy-actions">
            <Link to="/verification" className="legacy-button">Continue to Verification</Link>
          </div>
        </>
      ) : (
        <>
          <h2>Record a sample</h2>
          <LegacyCapture
            status={collector.status}
            keyboardCount={collector.keyboardCount}
            mouseCount={collector.mouseCount}
            keyboardMinimum={MIN_KEYBOARD_EVENTS}
            mouseMinimum={MIN_MOUSE_EVENTS}
            label="Behavioral capture area"
            startLabel="Start Session"
            finishLabel="Finish Session"
            disabled={busy || hasReachedMaxSessions(sessions.length)}
            onStart={handleStart}
            onFinish={collector.stop}
          />
          {missing && <MissingSignals {...missing} />}
          <section className="legacy-review" aria-labelledby="legacy-enrollment-review">
            <h3 id="legacy-enrollment-review">Samples ready to save</h3>
            <p className="legacy-muted" role="status">
              {sessions.length > 0
                ? sessions.length + " of " + MAX_ENROLLMENT_SESSIONS + " samples collected."
                : "Capture at least one usable sample to continue."}
            </p>
            {sessions.length > 0 && (
              <ol>
                {sessions.map((session) => (
                  <li key={session.session_id}>
                    {session.keyboard_events.length} keyboard events · {session.mouse_events.length} pointer events
                  </li>
                ))}
              </ol>
            )}
          </section>
          {submitError && <p className="legacy-message legacy-message-error" role="alert">{submitErrorText(submitError)}</p>}
          <div className="legacy-actions">
            <button
              type="button"
              className="legacy-button"
              disabled={busy || collector.status !== "idle" || sessions.length === 0}
              onClick={handleSubmit}
            >
              {busy
                ? "Saving practice profile…"
                : sessions.length
                  ? "Send " + sessions.length + (sessions.length === 1 ? " Session to Server" : " Sessions to Server")
                  : "Send Profile to Server"}
            </button>
            {busy && <span role="status" className="legacy-muted">Processing samples on the local service.</span>}
            {submitError?.code === "profile_exists" && (
              <Link to="/verification" className="legacy-button legacy-button-secondary">Continue to Verification</Link>
            )}
            {submitError?.code === "reverification_required" && (
              <Link to="/continuous" className="legacy-button legacy-button-secondary">Go to Continuous Verification</Link>
            )}
            {submitError?.status === 422 && (
              <button
                type="button"
                className="legacy-button legacy-button-secondary"
                onClick={() => { setSessions([]); setSubmitError(null); }}
              >
                Record Sessions Again
              </button>
            )}
          </div>
          <div className="legacy-export">
            <button
              type="button"
              className="legacy-button legacy-button-secondary"
              disabled={!canExportSessions(sessions.length)}
              onClick={handleExport}
            >
              {canExportSessions(sessions.length) ? "Export Sessions (" + sessions.length + ")" : "Export Sessions — no sessions to export"}
            </button>
            <p className="legacy-muted">
              Download only. This export is never uploaded to the server. The file contains no name, email, password, or typed text.
              It includes the timing and pointer data from your practice samples.
            </p>
            {exportNotice && (
              <p className={exportNotice.ok ? "legacy-message" : "legacy-message legacy-message-error"} role={exportNotice.ok ? "status" : "alert"}>
                {exportNotice.message}
              </p>
            )}
          </div>
        </>
      )}
    </LegacyLab>
  );
}
