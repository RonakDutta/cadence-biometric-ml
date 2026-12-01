import { useEffect, useRef, useState } from "react";
import { requestBrowserPilot } from "../api.js";
import { pilotErrorMessage } from "../lib/pilotPresentation.js";

export default function TakeoverControls({ token, post, run, setRun, monitoring, pause, setChanging,
  blocked, authorize, perform }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const details = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    requestBrowserPilot("/takeover", { token, signal: controller.signal }).then((reply) => {
      if (!controller.signal.aborted && reply.ok) setRun(reply.data);
    });
    return () => controller.abort();
  }, [token, setRun]);
  useEffect(() => { if (run && details.current) details.current.open = true; }, [run]);

  function download(result, prefix) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const anchor = Object.assign(document.createElement("a"), { href: url, download: `${prefix}-${result.run_id}.json` });
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportSequences() {
    perform("Verify your passkey to download consented study sequences.", async (signal) => {
      const { grant } = await authorize("study_export", signal);
      download(await post(token, "/takeover/sequences", { grant }, signal), "sequence");
      return "Study sequences downloaded.";
    });
  }

  async function mark(operation, body) {
    setBusy(true);
    setError("");
    const changesBoundary = ["start", "finish", "withdraw"].includes(operation);
    if (changesBoundary) { setChanging(true); pause(); }
    try {
      const result = await post(token, `/takeover/${operation}`, body);
      if (operation === "export") {
        download(result, "takeover");
      } else {
        setRun(result);
      }
    } catch (reason) {
      setError(pilotErrorMessage(reason));
    } finally {
      setBusy(false);
      if (changesBoundary) setChanging(false);
    }
  }

  return <details ref={details} className="security-privacy cadence-takeover">
    <summary>Record a takeover study</summary>
    <p>For a small study, sign in as each participant and collect eight checks while they use the note. Leave the takeover code blank if everyone works alone.</p>
    {!run ? <form className="security-passkey-form" onSubmit={(event) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      mark("start", { owner: values.get("owner"), takeover_actor: values.get("takeover") || null,
        split: values.get("split"), consent: true, sequence_consent: values.has("sequences") });
    }}>
      <label>Enrolled participant code<input name="owner" required pattern="p-[a-z0-9]{4,32}" placeholder="p-ownercode" /></label>
      <label>Takeover participant code <small>Optional</small>
        <input name="takeover" pattern="p-[a-z0-9]{4,32}" placeholder="p-guestcode" /></label>
      <label>Study split<select name="split"><option value="calibration">Calibration</option><option value="fit">Training</option>
        <option value="test">Held-out test</option></select></label>
      <label className="security-consent"><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
        <span>All assigned participants have agreed to this run and its score export.</span></label>
      <label className="security-consent"><input type="checkbox" name="sequences" />
        <span>Everyone also consents to encrypted timing sequence collection and a private export for model research.</span></label>
      <button type="submit" className="security-secondary" disabled={busy || monitoring || !agreed}>Start study run</button>
    </form> : <div>
      <p role="status">{run.ended_at ? "Run finished." : run.control ? "Recording a genuine-only control." : run.handover_at
        ? `Handover recorded at ${new Date(run.handover_at).toLocaleTimeString()}.` : "Run started. Record several genuine windows before marking the handover."}</p>
      {run.sequence_consent && !run.ended_at && <p>{run.genuine_windows} of 8 active checks from the enrolled person.</p>}
      <div className="security-actions">
        {!run.ended_at && !run.control && !run.handover_at && <button type="button" className="security-secondary"
          disabled={busy} onClick={() => mark("handover")}>Mark handover now</button>}
        {!run.ended_at && <button type="button" className="security-secondary" disabled={busy} onClick={() => mark("finish")}>Finish study run</button>}
        {run.ended_at && run.split !== "fit" && <button type="button" className="security-primary" disabled={busy}
          onClick={() => mark("export")}>Download study results</button>}
        {run.ended_at && run.sequence_consent && <button type="button" className="security-primary" disabled={busy || blocked}
          onClick={exportSequences}>Download study sequences</button>}
        <button type="button" className="security-danger" disabled={busy} onClick={() => mark("withdraw")}>Withdraw run</button>
      </div>
    </div>}
    {error && <p role="alert" className="security-notice error">{error}</p>}
  </details>;
}
