import { useState, useRef } from "react";
import { useAuth } from "../auth.js";
import { Link } from "../router.jsx";
import PublicHeader from "../components/PublicHeader.jsx";

const steps = [
	{
		index: "01",
		title: "Bind a passkey",
		description:
			"Sign in with your password and register a passkey. It acts as your root credential for profile resets and step-up verification.",
	},
	{
		index: "02",
		title: "Enroll your cadence",
		description:
			"Type and move your pointer inside the practice area. Cadence extracts timing intervals while discarding the characters you type.",
	},
	{
		index: "03",
		title: "Run adaptive checks",
		description:
			"Active windows are scored against your baseline. Sustained drift restricts sensitive workspace actions until you confirm with a passkey.",
	},
];

export default function LandingPage() {
	const session = useAuth();
	const [telemetry, setTelemetry] = useState({
		dwellMs: 82,
		flightMs: 138,
		pointerVel: 290,
		activeStream: "standby",
		pulses: [38, 62, 45, 74, 51, 66, 40, 58, 70, 49, 63, 44],
	});
	const [sampleInput, setSampleInput] = useState("");
	const lastKeyUpRef = useRef(null);
	const keyDownMapRef = useRef({});
	const lastPointerRef = useRef(null);

	function pushPulse(value, max) {
		const normalized = Math.min(
			100,
			Math.max(16, Math.round((value / max) * 100)),
		);
		return normalized;
	}

	function handleKeyDown(e) {
		if (e.repeat) return;
		const now = performance.now();
		keyDownMapRef.current[e.code] = now;

		if (lastKeyUpRef.current !== null) {
			const flight = Math.min(999, Math.round(now - lastKeyUpRef.current));
			setTelemetry((prev) => ({
				...prev,
				flightMs: flight,
				activeStream: "keyboard",
				pulses: [...prev.pulses.slice(1), pushPulse(flight, 320)],
			}));
		}
	}

	function handleKeyUp(e) {
		const now = performance.now();
		const downTime = keyDownMapRef.current[e.code];
		lastKeyUpRef.current = now;

		if (downTime) {
			const dwell = Math.min(500, Math.max(18, Math.round(now - downTime)));
			delete keyDownMapRef.current[e.code];
			setTelemetry((prev) => ({
				...prev,
				dwellMs: dwell,
				activeStream: "keyboard",
				pulses: [...prev.pulses.slice(1), pushPulse(dwell, 190)],
			}));
		}
	}

	function handlePointerMove(e) {
		const now = performance.now();
		const prev = lastPointerRef.current;
		if (prev && now - prev.t > 120) {
			const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
			const vel = Math.min(2400, Math.round((dist / (now - prev.t)) * 1000));
			lastPointerRef.current = { x: e.clientX, y: e.clientY, t: now };
			setTelemetry((t) => {
				if (t.activeStream === "pointer" && Math.abs(t.pointerVel - vel) < 15) return t;
				return { ...t, pointerVel: vel, activeStream: "pointer" };
			});
		} else if (!prev) {
			lastPointerRef.current = { x: e.clientX, y: e.clientY, t: now };
		}
	}

	const dwellPct = Math.min(
		100,
		Math.max(10, Math.round((telemetry.dwellMs / 200) * 100)),
	);
	const flightPct = Math.min(
		100,
		Math.max(10, Math.round((telemetry.flightMs / 360) * 100)),
	);
	const pointerPct = Math.min(
		100,
		Math.max(8, Math.round((telemetry.pointerVel / 1400) * 100)),
	);

	return (
		<div className="public-page">
			<PublicHeader landing />

			<main id="main-content" tabIndex={-1}>
				<section
					className="public-wrap landing-intro"
					aria-labelledby="landing-title"
				>
					<div className="landing-copy">
						<p className="landing-scope">
							Continuous authentication · Passkey step-up
						</p>

						<h1 id="landing-title">
							Verify the session, <em>not just the login.</em>
						</h1>

						<p className="landing-lede">
							Cadence models keystroke timing and pointer dynamics during
							opted-in sessions. When behavior drifts from your baseline, a
							hardware passkey confirms it is still you.
						</p>

						<div className="public-actions">
							<Link
								className="public-button public-button-primary"
								to={session ? "/risk-pilot" : "/register"}
							>
								{session ? "Open security workspace" : "Create account"}
								<span aria-hidden="true">→</span>
							</Link>
							<a
								className="public-button public-button-secondary"
								href="#how-it-works"
							>
								Read architecture
							</a>
						</div>

						<dl className="landing-metrics" aria-label="System guarantees">
							<div>
								<dt>0 bytes</dt>
								<dd>Typed text stored</dd>
							</div>
							<div>
								<dt>WebAuthn</dt>
								<dd>Passkey recovery</dd>
							</div>
							<div>
								<dt>Opt-in</dt>
								<dd>Explicit capture</dd>
							</div>
						</dl>
					</div>

					<aside
						className="landing-capture"
						aria-labelledby="capture-heading"
						onPointerMove={handlePointerMove}
					>
						<header className="capture-header">
							<h2 id="capture-heading">Practice signal monitor</h2>
							<span
								className="capture-status"
								data-stream={telemetry.activeStream}
							>
								<i aria-hidden="true" />
								{telemetry.activeStream === "standby"
									? "standby"
									: `live · ${telemetry.activeStream}`}
							</span>
						</header>

						<div className="capture-body">
							<div className="pulse-strip" aria-hidden="true">
								{telemetry.pulses.map((height, idx) => (
									<span
										key={idx}
										className={
											idx === telemetry.pulses.length - 1 ? "is-latest" : ""
										}
										style={{ height: `${height}%` }}
									/>
								))}
							</div>

							<div className="telemetry-grid">
								<div className="telemetry-row">
									<div className="telemetry-label">
										<span>Key dwell</span>
										<code>{telemetry.dwellMs} ms</code>
									</div>
									<div className="telemetry-meter">
										<div style={{ width: `${dwellPct}%` }} />
									</div>
								</div>

								<div className="telemetry-row">
									<div className="telemetry-label">
										<span>Inter-key flight</span>
										<code>{telemetry.flightMs} ms</code>
									</div>
									<div className="telemetry-meter">
										<div style={{ width: `${flightPct}%` }} />
									</div>
								</div>

								<div className="telemetry-row">
									<div className="telemetry-label">
										<span>Pointer velocity</span>
										<code>{telemetry.pointerVel} px/s</code>
									</div>
									<div className="telemetry-meter">
										<div style={{ width: `${pointerPct}%` }} />
									</div>
								</div>
							</div>

							<div className="capture-sandbox">
								<label htmlFor="hero-cadence-test" className="sr-only">
									Sample typing box
								</label>
								<input
									id="hero-cadence-test"
									type="text"
									value={sampleInput}
									onChange={(e) => setSampleInput(e.target.value)}
									onKeyDown={handleKeyDown}
									onKeyUp={handleKeyUp}
									placeholder="Type a few words to test live timing..."
									autoComplete="off"
									spellCheck="false"
								/>
								{sampleInput && (
									<button
										type="button"
										className="capture-clear"
										onClick={() => setSampleInput("")}
									>
										Clear
									</button>
								)}
							</div>

							<p className="capture-footnote">
								<strong>Discarded at capture:</strong> key characters, words,
								and passwords never leave the input buffer.
							</p>
						</div>
					</aside>
				</section>

				<section
					id="how-it-works"
					className="landing-section"
					aria-labelledby="workflow-heading"
				>
					<div className="public-wrap">
						<div className="section-head">
							<span className="section-index">PROTOCOL</span>
							<h2 id="workflow-heading">How Cadence operates</h2>
						</div>

						<ol className="landing-steps">
							{steps.map(({ index, title, description }) => (
								<li key={title}>
									<span className="step-num">{index}</span>
									<h3>{title}</h3>
									<p>{description}</p>
								</li>
							))}
						</ol>
					</div>
				</section>

				<section
					id="security"
					className="public-wrap landing-details"
					aria-labelledby="privacy-heading"
				>
					<div className="detail-block">
						<span className="section-index">GOVERNANCE</span>
						<h2 id="privacy-heading">Profile control and lockout recovery</h2>
						<p>
							Recording starts only when you launch a practice sample or toggle
							workspace monitoring on. You can inspect, overwrite, or delete
							your behavioral profile at any time after a passkey check.
						</p>
						<p>
							In adaptive mode, sustained timing divergence locks high-risk
							actions until you complete a local passkey prompt.
						</p>
					</div>

					<div className="detail-block detail-block-study">
						<span className="section-index">DATASET STUDY</span>
						<h2 id="technology">Open participant benchmark</h2>
						<p>
							Contribute timing sessions without registering an account.
							Recordings stay inside browser storage until you inspect and
							export the JSON bundle yourself.
						</p>
						<Link className="public-text-link" to="/study">
							Launch participant study <span aria-hidden="true">→</span>
						</Link>
					</div>
				</section>
			</main>

			<footer className="public-footer">
				<div className="public-wrap footer-row">
					<span>Cadence · Behavioral Biometric Authentication</span>
					<span>Timing vectors only · Zero keystroke content</span>
				</div>
			</footer>
		</div>
	);
}
