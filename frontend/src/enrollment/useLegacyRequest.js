import { useCallback, useEffect, useRef } from "react";

export function useLegacyRequest(token) {
  const pending = useRef(null);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, [token]);

  return useCallback(async (send) => {
    if (pending.current) return null;
    const request = new AbortController();
    pending.current = request;
    try {
      const result = await send(request.signal);
      return request.signal.aborted ? null : result;
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, []);
}
