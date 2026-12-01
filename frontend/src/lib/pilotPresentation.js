export const observations = {
  genuine_like: { label: "Similar pattern", tone: "neutral", detail: "This window resembled the enrolled practice pattern." },
  suspicious: { label: "Different pattern", tone: "warning", detail: "This window differed from the enrolled practice pattern." },
  uncertain: { label: "Mixed evidence", tone: "warning", detail: "This window needs more context from the session." },
  insufficient: { label: "Insufficient evidence", tone: "warning", detail: "There was insufficient behavioral evidence. Include typing and pointer movement in the same window." },
};

export function resultGuidance({ observation, recommendation }) {
  if (recommendation === "step_up_suggested") {
    return "Recent eligible windows suggest an extra passkey check. This recommendation does not change your session access.";
  }
  if (observation === "insufficient") return "Try another practice window when both inputs are available.";
  if (recommendation === "low_risk") return "Recent eligible windows are similar to the enrolled pattern.";
  return "Collect more practice windows for a session recommendation.";
}

const requestMessages = {
  fresh_proof_required: "That security prompt expired or was already used. Start the action again for a fresh prompt.",
  invalid_passkey: "The server could not verify this passkey. Use the passkey registered for this account.",
  passkey_changed: "The registered passkey changed. Refresh the workspace and start again.",
  risk_inference_busy: "The assessment service is busy. Start a fresh practice window when you’re ready to retry.",
  risk_inference_timeout: "The assessment took too long. Start a fresh practice window to try again.",
  risk_model_unavailable: "Behavioral assessment is temporarily unavailable. Passkey-protected actions are still separate.",
  insufficient_evidence: "One or more samples lacked both required inputs. Clear the batch and record both streams in each sample.",
  profile_changed: "Your behavioral profile changed. Refresh the workspace before you continue.",
  rate_limited: "Too many attempts were made. Wait a moment before starting again.",
  timeout: "The server took too long to respond. Check the workspace before retrying.",
};

export function pilotErrorMessage(error) {
  if (requestMessages[error.code]) return requestMessages[error.code];
  if (error.name === "NotAllowedError" || error.name === "AbortError") {
    return "The passkey prompt ended before verification. If you cancelled or the authenticator timed out, start the action again.";
  }
  if (error.name === "InvalidStateError") return "This authenticator already has a matching credential. Use a different passkey for replacement.";
  if (error.name === "NotSupportedError" || error.name === "SecurityError") {
    return "This browser or origin does not support this passkey prompt. Open the workspace on its usual secure address.";
  }
  return error.message || "The security request could not be completed. Try again when the service is available.";
}
