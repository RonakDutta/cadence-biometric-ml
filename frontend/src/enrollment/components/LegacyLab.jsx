import { useEffect, useId, useRef } from "react";
import AuthenticatedHeader from "../../components/AuthenticatedHeader.jsx";
import { Link } from "../../router.jsx";
import "../styles/legacy-lab.css";

const LAB_PAGES = [
  { id: "enrollment", label: "Enrollment" },
  { id: "verification", label: "Verification" },
  { id: "continuous", label: "Continuous checks" },
];

export function LegacyLab({ active, title, titleId, description, children }) {
  return (
    <div className="legacy-lab">
      <AuthenticatedHeader active={active} />
      <main className="legacy-main" id="main-content">
        <nav className="legacy-nav" aria-label="Verification lab">
          {LAB_PAGES.map(({ id, label }) => (
            <Link key={id} to={"/" + id} aria-current={id === active ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <header className="legacy-intro">
          <p className="legacy-kicker">Legacy verification lab</p>
          <h1 id={titleId}>{title}</h1>
          <p>{description}</p>
        </header>
        <div className="legacy-layout">
          <div className="legacy-workspace">{children}</div>
          <aside className="legacy-guide" aria-labelledby="legacy-guide-title">
            <h2 id="legacy-guide-title">About the lab</h2>
            <p>This lab uses a separate practice profile and model. Use the security workspace for shadow assessments and passkey-protected actions.</p>
            <dl>
              <div>
                <dt>Capture scope</dt>
                <dd>While a recording is active, the lab collects keyboard timing and pointer movement in this tab. Enter only made-up text.</dd>
              </div>
              <div>
                <dt>Device support</dt>
                <dd>Use a physical keyboard and a mouse or trackpad. Touch alone will leave the sample incomplete.</dd>
              </div>
            </dl>
            <Link to="/risk-pilot">Open security workspace <span aria-hidden="true">↗</span></Link>
          </aside>
        </div>
      </main>
    </div>
  );
}

export function LegacyCapture({
  status, keyboardCount, mouseCount, keyboardMinimum, mouseMinimum,
  label, startLabel, finishLabel, disabled, showControl = true, onStart, onFinish,
}) {
  const zone = useRef(null);
  const help = useId();
  const running = status === "running";

  useEffect(() => {
    if (running) zone.current?.focus();
    else if (zone.current) zone.current.value = "";
  }, [running]);

  return (
    <div className="legacy-capture">
      <p id={help} className="legacy-muted">
        Start the capture, type a short made-up sentence, and move the pointer inside the practice field. Then finish the capture.
      </p>
      <div className="legacy-capture-heading">
        <span>Practice field</span>
        <span className="legacy-capture-state" data-active={running} role="status">
          {running ? "Recording active" : "Capture off"}
        </span>
      </div>
      <textarea
        ref={zone}
        rows={3}
        readOnly={!running}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-label={label}
        aria-describedby={help}
        placeholder={running ? "The blue train leaves at nine." : "Start capture to enable this field."}
      />
      <ul className="legacy-signals" aria-label="Capture signals">
        <li data-ready={keyboardCount >= keyboardMinimum}>
          <span>Keyboard</span><strong>{keyboardCount >= keyboardMinimum ? "Detected" : "Waiting"}</strong>
        </li>
        <li data-ready={mouseCount >= mouseMinimum}>
          <span>Pointer</span><strong>{mouseCount >= mouseMinimum ? "Detected" : "Waiting"}</strong>
        </li>
      </ul>
      {showControl && (
        <button
          type="button"
          className="legacy-button legacy-button-secondary"
          onClick={running ? onFinish : onStart}
          disabled={disabled}
        >
          {running ? finishLabel : startLabel}
        </button>
      )}
    </div>
  );
}

export function MissingSignals({ keyboard, pointer }) {
  return (
    <p className="legacy-message legacy-message-warning" role="alert">
      {keyboard && pointer
        ? "The sample needs both typing and pointer movement. Type a few words and move the pointer before finishing."
        : keyboard
          ? "Keyboard input was too short. Type a few words on a physical keyboard and move the pointer before finishing."
          : "Pointer activity was too short. Use a mouse or trackpad and move the pointer across the field before finishing."}
    </p>
  );
}

export function LegacyMeasurements({ result }) {
  if (!Number.isFinite(result?.distance) || !Number.isFinite(result?.threshold)) return null;
  return (
    <details className="legacy-measurements">
      <summary>Technical measurements</summary>
      <dl>
        <div><dt>Model distance</dt><dd>{result.distance.toFixed(4)}</dd></div>
        <div><dt>Decision threshold</dt><dd>{result.threshold.toFixed(4)}</dd></div>
      </dl>
      <p>Lower distances indicate a closer match to the practice profile. This comparison uses a development threshold.</p>
    </details>
  );
}
