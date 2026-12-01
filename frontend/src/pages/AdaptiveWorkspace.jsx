import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { requestBrowserPilot } from "../api.js";
import Button from "../components/Button.jsx";
import LockScreen from "../components/LockScreen.jsx";
import ProtectionStatus, { SignalBoard } from "../components/ProtectionStatus.jsx";
import useRhythmMonitor from "../hooks/useRhythmMonitor.js";
import { capturePointer, isTypingEvent } from "../lib/browserTiming.js";
import {
	deriveProtection,
	describeCheck,
	evidenceHint,
	everydayError,
} from "../lib/protection.js";
const TakeoverControls = lazy(() => import("./TakeoverControls.jsx"));

function ResearchScores({ result, status }) {
	const matches = result?.neural_matches;
	const available =
		result &&
		(result.score != null ||
			result.neural_score != null ||
			result.neural_preview ||
			matches);
	if (!available) return null;
	return (
		<details className="rhythm-scores">
			<summary>Match scores for the last check</summary>
			{result.score != null && <p>Rhythm match: {result.score.toFixed(3)}</p>}
			{matches ? (
				<>
					<p>
						AI typing match:{" "}
						{matches.enrolled?.keyboard === false
							? "No typing reference"
							: (matches.keyboard?.toFixed(3) ?? "Needs more typing")}
					</p>
					<p>
						AI mouse match:{" "}
						{matches.enrolled?.pointer === false
							? "No mouse reference"
							: (matches.pointer?.toFixed(3) ?? "Needs more movement")}
					</p>
					<p>
						Combined AI match:{" "}
						{matches.fused == null
							? "Needs both inputs"
							: matches.fused.toFixed(3)}
					</p>
					<p>
						Experimental similarity scores. The public-data reference cutoff
						maps to 0.500.
					</p>
				</>
			) : (
				result.neural_score != null && (
					<p>
						{status.neural === "enforced"
							? "AI match"
							: "Experimental AI match"}
						: {result.neural_score.toFixed(3)}
					</p>
				)
			)}
			{result.neural_preview && (
				<p>
					Experimental{" "}
					{result.neural_preview.modality === "keyboard" ? "typing" : "mouse"}
					-only AI match: {result.neural_preview.score.toFixed(3)}
				</p>
			)}
			{status.neural_evidence === "synthetic-smoke" && (
				<p>The AI check learned from scripted practice data.</p>
			)}
		</details>
	);
}

export default function AdaptiveWorkspace({
	token,
	status,
	busy,
	touchOnly,
	post,
	authorize,
	perform,
	restore,
	onWindow,
	research = false,
	visible = true,
}) {
	const blocked = status.step_up_required;
	const duration = status.window_seconds * 1000;
	const [result, setResult] = useState(null);
	const [monitoring, setMonitoring] = useState(false);
	const [error, setError] = useState("");
	const [draft, setDraft] = useState("");
	const [scratch, setScratch] = useState("");
	const [ready, setReady] = useState(false);
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [study, setStudy] = useState(null);
	const [studyBusy, setStudyBusy] = useState(false);
	const activeSave = useRef(null);
	const onWindowRef = useRef(onWindow);
	onWindowRef.current = onWindow;

	useEffect(() => {
		setResult(null);
		setMonitoring(false);
		setScratch("");
	}, [status.revision]);

	// Study controls only exist while research tools are on, so a hidden run can't keep steering the monitor.
	useEffect(() => {
		if (!research) setStudy(null);
	}, [research]);

	useEffect(() => {
		if (blocked || !status.revision) {
			activeSave.current?.abort();
			setReady(false);
			setDraft("");
			return;
		}
		const controller = new AbortController();
		requestBrowserPilot("/workspace", {
			token,
			signal: controller.signal,
		}).then((reply) => {
			if (controller.signal.aborted) return;
			if (reply.ok) {
				setDraft(reply.data.note);
				setReady(true);
			} else {
				setError(reply.message || "Your note could not be opened.");
				if (reply.code === "session_step_up_required") onWindowRef.current();
			}
		});
		return () => {
			controller.abort();
			activeSave.current?.abort();
		};
	}, [token, blocked, status.revision, status.verified_at]);

	const scheduled = Boolean(study && !study.ended_at);
	const live =
		monitoring && Boolean(status.revision) && (!blocked || scheduled);
	const { phase, input, readSignal } = useRhythmMonitor({
		token,
		enabled: live && !busy && !studyBusy,
		scheduled,
		duration,
		post,
		onResult: (check) => {
			setResult(check);
			setError("");
			if (check.active_seconds > 0)
				setStudy((current) =>
					current && !current.handover_at && !current.ended_at
						? { ...current, genuine_windows: current.genuine_windows + 1 }
						: current,
				);
			onWindowRef.current(check);
		},
		onError: (reason) => {
			setError(everydayError(reason));
			if ([401, 409].includes(reason.status)) onWindowRef.current();
		},
	});

	async function save() {
		if (activeSave.current) return;
		const controller = new AbortController();
		activeSave.current = controller;
		setSaving(true);
		setSaved(false);
		setError("");
		try {
			await post(token, "/workspace", { note: draft }, controller.signal);
			if (!controller.signal.aborted) setSaved(true);
		} catch (reason) {
			if (!controller.signal.aborted) {
				setError(everydayError(reason));
				if (reason.code === "session_step_up_required") onWindowRef.current();
			}
		} finally {
			activeSave.current = null;
			setSaving(false);
		}
	}

	function key(event, down) {
		if (!isTypingEvent(event)) return;
		const capture = down ? input.current?.capture() : input.current?.current();
		if (!capture) return;
		if (down) capture.keyDown(event.code, performance.now());
		else capture.keyUp(event.code, performance.now());
	}

	function pointer(event, kind) {
		if (!event.isTrusted || event.pointerType === "touch") return;
		capturePointer(input.current?.capture(), event, kind);
	}

	const fieldDisabled = blocked ? !scheduled : !ready || busy;
	const change = blocked
		? setScratch
		: (text) => {
				setSaved(false);
				setDraft(text);
			};
	const value = blocked ? scratch : draft;
	const protection = deriveProtection({
		status,
		monitoring,
		phase,
		ignoreLock: scheduled,
	});
	const showNote = !blocked || scheduled;
	const lastCheck = result && describeCheck(result.observation);

	return (
		<div className="cx-workspace">
			{blocked && <LockScreen busy={busy} onVerify={restore} />}
			{showNote && (
				<ProtectionStatus
					protection={protection}
					monitoring={monitoring}
					lastCheck={lastCheck}
					checkHint={result?.observation === "insufficient" ? evidenceHint(result.quality) : null}
					quality={result?.quality}
					disabled={busy || studyBusy}
					onToggle={() => {
						setError("");
						setMonitoring(!monitoring);
					}}
				/>
			)}
			{touchOnly && (
				<p className="cx-notice">
					Protection needs a keyboard and a mouse or trackpad. Open Cadence on a
					computer to try it.
				</p>
			)}
			{showNote && (
				<section
					className="cx-note"
					aria-labelledby="note-title"
					onPointerMove={(event) => pointer(event, "move")}
					onPointerDown={(event) => pointer(event, "press")}
				>
					<h2 id="note-title">
						<label htmlFor="cadence-note">{blocked ? "Study scratchpad" : "Your note"}</label>
					</h2>
					<textarea
						id="cadence-note"
						rows={5}
						maxLength={2000}
						autoComplete="off"
						placeholder="A to-do list, a thought, or the best thing you ate today…"
						aria-describedby="note-help"
						value={value}
						disabled={fieldDisabled}
						onChange={(event) => change(event.target.value)}
						onKeyDown={(event) => key(event, true)}
						onKeyUp={(event) => key(event, false)}
						onBlur={() => input.current?.clearHeld()}
					/>
					<p className="cx-note-help" id="note-help">
						{!blocked && !ready
							? error ? "Your note is unavailable." : "Opening your note…"
							: monitoring
								? "Type here and move your pointer over this card. Watch both meters fill."
								: "Save this note to pick up where you left off next time."}
					</p>
					{visible && <SignalBoard phase={phase} readSignal={readSignal} />}
					{!blocked && (
						<div className="cx-actions">
							<Button
								variant="primary"
								disabled={!ready || saving || busy}
								onClick={save}
							>
								{saving ? "Saving…" : "Save note"}
							</Button>
							{saved && (
								<span role="status" className="cx-muted">
									Note saved.
								</span>
							)}
						</div>
					)}
				</section>
			)}
			{error && (
				<p role="alert" className="cx-notice cx-notice--warn">
					{error}
				</p>
			)}
			{research && (
				<div className="cx-panel cx-research">
					<p className="cx-research-tag">Research tools</p>
					<ResearchScores result={result} status={status} />
					<Suspense fallback={<p className="cx-muted" role="status">Opening research tools…</p>}>
						<TakeoverControls
							token={token}
							post={post}
							run={study}
							setRun={setStudy}
							monitoring={monitoring}
							pause={() => setMonitoring(false)}
							setChanging={setStudyBusy}
							blocked={blocked}
							authorize={authorize}
							perform={perform}
						/>
					</Suspense>
				</div>
			)}
		</div>
	);
}
