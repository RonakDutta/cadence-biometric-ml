import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { requestBrowserPilot } from "../api.js";
import { useAuth } from "../auth.js";
import AuthenticatedHeader from "../components/AuthenticatedHeader.jsx";
import Button from "../components/Button.jsx";
import RecentChecks from "../components/RecentChecks.jsx";
import SetupChecklist from "../components/SetupChecklist.jsx";
import {
	observations,
	pilotErrorMessage,
	resultGuidance,
} from "../lib/pilotPresentation.js";
import { prepareStudyRecording } from "../lib/studyCard.js";
import { Link } from "../router.jsx";
import PracticeCapture from "./PracticeCapture.jsx";
import AdaptiveWorkspace from "./AdaptiveWorkspace.jsx";
import "./browserPilot.css";

const RhythmSetup = lazy(() => import("./RhythmSetup.jsx"));
const SettingsPanel = lazy(() => import("./SettingsPanel.jsx"));
const signalBars = [25, 43, 35, 60, 88, 55, 74, 100, 65, 44, 61, 36, 22];

function PilotHero({ title, children }) {
	return (
		<div className="cx-pilot-hero">
			<div>
				<h1>{title}</h1>
				<p>{children}</p>
			</div>
			<div className="cx-pilot-signal" aria-hidden="true">
				{signalBars.map((height, index) => (
					<span key={index} style={{ height: height + "%" }} />
				))}
			</div>
		</div>
	);
}

const RESEARCH_KEY = "cadence.research";
function readResearch() {
	try {
		return localStorage.getItem(RESEARCH_KEY) === "1";
	} catch {
		return false;
	}
}

async function post(token, path, body, signal) {
	const response = await requestBrowserPilot(path, {
		token,
		method: "POST",
		body,
		signal,
	});
	if (response.ok) return response.data;
	const error = new Error(response.message || "");
	error.code = response.code;
	error.status = response.status;
	throw error;
}

async function ceremony(token, path, body, creation, signal, onAbandon) {
	const type = globalThis.PublicKeyCredential;
	const parse = creation
		? type?.parseCreationOptionsFromJSON
		: type?.parseRequestOptionsFromJSON;
	if (!parse || !globalThis.isSecureContext || !navigator.credentials) {
		throw new DOMException(
			"Passkeys are unavailable in this browser.",
			"NotSupportedError",
		);
	}
	const { options, ticket } = await post(
		token,
		path + "/options",
		body,
		signal,
	);
	const publicKey = parse.call(type, options);
	let credential;
	try {
		credential = await navigator.credentials[creation ? "create" : "get"]({
			publicKey,
			signal,
		});
		if (!credential?.toJSON)
			throw new DOMException(
				"The passkey prompt was cancelled.",
				"NotAllowedError",
			);
	} catch (error) {
		if (onAbandon) await onAbandon(ticket);
		throw error;
	}
	return post(
		token,
		path + "/verify",
		{ ticket, credential: credential.toJSON() },
		signal,
	);
}

function WorkspaceFact({ term, value, note }) {
	return (
		<div>
			<dt>{term}</dt>
			<dd>{value}</dd>
			<p>{note}</p>
		</div>
	);
}

function Activity({
	entries,
	loading,
	error,
	unavailable,
	onRefresh,
	adaptive,
	stepUps,
}) {
	return (
		<section
			className="security-section security-activity"
			id="session-activity"
			aria-labelledby="activity-title"
		>
			<div className="security-section-heading">
				<div>
					<h2 id="activity-title">Session activity</h2>
					<p>
						{adaptive
							? "Recent behavioral windows and passkey checks from this sign-in."
							: "Recent practice assessments from this sign-in and current profile."}
					</p>
				</div>
				<button
					type="button"
					className="security-secondary"
					onClick={onRefresh}
					disabled={loading}
				>
					Refresh activity
				</button>
			</div>
			{loading && <p role="status">Loading recent assessments…</p>}
			{error && (
				<p role="status" className="security-empty">
					Activity is temporarily unavailable. Try refreshing.
				</p>
			)}
			{!loading && !error && !entries.length && (
				<p className="security-empty">
					{unavailable
						? "Activity will appear after a compatible profile is enrolled and assessed."
						: "No practice assessments recorded for this session yet."}
				</p>
			)}
			{!!entries.length && (
				<ol className="security-activity-list">
					{entries.map(
						(
							{ observation, recorded_at, score, quality, neural_score },
							index,
						) => {
							const entry = observations[observation];
							if (!entry) return null;
							return (
								<li key={recorded_at + index}>
									<span
										className={"security-event-dot " + entry.tone}
										aria-hidden="true"
									/>
									<div>
										<strong>{entry.label}</strong>
										<span>
											{adaptive
												? `${score == null ? "No score" : `Similarity ${score.toFixed(3)}`}${neural_score == null ? "" : ` · Neural ${neural_score.toFixed(3)}`} · ${quality?.key_pairs ?? 0} key pairs · ${quality?.pointer_moves ?? 0} pointer moves`
												: "Behavioral assessment · Shadow mode"}
										</span>
									</div>
									<time dateTime={recorded_at}>
										{new Date(recorded_at).toLocaleString([], {
											dateStyle: "medium",
											timeStyle: "short",
										})}
									</time>
								</li>
							);
						},
					)}
				</ol>
			)}
			{adaptive && !!stepUps?.length && (
				<>
					<h3>Passkey checks</h3>
					<ol className="security-activity-list">
						{stepUps.map(({ outcome, recorded_at }, index) => (
							<li key={recorded_at + index}>
								<strong>
									{
										{
											required: "Verification required",
											requested: "Prompt requested",
											failed: "Verification failed",
											abandoned: "Prompt abandoned",
											verified: "Passkey verified",
										}[outcome]
									}
								</strong>
								<time dateTime={recorded_at}>
									{new Date(recorded_at).toLocaleTimeString()}
								</time>
							</li>
						))}
					</ol>
				</>
			)}
		</section>
	);
}

export default function BrowserRiskPage() {
	const { token } = useAuth();
	const password = useRef(null);
	const action = useRef(null);
	const statusRequest = useRef(null);
	const activityRequest = useRef(null);
	const enrollmentRevision = useRef(null);
	const [status, setStatus] = useState(null);
	const [statusError, setStatusError] = useState(null);
	const [timeline, setTimeline] = useState({
		entries: [],
		loading: false,
		error: false,
	});
	const [pending, setPending] = useState("");
	const [notice, setNotice] = useState(null);
	const [lastResult, setLastResult] = useState(null);
	const [consent, setConsent] = useState(false);
	const [selectedMode, setSelectedMode] = useState(null);
	const [recordings, setRecordings] = useState([]);
	const [activeCapture, setActiveCapture] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [confirmRotate, setConfirmRotate] = useState(false);
	const [verifiedSummary, setVerifiedSummary] = useState(null);
	const [view, setView] = useState("home");
	const [welcome, setWelcome] = useState(false);
	const [research, setResearch] = useState(readResearch);
	const mode = status?.revision ? selectedMode || "window" : "enroll";
	const touchOnly =
		window.matchMedia("(any-pointer: coarse)").matches &&
		!window.matchMedia("(any-pointer: fine)").matches;
	const locked = Boolean(pending || activeCapture);
	const adaptive = status?.mode === "adaptive";
	const firstRun = adaptive && !status?.revision;
	const retraining = adaptive && Boolean(status?.revision) && mode === "enroll";
	const wantActivity = adaptive && Boolean(status?.revision) && !retraining;

	const refresh = useCallback(
		async (quiet = false) => {
			if (quiet && statusRequest.current && !statusRequest.current.signal.aborted) return;
			statusRequest.current?.abort();
			const controller = new AbortController();
			statusRequest.current = controller;
			if (!quiet) setStatusError(null);
			const reply = await requestBrowserPilot("/status", {
				token,
				signal: controller.signal,
			});
			if (statusRequest.current === controller) statusRequest.current = null;
			if (controller.signal.aborted) return;
			if (reply.ok && ["shadow", "adaptive"].includes(reply.data?.mode)) {
				setStatus((current) => {
					const next = reply.data;
					const keys = Object.keys(next);
					return current && Object.keys(current).length === keys.length &&
						keys.every((key) => current[key] === next[key]) ? current : next;
				});
				setStatusError(null);
			} else if (quiet !== true || reply.status === 401) {
				setStatus(null);
				setStatusError(reply.status);
			}
		},
		[token],
	);

	const refreshActivity = useCallback(async () => {
		activityRequest.current?.abort();
		const controller = new AbortController();
		activityRequest.current = controller;
		setTimeline((current) => ({ ...current, loading: true, error: false }));
		const reply = await requestBrowserPilot("/activity", {
			token,
			signal: controller.signal,
		});
		if (controller.signal.aborted) return;
		const entries = reply.ok && reply.data?.observations;
		setTimeline({
			entries: Array.isArray(entries) ? entries : [],
			stepUps: reply.data?.step_ups,
			loading: false,
			error: !Array.isArray(entries),
		});
	}, [token]);

	useEffect(() => {
		refresh();
		const onFocus = () => {
			if (!action.current) refresh(true);
		};
		window.addEventListener("focus", onFocus);
		return () => {
			window.removeEventListener("focus", onFocus);
			statusRequest.current?.abort();
			activityRequest.current?.abort();
			action.current?.abort();
		};
	}, [refresh]);

	useEffect(() => {
		if (status?.revision && (!adaptive || wantActivity)) refreshActivity();
		else if (!status?.revision) {
			setTimeline({ entries: [], loading: false, error: false });
		}
		return () => activityRequest.current?.abort();
	}, [status?.revision, adaptive, wantActivity, refreshActivity]);

	useEffect(() => {
		if (!adaptive) return;
		const timer = setInterval(() => {
			if (!document.hidden && !action.current) refresh(true);
		}, 8_000);
		return () => clearInterval(timer);
	}, [adaptive, refresh]);

	function toggleResearch() {
		const next = !research;
		setResearch(next);
		try {
			localStorage.setItem(RESEARCH_KEY, next ? "1" : "0");
		} catch {
			/* storage unavailable: setting lasts for this visit */
		}
	}

	function updateProfile(revision) {
		statusRequest.current?.abort();
		setStatus((current) => ({ ...current, revision }));
		setRecordings([]);
		setLastResult(null);
		setSelectedMode(revision ? "window" : "enroll");
	}

	async function perform(label, operation) {
		if (action.current) return;
		const controller = new AbortController();
		action.current = controller;
		setPending(label);
		setNotice(null);
		try {
			const message = await operation(controller.signal);
			if (message && !controller.signal.aborted)
				setNotice({ message, kind: "success" });
		} catch (error) {
			if (!controller.signal.aborted) {
				setNotice({ kind: "error", message: pilotErrorMessage(error) });
				if (
					[
						"profile_changed",
						"passkey_changed",
						"session_step_up_required",
						"session_check_changed",
					].includes(error.code)
				)
					refresh();
			}
		} finally {
			if (action.current === controller) action.current = null;
			if (!controller.signal.aborted) setPending("");
		}
	}

	const authorize = (purpose, signal) =>
		ceremony(token, "/step-up/" + purpose, undefined, false, signal);

	async function restore() {
		await perform(
			"Verify your passkey to resume this session.",
			async (signal) => {
				try {
					await ceremony(
						token,
						"/step-up/session_restore",
						undefined,
						false,
						signal,
						async (ticket) => {
							await post(token, "/step-up/session_restore/abandon", {
								ticket,
							}).catch(() => {});
						},
					);
					return "Passkey verified. Session access restored.";
				} finally {
					refresh();
					if (wantActivity) refreshActivity();
				}
			},
		);
	}

	function submitProfile() {
		perform(
			"Complete the passkey prompt to save your profile.",
			async (signal) => {
				const { grant } = await authorize("profile_write", signal);
				const result = await post(
					token,
					"/profile",
					{
						grant,
						expected_revision: enrollmentRevision.current,
						recordings,
						consent: true,
					},
					signal,
				);
				updateProfile(result.revision);
				return "Behavioral profile saved for shadow scoring. Enrollment means samples were saved.";
			},
		);
	}

	function registerPasskey(credentialPassword) {
		perform(
			"Complete the browser prompt to register your passkey.",
			async (signal) => {
				await ceremony(
					token,
					"/passkey",
					{ password: credentialPassword },
					true,
					signal,
				);
				await refresh();
				return "Passkey registered.";
			},
		);
	}

	function testPasskey() {
		setVerifiedSummary(null);
		perform("Verify your passkey to test it.", async (signal) => {
			const { grant } = await authorize("security_summary", signal);
			const result = await post(token, "/security-summary", { grant }, signal);
			if (result.step_up !== "passkey_verified")
				throw new Error("Passkey verification could not be confirmed.");
			setVerifiedSummary(result);
		});
	}

	function replacePasskey() {
		perform(
			"Verify your current passkey, then create the replacement.",
			async (signal) => {
				const { grant } = await authorize("passkey_rotate", signal);
				await ceremony(token, "/passkey/rotate", { grant }, true, signal);
				setConfirmRotate(false);
				setVerifiedSummary(null);
				return "Passkey replaced.";
			},
		);
	}

	function deleteProfile() {
		perform(
			"Verify your passkey to delete your saved rhythm.",
			async (signal) => {
				const { grant } = await authorize("profile_delete", signal);
				await post(token, "/profile/delete", { grant }, signal);
				updateProfile(null);
				setConfirmDelete(false);
				setView("home");
				return adaptive
					? "Your saved rhythm and its check history were deleted."
					: "Pilot templates and associated scores deleted.";
			},
		);
	}

	function record(recording, context) {
		if (mode === "enroll") {
			const quality = prepareStudyRecording(recording, "desktop", true);
			if (!quality.keep) {
				const missing =
					!quality.keyboardQualified && !quality.pointerQualified
						? "Type the phrase and move between the targets"
						: !quality.keyboardQualified
							? "Type the full practice phrase"
							: "Move between the two targets several times";
				setNotice({
					kind: "error",
					message:
						"Sample wasn’t saved. " + missing + ", then finish the capture.",
				});
				return;
			}
			setNotice(null);
			if (!recordings.length) enrollmentRevision.current = status.revision;
			setRecordings((previous) =>
				previous.length < 12 ? [...previous, recording] : previous,
			);
			return;
		}
		setLastResult(null);
		perform("Assessing this completed window…", async (signal) => {
			const result = await post(
				token,
				"/window",
				{ ticket: context.ticket, recording, consent: true },
				signal,
			);
			setLastResult(result);
			refreshActivity();
		});
	}

	const messages = (
		<div className="security-messages" aria-live="polite">
			{pending && (
				<p role="status" className="cx-notice">
					{pending}
				</p>
			)}
			{notice && (
				<p
					role={notice.kind === "error" ? "alert" : "status"}
					className={
						"cx-notice" + (notice.kind === "error" ? " cx-notice--warn" : "")
					}
				>
					{notice.message}
				</p>
			)}
		</div>
	);

	const loadError = statusError !== null && (
		<div className="cx-panel cx-notice cx-notice--warn" role="alert">
			<p>
				{statusError === 404
					? "Cadence isn’t enabled on this server."
					: "Cadence couldn’t load. Check your connection and try again."}
			</p>
			<div className="cx-actions">
				<Button onClick={() => refresh()}>Try again</Button>
				<Link to="/study">Open the local participant study</Link>
			</div>
		</div>
	);

	const lastObservation = lastResult && observations[lastResult.observation];

	if (!status) {
		return (
			<>
				<AuthenticatedHeader active="riskPilot" legacyAvailable={false} />
				<main className="cx-app cx-pilot" id="main-content">
					<PilotHero title="Your protection">Your Cadence session workspace.</PilotHero>
					{loadError || (
						<p className="cx-panel cx-muted" role="status">Opening your workspace…</p>
					)}
				</main>
			</>
		);
	}

	/* ---------- Adaptive (the product people use) ---------- */
	if (adaptive) {
		const title = firstRun
			? "Find your rhythm"
			: retraining
				? "Practice again"
				: view === "settings"
					? "Settings and privacy"
					: "Your protection";
		const lede = firstRun
			? "Set up a passkey, play a few practice rounds, then try a rhythm check."
			: retraining
				? "Run through a fresh set of practice rounds to update your saved rhythm."
				: view === "settings"
					? "Manage your passkey and choose what Cadence keeps."
					: "A little typing and pointer movement give Cadence a rhythm to check.";
		const practice = (
			<Suspense fallback={<p className="cx-muted" role="status">Opening practice…</p>}>
				<RhythmSetup
					key={status.revision ?? "new"}
					token={token}
					status={status}
					busy={Boolean(pending)}
					touchOnly={touchOnly}
					post={post}
					authorize={authorize}
					perform={perform}
					onEnrollmentCapture={setActiveCapture}
					cancelEnrollment={() => {
						setSelectedMode("window");
						setView("home");
					}}
					onProfile={(revision) => {
						if (firstRun) setWelcome(true);
						updateProfile(revision);
						setView("home");
						refresh();
					}}
				/>
			</Suspense>
		);

		return (
			<>
				<AuthenticatedHeader active="riskPilot" legacyAvailable={false} />
				<main className="cx-app cx-pilot" id="main-content">
					<PilotHero title={title}>{lede}</PilotHero>
					{!firstRun && !retraining && (
						<div className="cx-tabs">
							<button
								type="button"
								aria-current={view === "home" ? "page" : undefined}
								onClick={() => setView("home")}
							>
								Protection
							</button>
							<button
								type="button"
								aria-current={view === "settings" ? "page" : undefined}
								onClick={() => setView("settings")}
							>
								Settings and privacy
							</button>
						</div>
					)}
					{messages}
					{firstRun && (
						<SetupChecklist
							status={status}
							busy={Boolean(pending)}
							onRegisterPasskey={registerPasskey}
						>
							{practice}
						</SetupChecklist>
					)}
					{retraining && practice}
					{!firstRun && !retraining && (
						<>
							<div hidden={view !== "home"} className="cx-home">
								{welcome && (
									<section className="cx-panel" aria-labelledby="welcome-title">
										<h2 id="welcome-title">Ready for your first check</h2>
										<p>Turn on protection, then try typing and moving your pointer in the note. Each check uses about {status.window_seconds} seconds of activity. If the session needs verification, Cadence will ask for your passkey.</p>
										<div className="cx-actions">
											<Button onClick={() => setWelcome(false)}>Got it</Button>
										</div>
									</section>
								)}
								<AdaptiveWorkspace
									token={token}
									status={status}
									visible={view === "home"}
									busy={Boolean(pending)}
									touchOnly={touchOnly}
									post={post}
									authorize={authorize}
									perform={perform}
									restore={restore}
									research={research}
									onWindow={(result) => {
										if (!result) {
											refresh(true);
											return;
										}
										statusRequest.current?.abort();
										setStatus(
											(current) =>
												current && {
													...current,
													risk: result.risk,
													step_up_required: result.step_up_required,
												},
										);
										if (wantActivity) refreshActivity();
									}}
								/>
								<RecentChecks
									{...timeline}
									research={research}
									onRefresh={refreshActivity}
								/>
							</div>
							{view === "settings" && (
								<Suspense fallback={<p className="cx-panel cx-muted" role="status">Opening settings…</p>}>
								<SettingsPanel
									status={status}
									locked={locked}
									verifiedSummary={verifiedSummary}
									confirmRotate={confirmRotate}
									setConfirmRotate={setConfirmRotate}
									confirmDelete={confirmDelete}
									setConfirmDelete={setConfirmDelete}
									onTestPasskey={testPasskey}
									onReplacePasskey={replacePasskey}
									onDeleteProfile={deleteProfile}
									onPracticeAgain={() => {
										setSelectedMode("enroll");
										setLastResult(null);
									}}
									research={research}
								/>
								</Suspense>
							)}
						</>
					)}
					<footer className="cx-footer">
						<p>
							Rhythm checks use timing and pointer motion. Saving a note is a separate action.
						</p>
						<button
							type="button"
							className="cx-linkbutton"
							aria-pressed={research}
							onClick={toggleResearch}
						>
							Research tools: {research ? "on" : "off"}
						</button>
					</footer>
				</main>
			</>
		);
	}

	/* ---------- Shadow mode ---------- */
	return (
		<>
			<AuthenticatedHeader active="riskPilot" legacyAvailable />
			<main className="security-workspace cx-pilot" id="main-content">
				<div className="security-intro">
					<div>
						<h1>Rhythm practice lab</h1>
						<p>Try a practice check, see how it scored, and manage your passkey.</p>
					</div>
					<a
						href="#session-activity"
						className="security-secondary security-jump"
					>
						View session activity <span aria-hidden="true">↓</span>
					</a>
				</div>
				<aside className="security-mode" aria-label="Behavioral scoring policy">
					<span className="security-mode-dot" aria-hidden="true" />
					<div>
						<strong>Shadow mode</strong>
						<p>
							Practice assessments are advisory. Sensitive actions require a
							separate passkey check.
						</p>
					</div>
				</aside>
				<dl className="security-overview">
					<WorkspaceFact
						term="Current session"
						value={status.step_up_required ? "Restricted" : "Signed in"}
						note={
							status?.verified_at
								? "Passkey verified at " +
									new Date(status.verified_at).toLocaleTimeString()
								: "Account session"
						}
					/>
					<WorkspaceFact
						term="Passkey"
						value={status.has_passkey ? "Registered" : "Setup needed"}
						note="Verifies sensitive actions"
					/>
					<WorkspaceFact
						term="Behavioral profile"
						value={
							status?.revision
								? "Enrolled"
								: status?.model_ready
									? "Not enrolled"
									: "Unavailable"
						}
						note={
							status?.sample_count
								? `${status.sample_count} qualified samples`
								: status?.revision
									? "Ready to use"
									: "Complete practice to set up"
						}
					/>
					<WorkspaceFact
						term="What you need"
						value="Keyboard and mouse"
						note="A trackpad works too"
					/>
				</dl>
				{messages}
				{loadError}
				{status && (
					<div className="security-grid">
						<section
							className="security-section security-capture"
							aria-labelledby="practice-title"
						>
							<div className="security-section-heading">
								<div>
									<h2 id="practice-title">
										{mode === "enroll"
											? "Behavioral enrollment"
											: "Practice assessment"}
									</h2>
									<p>
										{mode === "enroll"
											? "Build a reference from qualified practice samples."
											: "Submit one practice window to compare with your current profile."}
									</p>
								</div>
								<span
									role="status"
									className={
										"security-indicator" + (activeCapture ? " is-active" : "")
									}
								>
									<span aria-hidden="true" />
									{activeCapture ? "Capture active" : "Capture off"}
								</span>
							</div>
							{status.evidence === "synthetic-smoke" && (
								<p className="security-notice info">
									This pilot uses a synthetic test model. Its assessments are
									for software demonstration.
								</p>
							)}
							{!status.model_ready && (
								<p className="security-notice error">
									Behavioral assessment is temporarily unavailable. You can
									still manage your passkey.
								</p>
							)}
							{touchOnly && (
								<p className="security-notice info">
									This device reports touch input. You can manage your account
									here. Practice scoring needs a physical keyboard and pointer.
								</p>
							)}
							{status.model_ready && !status.has_passkey && (
								<p className="security-notice info">
									<a href="#passkey-management">Set up your passkey</a> before
									saving a behavioral profile.
								</p>
							)}
							<details className="security-privacy">
								<summary>What does Cadence collect?</summary>
								<p>
									Behavioral biometrics measure how you type and move a pointer.
									Cadence collects timing and pointer movement only in the
									practice area you start. Typed text and passwords are
									excluded. The server saves the enrolled reference and recent
									assessment outcomes.
								</p>
							</details>
							<label className="security-consent">
								<input
									type="checkbox"
									checked={consent}
									disabled={locked}
									onChange={(event) => {
										setConsent(event.target.checked);
										if (!event.target.checked) setRecordings([]);
									}}
								/>
								<span>
									I agree to send practice timing and pointer movement for
									shadow scoring.
								</span>
							</label>
							<label className="security-select">
								Capture purpose
								<select
									disabled={locked}
									value={mode}
									onChange={(event) => {
										setSelectedMode(event.target.value);
										setLastResult(null);
										setNotice(null);
									}}
								>
									<option value="enroll">Enrollment samples</option>
									<option value="window" disabled={!status.revision}>
										Shadow score window
									</option>
								</select>
							</label>
							{mode === "enroll" && (
								<div className="security-progress">
									<label htmlFor="security-progress">
										{recordings.length} recorded of{" "}
										{status.minimum_samples ?? "–"} required
									</label>
									<progress
										id="security-progress"
										max={status.minimum_samples || 1}
										value={Math.min(
											recordings.length,
											status.minimum_samples || 1,
										)}
									/>
								</div>
							)}
							<PracticeCapture
								key={mode + String(consent)}
								onActiveChange={setActiveCapture}
								showStatus={false}
								disabled={
									!consent ||
									!status.model_ready ||
									Boolean(pending) ||
									(mode === "window"
										? !status.revision
										: !status.has_passkey || recordings.length >= 12)
								}
								beforeStart={
									mode === "window"
										? async (signal) => {
												try {
													return await post(
														token,
														"/window/options",
														undefined,
														signal,
													);
												} catch (error) {
													throw new Error(pilotErrorMessage(error));
												}
											}
										: undefined
								}
								onRecording={record}
							/>
							{mode === "enroll" && (
								<div className="security-actions">
									<button
										type="button"
										className="security-primary"
										disabled={
											locked ||
											!consent ||
											!status.has_passkey ||
											!status.model_ready ||
											recordings.length < status.minimum_samples
										}
										onClick={submitProfile}
									>
										{status.revision
											? "Replace profile with passkey"
											: "Enroll with passkey"}
									</button>
									<button
										type="button"
										className="security-secondary"
										disabled={locked || !recordings.length}
										onClick={() => {
											setRecordings([]);
											setNotice(null);
										}}
									>
										Clear samples
									</button>
								</div>
							)}
							{lastObservation && (
								<div
									className={"security-result " + lastObservation.tone}
									role="status"
								>
									<strong>{lastObservation.label}</strong>
									<p>{lastObservation.detail}</p>
									<p>{resultGuidance(lastResult)}</p>
								</div>
							)}
							<p className="security-caption">
								Only this practice area records activity during a capture.
								Enrollment does not validate identity.
							</p>
						</section>
						<div className="security-side">
							<section
								className="security-section"
								id="passkey-management"
								aria-labelledby="passkey-title"
							>
								<h2 id="passkey-title">Passkey</h2>
								<p>
									Confirm the browser prompt with your device PIN, fingerprint,
									face, or security key.
								</p>
								{!status.has_passkey ? (
									<form
										className="security-passkey-form"
										onSubmit={(event) => {
											event.preventDefault();
											const credentialPassword = password.current.value;
											password.current.value = "";
											registerPasskey(credentialPassword);
										}}
									>
										<label>
											Confirm account password
											<input
												ref={password}
												type="password"
												autoComplete="current-password"
												required
											/>
										</label>
										<button
											type="submit"
											className="security-primary"
											disabled={locked}
										>
											Register passkey
										</button>
									</form>
								) : (
									<>
										<p className="security-credential-state">
											<span aria-hidden="true">✓</span> A passkey is registered.
										</p>
										<div className="security-actions">
											<button
												type="button"
												className="security-secondary"
												disabled={locked || status.step_up_required}
												onClick={testPasskey}
											>
												Open security summary
											</button>
											<button
												type="button"
												className="security-secondary"
												disabled={locked || status.step_up_required}
												onClick={() =>
													setConfirmRotate((previous) => !previous)
												}
												aria-expanded={confirmRotate}
											>
												Replace passkey
											</button>
										</div>
										{confirmRotate && (
											<div className="security-confirm">
												<p>
													Verify the current passkey first. Register a different
													credential in the second prompt.
												</p>
												<button
													type="button"
													className="security-primary"
													disabled={locked || status.step_up_required}
													onClick={replacePasskey}
												>
													Continue passkey replacement
												</button>
											</div>
										)}
										{verifiedSummary && !status.step_up_required && (
											<div
												className="security-confirm security-verified"
												role="status"
											>
												<strong>Security summary opened</strong>
												<p>
													Passkey verified for this action.{" "}
													{verifiedSummary.biometric_enforcement === false
														? "Behavioral scoring remains advisory."
														: "Adaptive session checks are active."}
												</p>
											</div>
										)}
									</>
								)}
								{confirmRotate && (
									<p className="security-caption">
										Keep access to your current passkey until the replacement is
										ready.
									</p>
								)}
							</section>
							<section
								className="security-section"
								aria-labelledby="profile-title"
							>
								<h2 id="profile-title">Behavioral profile</h2>
								<p>
									{status.revision
										? "Your current profile is available for practice assessments."
										: "Enroll a profile to start behavioral scoring."}
								</p>
								{status.revision && (
									<button
										type="button"
										className="security-secondary"
										disabled={locked || status.step_up_required}
										onClick={() => {
											setSelectedMode("enroll");
											setLastResult(null);
											document
												.getElementById("practice-title")
												?.scrollIntoView();
										}}
									>
										Prepare replacement samples
									</button>
								)}
								<button
									type="button"
									className="security-danger"
									disabled={
										locked || !status.has_passkey || status.step_up_required
									}
									aria-expanded={confirmDelete}
									onClick={() => setConfirmDelete((previous) => !previous)}
								>
									Delete pilot profiles
								</button>
								{confirmDelete && (
									<div className="security-confirm">
										<p>
											Delete enrolled pilot profiles and associated assessments.
											Your account and passkey stay active.
										</p>
										<button
											type="button"
											className="security-danger"
											disabled={locked || status.step_up_required}
											onClick={deleteProfile}
										>
											Confirm profile deletion
										</button>
									</div>
								)}
							</section>
						</div>
					</div>
				)}
				<Activity
					{...timeline}
					adaptive={false}
					unavailable={!status?.revision}
					onRefresh={() => {
						if (status?.revision) refreshActivity();
						else refresh();
					}}
				/>
			</main>
		</>
	);
}
