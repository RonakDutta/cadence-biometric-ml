import Button from "./Button.jsx";

export default function LockScreen({ onVerify, busy }) {
	return (
		<section className="cx-lock" aria-labelledby="cx-lock-title">
			<h2 id="cx-lock-title">Let’s confirm it’s you</h2>
			<p>
				Your typing and mouse movement have looked different from your saved
				rhythm for a while, so Cadence closed your note as a precaution. This
				can happen when someone else is using your device, or when you switch
				keyboards or are simply tired.
			</p>
			<div className="cx-actions">
				<Button variant="primary" disabled={busy} onClick={onVerify}>
					Use my passkey
				</Button>
			</div>
			<p className="cx-fine">
				Your saved note stays safe and comes back after you verify. Anything you
				hadn’t saved won’t be kept.
			</p>
		</section>
	);
}
