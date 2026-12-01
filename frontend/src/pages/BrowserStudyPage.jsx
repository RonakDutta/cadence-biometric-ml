import { useEffect, useRef, useState } from "react";
import PracticeCapture from "./PracticeCapture.jsx";
import { downloadJsonFile } from "../lib/sessionExport.js";
import { conditions, parseStudyCard, prepareStudyRecording } from "../lib/studyCard.js";
import "./browserPilot.css";
import "./browserStudy.css";

const participantId = /^p-[a-z0-9]{8,40}$/;
const conditionLabels = {
  desktop: "Typing and pointer", touchpad: "Typing and touchpad", keyboard: "Typing only",
  pointer: "Pointer only", touch: "Touch", autofill: "Pasted phrase", other: "Coordinator-led task",
};
const instructions = {
  desktop: "Type the displayed phrase as you normally would, then move between the pointer targets several times.",
  touchpad: "Type the displayed phrase as you normally would, then use the touchpad to move between the targets.",
  keyboard: "Type the displayed phrase as you normally would.",
  pointer: "Move the mouse or touchpad between the two targets several times.",
  touch: "Use the touch exercise assigned by your coordinator.",
  autofill: "Copy the displayed fictional phrase and paste it into the practice field.",
  other: "Follow your coordinator’s instructions for this task.",
};

function localDay() {
  const today = new Date();
  return new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function roleFor(task, typist) {
  if (task.phase === "enrollment") return "Own study account · Enrollment";
  return task.account === typist ? "Own study account · Follow-up" : "Assigned other account · Follow-up";
}

function retryFeedback(quality, input) {
  const prefix = "This attempt had too little activity.";
  if (input === "keyboard" || (quality.pointerQualified && !quality.keyboardQualified)) {
    return `${prefix} Type the full phrase, then finish the attempt.`;
  }
  if (input === "pointer" || (quality.keyboardQualified && !quality.pointerQualified)) {
    return `${prefix} Move between the two pointer targets several times, then finish the attempt.`;
  }
  if (input === "desktop" || input === "touchpad") {
    return `${prefix} Type the full phrase and move between the two pointer targets before finishing.`;
  }
  return `${prefix} Follow the task instructions and try again.`;
}

export default function BrowserStudyPage() {
  const [manual, setManual] = useState({ typist: "", account: "", phase: "enrollment", input: "desktop" });
  const [practices, setPractices] = useState({});
  const [consent, setConsent] = useState(false);
  const [rows, setRows] = useState([]);
  const [downloaded, setDownloaded] = useState(new Set());
  const [card, setCard] = useState(null);
  const [taskIndex, setTaskIndex] = useState(0);
  const [cardError, setCardError] = useState("");
  const [notice, setNotice] = useState(null);
  const [exportNotice, setExportNotice] = useState(null);
  const [captureActive, setCaptureActive] = useState(false);
  const [loadingCard, setLoadingCard] = useState(false);
  const sessions = useRef(new Map());
  const fileRead = useRef(false);

  const task = card?.tasks[taskIndex];
  const typist = card?.typist ?? manual.typist;
  const account = task?.account ?? manual.account;
  const phase = task?.phase ?? manual.phase;
  const input = task?.condition ?? manual.input;
  const visit = task?.visit;
  const valid = participantId.test(typist) && participantId.test(account)
    && (phase !== "enrollment" || account === typist);
  const secureCapture = typeof globalThis.crypto?.randomUUID === "function";
  const visitOptions = card ? [...new Set(card.tasks.map((entry) => entry.visit))].sort((a, b) => a - b) : [];
  const visitTasks = card ? card.tasks.map((entry, index) => ({ ...entry, index }))
    .filter((entry) => entry.visit === visit) : [];
  const visitRows = card ? rows.filter((entry) => entry.visit === visit) : rows;
  const taskCount = task ? visitRows.filter(({ block }) => block === taskIndex).length : 0;
  const visitTotal = visitTasks.reduce((total, entry) => total + entry.attempts, 0);
  const visitComplete = Boolean(visitTotal && visitRows.length >= visitTotal);
  const completedTask = Boolean(task && taskCount >= task.attempts);
  const nextTask = visitTasks.find(({ index, attempts }) =>
    index !== taskIndex && visitRows.filter(({ block }) => block === index).length < attempts);
  const practiceKey = card ? taskIndex : "manual";
  const practice = practices[practiceKey] ?? 0;
  const hasUnexported = rows.some(({ row }) => !downloaded.has(row.attempt_id));

  useEffect(() => {
    if (!hasUnexported) return;
    function warnBeforeLeaving(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [hasUnexported]);

  function useTask(index) {
    setTaskIndex(index);
    setNotice(null);
    setExportNotice(null);
  }

  function changeManual(key, value) {
    setManual((earlier) => ({ ...earlier, [key]: value }));
    setPractices({});
    setNotice(null);
  }

  async function loadCard(event) {
    const field = event.currentTarget;
    const file = field.files[0];
    if (!file || fileRead.current || rows.length || captureActive) return;
    fileRead.current = true;
    setLoadingCard(true);
    setCardError("");
    try {
      if (file.size > 100_000) {
        setCardError("This task card is too large. Ask your coordinator for a replacement.");
        field.value = "";
        return;
      }
      const next = parseStudyCard(await file.text());
      setCard(next);
      setPractices({});
      setConsent(false);
      setDownloaded(new Set());
      sessions.current.clear();
      useTask(0);
    } catch {
      field.value = "";
      setCardError("This file could not be opened as a study task card. Choose the card from your coordinator.");
    } finally {
      fileRead.current = false;
      setLoadingCard(false);
    }
  }

  function beginCapture() {
    const day = localDay();
    if (card && rows.some((entry) => entry.visit === visit && entry.row.day !== day)) {
      throw new Error("This visit has recordings from a different date. Download them and ask your coordinator how to continue.");
    }
    if (card && rows.some((entry) => entry.visit !== visit && entry.row.day === day)) {
      throw new Error("Another visit was already recorded today. Use the visit and date in your invitation.");
    }
    setNotice(null);
    return { typist, account, phase, input, practice, practiceKey, day, visit,
      assignment: task?.assignment_id, block: taskIndex };
  }

  function store(recording, metadata) {
    if (metadata.practice < 2) {
      setPractices((earlier) => ({ ...earlier, [metadata.practiceKey]: metadata.practice + 1 }));
      return;
    }
    const quality = prepareStudyRecording(recording, metadata.input, Boolean(metadata.assignment));
    if (!quality.keep) {
      setNotice({ error: true, text: retryFeedback(quality, metadata.input) });
      return;
    }
    const key = JSON.stringify([metadata.typist, metadata.day, metadata.visit]);
    const previous = sessions.current.get(key) || { id: crypto.randomUUID(), index: 0 };
    const session = { ...previous, index: previous.index + 1 };
    sessions.current.set(key, session);
    const row = {
      study_schema: "browser-study-v1",
      evidence: "browser-research",
      attempt_id: crypto.randomUUID(),
      typist: metadata.typist,
      account: metadata.account,
      day: metadata.day,
      phase: metadata.phase,
      task: "practice-form-v1",
      practice_rounds: 2,
      input: metadata.input,
      consent: true,
      consent_version: "study-consent-v2",
      session_id: session.id,
      window_index: session.index,
      ...(metadata.assignment ? { assignment_id: metadata.assignment, study_visit: metadata.visit } : {}),
      recording: quality.recording,
    };
    setRows((earlier) => [...earlier, { block: metadata.block, visit: metadata.visit, row }]);
    setNotice({ text: "Attempt saved in this tab." });
    setExportNotice(null);
  }

  function downloadVisit() {
    const name = visit ? `browser-study-visit-${visit}.jsonl` : "browser-study-v2.jsonl";
    try {
      if (!downloadJsonFile(visitRows.map(({ row }) => JSON.stringify(row)).join("\n") + "\n", name)) {
        throw new Error("Download unavailable");
      }
      setDownloaded((earlier) => new Set([...earlier, ...visitRows.map(({ row }) => row.attempt_id)]));
      setExportNotice({ text: "Download started. Check your Downloads folder, then share the file with your coordinator." });
    } catch {
      setExportNotice({ error: true, text: "The browser could not start the download. Keep this tab open and try again." });
    }
  }

  function clearRecordings() {
    setRows([]);
    setDownloaded(new Set());
    setPractices({});
    sessions.current.clear();
    setNotice(null);
    setExportNotice({ text: "Recordings cleared from this tab. Any downloaded files are still on your device." });
  }

  return (
    <div className="study-shell">
      <header className="study-header">
        <a className="study-brand" href="/">Cadence</a>
        <nav aria-label="Study navigation"><a href="/">Home</a><a href="/risk-pilot">Account security</a></nav>
      </header>
      <main className="study-page pilot-page">
        <div className="study-intro">
          <h1>Browser timing study</h1>
          <p>Complete a short practice exercise for your scheduled research visit. Taking part is optional.</p>
        </div>

        <div className="study-grid">
          <div className="study-flow">
            <section className="study-section" aria-labelledby="study-setup">
              <h2 id="study-setup">Start your visit</h2>
              <p>Choose the task card your coordinator gave you. Select the visit in your invitation.</p>
              <div className="study-fields">
                <label>Study task card
                  <input type="file" accept=".json,application/json" disabled={Boolean(rows.length || loadingCard || captureActive)}
                    onChange={loadCard} />
                </label>
                {card && <>
                  <div>
                    <label htmlFor="study-visit">Visit</label>
                    <select id="study-visit" value={visit} disabled={captureActive} onChange={(event) => {
                      const selectedVisit = Number(event.target.value);
                      useTask(card.tasks.findIndex((entry) => entry.visit === selectedVisit));
                    }}>
                      {visitOptions.map((entry) => <option key={entry} value={entry}>Visit {entry}</option>)}
                    </select>
                  </div>
                  <div className="study-assigned">
                    <label htmlFor="study-assigned-task">Assigned task</label>
                    <select id="study-assigned-task" value={taskIndex} disabled={captureActive}
                      onChange={(event) => useTask(Number(event.target.value))}>
                      {visitTasks.map((entry) => <option key={entry.index} value={entry.index}>
                        {conditionLabels[entry.condition]} · {entry.account === typist ? "Own account" : "Other account"}
                      </option>)}
                    </select>
                  </div>
                </>}
              </div>
              {loadingCard && <p role="status">Reading your task card…</p>}
              {cardError && <p className="study-feedback study-feedback-warning" role="alert">{cardError}</p>}
              {!card && <details className="study-coordinator">
                <summary>Coordinator setup</summary>
                <p>Enter assigned research codes for a supervised session. Your coordinator can tell you what to select.</p>
                <div className="study-fields">
                  <label>Actual typist ID<input spellCheck={false} autoComplete="off" value={manual.typist}
                    disabled={captureActive} onChange={(event) => changeManual("typist", event.target.value)} /></label>
                  <label>Claimed account ID<input spellCheck={false} autoComplete="off" value={manual.account}
                    disabled={captureActive} onChange={(event) => changeManual("account", event.target.value)} /></label>
                  <label>Phase<select value={manual.phase} disabled={captureActive} onChange={(event) =>
                    changeManual("phase", event.target.value)}>
                    <option value="enrollment">Enrollment</option><option value="probe">Later probe</option>
                  </select></label>
                  <label>Input condition<select value={manual.input} disabled={captureActive} onChange={(event) =>
                    changeManual("input", event.target.value)}>
                    {conditions.map((entry) => <option key={entry} value={entry}>{conditionLabels[entry]}</option>)}
                  </select></label>
                </div>
              </details>}
            </section>

            <section className="study-section" aria-labelledby="study-consent">
              <h2 id="study-consent">Your consent</h2>
              <p>During a recording, the practice area captures how long keys are held, the timing between presses, and
                pointer movement. This is biometric research data. Your typed text, passwords, and clipboard contents
                are never included in the recording.</p>
              <p>Recordings remain in this tab until you choose to download them. The page does not send the file to a server.
                Ask your coordinator about who can access shared files, how long they are kept, and how to withdraw.</p>
              <label className="study-consent">
                <input type="checkbox" checked={consent} onChange={(event) => {
                  setConsent(event.target.checked);
                  setNotice(null);
                }} />
                <span>I consent to collecting timing and pointer data for this study.</span>
              </label>
            </section>

            <section className="study-section" aria-labelledby="study-task">
              <h2 id="study-task">{task ? conditionLabels[input] : "Practice task"}</h2>
              {task && <p className="study-task-role">{roleFor(task, typist)}</p>}
              {task && task.account !== typist &&
                <p>Use this same practice form for the other study account assigned to you.</p>}
              {!secureCapture && <p className="study-feedback study-feedback-warning" role="status">
                Recording needs a secure browser address. Ask your coordinator to open the study link on this device.
              </p>}
              {task && <p className="study-task-count">{taskCount} of {task.attempts} attempts saved for this task.</p>}
              {completedTask ? (
                <div className="study-feedback">
                  <strong>Task complete.</strong>
                  {nextTask && <button type="button" className="study-primary" onClick={() => useTask(nextTask.index)}>
                    Next task
                  </button>}
                </div>
              ) : <>
                <p className="study-task-count" role="status">{practice < 2 ? `Practice rounds completed ${practice} of 2` :
                  "Practice complete. Your next attempt will be saved."}</p>
                {notice && <p className={`study-feedback${notice.error ? " study-feedback-warning" : ""}`}
                  role={notice.error ? "alert" : "status"}>{notice.text}</p>}
                <PracticeCapture key={JSON.stringify([typist, account, phase, input, consent, taskIndex])}
                  disabled={!secureCapture || !valid || !consent || loadingCard}
                  beforeStart={beginCapture} onRecording={store} onActiveChange={setCaptureActive}
                  instructions={instructions[input]} label={practice < 2 ? "Practice" : "Record study attempt"} />
              </>}
            </section>

            <section className="study-section" aria-labelledby="study-export">
              <h2 id="study-export">{visitComplete ? `Visit ${visit} complete` : "Save your visit"}</h2>
              <p>{visitComplete ? "Download this visit once and share the file with your coordinator." :
                "Keep this tab open until you download and check your recordings. Ask your coordinator if you need to stop early."}</p>
              <div className="study-actions">
                <button type="button" className="study-primary" disabled={!visitRows.length || captureActive} onClick={downloadVisit}>
                  Download study recordings ({visitRows.length})
                </button>
                <button type="button" disabled={!visitRows.length || captureActive} onClick={() => {
                  const discarded = visitRows.at(-1);
                  setRows((earlier) => earlier.filter((entry) => entry !== discarded));
                  setExportNotice({ text: "Last saved attempt removed from this visit in the tab." });
                }}>Discard last saved attempt</button>
                <button type="button" disabled={!rows.length || captureActive} onClick={clearRecordings}>Clear tab recordings</button>
              </div>
              {exportNotice && <p className={`study-feedback${exportNotice.error ? " study-feedback-warning" : ""}`}
                role={exportNotice.error ? "alert" : "status"}>{exportNotice.text}</p>}
            </section>
          </div>

          <aside className="study-side" aria-label="Visit information">
            <div className="study-side-panel">
              <h2>Visit progress</h2>
              {card ? <>
                <p><strong>Visit {visit}</strong><span> · {visitRows.length} of {visitTotal} attempts saved</span></p>
                <progress value={visitRows.length} max={visitTotal} aria-label="Saved attempts for this visit" />
                <ul className="study-progress-list">
                  {visitTasks.map((entry) => {
                    const completed = visitRows.filter(({ block }) => block === entry.index).length >= entry.attempts;
                    return <li key={entry.index} aria-current={taskIndex === entry.index ? "step" : undefined}>
                      <span>{conditionLabels[entry.condition]}<small>
                        {entry.account === typist ? "Own study account" : "Assigned other account"}
                      </small></span>
                      <span>{completed ? "Complete" : taskIndex === entry.index ? "Current task" : "Remaining"}</span>
                    </li>;
                  })}
                </ul>
              </> : <p>Your selected task card will show the recordings due for this visit.</p>}
            </div>
            <div className="study-side-panel">
              <h2>Stopping or withdrawing</h2>
              <p>Uncheck consent or discard an attempt to stop recording. To withdraw files you already shared,
                contact your coordinator using the participant code on your task card.</p>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
