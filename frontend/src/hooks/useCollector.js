import { useCallback, useEffect, useRef, useState } from "react";
import { BehavioralSession, now } from "../lib/collector.js";

const STATUS_LABELS = {
  idle: "Idle — no active session",
  running: "Collecting",
  stopped: "Stopped — ready to export",
};

const DISPLAY_INTERVAL_MS = 100;

/** Store accepted legacy events immediately and update the visual readout less often. */
export function useCollector({ feedbackCaps } = {}) {
  const sessionRef = useRef(null);
  if (sessionRef.current === null) sessionRef.current = new BehavioralSession();

  const [status, setStatus] = useState("idle");
  const [sessionId, setSessionId] = useState(null);
  const [display, setDisplay] = useState({
    keyboardCount: 0, mouseCount: 0, lastEvent: "ready — press Start Collection",
  });
  const [session, setSession] = useState(null);

  const refreshFromSession = useCallback((lastEvent) => {
    const collector = sessionRef.current;
    const snapshot = collector.getSession();
    setSession(snapshot);
    setSessionId(snapshot?.session_id ?? null);
    setDisplay({
      keyboardCount: collector.keyboardEventCount(), mouseCount: collector.mouseEventCount(), lastEvent,
    });
  }, []);

  const start = useCallback(() => {
    if (!sessionRef.current.start()) return false;
    setStatus("running");
    refreshFromSession("session started — type and move your mouse");
    return true;
  }, [refreshFromSession]);

  const stop = useCallback(() => {
    if (!sessionRef.current.stop()) return false;
    setStatus("stopped");
    refreshFromSession("session stopped");
    return true;
  }, [refreshFromSession]);

  const download = useCallback(() => {
    const collector = sessionRef.current;
    const json = collector.exportJSON();
    const snapshot = collector.getSession();
    if (!json || !snapshot) return false;
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "behavioral-session-" + snapshot.session_id + ".json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setDisplay((previous) => ({ ...previous, lastEvent: "session exported to JSON" }));
    return true;
  }, []);

  const clear = useCallback(() => {
    sessionRef.current.clear();
    setStatus("idle");
    refreshFromSession("ready — press Start Collection");
    return true;
  }, [refreshFromSession]);

  useEffect(() => {
    if (status !== "running") return undefined;
    const collector = sessionRef.current;
    let timer = null;
    let eventType;
    let firstValue;
    let secondValue;
    let notifiedCap = false;

    function publish() {
      clearTimeout(timer);
      timer = null;
      if (!collector.isRunning()) return;
      const lastEvent = secondValue === undefined
        ? eventType + " @" + firstValue.toFixed(3)
        : eventType + " (" + firstValue + ", " + secondValue + ")";
      setDisplay({
        keyboardCount: collector.keyboardEventCount(), mouseCount: collector.mouseEventCount(), lastEvent,
      });
    }

    function report(type, first, second) {
      eventType = type;
      firstValue = first;
      secondValue = second;
      // Continuous checks use these counters for their existing early-stop limits.
      if (feedbackCaps && !notifiedCap) {
        const keyboard = collector.keyboardEventCount();
        const mouse = collector.mouseEventCount();
        if (keyboard >= feedbackCaps.MAX_KEYBOARD_EVENTS || mouse >= feedbackCaps.MAX_MOUSE_EVENTS
          || keyboard + mouse >= feedbackCaps.MAX_TOTAL_EVENTS) {
          notifiedCap = true;
          publish();
          return;
        }
      }
      if (timer === null) timer = setTimeout(publish, DISPLAY_INTERVAL_MS);
    }

    const onKey = (event) => {
      const timestamp = now();
      if (collector.addKeyboardEvent(event.type, timestamp)) report(event.type, timestamp);
    };
    const onMouse = (event) => {
      if (collector.addMouseEvent(event.type, event.clientX, event.clientY, now())) {
        report(event.type, event.clientX, event.clientY);
      }
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("mousemove", onMouse, { passive: true });
    window.addEventListener("mousedown", onMouse);
    window.addEventListener("mouseup", onMouse);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("mousemove", onMouse);
      window.removeEventListener("mousedown", onMouse);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [status, feedbackCaps]);

  return {
    status,
    statusLabel: STATUS_LABELS[status],
    sessionId,
    ...display,
    session,
    start,
    stop,
    download,
    clear,
  };
}
