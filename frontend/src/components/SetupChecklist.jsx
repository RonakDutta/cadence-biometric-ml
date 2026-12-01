import { useRef } from "react";
import Button from "./Button.jsx";

function PasskeyForm({ onRegister, busy }) {
	const password = useRef(null);
	const supported = Boolean(
		globalThis.PublicKeyCredential && globalThis.isSecureContext,
	);
	return (
		<form
			className="cx-step-body"
			onSubmit={(event) => {
				event.preventDefault();
				const value = password.current.value;
				password.current.value = "";
				onRegister(value);
			}}
		>
			<p>
				Use your device’s PIN, fingerprint, face or security key to confirm
				sensitive actions and unlock your session when Cadence asks.
			</p>
			{!supported && (
				<p className="cx-notice cx-notice--warn">
					This browser can’t create passkeys here. Use a current version of
					Chrome, Safari, Edge or Firefox on the site’s secure address.
				</p>
			)}
			<label className="cx-field">
				Your account password
				<input
					ref={password}
					type="password"
					autoComplete="current-password"
					required
				/>
			</label>
			<div className="cx-actions">
				<Button type="submit" variant="primary" disabled={busy}>
					Create passkey
				</Button>
			</div>
		</form>
	);
}

/* First-run guide: three steps, always in order. A locked step says what unlocks it. */
export default function SetupChecklist({
	status,
	busy,
	onRegisterPasskey,
	children,
}) {
	const hasPasskey = status.has_passkey;
	const hasRhythm = Boolean(status.revision);
	const steps = [
		{ title: "Create your passkey", state: hasPasskey ? "done" : "current" },
		{
			title: "Play the practice rounds",
			state: hasRhythm ? "done" : hasPasskey ? "current" : "locked",
		},
		{ title: "Turn on protection", state: hasRhythm ? "current" : "locked" },
	];
	return (
		<ol className="cx-steps" aria-label="Setup steps">
			{steps.map((step, index) => (
				<li
					key={step.title}
					className="cx-step"
					data-state={step.state}
					aria-current={step.state === "current" ? "step" : undefined}
				>
					<span className="cx-step-mark" aria-hidden="true">
						{step.state === "done" ? "✓" : index + 1}
					</span>
					<h2>
						{step.title}
						{step.state === "done" && <span className="sr-only"> (done)</span>}
					</h2>
					{index === 0 && step.state === "current" && (
						<PasskeyForm onRegister={onRegisterPasskey} busy={busy} />
					)}
					{index === 0 && step.state === "done" && (
						<div className="cx-step-body">
							<p className="cx-muted">Your passkey is ready.</p>
						</div>
					)}
					{index === 1 && step.state === "current" && (
						<div className="cx-step-body">{children}</div>
					)}
					{index === 1 && step.state === "locked" && (
						<div className="cx-step-body">
							<p className="cx-muted">Unlocks after you create your passkey.</p>
						</div>
					)}
					{index === 2 && (
						<div className="cx-step-body">
							<p className="cx-muted">
								{step.state === "locked"
								? "After practice, try a live check in your note."
								: "Turn it on from your workspace."}
							</p>
						</div>
					)}
				</li>
			))}
		</ol>
	);
}
