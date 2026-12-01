import { pilotErrorMessage } from "./pilotPresentation.js";

export function evidenceHint(quality) {
	if (!quality?.keyboard && !quality?.pointer)
		return "Type in the note and move your mouse over it.";
	if (!quality?.keyboard) return "Type a few words in the note.";
	if (!quality?.pointer) return "Move your mouse over the note.";
	return "Try another check as you use the note.";
}

const monitoringStates = {
	off: {
		key: "paused",
		title: "Monitoring on hold",
		detail: "Checks will resume when the current action finishes.",
	},
	ready: {
		key: "ready",
		title: "Waiting for activity",
		detail: "Type in the note or move your pointer over it to start the next check.",
	},
	collecting: {
		key: "collecting",
		title: "Capturing your rhythm",
		detail: "Cadence is collecting key timing and pointer movement in this window.",
	},
	checking: {
		key: "checking",
		title: "Checking your rhythm",
		detail: "The window is closed. Waiting for the server’s result.",
	},
	hidden: {
		key: "paused",
		title: "Tab in the background",
		detail: "Monitoring resumes when you return to this tab.",
	},
	retrying: {
		key: "paused",
		title: "Trying again",
		detail: "Cadence couldn’t start a check. It will retry in a moment.",
	},
};

export function deriveProtection({
	status,
	monitoring,
	phase,
	ignoreLock = false,
}) {
	if (!status?.revision) {
		return {
			key: "learning",
			title: "Getting set up",
			detail: "Teach Cadence your rhythm to turn protection on.",
		};
	}
	if (status.step_up_required && !ignoreLock) {
		return {
			key: "verify",
			title: "Verify it’s you",
			detail: "Cadence needs your passkey before you can continue.",
		};
	}
	if (!monitoring) {
		return {
			key: "paused",
			title: "Monitoring is off",
			detail: "Turn on protection to see your typing and pointer signals as you work.",
		};
	}
	return monitoringStates[phase] ?? monitoringStates.ready;
}

const CHECK_LABELS = {
	genuine_like: { text: "Looked like you", tone: "ok" },
	uncertain: { text: "Couldn’t tell for sure", tone: "caution" },
	suspicious: { text: "Looked different from usual", tone: "caution" },
	insufficient: { text: "Not enough activity to check", tone: "idle" },
};
export function describeCheck(risk) {
	return CHECK_LABELS[risk] ?? CHECK_LABELS.insufficient;
}

const PASSKEY_LABELS = {
	required: "Asked you to verify with your passkey",
	requested: "Opened the passkey prompt",
	failed: "Passkey check didn’t pass",
	abandoned: "Passkey prompt was closed",
	verified: "Verified with your passkey",
};
export function describePasskeyOutcome(outcome) {
	return PASSKEY_LABELS[outcome] ?? "Passkey activity";
}

/* Everyday wording for errors while Cadence runs on its own. Anything not listed
   falls back to the shared messages, which research screens still use. */
const EVERYDAY_ERRORS = {
	risk_inference_busy:
		"Cadence is busy right now. It will try again as you keep working.",
	risk_inference_timeout:
		"That check took too long. Cadence will try again as you keep working.",
	risk_model_unavailable:
		"Checking is unavailable for now. Your passkey still protects sensitive actions.",
};
export function everydayError(error) {
	return EVERYDAY_ERRORS[error?.code] ?? pilotErrorMessage(error);
}
