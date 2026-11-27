import { useEffect, useState } from "react";
import type { ApplyObject, ApplyResult, DeveloperServices, TransportOptions } from "./contracts";
import { orderRequests, rememberRequest } from "./requests";

export const NEW_REQUEST = "__new__";

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** The approval hash of an apply: the brain (MinraTools.apply_hash) and YCL_MONX_APPLY compute the same. */
export async function applyHash(request: string, objects: ApplyObject[], inactive = false): Promise<string> {
  let text = `${inactive ? "monx-apply-v1-inactive" : "monx-apply-v1"}\n${request}\n`;
  for (const o of objects) text += `${o.type}\t${o.name}\t${o.package}\t${o.title}\t${o.kind}\t${await sha256(o.source)}\n`;
  return sha256(text);
}
export const rollbackHash = (applyId: string) => sha256(`monx-rollback-v1\n${applyId}`);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The request of a write (hand-over cases A-H): SAP says per object whether it is local, locked in a request of the
 * user, locked elsewhere or free, and which requests the user may use. Shared by Uygula (ApplyDialog), the chat's
 * change card and its draft card. `initialRequest`: preselected when SAP offers it (the chat session's last one).
 */
export function useRequestChoice({ objects, pkg, services, summary = "", initialRequest = "" }: {
  objects: { type: string; name: string; new: boolean }[];
  pkg: string;
  services: DeveloperServices;
  summary?: string;
  initialRequest?: string;
}) {
  const local = pkg.startsWith("$");
  const [options, setOptions] = useState<TransportOptions | null>(null);
  const [request, setRequest] = useState("");
  const [newText, setNewText] = useState(summary.slice(0, 60));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const key = `${pkg}|${objects.map((o) => `${o.type}:${o.name}:${o.new ? "N" : "E"}`).join(",")}`;
  useEffect(() => {
    if (local || !services.transportOptions || !objects.length) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    services
      .transportOptions({ objects, package: pkg }, controller.signal)
      .then((answer) => {
        const ordered = { ...answer, requests: orderRequests(answer.requests) };
        setOptions(ordered);
        const remembered = ordered.requests.find((r) => r.request === initialRequest);
        setRequest(remembered ? remembered.request : ordered.requests[0]?.request || (ordered.new_request_allowed ? NEW_REQUEST : ""));
      })
      .catch((e) => !controller.signal.aborted && setError(errorText(e)))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // 27 Nov 2026: a "new" object whose name SAP already has (ZDENEME in $TMP of another user) cannot be created;
  // the step-by-step flow has no plan card to catch it, so the change card does
  const asNew = new Set(objects.filter((o) => o.new).map((o) => o.name.toUpperCase()));
  const taken = (options?.objects || []).filter((o) => o.exists && asNew.has(o.name.toUpperCase()));
  const blocked = (options?.objects || []).filter((o) => o.state === "C" || o.state === "F" || taken.includes(o));
  // 27 Nov 2026: SAP answered "H" (local) for a new structure in package ZFURKAN, the card hid the request and the write
  // stopped ("bir request istiyor"). Local is the package's word: only a $ package skips the request.
  const lockedOnly = !!options && options.objects.every((o) => o.state === "B" || (o.state === "H" && local));
  const needsRequest = !local && !lockedOnly;
  const requestReady =
    !needsRequest || (request === NEW_REQUEST ? !!newText.trim() : !!options?.requests.some((r) => r.request === request));
  /** The request as YCL_MONX_APPLY takes it: "" (local or locked), the number, or "NEW:<text>". */
  const chosen = () => (!needsRequest ? "" : request === NEW_REQUEST ? `NEW:${newText.trim()}` : request);
  /** The request as /v1/dev/approve takes it: a number; a new one is created first (with the user's task). */
  async function resolve(signal: AbortSignal): Promise<string> {
    if (local) return "";
    const lockedIn = options?.objects.find((o) => o.state === "B")?.lock.request;
    if (lockedOnly && lockedIn) return lockedIn;
    if (!needsRequest) return "";
    if (request !== NEW_REQUEST) return request;
    if (!services.createRequest) throw new Error("Request oluşturma servisi bağlı değil.");
    return (await services.createRequest({ text: newText.trim(), package: pkg }, signal)).request;
  }
  return {
    local, options, request, setRequest, newText, setNewText, loading, error, setError,
    blocked, taken, lockedOnly, needsRequest, requestReady, chosen, resolve,
  };
}
export type RequestChoice = ReturnType<typeof useRequestChoice>;

/**
 * Uygula of a working copy: the request, "Aktive et", the write and its take-back. SAP checks everything first
 * and writes nothing on a single error; a partial write can be taken back. `current`: the objects at the moment
 * of the write (the editor may have changed them after the card was drawn).
 */
export function useApply({ objects, services, summary = "", initialRequest = "", onApplied, onIssues, confirmRollback = true }: {
  objects: ApplyObject[];
  services: DeveloperServices;
  summary?: string;
  initialRequest?: string;
  onApplied?: (result: ApplyResult) => void;
  onIssues?: (result: ApplyResult) => void;
  confirmRollback?: boolean;
}) {
  const choice = useRequestChoice({
    objects: objects.map((o) => ({ type: o.type, name: o.name, new: o.kind === "N" })),
    pkg: objects.find((o) => o.kind === "N")?.package || objects[0]?.package || "",
    services, summary, initialRequest,
  });
  const local = objects.every((o) => o.package.startsWith("$"));
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [rolledBack, setRolledBack] = useState("");
  // "Aktive et" (hand-over: default on). Off: written as the inactive version, as SE38's Save; function modules
  // are always activated (their source goes straight into the group)
  const [activate, setActivate] = useState(true);
  const hasFunction = objects.some((o) => o.type === "FUNC");
  const busy = working || (choice.loading ? "SAP request ve kilitleri kontrol ediyor" : "");
  const ready = !busy && !result?.applied && !choice.blocked.length && (local || choice.requestReady);

  async function apply(current: ApplyObject[] = objects) {
    setError("");
    setWorking("SAP önce her nesneyi kontrol ediyor, sonra yazıyor");
    try {
      const chosen = local ? "" : choice.chosen();
      const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const inactive = !(activate || hasFunction);
      const answer = await services.applyWorkcopy!(
        { apply_id: id, request: chosen, objects: current, sha256: await applyHash(chosen, current, inactive), activate: !inactive },
        AbortSignal.timeout(180000),
      );
      setResult(answer);
      onIssues?.(answer);
      if (answer.applied && answer.request) rememberRequest(answer.request);
      if (answer.applied) onApplied?.(answer);
      return answer;
    } catch (e) {
      setError(errorText(e));
      return null;
    } finally {
      setWorking("");
    }
  }
  async function rollback() {
    if (!result?.apply_id) return;
    if (confirmRollback && !window.confirm("Bu uygulamada yaratılan nesneler SAP'den silinsin, değişenler eski haline dönsün mü?"))
      return;
    setWorking("Uygulama geri alınıyor");
    setError("");
    try {
      const answer = await services.rollbackApply!(
        { apply_id: result.apply_id, sha256: await rollbackHash(result.apply_id) },
        AbortSignal.timeout(180000),
      );
      const failed = answer.objects.filter((o) => !o.ok);
      setRolledBack(
        failed.length
          ? `Geri alınamayanlar: ${failed.map((o) => `${o.name} (${o.message})`).join(", ")}`
          : `Geri alındı: ${answer.objects.map((o) => `${o.name} ${o.action === "CREATED" ? "silindi" : "eski haline döndü"}`).join(", ")}.`,
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking("");
    }
  }
  return {
    choice, local, busy, error: error || choice.error, result, rolledBack, activate, setActivate, hasFunction, ready,
    apply, rollback,
  };
}
