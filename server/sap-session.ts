import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Per-user SAP identity (SSO like VEX-HUB): nobody's password is stored here.
 *
 * - Demo / IP-addressed SAP: SAP's /sap/bc/ymonx/v1/coder/launch creates a short-lived one-time reentrance
 *   ticket for the logged-on Fiori user and redirects to this app with ?sso=<ticket>. The ticket is presented
 *   once to SAP (/v1/coder/whoami); SAP logs the user on and answers with its session cookies, which are kept
 *   for that user and sent with every later SAP request.
 * - Customer with domain-wide SSO: the browser already sends SAP's MYSAPSSO2 cookie to this host; it is used
 *   the same way (and kept, since it is not one-time).
 *
 * MONX_SSO=1 switches the shared development credential (SAP_USER / SAP_PASSWORD) off completely.
 */
export type SapSession = {
  id: string;
  user: string;
  cookies: Map<string, string>;
  createdAt: number;
  lastUsed: number;
  expired: boolean;
};

// Every Theia extension bundles its own copy of this module (esbuild), so the session table and the
// per-request context live on globalThis: one table for the HTTP API and the websocket services.
type Store = { sessions: Map<string, SapSession>; context: AsyncLocalStorage<SapSession> };
const store: Store = ((globalThis as any)[Symbol.for("monx.sap-session")] ??= {
  sessions: loadSessions(),
  context: new AsyncLocalStorage<SapSession>(),
});
const sessions = store.sessions;
const context = store.context;
export const SESSION_COOKIE = "monx_coder_sid";
const IDLE_MS = 8 * 60 * 60 * 1000;

/**
 * Sessions survive a restart of monX Coder (25 Nov 2026: every deploy logged everybody out). The table goes to
 * <project>/server/.data/sessions.json, readable by Coder's own OS user only (0600), next to the users' other
 * data. It holds SAP's session cookies (and a domain SSO ticket), never a password; SAP still ends a session it
 * no longer knows, and an idle one is dropped here after IDLE_MS. Without MONX_PROJECT_ROOT (tests, local
 * development) nothing is written.
 */
function sessionFile(): string | undefined {
  const explicit = process.env.MONX_SESSION_FILE;
  if (explicit) return explicit;
  const root = process.env.MONX_PROJECT_ROOT;
  return root ? `${root}/server/.data/sessions.json` : undefined;
}

function loadSessions(): Map<string, SapSession> {
  const out = new Map<string, SapSession>();
  const file = sessionFile();
  if (!file || !existsSync(file)) return out;
  try {
    const rows = JSON.parse(readFileSync(file, "utf8")) as {
      id: string; user: string; cookies: [string, string][]; createdAt: number; lastUsed: number;
    }[];
    const now = Date.now();
    for (const r of Array.isArray(rows) ? rows : []) {
      if (typeof r?.id !== "string" || typeof r.user !== "string" || !Array.isArray(r.cookies)) continue;
      if (now - Number(r.lastUsed) > 8 * 60 * 60 * 1000) continue;
      out.set(r.id, { id: r.id, user: r.user, cookies: new Map(r.cookies), createdAt: Number(r.createdAt),
        lastUsed: Number(r.lastUsed), expired: false });
    }
  } catch (error) {
    console.error(`[monx] sessions not restored: ${(error as Error).message}`);
  }
  return out;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** Writes the session table soon (changes in one burst are written once). */
function saveSoon() {
  const file = sessionFile();
  if (!file || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      const rows = [...sessions.values()].filter((x) => !x.expired && Date.now() - x.lastUsed <= IDLE_MS)
        .map((x) => ({ id: x.id, user: x.user, cookies: [...x.cookies], createdAt: x.createdAt, lastUsed: x.lastUsed }));
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, file);
    } catch (error) {
      console.error(`[monx] sessions not saved: ${(error as Error).message}`);
    }
  }, 500);
  saveTimer.unref?.();
}

export function ssoEnabled(env: Record<string, string | undefined>) {
  return env.MONX_SSO === "1";
}

export function currentSession(): SapSession | undefined {
  return context.getStore();
}

export function runWithSession<T>(session: SapSession | undefined, fn: () => T): T {
  return session ? context.run(session, fn) : fn();
}

function parseCookieHeader(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
}

export function requestCookies(header: string | undefined) {
  return parseCookieHeader(header);
}

/** The session of a browser request (our own cookie), or undefined. */
export function sessionFor(cookieHeader: string | undefined): SapSession | undefined {
  const id = parseCookieHeader(cookieHeader).get(SESSION_COOKIE);
  const session = id ? sessions.get(id) : undefined;
  if (!session) return undefined;
  if (Date.now() - session.lastUsed > IDLE_MS) {
    sessions.delete(session.id);
    saveSoon();
    return undefined;
  }
  // kept on disk at most once a minute for activity (the idle limit counts from it)
  if (Date.now() - session.lastUsed > 60_000) saveSoon();
  session.lastUsed = Date.now();
  return session;
}

/**
 * Folder (and storage key) name of a SAP user: A-Z, 0-9, "-" kept; everything else, "_" included,
 * written as _XX (hex), so two different users never share a name and "." / ".." cannot occur.
 */
export function userFolder(user: string): string {
  const upper = user.trim().toUpperCase();
  if (!upper || upper.length > 40) throw new Error("Geçersiz SAP kullanıcısı.");
  return [...upper].map((c) => (/^[A-Z0-9-]$/.test(c) ? c : `_${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)).join("");
}

/**
 * The SAP user the current request acts for, always taken on the server: the session's user, or with
 * MONX_SSO off the development credential's user. Nothing the browser sends decides it.
 */
export function currentUser(env: Record<string, string | undefined>): string {
  const session = currentSession();
  if (session && !session.expired) return session.user;
  if (ssoEnabled(env)) throw Object.assign(new Error(SSO_REQUIRED_MESSAGE), { code: "SSO_REQUIRED" });
  return (env.SAP_USER || "LOCAL").trim().toUpperCase();
}

/** Readable by the page (not a secret): only names the browser's storage keys per user. */
export const USER_COOKIE = "monx_coder_user";
export function userCookie(session: SapSession, secure: boolean) {
  return `${USER_COOKIE}=${userFolder(session.user)}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=${IDLE_MS / 1000}`;
}

/** How this server identifies users and reaches SAP (runtime info and the Theia session context). */
export function identityMode(env: Record<string, string | undefined>) {
  return ssoEnabled(env)
    ? { authentication: "sap-sso" as const, sapIdentity: "user-session" as const }
    : { authentication: "local-development" as const, sapIdentity: "development-credential" as const };
}

export const SSO_REQUIRED_MESSAGE = "SAP oturumu yok ya da süresi doldu. Sayfayı yenileyin.";

/**
 * Runs fn as the user of a browser connection (its Cookie header, e.g. the websocket handshake).
 * With SSO on, a connection without a live session never reaches SAP: fn is not called.
 */
export function withRequestSession<T>(env: Record<string, string | undefined>, cookieHeader: string | undefined,
  fn: () => Promise<T>): Promise<T> {
  const session = sessionFor(cookieHeader);
  if (ssoEnabled(env) && (!session || session.expired))
    return Promise.reject(Object.assign(new Error(SSO_REQUIRED_MESSAGE), { code: "SSO_REQUIRED" }));
  return runWithSession(ssoEnabled(env) ? session : undefined, fn);
}

export function sessionCookie(session: SapSession, secure: boolean) {
  return `${SESSION_COOKIE}=${session.id}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=${IDLE_MS / 1000}`;
}

export function dropSession(session: SapSession) {
  sessions.delete(session.id);
  saveSoon();
}

/** SAP Set-Cookie lines -> name=value kept for the user (session cookies rotate). */
export function rememberCookies(session: SapSession, setCookies: string[]) {
  for (const line of setCookies) {
    const first = line.split(";")[0];
    const at = first.indexOf("=");
    if (at <= 0) continue;
    const name = first.slice(0, at).trim();
    const value = first.slice(at + 1).trim();
    if (!value || /max-age=0|expires=thu, 01 jan 1970/i.test(line)) session.cookies.delete(name);
    else session.cookies.set(name, value);
  }
  if (setCookies.length) saveSoon();
}

/**
 * Headers of an outgoing SAP request: the user's own SAP cookies instead of the shared credential.
 * Without a user session the shared credential is used only when MONX_SSO is off (development).
 */
export function applyIdentity(env: Record<string, string | undefined>, headers: Record<string, string>) {
  const session = currentSession();
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) out[k] = v;
  if (!session) {
    if (ssoEnabled(env)) {
      for (const k of Object.keys(out)) if (k.toLowerCase() === "authorization") delete out[k];
      const hasTicket = Object.keys(out).some((k) => k.toLowerCase() === "mysapsso2") ||
        /(^|;\s*)MYSAPSSO2=/.test(out.Cookie || out.cookie || "");
      if (!hasTicket) throw new Error("SSO_REQUIRED");
    }
    return out;
  }
  if (session.expired) throw new Error("SSO_REQUIRED");
  for (const k of Object.keys(out)) if (k.toLowerCase() === "authorization") delete out[k];
  const merged = new Map(session.cookies);
  const existing = out.Cookie ?? out.cookie;
  delete out.cookie;
  for (const [k, v] of parseCookieHeader(existing)) merged.set(k, v);
  if (merged.size) out.Cookie = [...merged].map(([k, v]) => `${k}=${v}`).join("; ");
  return out;
}

/** After an SAP answer: keep rotated cookies; a 401 means SAP ended the user's session. */
export function afterResponse(status: number, setCookies: string[]) {
  const session = currentSession();
  if (!session) return;
  rememberCookies(session, setCookies);
  if (status === 401) {
    session.expired = true;
    saveSoon();
  }
}

/** SAP address of the launch page that creates a new ticket for the user and comes back here. */
export function launchUrl(env: Record<string, string | undefined>) {
  if (!env.SAP_ODATA_METADATA_URL) return undefined;
  const base = new URL(env.SAP_ODATA_METADATA_URL);
  const client = base.searchParams.get("sap-client") || "100";
  return new URL(`/sap/bc/ymonx/v1/coder/launch?sap-client=${client}`, base.origin).href;
}

type Responder = (env: Record<string, string | undefined>, headers: Record<string, string>,
  signal: AbortSignal) => Promise<{ status: number; text: string; cookies: string[] }>;

/**
 * Presents a ticket to SAP once (whoami) and opens the user's session.
 * keepTicket: the domain-wide MYSAPSSO2 cookie (reusable) is kept; a one-time reentrance ticket is not.
 */
export async function establish(env: Record<string, string | undefined>, ticket: string, keepTicket: boolean,
  respond: Responder, signal: AbortSignal): Promise<SapSession> {
  if (!/^[A-Za-z0-9+/=!%_.*-]{20,8000}$/.test(ticket)) throw new Error("SSO_TICKET_INVALID");
  const base = new URL(env.SAP_ODATA_METADATA_URL!);
  const client = base.searchParams.get("sap-client") || "100";
  const whoami = new URL(`/sap/bc/ymonx/v1/coder/whoami?sap-client=${client}`, base.origin).href;
  const response = await respond({ ...env, SAP_ODATA_METADATA_URL: whoami },
    { Accept: "application/json", MYSAPSSO2: ticket, Cookie: `MYSAPSSO2=${ticket}` }, signal);
  if (response.status !== 200) throw new Error(`SSO_REJECTED_${response.status}`);
  let user = "";
  try { user = String(JSON.parse(response.text).user || "").toUpperCase(); } catch { /* checked below */ }
  if (!/^[A-Z0-9_.&/@-]{1,40}$/.test(user)) throw new Error("SSO_WHOAMI_INVALID");
  const session: SapSession = { id: randomBytes(32).toString("base64url"), user, cookies: new Map(),
    createdAt: Date.now(), lastUsed: Date.now(), expired: false };
  rememberCookies(session, response.cookies);
  if (keepTicket) session.cookies.set("MYSAPSSO2", ticket);
  else session.cookies.delete("MYSAPSSO2");
  if (!session.cookies.size) throw new Error("SSO_NO_SAP_SESSION");
  sessions.set(session.id, session);
  saveSoon();
  return session;
}
