import { useCallback, useEffect, useRef, useState } from "react";
import type { ConnectionReport, DeveloperServices } from "./contracts";

export function useConnections(check: DeveloperServices["checkConnections"]) {
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const retry = useCallback(async () => {
    if (!check) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 35000);
    setChecking(true);
    setError("");
    try {
      const next = await check(controller.signal);
      if (active.current === controller && !controller.signal.aborted)
        setReport(next);
    } catch (e) {
      if (active.current === controller)
        setError(
          controller.signal.aborted
            ? "Bağlantı kontrolü zaman aşımına uğradı."
            : e instanceof Error
              ? e.message
              : "Bağlantılar kontrol edilemedi.",
        );
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) setChecking(false);
    }
  }, [check]);
  useEffect(() => {
    let mounted = true;
    // React StrictMode's discarded effect must not send a second provider request.
    queueMicrotask(() => {
      if (mounted) void retry();
    });
    return () => {
      mounted = false;
      active.current?.abort();
      active.current = null;
    };
  }, [retry]);
  return { report, checking, error, retry };
}
