import { useEffect, useRef, useState } from "react";
import { capturePointer, createTimingCapture, isTypingEvent, MAX_DURATION } from "../lib/browserTiming.js";
import { pilotErrorMessage } from "../lib/pilotPresentation.js";
import Button from "../components/Button.jsx";

const prompts = ["Chai at five", "A fox in the fern", "Tea and biscuits", "The moon missed its train", "A mango on the windowsill"];
const activeSteps = new Set(["typing", "moving", "checking"]);

function release(round) {
  clearTimeout(round?.deadline);
  clearTimeout(round?.typingPause);
  round?.request.abort();
}

export default function RhythmSetup({ token, status, busy, touchOnly, post, authorize, perform, onProfile,
  onEnrollmentCapture, cancelEnrollment }) {
  const [step, setStep] = useState("intro");
  const [samples, setSamples] = useState([]);
  const [keepStudyCopy, setKeepStudyCopy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState("");
  const round = useRef(null);
  const editor = useRef(null);
  const input = useRef(null);
  const heading = useRef(null);
  const nextButton = useRef(null);
  const active = activeSteps.has(step);
  const roundNumber = samples.length + 1;
  const total = status.minimum_samples;
  const ready = status.has_passkey && !status.step_up_required && !busy && !touchOnly;
  const hasReplacement = Boolean(status.revision);

  useEffect(() => () => {
    release(round.current);
    round.current = null;
  }, []);

  useEffect(() => {
    if (!active) return;
    onEnrollmentCapture(true);
    return () => onEnrollmentCapture(false);
  }, [active, onEnrollmentCapture]);

  useEffect(() => {
    if (step === "typing") input.current?.focus();
    if (step === "moving") heading.current?.focus();
    if (step === "between" || step === "complete") nextButton.current?.focus();
  }, [step]);

  function resetRound(message = "") {
    release(round.current);
    round.current = null;
    setError(message);
    setStep("between");
  }

  function startRound() {
    if (!ready || round.current) return;
    round.current = { recording: null, request: new AbortController(), checking: false, movement: 0 };
    setProgress(0);
    setStarted(false);
    setError("");
    setStep("typing");
  }

  function keyDown(event) {
    const attempt = round.current;
    if (!attempt || !isTypingEvent(event) || (event.key.length !== 1 && event.key !== "Backspace")) return;
    if (!attempt.recording) {
      if (event.key === "Backspace") return;
      attempt.recording = createTimingCapture(performance.now());
      setStarted(true);
      attempt.deadline = setTimeout(() => resetRound("This round timed out. Your earlier rounds are safe."),
        MAX_DURATION);
    }
    clearTimeout(attempt.typingPause);
    attempt.recording.keyDown(event.code, performance.now());
  }

  function keyUp(event) {
    const attempt = round.current;
    if (!attempt?.recording || !isTypingEvent(event) || (event.key.length !== 1 && event.key !== "Backspace")) return;
    attempt.recording.keyUp(event.code, performance.now());
    const { typing } = attempt.recording.practiceProgress();
    setProgress(typing);
    if (typing < 100) return;
    clearTimeout(attempt.typingPause);
    attempt.typingPause = setTimeout(() => {
      if (round.current !== attempt) return;
      attempt.recording.clearHeld();
      setProgress(0);
      setStep("moving");
    }, 600);
  }

  async function move(event) {
    const attempt = round.current;
    if (!attempt?.recording || attempt.checking) return;
    if (!capturePointer(attempt.recording, event, "move", editor.current)) return;
    const { movement } = attempt.recording.practiceProgress();
    if (movement !== attempt.movement) {
      attempt.movement = movement;
      setProgress(movement);
    }
    if (movement < 100) return;
    attempt.checking = true;
    clearTimeout(attempt.deadline);
    setStep("checking");
    const recording = attempt.recording.finish();
    try {
      const quality = await post(token, "/sample-quality", { recording, consent: true }, attempt.request.signal);
      if (round.current !== attempt) return;
      if (!quality.keyboard || !quality.pointer) {
        resetRound(!quality.keyboard ? "We need a little more typing. Try this round again."
          : "We need a little more mouse movement. Try this round again.");
        return;
      }
      round.current = null;
      setSamples((previous) => [...previous, recording]);
      setStep(roundNumber === total ? "complete" : "between");
    } catch (reason) {
      if (round.current === attempt) resetRound(pilotErrorMessage(reason));
    }
  }

  function save() {
    perform("Confirm with your passkey to finish setup.", async (signal) => {
      const { grant } = await authorize("profile_write", signal);
      const profile = await post(token, "/profile", { grant, expected_revision: status.revision,
        recordings: samples, consent: true, sequence_consent: keepStudyCopy }, signal);
      onProfile(profile.revision);
      return "Your rhythm is saved.";
    });
  }

  return <section className={"cx-setup" + (hasReplacement ? " cx-panel" : "")} aria-label="Rhythm practice">
    {status.step_up_required && <p>Return to your workspace to verify your passkey before practicing again.</p>}
    {touchOnly && <p className="cx-notice">Open Cadence on a computer with a keyboard and mouse or trackpad to practice.</p>}

    {step !== "intro" && <div className="cx-round">
      <span role="status">{samples.length} of {total} rounds complete</span>
      <progress className="cx-round-meter" aria-label="Rounds completed" max={total} value={samples.length} />
    </div>}

    {step === "intro" && <>
      <p>Type a short phrase and glide your pointer across a track. Each of the {total} rounds gives Cadence a sample of your rhythm.</p>
      <p className="cx-muted">By starting, you agree to send the timing of your keystrokes and pointer movements for practice.</p>
      <div className="cx-actions">
        <Button variant="primary" disabled={!ready} onClick={startRound}>Agree and start practice</Button>
      </div>
    </>}

    {active && <div className="cx-stage" ref={editor}>
      <p className="cx-practice-signal" data-active={step !== "typing" || started} role="status">
        {step === "typing" ? (started ? "Recording key timing" : "Waiting for your first key")
          : step === "moving" ? "Listening for pointer movement" : "Checking with Cadence"}
      </p>
      {step === "typing" && <>
        <h3>Type at your usual pace</h3>
        <p className="cx-prompt" id="practice-prompt">{prompts[samples.length % prompts.length]}</p>
        <input ref={input} aria-label="Type your practice words" aria-describedby="practice-prompt practice-typing-help"
          autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={280}
          onKeyDown={keyDown} onKeyUp={keyUp} onBlur={() => round.current?.recording?.clearHeld()} />
        <p id="practice-typing-help" className="cx-muted">{progress === 100
          ? "Typing captured. The pointer track is next."
          : "Type the phrase by hand. If the meter needs more, type it again."}</p>
        <progress className="cx-progress" aria-label="Typing progress" max={100} value={progress} />
      </>}
      {step === "moving" && <>
        <h3 ref={heading} tabIndex={-1}>Give the track a glide</h3>
        <p>Move your pointer back and forth across the track until the meter fills.</p>
        <div className="cx-track" onPointerMove={move} aria-hidden="true">
          <i style={{ transform: `scaleX(${progress / 100})` }} /><span>←</span><span>→</span>
        </div>
        <progress className="cx-progress" aria-label="Mouse movement progress" max={100} value={progress} />
      </>}
    </div>}

    {error && <p role="alert" className="cx-notice cx-notice--warn">{error}</p>}
    {step === "between" && <>
      {!error && (samples.length > 0 ? <p className="cx-nice">Round {samples.length} is in the bag.</p>
        : <p>Start whenever you’re ready.</p>)}
      <div className="cx-actions">
        <Button ref={nextButton} variant="primary" disabled={!ready} onClick={startRound}>
          {error ? "Try this round again" : `Start round ${roundNumber}`}
        </Button>
      </div>
    </>}
    {step === "complete" && <>
      <h3>All {total} rounds are done!</h3>
      <p>Confirm with your passkey to save this rhythm to your account.</p>
      <div className="cx-actions">
        <Button ref={nextButton} variant="primary" disabled={!ready} onClick={save}>Finish with passkey</Button>
      </div>
    </>}
    {(active || hasReplacement || samples.length > 0) && <div className="cx-actions">
      {active && <Button onClick={() => resetRound()}>Cancel this round</Button>}
      {!active && hasReplacement && <Button disabled={busy} onClick={cancelEnrollment}>Back to my workspace</Button>}
      {!active && samples.length > 0 && <Button disabled={busy} onClick={() => {
        setSamples([]);
        setKeepStudyCopy(false);
        setError("");
        setStep("intro");
      }}>Clear my rounds</Button>}
    </div>}
    {!active && total === 5 && <details className="security-privacy">
      <summary>Study data options</summary>
      <label className="security-consent">
        <input type="checkbox" checked={keepStudyCopy} disabled={busy} onChange={(event) => setKeepStudyCopy(event.target.checked)} />
        <span>Keep an encrypted copy of my timing for consented study runs.</span>
      </label>
    </details>}
  </section>;
}
