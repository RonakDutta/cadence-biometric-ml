import { useEffect, useState } from "react";
import Button from "./Button.jsx";

function SignalMeter({ label, value, count, unit, kind }) {
	return (
		<div className="cx-signal-meter" data-kind={kind}>
			<div>
				<strong>{label}</strong>
				<span>{count} {unit}{count === 1 ? "" : "s"}</span>
			</div>
			<progress aria-label={label + " evidence"} max={100} value={value} />
		</div>
	);
}

export function SignalBoard({ phase, readSignal }) {
	const active = phase === "collecting" || phase === "checking";
	const [snapshot, setSnapshot] = useState(null);

	useEffect(() => {
		if (!active) {
			setSnapshot(null);
			return;
		}
		const sample = () => setSnapshot(readSignal());
		sample();
		if (phase === "collecting") {
			const interval = setInterval(sample, 125);
			return () => clearInterval(interval);
		}
	}, [active, phase, readSignal]);

	const signal = active ? snapshot : null;
	return (
		<div className="cx-signal-board" data-phase={phase}>
			<div className="cx-signal-heading">
				<strong>Live input</strong>
				{signal && phase === "collecting" && (
					<span className="cx-signal-timer" role="timer">
						{signal.secondsLeft > 0 ? signal.secondsLeft + "s left" : "Window ended"}
					</span>
				)}
				{phase === "checking" && <span className="cx-signal-timer">Window closed</span>}
			</div>
			<SignalMeter label="Typing" kind="typing" value={signal?.typing ?? 0} count={signal?.keyPairs ?? 0} unit="key pair" />
			<SignalMeter label="Pointer" kind="pointer" value={signal?.movement ?? 0} count={signal?.pointerMoves ?? 0} unit="move" />
		</div>
	);
}

export default function ProtectionStatus({
	protection,
	monitoring,
	onToggle,
	disabled,
	lastCheck,
	checkHint,
	quality,
}) {
	return (
		<section
			className={`cx-status cx-status--${protection.key}`}
			aria-labelledby="cx-status-title"
		>
			<div role="status" className="cx-status-live">
				<div className="cx-status-state">
					<span className="cx-status-dot" aria-hidden="true" />
					<h2 id="cx-status-title">{protection.title}</h2>
				</div>
				<p className="cx-status-detail">{protection.detail}</p>
			</div>
			{lastCheck && (
				<div className="cx-status-last" data-tone={lastCheck.tone} role="status">
					<p><strong>Last check</strong> · {lastCheck.text}</p>
					{quality && (
						<p>{quality.key_pairs} key pairs · {quality.pointer_moves} pointer moves</p>
					)}
					{checkHint && <p>{checkHint}</p>}
				</div>
			)}
			{onToggle && (
				<div className="cx-actions">
					<Button
						variant={monitoring ? "secondary" : "primary"}
						disabled={disabled}
						onClick={onToggle}
					>
						{monitoring ? "Pause protection" : "Turn on protection"}
					</Button>
				</div>
			)}
			{onToggle && !monitoring && (
				<p className="cx-status-consent">
					Rhythm checks use keystroke timing and pointer movement in your note.
				</p>
			)}
		</section>
	);
}
