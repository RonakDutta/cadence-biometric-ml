import Button from "./Button.jsx";
import { describeCheck, describePasskeyOutcome } from "../lib/protection.js";
import { observations } from "../lib/pilotPresentation.js";

function time(value) {
	return new Date(value).toLocaleTimeString([], { timeStyle: "short" });
}

/* Plain sentences for everyone. Scores and counts show only when research tools are on. */
export default function RecentChecks({
	entries = [],
	stepUps = [],
	loading,
	error,
	onRefresh,
	research,
}) {
	const rows = [
		...entries
			.filter((entry) => observations[entry.observation])
			.map((entry) => {
				const check = describeCheck(entry.observation);
				const detail = research
					? `${entry.score == null ? "No score" : `Similarity ${entry.score.toFixed(3)}`}${entry.neural_score == null ? "" : `, neural ${entry.neural_score.toFixed(3)}`}, ${entry.quality?.key_pairs ?? 0} key pairs, ${entry.quality?.pointer_moves ?? 0} pointer moves`
					: null;
				return {
					at: entry.recorded_at,
					text: check.text,
					tone: check.tone,
					detail,
				};
			}),
		...stepUps.map((step) => ({
			at: step.recorded_at,
			text: describePasskeyOutcome(step.outcome),
			tone: "passkey",
		})),
	]
		.sort((a, b) => new Date(b.at) - new Date(a.at))
		.slice(0, 8);

	return (
		<section className="cx-recent cx-panel" aria-labelledby="cx-recent-title">
			<h2 id="cx-recent-title">Recent checks</h2>
			{loading && !rows.length && (
				<p role="status" className="cx-muted">
					Loading recent checks…
				</p>
			)}
			{error && (
				<p role="status" className="cx-muted">
					Recent checks are unavailable right now.
				</p>
			)}
			{!loading && !error && !rows.length && (
				<p className="cx-muted">
					Checks appear here once protection is on and you use your note.
				</p>
			)}
			{!!rows.length && (
				<ol className="cx-recent-list">
					{rows.map((row, index) => (
						<li key={row.at + index}>
							<span
								className={`cx-dot cx-dot--${row.tone}`}
								aria-hidden="true"
							/>
							<span>
								{row.text}
								{row.detail && <small>{row.detail}</small>}
							</span>
							<time dateTime={row.at}>{time(row.at)}</time>
						</li>
					))}
				</ol>
			)}
			{(error || rows.length > 0) && (
				<div className="cx-actions">
					<Button disabled={loading} onClick={onRefresh}>
						Refresh
					</Button>
				</div>
			)}
		</section>
	);
}
