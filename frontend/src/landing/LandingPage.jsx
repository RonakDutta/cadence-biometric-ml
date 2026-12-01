import { useState, useRef } from "react";
import { useAuth } from "../auth.js";
import { Link } from "../router.jsx";
import PublicHeader from "../components/PublicHeader.jsx";

const steps = [
	{
		index: "01",
		title: "Create a passkey",
		description:
			"Your device’s fingerprint, face, PIN or security key. Cadence asks for it only when something looks off.",
	},
	{
		index: "02",
		title: "Write for two minutes",
		description:
			"Type and use your mouse as you normally do. Cadence learns your rhythm from timing alone, never from what you write.",
	},
	{
		index: "03",
		title: "Work as usual",
		description:
			"Cadence keeps checking in the background. If someone else takes over, or the session sits idle, it asks for your passkey.",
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
							Protection that lasts after sign-in
						</p>

						<h1 id="landing-title">
							Your password opens the door. <em>Cadence notices who walks through.</em>
						</h1>

						<p className="landing-lede">
							If you step away from a signed-in computer, someone else can carry
							on as you. Cadence learns the rhythm of your typing and mouse, and
							asks for your passkey when the person at the keyboard doesn’t match.
						</p>

						<div className="public-actions">
							<Link
								className="public-button public-button-primary"
								to={session ? "/app" : "/register"}
							>
								{session ? "Open Cadence" : "Get started"}
								<span aria-hidden="true">→</span>
							</Link>
							<a
								className="public-button public-button-secondary"
								href="#how-it-works"
							>
								How it works
							</a>
						</div>

						<dl className="landing-metrics" aria-label="At a glance">
							<div>
								<dt>No text</dt>
								<dd>Only timing is used</dd>
							</div>
							<div>
								<dt>Passkey</dt>
								<dd>The only way to unlock</dd>
							</div>
							<div>
								<dt>15 seconds</dt>
								<dd>Between checks</dd>
							</div>
						</dl>
					</div>

					<aside
						className="landing-capture"
						aria-labelledby="capture-heading"
						onPointerMove={handlePointerMove}
					>
						<header className="capture-header">
							<h2 id="capture-heading">Try it: your timing, live</h2>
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
								<strong>Nothing you type is sent.</strong> This demo runs only in
								your browser.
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
							
							<h2 id="workflow-heading">How it works</h2>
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
						
						<h2 id="privacy-heading">Your privacy, your control</h2>
						<p>
							Cadence uses when keys go down and up and how the pointer moves.
							It never sees which keys you press, what you write, or anything
							typed in a password field. You can teach it again or delete your
							saved rhythm at any time.
						</p>
						<p>
							A mismatch never locks you out for good: your passkey always
							unlocks the session, and one-time recovery codes cover a lost
							passkey.
						</p>
					</div>

					<div className="detail-block">
						<h2 id="limits-heading">What it can and can’t do</h2>
						<p>
							Cadence is built to notice a different person using your
							signed-in session. It is a second check, not a replacement for
							your password, and it is still being evaluated with real users.
						</p>
					</div>
				</section>
			</main>

			<footer className="public-footer">
				<div className="public-wrap footer-row">
					<span>Cadence · Continuous session protection</span>
					<span>Timing only · Never what you type</span>
				</div>
			</footer>
		</div>
	);
}
