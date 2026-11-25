import { scopedKey } from "./user-scope";

/** A request row as SAP lists it (YCL_MONX_TRANSPORT): number, text, owner, created on, has the user a task. */
export type RequestRow = { request: string; text: string; owner: string; date?: string; has_task?: boolean };
const KEY = () => scopedKey("monx.recentRequests");

/** Requests used last in this browser (per SAP user), newest first (hand-over: "Son kullanılan request en üstte"). */
export function recentRequests(): string[] {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY()) || "[]");
    return Array.isArray(rows) ? rows.filter((r) => typeof r === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}
export function rememberRequest(request: string) {
  try {
    localStorage.setItem(KEY(), JSON.stringify([request, ...recentRequests().filter((r) => r !== request)].slice(0, 10)));
  } catch {
    /* storage off */
  }
}
/** The last used first, then SAP's order (newest first). */
export function orderRequests<T extends RequestRow>(rows: T[]): T[] {
  const recent = recentRequests();
  const rank = (r: T) => {
    const i = recent.indexOf(r.request);
    return i < 0 ? recent.length : i;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
const day = (d?: string) => (d && /^\d{8}$/.test(d) ? `${d.slice(6, 8)}.${d.slice(4, 6)}.${d.slice(0, 4)}` : "");
/** "MBPK900728 · MonX AI Package · MCELEN · 19.11.2026 · görev açılacak" */
export function requestLabel(r: RequestRow): string {
  return [r.request, r.text, r.owner, day(r.date), r.has_task === false ? "görev açılacak" : ""].filter(Boolean).join(" · ");
}
