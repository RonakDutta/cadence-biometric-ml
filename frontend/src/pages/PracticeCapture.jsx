import { useEffect, useId, useRef, useState } from "react";
import { createTimingCapture, MAX_DURATION } from "../lib/browserTiming.js";

export default function PracticeCapture({
  beforeStart, onRecording, onActiveChange, disabled = false, label = "Start capture", instructions, showStatus = true,
}) {
  const capture = useRef(null);
  const timeout = useRef(null);
  const task = useRef(null);
  const context = useRef(null);
  const pending = useRef(null);
  const activeListener = useRef(onActiveChange);
  const helpId = useId();
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    activeListener.current = onActiveChange;
  }, [onActiveChange]);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
    clearTimeout(timeout.current);
    if (capture.current) activeListener.current?.(false);
    capture.current = null;
  }, []);

  function finish(keep) {
    if (!capture.current) return;
    const recording = keep ? capture.current.finish() : null;
    clearTimeout(timeout.current);
    capture.current = null;
    task.current?.reset();
    setActive(false);
    activeListener.current?.(false);
    if (keep && recording) onRecording(recording, context.current);
  }

  async function start() {
    if (disabled || pending.current || capture.current) return;
    const request = new AbortController();
    pending.current = request;
    setStarting(true);
    setError("");
    try {
      const ready = beforeStart ? await beforeStart(request.signal) : null;
      if (request.signal.aborted) return;
      if (ready === false) {
        setError("Capture could not start. Try again.");
        return;
      }
      context.current = ready;
      capture.current = createTimingCapture(performance.now());
      setActive(true);
      activeListener.current?.(true);
      timeout.current = setTimeout(() => finish(true), MAX_DURATION);
    } catch (reason) {
      if (!request.signal.aborted) setError(reason?.message || "Capture could not start. Try again.");
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setStarting(false);
      }
    }
  }

  function pointer(event, kind) {
    if (!event.isTrusted || !capture.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width && rect.height) {
      capture.current.pointer(kind, (event.clientX - rect.left) / rect.width,
        (event.clientY - rect.top) / rect.height, performance.now());
    }
  }

  return (
    <div className="practice-capture">
      <div className="pilot-controls">
        <button type="button" className={!active ? "practice-primary" : undefined}
          disabled={disabled || active || starting} onClick={start}>{label}</button>
        <button type="button" className={active ? "practice-primary" : undefined}
          disabled={!active} onClick={() => finish(true)}>Finish</button>
        <button type="button" disabled={!active} onClick={() => finish(false)}>Discard</button>
        {(showStatus || starting) && <span className="practice-status" role="status">
          {active ? "Recording this practice area" : starting ? "Preparing capture…" : "Capture off"}
        </span>}
      </div>
      {error && <p role="alert">{error}</p>}
      <form ref={task} className="pilot-task" onSubmit={(event) => event.preventDefault()}
        onPointerMove={(event) => pointer(event, "move")}
        onPointerDown={(event) => pointer(event, "press")}
        onKeyDown={(event) => {
          if (event.isTrusted && !event.repeat && !event.nativeEvent.isComposing) {
            capture.current?.keyDown(event.code, performance.now());
          }
        }}
        onKeyUp={(event) => {
          if (event.isTrusted) capture.current?.keyUp(event.code, performance.now());
        }}
        onBlur={() => capture.current?.clearHeld()}>
        <p className="practice-phrase">The blue train leaves at nine</p>
        <label>
          Practice phrase
          <input disabled={!active} autoComplete="off" autoCapitalize="off" spellCheck={false}
            aria-describedby={helpId} />
        </label>
        <p id={helpId}>{instructions || "Type the displayed phrase and move between the two pointer targets."}</p>
        <div className="pilot-controls">
          <button type="button" disabled={!active}>Left target</button>
          <button type="button" disabled={!active}>Right target</button>
        </div>
      </form>
    </div>
  );
}
