import { useCallback, useEffect, useRef, useState } from "react";
import { createTimingCapture } from "../lib/browserTiming.js";

export default function useRhythmMonitor({ token, enabled, scheduled, duration, post, onResult, onError }) {
  const [phase, setPhase] = useState("off");
  const input = useRef(null);
  const readSignal = useCallback(() => input.current?.readSignal() ?? null, []);
  const callbacks = useRef({ onResult, onError });
  callbacks.current = { onResult, onError };

  useEffect(() => {
    if (!enabled) {
      setPhase("off");
      return;
    }

    let active = null;
    let retry = null;
    let disposed = false;

    function discard() {
      clearTimeout(retry);
      retry = null;
      if (!active) return;
      clearTimeout(active.timer);
      active.request.abort();
      active = null;
    }

    async function check(frame, ticket) {
      setPhase("checking");
      frame.collecting = false;
      try {
        const result = await post(token, "/window", {
          ticket, recording: frame.capture.finish(), consent: true,
        }, frame.request.signal);
        if (active === frame) callbacks.current.onResult(result);
      } catch (error) {
        if (active === frame) callbacks.current.onError(error);
      } finally {
        if (active === frame) {
          active = null;
          waitForInput();
        }
      }
    }

    async function getTicket(frame, started) {
      try {
        const { ticket } = await post(token, "/window/options", undefined, frame.request.signal);
        if (active !== frame) return;
        // The capture starts with the user's event. Allow time for the server's
        // ticket even when it takes more than a fraction of a second to arrive.
        const delay = Math.max(duration - (performance.now() - started), duration - 500);
        frame.timer = setTimeout(() => check(frame, ticket), delay);
      } catch (error) {
        if (active !== frame) return;
        active = null;
        callbacks.current.onError(error);
        setPhase("retrying");
        retry = setTimeout(() => { retry = null; waitForInput(); }, 5000);
      }
    }

    function capture() {
      if (disposed || document.hidden || retry !== null) return null;
      if (!active) {
        const started = performance.now();
        active = {
          capture: createTimingCapture(started, duration),
          deadline: started + duration,
          request: new AbortController(),
          collecting: true,
        };
        setPhase("collecting");
        getTicket(active, started);
      }
      return active.collecting ? active.capture : null;
    }

    function waitForInput() {
      if (document.hidden) {
        setPhase("hidden");
      } else if (scheduled) {
        capture();
      } else {
        setPhase("ready");
      }
    }

    function visibility() {
      if (document.hidden) discard();
      waitForInput();
    }

    input.current = {
      capture,
      current: () => active?.collecting ? active.capture : null,
      clearHeld: () => active?.capture.clearHeld(),
      readSignal: () => active && {
        ...active.capture.signalProgress(),
        secondsLeft: Math.max(0, Math.ceil((active.deadline - performance.now()) / 1000)),
      },
    };
    document.addEventListener("visibilitychange", visibility);
    waitForInput();
    return () => {
      disposed = true;
      discard();
      input.current = null;
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [token, enabled, scheduled, duration, post]);

  return { phase, input, readSignal };
}
