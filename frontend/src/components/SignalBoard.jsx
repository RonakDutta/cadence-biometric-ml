import { useEffect, useState } from "react";

function Meter({ label, value, count, unit }) {
  return (
    <div className="cx-signal-meter">
      <div>
        <strong>{label}</strong>
        <span>{count} {unit}{count === 1 ? "" : "s"}</span>
      </div>
      <progress aria-label={label + " in this check"} max={100} value={value} />
    </div>
  );
}

/* Live view of the current check window. Shows only counts, never content. */
export default function SignalBoard({ phase, signal }) {
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (phase !== "collecting") {
      setSnapshot(null);
      return undefined;
    }
    const sample = () => setSnapshot(signal());
    sample();
    const timer = setInterval(sample, 200);
    return () => clearInterval(timer);
  }, [phase, signal]);
  return (
    <div className="cx-signal-board" data-phase={phase} aria-live="off">
      <div className="cx-signal-heading">
        <strong>This check</strong>
        {snapshot && <span className="cx-signal-timer">{snapshot.secondsLeft}s left</span>}
        {phase === "checking" && <span className="cx-signal-timer">Checking…</span>}
      </div>
      <Meter label="Typing" value={snapshot?.typing ?? 0} count={snapshot?.keyPairs ?? 0} unit="keystroke" />
      <Meter label="Mouse" value={snapshot?.movement ?? 0} count={snapshot?.pointerMoves ?? 0} unit="movement" />
    </div>
  );
}
