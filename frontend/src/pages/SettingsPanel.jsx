import Button from "../components/Button.jsx";

export default function SettingsPanel({
	status,
	locked,
	verifiedSummary,
	confirmRotate,
	setConfirmRotate,
	confirmDelete,
	setConfirmDelete,
	onTestPasskey,
	onReplacePasskey,
	onDeleteProfile,
	onPracticeAgain,
	research,
}) {
	const stepUp = status.step_up_required;
	const off = locked || stepUp;
	return (
		<>
			{stepUp && (
				<p className="cx-notice cx-notice--warn">
					Verify your passkey on the protection screen to unlock these settings.
				</p>
			)}

			<section className="cx-panel" aria-labelledby="passkey-title">
				<h2 id="passkey-title">Your passkey</h2>
				<p>
					{status.has_passkey
						? "Your passkey is ready. Cadence asks for it when something looks off, and before you change or delete your saved rhythm."
						: "You haven’t created a passkey yet. Finish setup to create one."}
				</p>
				{status.has_passkey && (
					<div className="cx-actions">
						<Button disabled={off} onClick={onTestPasskey}>
							Test my passkey
						</Button>
						<Button
							disabled={off}
							aria-expanded={confirmRotate}
							onClick={() => setConfirmRotate((previous) => !previous)}
						>
							Replace passkey
						</Button>
					</div>
				)}
				{confirmRotate && (
					<div className="cx-confirm">
						<p>
							Cadence asks for your current passkey first, then a second prompt
							creates the new one. Keep access to your current passkey until the
							new one is ready.
						</p>
						<div className="cx-actions">
							<Button
								variant="primary"
								disabled={off}
								onClick={onReplacePasskey}
							>
								Continue to replace
							</Button>
						</div>
					</div>
				)}
				{verifiedSummary && !stepUp && (
					<p className="cx-notice" role="status">
						Your passkey works.{" "}
						{verifiedSummary.biometric_enforcement === false
							? "Rhythm checks are advisory only on this server."
							: "Cadence will ask for it if your rhythm stops matching."}
					</p>
				)}
			</section>

			{status.revision && (
				<section className="cx-panel" aria-labelledby="rhythm-title">
					<h2 id="rhythm-title">Your saved rhythm</h2>
					<p>
						This is the typing and mouse pattern Cadence compares your sessions
						against. You can practice again to update it, or delete it.
					</p>
					{research && status.neural === "enrollment_required" && (
						<p className="cx-research-tag">
							Research: practice again to turn on the newer AI matches.
						</p>
					)}
					<div className="cx-actions">
						<Button disabled={off} onClick={onPracticeAgain}>
							Practice again
						</Button>
						<Button
							variant="danger"
							disabled={off || !status.has_passkey}
							aria-expanded={confirmDelete}
							onClick={() => setConfirmDelete((previous) => !previous)}
						>
							Delete my saved rhythm
						</Button>
					</div>
					{confirmDelete && (
						<div className="cx-confirm">
							<p>
								This deletes your saved rhythm and its check history. Your
								account and passkey stay. You’ll need to practice again before
								protection works.
							</p>
							<div className="cx-actions">
								<Button
									variant="danger"
									disabled={off}
									onClick={onDeleteProfile}
								>
									Yes, delete my rhythm
								</Button>
							</div>
						</div>
					)}
				</section>
			)}

			<section className="cx-panel" aria-labelledby="collect-title">
				<h2 id="collect-title">What Cadence collects</h2>
				<ul className="cx-records">
					<li>
						When you press and release keys, only while protection is on and
						you’re in your note
					</li>
					<li>How your mouse moves across your note</li>
					<li>Your saved rhythm and the outcome of recent checks</li>
					<li data-never>The letters, words or passwords you type</li>
				</ul>
			</section>
		</>
	);
}
