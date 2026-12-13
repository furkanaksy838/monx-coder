import { createPlanSteps, PlanStepError } from "./plan-steps.ts";
import { createPlanRunner } from "./plan-runner.ts";
import { parse as parseYaml } from "yaml";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { sapResponse } from "./sap-transport.ts";
import { createSapRepository } from "./sap-repository.ts";
import {
  createEnhancementRepository,
  enhancementError,
  ENHO_URI,
} from "./sap-enhancement.ts";
import { createMinraClient, MinraError } from "./minra.ts";
import { createAgentRoutes, flowAgentOf } from "./agent-routes.ts";
import { startExecutor } from "./agent-executor.ts";
import { takeBackThroughAdt, WRITABLE_SOURCE } from "./sap-repository.ts";
import {
  currentUser,
  dropSession,
  establish,
  launchUrl,
  requestCookies,
  runWithSession,
  sessionCookie,
  sessionFor,
  ssoEnabled,
  userCookie,
  userFolder,
  type SapSession,
} from "./sap-session.ts";
import {
  applyProposal,
  languageFor,
  parseWorkspace,
  validateLocal,
} from "../src/domain.ts";
import type {
  CodeProposal,
  ConnectionCheck,
  ConnectionReport,
  Workspace,
} from "../src/contracts.ts";

export type ServerEnv = Record<string, string | undefined>;
const list = (value: any): any[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];
const validId = (id: string) => /^[a-zA-Z0-9_-]{1,100}$/.test(id);

/** The agent engine paths Coder may call (after /v1), by method: design, Dene, publish, value help. */
const AGENT_ID = "agt_[0-9a-f]{20}";
const RUN_ID = "run_[0-9a-f]{20}";
/** The template (agent handoff) an agent workspace was made from: monx.agent.yaml > handoff.id. */
function handoffOf(ws: { mode?: string; files: { path: string; content: string }[] }): string | null {
  if (ws.mode !== "agent") return null;
  try {
    const data = parseYaml(ws.files.find((f) => f.path === "monx.agent.yaml")?.content || "") || {};
    const id = data?.handoff?.id;
    return typeof id === "string" && /^[0-9a-f]{32}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const ENGINE_ROUTES: ["GET" | "POST" | "PUT" | "DELETE", RegExp][] = [
  ["GET", /^\/agents$/],
  ["POST", /^\/agents$/],
  ["POST", /^\/agents\/codegen$/],
  ["GET", new RegExp(`^/agents/${AGENT_ID}/draft$`)],
  ["PUT", new RegExp(`^/agents/${AGENT_ID}/draft$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/(test-runs|publish)$`)],
  // monx.agent/2 (Devir 2, 4 Dec 2026): the MONX Coder task of an agent (ajan uygulama modu), its technical layer and
  // Yayına hazır. Devir 3 (8 Dec 2026): test-inputs, dry-run, check and check/blocks are gone; Dene is the designer's
  ["GET", new RegExp(`^/agents/${AGENT_ID}/handoff$`)],
  // Devir 3 (7 Dec 2026): the test set; scenarios written by the brain, saved one by one
  ["GET", new RegExp(`^/agents/${AGENT_ID}/tests$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/tests(/suggest)?$`)],
  ["PUT", new RegExp(`^/agents/${AGENT_ID}/tests/[A-Za-z0-9_-]{1,64}$`)],
  ["PUT", new RegExp(`^/agents/${AGENT_ID}/impl/blocks/[A-Za-z0-9_-]{1,64}$`)],
  // Ajan modu (10 Dec 2026): the business class's ABAP Unit + ATC result, and the last step: agent.py from the steps
  ["PUT", new RegExp(`^/agents/${AGENT_ID}/impl/quality$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/codegen$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/impl/blocks/[A-Za-z0-9_-]{1,64}/propose$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/impl/autofill$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/shadow$`)],
  ["GET", new RegExp(`^/agents/${AGENT_ID}/runs$`)],
  ["GET", new RegExp(`^/agent-runs/${RUN_ID}$`)],
  ["POST", new RegExp(`^/agent-runs/${RUN_ID}/cancel$`)],
  ["POST", /^\/specs\/validate$/],
  ["GET", /^\/registry\/agent-blocks$/],
  ["GET", /^\/agent-templates$/],
  ["GET", /^\/agent-templates\/[a-z0-9_-]{1,80}$/],
  ["GET", /^\/agent-values\/tables\/[A-Za-z][A-Za-z0-9_]{1,29}\/fields$/],
  ["GET", /^\/agent-values\/[a-z-]{1,40}$/],
  // the F4 of approvers and recipients in "Ajanı uygula" (Devir 2, Mert's update 4 Dec 2026: SAP users, no role)
  ["GET", /^\/agent-values\/users\/search\/[A-Za-z0-9][A-Za-z0-9_.@-]{0,11}$/],
  // SAP actions for the SAP aksiyonu block, its card in Dene (approve: the SAP gate passes the hash on this path)
  ["GET", /^\/sap-actions$/],
  ["GET", /^\/sap-actions\/[a-z0-9][a-z0-9-]{1,39}$/],
  // SAP içi ajanlar panel: register / change / remove (YMONX DEV in SAP), a method's parameters, Başla
  ["GET", /^\/sap-actions\/methods\/[A-Za-z][A-Za-z0-9_]{0,29}\/[A-Za-z][A-Za-z0-9_]{0,29}$/],
  ["PUT", /^\/sap-actions\/[a-z0-9][a-z0-9-]{1,39}$/],
  ["DELETE", /^\/sap-actions\/[a-z0-9][a-z0-9-]{1,39}$/],
  ["POST", /^\/sap-actions\/[a-z0-9][a-z0-9-]{1,39}\/prepare$/],
  ["POST", /^\/actions\/approve$/],
  // a published code agent's history (2 Dec 2026): its versions, the SAP objects it uses, its SAP operations
  ["GET", /^\/code-agent\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/versions(\/[1-9][0-9]{0,5})?$/],
  ["POST", new RegExp(`^/agent-runs/${RUN_ID}/action-decline$`)],
  // Geliştirici devri GD-1 (12 Dec 2026): the plan record on the brain (open, start, a step's progress, approvals,
  // pause / resume, cancel of the running model call) and the agent–object record (names reserved, SAP writes)
  ["GET", new RegExp(`^/agents/${AGENT_ID}/(plan|sap-objects|dev-status)$`)],
  ["GET", new RegExp(`^/agents/${AGENT_ID}/plan/(decisions|skeleton|testclass|flow-change)$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/plan/(decisions|cards|prepare|settings|agent-py|name-check|merge|audit|reconcile|takeover|move|rollback)$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/plan/steps/[1-9][0-9]{0,2}/(generate|attempt|retry)$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/plan(/(start|approvals|pause|resume|cancel))?$`)],
  // U-1 (13 Dec 2026): Ajanı uygula opens a chat bound to the plan; the plan card sits in it
  ["POST", new RegExp(`^/agents/${AGENT_ID}/plan/chat$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/plan/steps/[1-9][0-9]{0,2}$`)],
  ["POST", new RegExp(`^/agents/${AGENT_ID}/sap-objects$`)],
];
export function parseMetadata(text: string) {
  const xml = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    removeNSPrefix: true,
    processEntities: false,
  }).parse(text);
  const schemas = list(xml.Edmx?.DataServices?.Schema);
  if (!schemas.length)
    throw new Error("SAP geçerli OData EDMX şeması döndürmedi.");
  return schemas.flatMap((schema) =>
    list(schema.EntityContainer).flatMap((container) =>
      list(container.EntitySet).map((set) => {
        const entity = list(schema.EntityType).find(
          (type) =>
            `${schema["@_Namespace"]}.${type["@_Name"]}` ===
            set["@_EntityType"],
        );
        return {
          name: String(set["@_Name"]),
          entityType: String(set["@_EntityType"]),
          keys: list(entity?.Key?.PropertyRef).map((key) =>
            String(key["@_Name"]),
          ),
          properties: list(entity?.Property).map((property) => ({
            name: String(property["@_Name"]),
            type: String(property["@_Type"]),
          })),
        };
      }),
    ),
  );
}
function sapError(error: any): string {
  const code = error?.cause?.code || error?.code;
  if (
    ["SAP_TLS_PIN_MISMATCH", "SAP_TLS_IDENTITY_MISMATCH"].includes(code) ||
    ["SAP_TLS_IDENTITY_MISMATCH", "SAP_TLS_CONFIG_INCOMPLETE"].includes(
      error?.message,
    )
  )
    return "SAP sertifikası veya sunucu kimliği yerel yapılandırmayla eşleşmiyor.";
  if (code === "ENOENT")
    return "Yapılandırılan SAP sertifika dosyası bulunamadı.";
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID")
    return "SAP sertifikasının adı verilen IP adresiyle uyuşmuyor. Doğru sertifikalı SAP alan adı gerekli. TLS doğrulaması kapatılmadı.";
  if (
    [
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "SELF_SIGNED_CERT_IN_CHAIN",
    ].includes(code)
  )
    return "SAP sertifikası doğrulanamadı. Güvenilir CA sertifikası veya geçerli sertifikalı alan adı gerekli.";
  return "SAP bağlantısı kurulamadı; ağ, oturum ve servis erişimini kontrol edin.";
}
async function readSapMetadata(env: ServerEnv, signal: AbortSignal) {
  if (!env.SAP_ODATA_METADATA_URL)
    throw new Error("SAP OData adresi yapılandırılmamış.");
  if (new URL(env.SAP_ODATA_METADATA_URL).protocol !== "https:")
    throw new Error("SAP bağlantısı HTTPS olmalı.");
  const headers: Record<string, string> = { Accept: "application/xml" };
  if (env.SAP_USER && env.SAP_PASSWORD)
    headers.Authorization = `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}`;
  const response = await sapResponse(env, headers, signal);
  if (response.status < 200 || response.status >= 300)
    throw new Error(`SAP_HTTP_${response.status}`);
  return { entities: parseMetadata(response.text), readOnly: true };
}
function sapFailure(error: any) {
  return error.message?.startsWith("SAP_HTTP_")
    ? `SAP servisi erişimi reddetti (${error.message.replace("SAP_HTTP_", "HTTP ")}).`
    : sapError(error);
}
export async function checkConnections(
  env: ServerEnv,
  signal: AbortSignal,
): Promise<ConnectionReport> {
  const check = async (
    configured: boolean,
    action: () => Promise<string>,
    failure: (e: any) => string,
  ): Promise<ConnectionCheck> => {
    try {
      return {
        state: configured ? "connected" : "unconfigured",
        message: configured ? await action() : "Sunucu ayarı gerekli.",
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        state: "error",
        message: failure(error),
        checkedAt: new Date().toISOString(),
      };
    }
  };
  const [sap, ai] = await Promise.all([
    check(
      !!env.SAP_ODATA_METADATA_URL,
      async () => {
        const result = await readSapMetadata(env, signal);
        return `OData bağlı · ${result.entities.length} varlık`;
      },
      sapFailure,
    ),
    // The assistant is the monX brain (monX-Beyin), reached only through SAP's /sap/bc/ymonx relay.
    check(
      !!env.SAP_ODATA_METADATA_URL,
      async () => {
        await createMinraClient(env).me(signal);
        return "monX beyin bağlı (SAP üzerinden)";
      },
      (error) => (error instanceof MinraError ? error.message : sapFailure(error)),
    ),
  ]);
  return { sap, ai };
}
/** monX's rules before a user's own source goes to SAP (same as YCL_MONX_DEV's gates for programs). */
const DENIED_STATEMENTS = ["EXEC SQL", "CALL 'SYSTEM'", "GENERATE SUBROUTINE POOL", "EDITOR-CALL", "DELETE REPORT"];
export function sourceGate(name: string, source: string): string | undefined {
  if (!/^(?:[ZY]|L[ZY]|\/[A-Z0-9_]{1,10}\/|L\/[A-Z0-9_]{1,10}\/)[A-Z0-9_/=]{0,60}$/.test(name))
    return "Yalnız Z*, Y* ya da müşteri ad alanındaki nesneler değiştirilebilir.";
  const upper = source.toUpperCase().replace(/\s+/g, " ");
  const denied = DENIED_STATEMENTS.find((s) => upper.includes(s));
  if (denied) return `Kodda izin verilmeyen bir komut var: ${denied}`;
  if (source.split("\n").some((line) => line.length > 255)) return "Bir satır 255 karakteri aşıyor.";
  return undefined;
}

export function createApi(env: ServerEnv, root: string) {
  const repository = createSapRepository(env);
  const enhancements = createEnhancementRepository(env);
  const minra = createMinraClient(env);
  /** GD-1 §7 / GD-6: the plan's steps run here, not in the browser; it waits only at approval cards. */
  const runner = createPlanRunner((m, p, b, s) => minra.engine(m, p, b, s), repository as any);
  /** Geliştirici devri GD-6 (U-9): a new chat pauses the developer's running plans bound to other chats; "devam" /
   *  "continue" / "kaldığın yerden" in a paused plan's own chat goes on. Never blocks the chat: failures are logged. */
  async function planChatHooks(input: any) {
    try {
      const conv = typeof input?.conversationId === "string" ? input.conversationId : "";
      const text = typeof input?.message === "string" ? input.message : "";
      if (!conv) await minra.engine("POST", "/v1/agent-plans/pause-for-new-chat", {}, AbortSignal.timeout(15_000));
      else if (/^\s*(devam|continue|kald[ıi]ğ[ıi]n yerden)\b/i.test(text)) {
        const r = await minra.engine("POST", "/v1/agent-plans/resume-by-chat", { conversationId: conv, text: text.trim() },
          AbortSignal.timeout(15_000));
        // resumed in its own chat: SAP read only (reconcile), then the steps go on here
        const aid = r.status < 300 ? r.body?.plan?.agentId : "";
        if (aid) void runner.resume(aid).catch((e) => console.log(`[monx] plan resume: ${e?.message || e}`));
      }
    } catch (e: any) {
      console.log(`[monx] plan chat hook: ${e?.message || e}`);
    }
  }
  const minraFailure = (e: any) =>
    e instanceof MinraError ? e.message : sapFailure(e);
  // Every SAP user has their own folder: server/.data/users/<user>/{workspaces,versions}. The user is
  // always the one of the request's session (currentUser), never a name the browser sends.
  const usersDir = resolve(root, "server/.data/users");
  const storeOf = (user: string) => {
    const home = resolve(usersDir, userFolder(user));
    return { user, dataDir: resolve(home, "workspaces"), versionDir: resolve(home, "versions") };
  };
  type Store = ReturnType<typeof storeOf>;
  // Code agents (agent.py): Test / Başla in a container, runs, secrets; the SDK reaches the brain via SAP
  const agents = createAgentRoutes({
    home: (user) => resolve(usersDir, userFolder(user)),
    engine: (method, path, body, signal) => minra.engine(method, path, body, signal),
  });
  // published code agents run by themselves: lease their runs on the brain's executor port (VPS-internal)
  if (env.MONX_EXECUTOR_URL && !env.VITEST)
    startExecutor({ url: String(env.MONX_EXECUTOR_URL).replace(/\/$/, ""), token: String(env.MONX_EXECUTOR_TOKEN || ""),
      home: (user) => resolve(usersDir, userFolder(user)) });
  const locks = new Map<string, Promise<unknown>>();
  // Model menu: each SAP user's own model for their chats (catalog id). Only that user's requests carry it;
  // the portal's active model stays what it is for everyone else.
  const chosenModels = new Map<string, string>();
  const fileFor = (store: Store, id: string) => {
    if (!validId(id)) throw new Error("Geçersiz çalışma alanı kimliği.");
    return resolve(store.dataDir, `${id}.json`);
  };
  async function serial<T>(id: string, action: () => Promise<T>) {
    const previous = locks.get(id) || Promise.resolve();
    const next = previous.catch(() => {}).then(action);
    locks.set(id, next);
    try {
      return await next;
    } finally {
      if (locks.get(id) === next) locks.delete(id);
    }
  }
  async function saved(store: Store, id: string): Promise<Workspace | undefined> {
    try {
      return parseWorkspace(JSON.parse(await readFile(fileFor(store, id), "utf8")));
    } catch (e: any) {
      if (e.code === "ENOENT") return undefined;
      throw e;
    }
  }
  async function allWorkspaces(store: Store) {
    await mkdir(store.dataDir, { recursive: true });
    const files = (await readdir(store.dataDir)).filter((name) =>
      name.endsWith(".json"),
    );
    return Promise.all(
      files.map(async (name) =>
        parseWorkspace(
          JSON.parse(await readFile(resolve(store.dataDir, name), "utf8")),
        ),
      ),
    );
  }
  function json(res: ServerResponse, status: number, data: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(JSON.stringify(data));
  }
  async function body(req: IncomingMessage, limit = 2500000) {
    if (
      !String(req.headers["content-type"] || "").startsWith("application/json")
    )
      throw new Error("JSON içerik gerekli.");
    let text = "";
    for await (const chunk of req) {
      text += chunk;
      if (text.length > limit)
        throw new Error(`İstek ${(limit / 1e6).toFixed(1)} MB sınırını aşıyor.`);
    }
    return JSON.parse(text || "{}");
  }
  // Hosts this server answers on: loopback, plus the public HTTPS name(s) it is published under
  // (MONX_PUBLIC_HOSTS, e.g. the Tailscale name), so SAP's launch page can send users here.
  const publicHosts = (env.MONX_PUBLIC_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const allowedHost = (hostname: string) =>
    ["127.0.0.1", "localhost", "[::1]"].includes(hostname) ||
    publicHosts.includes(hostname.toLowerCase());
  const secureCookie = (req: IncomingMessage) =>
    ssoEnabled(env) || req.headers["x-forwarded-proto"] === "https";
  const html = (res: ServerResponse, status: number, text: string) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`<!doctype html><meta charset="utf-8"><title>monX Coder</title>` +
      `<body style="font-family:sans-serif;margin:3em"><h2>monX Coder</h2><p>${text}</p></body>`);
  };
  /** The user's session: our cookie, else SAP's domain-wide MYSAPSSO2 cookie (customer SSO). */
  async function userSession(req: IncomingMessage, res: ServerResponse): Promise<SapSession | undefined> {
    const own = sessionFor(req.headers.cookie);
    if (own && !own.expired) return own;
    if (own) dropSession(own);               // SAP ended it: a new ticket is needed (launch)
    const ticket = requestCookies(req.headers.cookie).get("MYSAPSSO2");
    if (!ticket || !ssoEnabled(env)) return undefined;
    try {
      const session = await establish(env, ticket, true, sapResponse, AbortSignal.timeout(20000));
      res.setHeader("Set-Cookie", [sessionCookie(session, secureCookie(req)), userCookie(session, secureCookie(req))]);
      return session;
    } catch {
      return undefined;
    }
  }
  return async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    next?: () => void,
  ) {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (url.pathname === "/api/monx/runtime") {   // Theia's own route (process check), no SAP access
      next?.();
      return;
    }
    if (ssoEnabled(env) && allowedHost(url.hostname) && !url.pathname.startsWith("/api/monx") &&
        req.method === "GET") {
      // SAP's launch page sends the user here with a one-time ticket: open the session, drop the ticket
      const ticket = url.searchParams.get("sso");
      if (ticket) {
        try {
          const session = await establish(env, ticket, false, sapResponse, AbortSignal.timeout(20000));
          url.searchParams.delete("sso");
          res.writeHead(302, { Location: url.pathname + (url.search || ""),
            "Set-Cookie": [sessionCookie(session, secureCookie(req)), userCookie(session, secureCookie(req))],
            "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
          res.end();
        } catch {
          html(res, 403, "SAP oturumu açılamadı. Lütfen monX Coder'ı Fiori'deki menüden yeniden açın.");
        }
        return;
      }
      if (url.pathname === "/" && !(await userSession(req, res))) {
        const launch = launchUrl(env);
        if (launch) {
          res.writeHead(302, { Location: launch, "Cache-Control": "no-store" });
          res.end();
        } else html(res, 403, "SAP bağlantısı yapılandırılmamış.");
        return;
      }
    }
    let session: SapSession | undefined;
    if (url.pathname.startsWith("/api/monx") && ssoEnabled(env)) {
      session = await userSession(req, res);
      if (url.pathname === "/api/monx/session" && req.method === "GET") {
        json(res, session ? 200 : 401, session ? { user: session.user, sso: true } : { code: "sso_required", launch: launchUrl(env) });
        return;
      }
      if (!session || session.expired) {
        json(res, 401, { code: "sso_required", error: "SAP oturumu yok ya da süresi doldu. Sayfayı yenileyin.",
          launch: launchUrl(env) });
        return;
      }
    }
    return runWithSession(session, () => inner(req, res, next));
  };
  /**
   * The user's own change of any source object (program, include, class, interface, function module,
   * function group include), written as Eclipse ADT does in the user's SAP session, after monX's rules;
   * every write goes to SAP's log. Without SAP's log endpoint yet, programs keep YCL_MONX_DEV's way.
   */
  /**
   * "Uygula" through ADT (26 Nov 2026, "geçelim ADT'ye"): SAP prepares (every monX check, the new request, the log
   * rows; nothing written), the objects are created, written and activated through SAP's ADT as Eclipse does, then
   * their outcome goes to SAP's log, so the take-back works as before. Programs and includes for now; an apply with
   * other types, or MONX_APPLY_ADT=0, keeps YCL_MONX_APPLY's own write.
   */
  async function applyWorkcopy(input: any, signal: AbortSignal) {
    const objects: any[] = Array.isArray(input?.objects) ? input.objects : [];
    if (env.MONX_APPLY_V2 === "1" && env.MONX_APPLY_ADT !== "0" && objects.length > 0 && objects.every((o) => o &&
      ["PROG", "INCL", "CLAS", "FUGR", "FUNC", "DOMA", "DTEL", "TABL", "STRU", "TTYP"].includes(o.type)))
      return applyWorkcopyV2(input, signal);
    // ADT writes programs, includes, classes, function modules (a new one with its new group; an existing one keeps
    // its interface), domains, data elements, tables, structures (an existing one: new fields added to SAP's DDL, its
    // includes kept) and table types; an apply with a view or a search help (no ADT for them on 7.57) keeps
    // YCL_MONX_APPLY's own write
    const adt = env.MONX_APPLY_ADT !== "0" && objects.length > 0 && objects.every((o) => o &&
      ["PROG", "INCL", "CLAS", "FUGR", "FUNC", "DOMA", "DTEL", "TABL", "STRU", "TTYP"].includes(o.type));
    if (!adt) return minra.applyWorkcopy(input, signal);
    const prepared: any = await minra.applyWorkcopy({ ...input, mode: "prepare" }, signal);
    if (prepared?.applied || !Array.isArray(prepared?.objects)) return prepared;      // SAP's pre-check refused
    const rows: any[] = prepared.objects;
    if (!prepared.prepared)
      return { ...prepared, precheck: rows.map((r) => ({ type: r.type, name: r.name, ok: r.ok, errors: r.errors || [] })) };
    const sourceOf = (r: any) => objects.find((o) => o.type === r.type && String(o.name).toUpperCase() === r.name);
    const outcome = await repository.applyObjects({
      activate: input.activate !== false,
      objects: rows.map((r) => {
        const o = sourceOf(r);
        return { seq: r.seq, type: r.type, name: r.name, kind: r.kind, package: String(o?.package || "").toUpperCase(),
          title: String(o?.title || ""), source: String(o?.source || ""), request: String(r.request || "") };
      }),
    }, signal);
    const results = outcome.results.map((r) => ({
      seq: r.seq,
      ok: r.ok,
      message: r.errors.filter((e) => e.code === "adt").map((e) => e.message).join(" · "),
      ...(r.action ? { action: r.action } : {}),
    }));
    let recordError = "";
    await minra.recordApply(prepared.apply_id, results, signal).catch((e) => {
      recordError = minraFailure(e);
      console.error(`[monx] apply ${prepared.apply_id}: outcome not logged in SAP: ${recordError}`);
    });
    const written = outcome.results.every((r) => r.ok) && outcome.results.length === rows.length;
    return {
      ok: true,
      applied: true,
      via: "adt",
      apply_id: prepared.apply_id,
      status: written && (outcome.activated || input.activate === false) ? "DONE" : "PARTIAL",
      request: prepared.request,
      activated: outcome.activated,
      correlationId: prepared.correlationId,
      ...(recordError ? { warning: `SAP günlüğüne yazılamadı (geri alma çalışmayabilir): ${recordError}` } : {}),
      objects: rows.map((r) => {
        const result = outcome.results.find((x) => x.seq === r.seq);
        const errors = [...(result?.errors || []),
          ...(!outcome.activated && input.activate !== false && r === rows[rows.length - 1]
            ? outcome.activationErrors.map((message) => ({ code: "activation", message })) : [])];
        return { type: r.type, name: r.name, action: result?.action || r.action, request: r.request, task: r.task,
          ok: !!result?.ok && !errors.length, errors: result ? errors : [{ code: "not_run", message: "Yazılmadı: önceki nesnede durdu." }] };
      }),
    };
  }
  /**
   * "Doğrula" of a working copy (26 Nov 2026, ADT): an existing program, include or class is checked by SAP's ADT
   * check, as Ctrl+F2 and Eclipse do (an include inside its main program); a new object or a dictionary definition by
   * YCL_MONX_DEV (ADT cannot check what does not exist yet). As in Uygula, an error naming another new object of the
   * same working copy is left out: that object exists only after the write.
   */
  async function checkWorkcopy(input: any, signal: AbortSignal) {
    const objects: any[] = Array.isArray(input?.objects) ? input.objects : [];
    const ADT_CHECK: Record<string, string> = {
      PROG: "/sap/bc/adt/programs/programs", INCL: "/sap/bc/adt/programs/includes", CLAS: "/sap/bc/adt/oo/classes",
    };
    const viaAdt = env.MONX_APPLY_ADT === "0" ? [] : objects.filter((o) => o?.kind === "E" && ADT_CHECK[o.type]);
    const rest = objects.filter((o) => !viaAdt.includes(o));
    const newNames = objects.filter((o) => o?.kind === "N").map((o) => String(o.name).toUpperCase());
    const answers = new Map<any, any>();
    let correlationId: string | undefined;
    if (rest.length) {
      const answer: any = await minra.checkWorkcopy({ objects: rest }, signal);
      correlationId = answer?.correlationId;
      for (const o of rest) answers.set(o, (answer?.objects || []).find((x: any) => x.name === String(o.name).toUpperCase()));
    }
    if (viaAdt.length) {
      const uriOf = (o: any) => `${ADT_CHECK[o.type]}/${encodeURIComponent(String(o.name).toLowerCase())}`;
      const messages = await repository.syntaxCheck({
        objects: viaAdt.map((o) => ({ uri: uriOf(o), sourceUri: `${uriOf(o)}/source/main`, source: String(o.source || "") })),
      }, signal);
      const errors = messages.filter((m) => m.severity === "error" &&
        !newNames.some((n) => m.message.toUpperCase().includes(n)));
      for (const o of viaAdt) {
        const own = `${uriOf(o)}/source/main`;
        const mine = errors.filter((m) => m.uri === own || (!m.uri && o === viaAdt[0]) ||
          // an error SAP reports in an object that is not part of this working copy goes to the first checked one
          (o === viaAdt[0] && !viaAdt.some((x) => `${uriOf(x)}/source/main` === m.uri)));
        answers.set(o, {
          type: o.type, name: String(o.name).toUpperCase(), checked: true, ok: !mine.length, via: "adt",
          errors: mine.map((m) => ({
            code: "syntax_error",
            message: m.uri && m.uri !== own ? `${m.message} (${decodeURIComponent(m.uri.split("/").slice(-3)[0]).toUpperCase()})` : m.message,
            ...(m.uri === own && m.line ? { line: m.line } : {}),
          })),
        });
      }
    }
    return {
      objects: objects.map((o) => answers.get(o) ||
        { type: o.type, name: String(o.name).toUpperCase(), checked: false, ok: true, errors: [] }),
      ...(correlationId ? { correlationId } : {}),
    };
  }
  /**
   * "Uygulamayı geri al" (26 Nov 2026, ADT): SAP checks the approval and answers what to take back; ADT deletes what the
   * apply created and writes back what it changed; SAP marks what was taken back. A take-back with a function module or
   * an object ADT does not restore here (a table's or structure's change) is done by SAP itself, as before.
   */
  /** YCL_MONX_APPLY's write order: domain, data element, structure / table, table type, group, module, class... */
  // a declaration (hoisted): this part of createApi comes after its return
  function APPLY_RANK(type: string) {
    return ({ DOMA: 10, DTEL: 20, STRU: 30, TABL: 30, TTYP: 35, VIEW: 40, SHLP: 40, FUGR: 50, FUNC: 60, INTF: 70, CLAS: 80, INCL: 90, PROG: 100 } as Record<string, number>)[type] ?? 100;
  }
  /**
   * "Uygula" v2 (27 Nov 2026, "hazırlığı ADT'ye taşı", MONX_APPLY_V2=1): SAP only authorizes (the approval hash, YMONX
   * DEV, client, customer namespace, S_DEVELOP, naming rules, lock rules; nothing written). Then, as Eclipse does:
   * every object's request from ADT's transport check (a new request through ADT); an EXISTING object is checked by
   * ADT first and written only without errors (no unchecked write over an inactive version); the old contents go to
   * the brain's log; the objects are written inactive and activated together, which is the check of the NEW ones;
   * an activation with errors is undone (created deleted, changed written back), so one error writes nothing.
   */
  async function applyWorkcopyV2(input: any, signal: AbortSignal) {
    const objects: any[] = Array.isArray(input?.objects) ? input.objects : [];
    const applyId = String(input?.apply_id || "");
    const refused = (rows: { type: string; name: string; errors: { code: string; message: string; line?: number }[] }[]) =>
      ({ ok: true, applied: false, via: "adt", apply_id: applyId,
        precheck: objects.map((o) => {
          const row = rows.find((r) => r.type === o.type && r.name === String(o.name).toUpperCase());
          return { type: o.type, name: String(o.name).toUpperCase(), ok: !row?.errors.length, errors: row?.errors || [] };
        }) });
    // 1. SAP: the user approved exactly this, and every gate lets it through
    const authorized: any = await minra.applyWorkcopy({ ...input, mode: "authorize" }, signal);
    if (!authorized?.authorized) {
      if (Array.isArray(authorized?.precheck)) return { ...authorized, via: "adt" };
      return authorized;
    }
    const sorted = [...objects].sort((a, b) => APPLY_RANK(a.type) - APPLY_RANK(b.type));
    const rows = sorted.filter((o) => o.type !== "FUGR").map((o, i) => ({
      seq: i + 1, type: String(o.type), name: String(o.name).toUpperCase(), kind: o.kind === "E" ? "E" : "N",
      package: String(o.package || "").toUpperCase(), title: String(o.title || ""), source: String(o.source || ""), request: "",
    }));
    const newNames = rows.filter((r) => r.kind === "N").map((r) => r.name);
    // 2. where each object lives, its content now (existing ones) and its request (ADT's transport check)
    const states = new Map<number, { uri: string; old?: any }>();
    const errorsOf = new Map<number, { code: string; message: string; line?: number }[]>();
    for (const r of rows) {
      try {
        states.set(r.seq, await repository.objectState(r as any, signal));
      } catch (e: any) {
        errorsOf.set(r.seq, [{ code: "adt", message: e?.message || String(e) }]);
      }
    }
    const wanted = String(input?.request || "");
    let created = "";
    for (const r of rows) {
      const state = states.get(r.seq);
      if (!state) continue;
      try {
        const info = await repository.objectTransport({ ...r, uri: state.uri }, signal);
        if (info.local) r.request = "";
        else if (info.locked) r.request = info.locked.request;     // SAP's lock rules ran in authorize
        else if (/^[A-Z0-9]{3}K\d{6}$/.test(wanted.toUpperCase())) r.request = wanted.toUpperCase();
        else if (wanted.startsWith("NEW:")) {
          created ||= await repository.newRequest({ package: info.package || r.package, text: wanted.slice(4), ref: state.uri }, signal);
          r.request = created;
        } else errorsOf.set(r.seq, [{ code: "package_and_transport_required", message: `${r.name}: paket ${info.package} bir request istiyor.` }]);
      } catch (e: any) {
        errorsOf.set(r.seq, [{ code: "transport", message: e?.message || String(e) }]);
      }
    }
    // 3. an existing source object: ADT's check of the new source before anything is written
    const checkable = rows.filter((r) => r.kind === "E" && ["PROG", "INCL", "CLAS"].includes(r.type) && states.get(r.seq));
    if (checkable.length && !errorsOf.size) {
      const messages = await repository.syntaxCheck({ objects: checkable.map((r) => ({
        uri: states.get(r.seq)!.uri, sourceUri: `${states.get(r.seq)!.uri}/source/main`, source: r.source })) }, signal);
      for (const r of checkable) {
        const own = `${states.get(r.seq)!.uri}/source/main`;
        const mine = messages.filter((m) => m.severity === "error" && (m.uri === own || (!m.uri && r === checkable[0])) &&
          !newNames.some((n) => n !== r.name && m.message.toUpperCase().includes(n)));
        if (mine.length) errorsOf.set(r.seq, mine.map((m) => ({ code: "syntax_error", message: m.message, ...(m.line ? { line: m.line } : {}) })));
      }
    }
    if (errorsOf.size)
      return refused(rows.map((r) => ({ type: r.type, name: r.name, errors: errorsOf.get(r.seq) || [] })));
    // 4. the brain's log before the write: the take-back has the old contents even if this stops halfway
    await minra.applyLog({ apply_id: applyId, step: "start", request: created || wanted, rows: rows.map((r) => ({
      seq: r.seq, type: r.type, name: r.name, action: r.kind === "N" ? "CREATED" : "CHANGED", request: r.request,
      // a changed object's exact old content; a created one's address (the take-back deletes it there)
      old: JSON.stringify(states.get(r.seq)?.old || { uri: states.get(r.seq)!.uri }) })) }, signal);
    // 5. written inactive, activated together
    const activate = input.activate !== false;
    const outcome = await repository.applyObjects({ activate, objects: rows as any[] }, signal);
    const written = outcome.results.filter((x) => x.ok);
    const failed = outcome.results.some((x) => !x.ok) || outcome.results.length < rows.length || (activate && !outcome.activated);
    let undone = false;
    if (failed && written.length) {
      // 6. one error writes nothing: what this apply wrote is undone
      const back = await repository.restoreObjects({ objects: [...written].reverse().map((x) => {
        const r = rows.find((y) => y.seq === x.seq)!;
        return { seq: r.seq, name: r.name, action: r.kind === "N" ? (x.action || "CREATED") : "CHANGED",
          uri: states.get(r.seq)!.uri, request: r.request, old: states.get(r.seq)?.old };
      }) }, signal);
      undone = back.every((b) => b.ok);
      if (!undone) console.error(`[monx] apply ${applyId}: undo incomplete: ${JSON.stringify(back.filter((b) => !b.ok))}`);
    }
    const results = rows.map((r) => {
      const x = outcome.results.find((y) => y.seq === r.seq);
      return { seq: r.seq, ok: !failed && !!x?.ok, message: (x?.errors || []).map((e) => e.message).join(" · ").slice(0, 2000),
        ...(x?.action ? { action: x.action } : {}) };
    });
    let logError = "";
    await minra.applyLog({ apply_id: applyId, step: failed && undone ? "rolledback" : "result",
      results: failed && undone ? written.map((x) => ({ seq: x.seq, ok: true, message: "" })) : results }, signal).catch((e) => {
      logError = minraFailure(e);
      console.error(`[monx] apply ${applyId}: outcome not logged: ${logError}`);
    });
    if (failed && undone)
      return refused(rows.map((r) => {
        const x = outcome.results.find((y) => y.seq === r.seq);
        const errs = (x?.errors || []).map((e) => ({ code: e.code, message: e.message, ...(e.line ? { line: e.line } : {}) }));
        return { type: r.type, name: r.name, errors: errs.length || r !== rows[rows.length - 1] ? errs
          : outcome.activationErrors.map((message) => ({ code: "activation", message })) };
      }));
    return {
      ok: true, applied: true, via: "adt", apply_id: applyId,
      status: failed ? "PARTIAL" : "DONE", request: created || wanted, activated: outcome.activated,
      ...(logError ? { warning: `Günlüğe yazılamadı (geri alma çalışmayabilir): ${logError}` } : {}),
      objects: rows.map((r) => {
        const x = outcome.results.find((y) => y.seq === r.seq);
        return { type: r.type, name: r.name, action: x?.action || (r.kind === "N" ? "CREATED" : "CHANGED"), request: r.request,
          ok: !!x?.ok && !failed, errors: x ? x.errors : [{ code: "not_run", message: "Yazılmadı: önceki nesnede durdu." }] };
      }),
    };
  }
  /** The take-back of an apply logged in the brain (v2): the exact old contents written back, the created deleted. */
  async function rollbackApplyV2(applyId: string, signal: AbortSignal) {
    const log = await minra.applyLogGet(applyId, signal);
    const rows = log.rows.filter((r) => r.status === "OK").sort((a, b) => b.seq - a.seq);
    // as SAP's take-back answered it: 409 (the card shows the message)
    if (!rows.length) throw new MinraError("Geri alınacak bir şey yok (zaten geri alınmış ya da yazılmamış).", 409);
    const objects = rows.map((r) => {
      const old = r.old ? JSON.parse(r.old) : {};
      return { seq: r.seq, name: r.name, action: r.action, request: r.request, uri: String(old.uri || ""),
        ...(r.action === "CHANGED" ? { old } : {}) };
    });
    const results = await repository.restoreObjects({ objects }, signal);
    let logError = "";
    await minra.applyLog({ apply_id: applyId, step: "rolledback", results }, signal).catch((e) => { logError = minraFailure(e); });
    return {
      ok: true, via: "adt", apply_id: applyId,
      ...(logError ? { warning: `Günlüğe yazılamadı: ${logError}` } : {}),
      objects: rows.map((r) => {
        const x = results.find((y) => y.seq === r.seq);
        return { type: r.type, name: r.name, action: r.action, ok: !!x?.ok, message: x?.message || "" };
      }),
    };
  }
  async function rollbackApply(input: any, signal: AbortSignal) {
    // an apply logged in the brain (v2) is taken back from that log; an older one by SAP's YMONX_APPLY as before
    if (env.MONX_APPLY_V2 === "1" && /^[0-9a-f]{32}$/.test(String(input?.apply_id || ""))) {
      const logged = await minra.applyLogGet(String(input.apply_id), signal).catch((e: any) => (e?.status === 404 ? null : Promise.reject(e)));
      if (logged) return rollbackApplyV2(String(input.apply_id), signal);
    }
    if (env.MONX_APPLY_ADT === "0") return minra.rollbackApply(input, signal);
    const prepared: any = await minra.rollbackApply({ ...input, mode: "prepare" }, signal);
    const rows: any[] = Array.isArray(prepared?.objects) ? prepared.objects : [];
    if (!prepared?.prepared || !rows.length) return prepared;
    if (!rows.every((r) => takeBackThroughAdt(r))) return minra.rollbackApply(input, signal);
    const results = await repository.takeBack({
      objects: rows.map((r) => ({ seq: Number(r.seq), type: r.type, name: r.name, action: r.action, request: String(r.request || ""),
        old: r.old_b64 ? Buffer.from(String(r.old_b64), "base64").toString("utf8") : "" })),
    }, signal);
    let recordError = "";
    await minra.rollbackApply({ ...input, mode: "record", results }, signal).catch((e) => {
      recordError = minraFailure(e);
      console.error(`[monx] rollback ${input.apply_id}: not logged in SAP: ${recordError}`);
    });
    return {
      ok: true,
      via: "adt",
      apply_id: prepared.apply_id,
      ...(recordError ? { warning: `SAP günlüğüne yazılamadı: ${recordError}` } : {}),
      objects: rows.map((r) => {
        const result = results.find((x) => x.seq === Number(r.seq));
        return { type: r.type, name: r.name, action: r.action, ok: !!result?.ok, message: result?.message || "" };
      }),
    };
  }
  async function writeUserSource(input: any, activate: boolean, signal: AbortSignal) {
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const object = String(input?.uri || "") ? new URL(String(input.uri), configured).pathname : "";
    const name = String(input?.name || "").trim().toUpperCase();
    const source = typeof input?.source === "string" ? input.source : "";
    const objtype = String(input?.type || "").split("/")[0].toUpperCase().slice(0, 4) || "PROG";
    const transport = typeof input?.transport === "string" ? input.transport.trim().toUpperCase() : "";
    const refused = sourceGate(name, source);
    if (refused) throw new MinraError(refused, 400);
    // YMONX DEV, proven by SAP (Gate 3 of YCL_MONX_HTTP) before anything is written
    try {
      await minra.devLog({ action: "precheck" }, signal);
    } catch (e) {
      if (!(e instanceof MinraError) || (e.status !== 404 && e.status !== 501)) throw e;
      if (!/^\/sap\/bc\/adt\/programs\/programs\//i.test(object))
        throw new MinraError("Bu nesneyi yazmak için SAP'de YCL_MONX_HTTP'nin güncel hali gerekli (docs/ycl_monx_http.abap).", 501);
      return activate ? minra.activateSource(input, signal) : minra.saveSource(input, signal);
    }
    if (!WRITABLE_SOURCE.test(object))
      throw new MinraError("Bu nesne SAP'ye yazılamaz (program, include, sınıf, interface, fonksiyon modülü).", 400);
    const log = (status: "OK" | "FAILED", previous: string) =>
      minra.devLog({
        action: activate ? "coder_activate" : "coder_save",
        objtype,
        name,
        package: String(input?.package || ""),
        transport,
        status,
        sha256: createHash("sha256").update(source).digest("hex"),
        lines_new: source.split("\n").length,
        lines_old: previous ? previous.split("\n").length : 0,
        prev_b64: Buffer.from(previous, "utf8").toString("base64"),
      }, AbortSignal.timeout(30000)).catch((e) => console.error(`[monx] log failed: ${e?.message || e}`));
    try {
      const written = await repository.writeSource({ ...input, activate }, signal);
      await log("OK", written.previous);
      return activate
        ? { unchanged: false, package: String(input?.package || ""), transport, task: "", lines: written.lines }
        : { saved: true, transport, task: "" };
    } catch (e: any) {
      await log("FAILED", typeof e?.previous === "string" ? e.previous : "");
      throw new MinraError(e?.message || "SAP'ye yazılamadı.", 422);
    }
  }
  async function inner(
    req: IncomingMessage,
    res: ServerResponse,
    next?: () => void,
  ) {
    const url = new URL(
      req.url || "/",
      `http://${req.headers.host || "127.0.0.1"}`,
    );
    if (!url.pathname.startsWith("/api/monx")) {
      next?.();
      return;
    }
    try {
      if (!allowedHost(url.hostname)) {
        json(res, 403, {
          error: "Yerel sunucu yalnız loopback üzerinden kullanılır.",
        });
        return;
      }
      if (req.headers.origin && new URL(req.headers.origin).host !== url.host) {
        json(res, 403, { error: "Farklı origin isteği reddedildi." });
        return;
      }
      const route = url.pathname.slice("/api/monx".length);
      // Development (MONX_SSO off): the configured credential's user; with SSO this route is answered earlier.
      if (route === "/session" && req.method === "GET") {
        json(res, 200, { user: currentUser(env), sso: false });
        return;
      }
      // Request (transport) of a program, as Eclipse ADT shows it
      if (route === "/sap/transport" && req.method === "GET") {
        try {
          json(res, 200, await repository.transportInfo(url.searchParams.get("uri") || "", AbortSignal.timeout(30000),
            url.searchParams.get("package") || undefined));
        } catch (e: any) {
          json(res, 502, { error: e?.message || "Request bilgisi okunamadı." });
        }
        return;
      }
      if (route === "/sap/where-used" && req.method === "GET") {
        try {
          json(
            res,
            200,
            await repository.whereUsed(
              url.searchParams.get("kind") || "",
              url.searchParams.get("name") || "",
              AbortSignal.timeout(55000),
            ),
          );
        } catch (e: any) {
          json(res, 502, { error: e?.message || "SAP kullanım listesi okunamadı." });
        }
        return;
      }
      if (
        (route === "/sap/search" || route === "/sap/source") &&
        req.method === "GET"
      ) {
        try {
          const signal = AbortSignal.timeout(55000);
          const query = url.searchParams.get("query") || "",
            type = url.searchParams.get("type") || "",
            uri = url.searchParams.get("uri") || "";
          json(
            res,
            200,
            route === "/sap/search"
              ? await repository.search(query, type, signal)
              : uri.startsWith(ENHO_URI)
                ? await enhancements.open(uri, signal)
                : await repository.open(uri, signal),
          );
        } catch (e: any) {
          const safe =
            /^(?:SAP ADT|SAP geçerli|SAP kaynak|Nesneyi önce|En az|Desteklenmeyen|Bu nesnenin|Yalnız nesnenin|Bu enhancement|Geçersiz enhancement)/.test(
              e?.message || "",
            );
          json(res, 502, {
            error: enhancementError(e) || (safe ? e.message : sapFailure(e)),
          });
        }
        return;
      }
      if (route.startsWith("/minra/conversations") && req.method === "GET") {
        try {
          const id = route.slice("/minra/conversations".length).replace(/^\//, "");
          const signal = AbortSignal.timeout(30000);
          json(res, 200, id ? await minra.conversation(id, signal) : await minra.conversations(signal));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // The customer's naming rules (YMONX_NAMING): read by developers, replaced by a YMONX ADMIN user
      if (route === "/minra/naming-rules" && req.method === "GET") {
        try {
          const result = await minra.namingRules(url.searchParams.get("package") || "", AbortSignal.timeout(60000));
          json(res, 200, result);
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/minra/object-types" && req.method === "GET") {
        try {
          json(res, 200, await minra.objectTypes(AbortSignal.timeout(60000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/minra/models" && req.method === "GET") {
        try {
          const models = await minra.models(AbortSignal.timeout(30000));
          const chosen = chosenModels.get(currentUser(env));
          json(res, 200, { ...models, chosen: models.options.some((o) => o.id === chosen) ? chosen : null });
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // Otonom ajanlar > Şablonlar: designs sent from the Fiori agent screen ("Geliştiriciye gönder")
      if (route === "/minra/agent-handoffs" && req.method === "GET") {
        try {
          json(res, 200, await minra.agentTemplates(AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route.startsWith("/minra/agent-handoffs/") && req.method === "GET") {
        try {
          const id = decodeURIComponent(route.slice("/minra/agent-handoffs/".length));
          json(res, 200, await minra.agentTemplate(id, AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // the bell (26 Nov 2026): the same notifications as the Fiori bell
      if (route === "/minra/notifications" && req.method === "GET") {
        try {
          json(res, 200, await minra.notifications(AbortSignal.timeout(20000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/minra/live" && req.method === "GET") {
        // the SAP steps of the running answer, for the chat's "Düşünüyor" line (polled while it waits)
        try {
          json(res, 200, await minra.live(url.searchParams.get("conversationId"), AbortSignal.timeout(15000)));
        } catch (e: any) {
          console.log(`[monx] /minra/live failed: ${String(e?.status || "")} ${String(e?.message || e).slice(0, 200)}`);
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/minra/folders" && req.method === "GET") {
        try {
          json(res, 200, await minra.folders(AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route.startsWith("/minra/folders/") && req.method === "DELETE") {
        try {
          const id = decodeURIComponent(route.slice("/minra/folders/".length));
          json(res, 200, await minra.deleteFolder(id, AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // History panel: delete or pin one of the user's own conversations (the brain checks the owner)
      if (route.startsWith("/minra/conversations/") && req.method === "DELETE") {
        try {
          const id = decodeURIComponent(route.slice("/minra/conversations/".length));
          json(res, 200, await minra.deleteConversation(id, AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // Fiori Asistan > "Coder'a aktar": the conversation waiting for this user (taken once by the chat panel)
      if (route === "/minra/coder-open" && req.method === "POST") {
        try {
          json(res, 200, await minra.coderOpen(AbortSignal.timeout(20000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/minra/me" && req.method === "GET") {
        try {
          json(res, 200, await minra.me(AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/connections/check" && req.method === "POST") {
        await body(req);
        json(res, 200, await checkConnections(env, AbortSignal.timeout(30000)));
        return;
      }
      if (route === "/status" && req.method === "GET") {
        json(res, 200, {
          storage: "local-server",
          modelName: "monX beyin",
          capabilities: {
            save: true,
            generate: false,
            validate: true,
            test: true,
            publish: true,
            sap: !!env.SAP_ODATA_METADATA_URL,
          },
        });
        return;
      }
      if (route === "/workspaces" && req.method === "GET") {
        json(res, 200, await allWorkspaces(storeOf(currentUser(env))));
        return;
      }
      // Otonom ajanlar: last run of each agent (cards), one agent's runs, secret names, diff to the published version
      if (route === "/agents/runs-summary" && req.method === "GET") {
        const user = currentUser(env);
        const out: Record<string, unknown> = {};
        for (const ws of (await allWorkspaces(storeOf(user))).filter((w) => w.mode === "agent")) {
          const last = (await agents.runs(user, ws.id))[0];
          if (last) out[ws.id] = { n: last.n, mode: last.mode, status: last.status, startedAt: last.startedAt };
        }
        json(res, 200, out);
        return;
      }
      // Kod ajanını sil (26 Nov 2026): the brain's record (Ajan Takip, its request), its runs and secrets, the workspace
      const agentDelete = /^\/agents\/([a-zA-Z0-9_-]{1,100})$/.exec(route);
      if (agentDelete && req.method === "DELETE") {
        const [, id] = agentDelete;
        const user = currentUser(env);
        const store = storeOf(user);
        const ws = await saved(store, id);
        if (ws && ws.mode !== "agent") {
          json(res, 400, { error: "Yalnız kod ajanları buradan silinir." });
          return;
        }
        try {
          await agents.remove(user, id);
        } catch (e: any) {
          json(res, 409, { error: e?.message || String(e) });
          return;
        }
        await serial(`${store.user}/${id}`, () => rm(fileFor(store, id), { force: true }));
        console.log(`[monx] /agents ${id} deleted ${user}`);
        json(res, 200, { deleted: true });
        return;
      }
      const agentGet = /^\/agents\/([a-zA-Z0-9_-]{1,100})\/(runs|secrets|diff)$/.exec(route);
      if (agentGet && req.method === "GET") {
        const [, id, what] = agentGet;
        const user = currentUser(env);
        const ws = await saved(storeOf(user), id);
        if (!ws) {
          json(res, 404, { error: "Ajan önce kaydedilmeli." });
          return;
        }
        if (what === "runs") json(res, 200, { runs: (await agents.runs(user, id)).slice(0, 30) });
        else if (what === "secrets") json(res, 200, { secrets: await agents.secretNames(user, ws) });
        else {
          const directory = resolve(storeOf(user).versionDir, id);
          let names: string[] = [];
          try {
            names = (await readdir(directory)).filter((n) => n.endsWith(".json")).sort();
          } catch (e: any) {
            if (e.code !== "ENOENT") throw e;
          }
          const last = names.length ? JSON.parse(await readFile(resolve(directory, names[names.length - 1]), "utf8")) : null;
          const before = new Map<string, string>((last?.workspace?.files || []).map((f: any) => [f.path, f.content]));
          const paths = [...new Set([...before.keys(), ...ws.files.map((f) => f.path)])].sort();
          json(res, 200, { version: last ? names[names.length - 1].replace(/\.json$/, "") : null,
            files: paths.map((p) => ({ path: p, before: before.get(p) ?? null, after: ws.files.find((f) => f.path === p)?.content ?? null }))
              .filter((f) => f.before !== f.after) });
        }
        return;
      }
      if (route.startsWith("/versions/") && req.method === "GET") {
        const id = decodeURIComponent(route.slice("/versions/".length));
        if (!validId(id)) throw new Error("Geçersiz kimlik.");
        const directory = resolve(storeOf(currentUser(env)).versionDir, id);
        let files: string[] = [];
        try {
          files = await readdir(directory);
        } catch (e: any) {
          if (e.code !== "ENOENT") throw e;
        }
        const rows = await Promise.all(
          files
            .filter((name) => name.endsWith(".json"))
            .map(async (name) => {
              const text = await readFile(resolve(directory, name), "utf8");
              const data = JSON.parse(text);
              return {
                version: name.slice(0, -5),
                releaseNote: data.releaseNote,
                digest: createHash("sha256").update(text).digest("hex"),
              };
            }),
        );
        json(res, 200, rows.reverse());
        return;
      }
      if (route === "/sap/metadata" && req.method === "GET") {
        try {
          json(
            res,
            200,
            await readSapMetadata(env, AbortSignal.timeout(20000)),
          );
        } catch (e: any) {
          json(res, 502, {
            error: sapFailure(e),
            code: e?.cause?.code || e?.code,
          });
        }
        return;
      }
      // SAP'deki ajanlar: the brain's agent engine, only these paths and methods (the rest stays closed)
      if (route.startsWith("/minra/engine/")) {
        const path = route.slice("/minra/engine".length);
        const method = req.method as "GET" | "POST" | "PUT" | "DELETE";
        const allowed = ENGINE_ROUTES.some(([m, re]) => m === method && re.test(path));
        if (!allowed) {
          json(res, 404, { error: "Bu ajan işlemi yok." });
          return;
        }
        try {
          const input = method === "GET" || method === "DELETE" ? undefined : await body(req, 2_500_000);
          const slow = /\/(test-runs|sap-results|approve|action-decline|propose|autofill|codegen)$/.test(path) || path.startsWith("/agent-values/")
            || path.startsWith("/sap-actions");
          // SAP's gate passes only limit/format/disposition: no other query string goes on
          const query = path.startsWith("/agent-values/") ? url.search : "";
          const out = await minra.engine(method, `/v1${path}${query}`, input,
                                         AbortSignal.timeout(slow ? 240000 : 30000));
          if (/\/(test-runs|publish)$/.test(path))
            console.log(`[monx] /engine${path} ${out.status} ${currentUser(env)}`);
          json(res, out.status, out.body);
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // A 10 MB attachment arrives as base64.
      // A 10 MB attachment arrives as base64; working copies and source writes carry up to 5 MB of source
      const input = await body(req, route === "/minra/files" ? 15_000_000
        : /^\/(?:workspaces\/|publish|validate|sap\/check|sap\/navigation|sap\/source\/)/.test(route) ? 12_000_000 : 2_500_000);
      if (route === "/minra/naming-rules" && req.method === "PUT") {
        try {
          const result = await minra.uploadNamingRules(input, AbortSignal.timeout(120000));
          console.log(`[monx] /minra/naming-rules PUT ${currentUser(env)} ok=${(result as any).ok !== false}`);
          json(res, 200, result);
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // Only the user's explicit "SAP'ye kaydet" confirmation reaches this route;
      // the AI tools have no path to it.
      // Model menu: the user's own model; null goes back to the portal's active model
      // A developer takes a template (one developer each) or sends it back to the consultant with a note
      const templateAction =/^\/minra\/agent-handoffs\/([0-9a-f]{32})\/(take|return|apply|ready|publish)$/.exec(route);
      if (templateAction && req.method === "POST") {
        const [, id, action] = templateAction;
        try {
          const result = action === "take"
            ? await minra.takeAgentTemplate(id, AbortSignal.timeout(30000))
            : action === "apply"
              ? await minra.applyAgentTemplate(id, input, AbortSignal.timeout(30000))
              : action === "ready"
                ? await minra.handoffReady(id, { note: String(input?.note || "") }, AbortSignal.timeout(30000))
                : action === "publish"
                  ? await minra.publishHandoff(id, input, AbortSignal.timeout(30000))
                  : await minra.returnAgentTemplate(id, input, AbortSignal.timeout(30000));
          console.log(`[monx] /agent-handoffs ${id.slice(0, 8)} ${action} ${currentUser(env)}`);
          json(res, 200, result);
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      const notificationRead = /^\/minra\/notifications\/(read-all|[0-9a-f]{32}\/read)$/.exec(route);
      if (notificationRead && req.method === "POST") {
        try {
          const what = notificationRead[1];
          json(res, 200, await minra.readNotification(what === "read-all" ? null : what.slice(0, 32),
            AbortSignal.timeout(20000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route === "/minra/models" && req.method === "PUT") {
        try {
          const user = currentUser(env);
          const id = input?.model;
          if (id === null) chosenModels.delete(user);
          else {
            const models = await minra.models(AbortSignal.timeout(30000));
            if (typeof id !== "string" || !models.options.some((o) => o.id === id))
              throw new MinraError("Bu model seçilemez.", 400);
            chosenModels.set(user, id);
          }
          json(res, 200, { chosen: chosenModels.get(user) ?? null });
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // Projects (the brain's folders of this user)
      if ((route === "/minra/folders" && req.method === "POST") ||
          (route.startsWith("/minra/folders/") && req.method === "PATCH")) {
        try {
          const signal = AbortSignal.timeout(30000);
          json(res, 200, route === "/minra/folders"
            ? await minra.createFolder(input, signal)
            : await minra.renameFolder(decodeURIComponent(route.slice("/minra/folders/".length)), input, signal));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route.startsWith("/minra/conversations/") && req.method === "PATCH") {
        try {
          const id = decodeURIComponent(route.slice("/minra/conversations/".length));
          json(res, 200, await minra.pinConversation(id, input, AbortSignal.timeout(30000)));
        } catch (e: any) {
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      // Voice assistant: a one-use Gemini Live token from the monX brain (its portal holds the voice model
      // and the key), asked in the user's own SAP session; Coder keeps no key
      if (route === "/voice/token" && req.method === "POST") {
        const user = currentUser(env);
        try {
          const result = await minra.voiceToken(AbortSignal.timeout(20000));
          console.log(`[monx] /voice/token ${user} ok (${result.model || "?"})`);
          json(res, 200, result);
        } catch (e: any) {
          console.log(`[monx] /voice/token ${user} hata: ${e?.message || e}`);
          json(res, e instanceof MinraError ? e.status : 502, { error: e?.message || "Ses jetonu alınamadı." });
        }
        return;
      }
      // Eclipse F3 / SE38 double-click: where the name under the cursor is defined (no source in the log)
      if (route === "/sap/navigation" && req.method === "POST") {
        try {
          const target = await repository.navigationTarget(input, AbortSignal.timeout(30000));
          console.log(`[monx] /sap/navigation ${target ? `${target.name}:${target.line ?? "-"}` : "tanım yok"}`);
          json(res, 200, { target });
        } catch (e: any) {
          console.log(`[monx] /sap/navigation hata: ${e?.message || e}`);
          json(res, 502, { error: e?.message || "Tanım bulunamadı." });
        }
        return;
      }
      if (route === "/sap/transport" && req.method === "POST") {
        try {
          const result = await repository.createTransport(input, AbortSignal.timeout(60000));
          console.log(`[monx] /sap/transport created ${result.request}`);
          json(res, 200, result);
        } catch (e: any) {
          json(res, 502, { error: e?.message || "Request oluşturulamadı." });
        }
        return;
      }
      if ((route === "/sap/completion" || route === "/sap/elementinfo") && req.method === "POST") {
        try {
          json(res, 200, route === "/sap/completion"
            ? { proposals: await repository.codeCompletion(input, AbortSignal.timeout(20000)) }
            : { info: await repository.elementInfo(input, AbortSignal.timeout(20000)) });
        } catch (e: any) {
          json(res, 502, { error: e?.message || "SAP cevap vermedi." });
        }
        return;
      }
      if (route === "/sap/atc" && req.method === "POST") {
        const started = Date.now();
        try {
          const findings = await repository.atcCheck(input, AbortSignal.timeout(170000));
          console.log(`[monx] /sap/atc ok ${findings.length} bulgu ${Date.now() - started} ms`);
          json(res, 200, { findings });
        } catch (e: any) {
          json(res, 502, { error: e?.message || "ATC çalışmadı." });
        }
        return;
      }
      if ((route === "/sap/versions" || route === "/sap/version") && req.method === "POST") {
        try {
          json(res, 200, route === "/sap/versions"
            ? { versions: await repository.versions(input, AbortSignal.timeout(60000)) }
            : { source: await repository.versionSource(input, AbortSignal.timeout(60000)) });
        } catch (e: any) {
          json(res, 502, { error: e?.message || "Version geçmişi okunamadı." });
        }
        return;
      }
      if (route === "/sap/rename" && req.method === "POST") {
        try {
          json(res, 200, await repository.renameEvaluate(input, AbortSignal.timeout(60000)));
        } catch (e: any) {
          json(res, 502, { error: e?.message || "Yeniden adlandırma değerlendirilemedi." });
        }
        return;
      }
      if (route === "/sap/datapreview" && req.method === "POST") {
        try {
          json(res, 200, await repository.dataPreview(input, AbortSignal.timeout(60000)));
        } catch (e: any) {
          json(res, 502, { error: e?.message || "Veri önizlemesi çalışmadı." });
        }
        return;
      }
      if (route === "/sap/unit" && req.method === "POST") {
        const started = Date.now();
        try {
          const result = await repository.unitRun(input, AbortSignal.timeout(170000));
          console.log(`[monx] /sap/unit ok ${result.methods.length} test ${Date.now() - started} ms`);
          json(res, 200, result);
        } catch (e: any) {
          json(res, 502, { error: e?.message || "ABAP Unit çalışmadı." });
        }
        return;
      }
      if (route === "/sap/prettyprint" && req.method === "POST") {
        try {
          json(res, 200, { source: await repository.prettyPrint(input?.source, AbortSignal.timeout(60000)) });
        } catch (e: any) {
          json(res, 502, { error: e?.message || "SAP Pretty Printer çalışmadı." });
        }
        return;
      }
      if (route === "/sap/check" && req.method === "POST") {
        const started = Date.now();
        try {
          const result = await repository.syntaxCheck(input, AbortSignal.timeout(60000));
          // Outcome only: no source in the log
          console.log(`[monx] /sap/check ok ${Array.isArray(result) ? result.length : "?"} mesaj ${Date.now() - started} ms`);
          json(res, 200, result);
        } catch (e: any) {
          console.log(`[monx] /sap/check failed: ${String(e?.message || e).slice(0, 200)} ${Date.now() - started} ms`);
          json(res, 502, { error: e?.message || "SAP sözdizimi kontrolü çalışmadı." });
        }
        return;
      }
      if (
        (route === "/minra/chat" ||
          route === "/minra/compact" ||
          route === "/minra/files" ||
          route === "/minra/approve" ||
          route === "/minra/programs/draft" ||
          route === "/minra/transport-options" ||
          route === "/minra/requests" ||
          route === "/minra/plan/validate" ||
          route === "/minra/names/suggest" ||
          route === "/minra/apply" ||
          route === "/minra/apply/rollback" ||
          route === "/minra/check" ||
          route === "/sap/source/save" ||
          route === "/sap/source/activate") &&
        req.method === "POST"
      ) {
        const started = Date.now();
        // Outcome only: no draft token, source or transport content in the log.
        const trace = (outcome: string) =>
          console.log(`[monx] ${route} ${outcome} ${Date.now() - started} ms`);
        try {
          // Writing a program can take the model several minutes
          const signal = AbortSignal.timeout(route === "/minra/chat" ? 600_000 : 180_000);
          if (route === "/minra/chat") await planChatHooks(input);
          const result =
            route === "/minra/chat"
              ? await minra.chat(input, signal, chosenModels.get(currentUser(env)))
              : route === "/minra/files"
              ? await minra.upload(input, signal)
              : // Reached only from the user's Kaydet / Aktive et, never from the AI.
                route === "/sap/source/save" || route === "/sap/source/activate"
                ? await writeUserSource(input, route === "/sap/source/activate", signal)
                : route === "/minra/programs/draft"
                  ? await minra.programDraft(input, signal)
                  : route === "/minra/transport-options"
                    ? await minra.transportOptions(input, signal)
                    : route === "/minra/requests"
                      ? await minra.createRequest(input, signal)
                      : route === "/minra/plan/validate"
                        ? await minra.validateNames(input, signal)
                        : route === "/minra/names/suggest"
                          ? await minra.suggestNames(input, signal)
                          : route === "/minra/apply"
                            ? await applyWorkcopy(input, signal)
                            : route === "/minra/apply/rollback"
                              ? await rollbackApply(input, signal)
                              : route === "/minra/check"
                              ? await checkWorkcopy(input, signal)
                              : route === "/minra/compact"
                              ? await minra.compact(input, signal)
                              : await minra.approve(input, signal);
          trace(
            route === "/sap/source/activate"
              ? `ok ${(result as any).unchanged ? "unchanged" : `written ${(result as any).lines} lines`}`
              : "ok",
          );
          json(res, 200, result);
        } catch (e: any) {
          trace(`failed: ${minraFailure(e)}`);
          json(res, e instanceof MinraError ? e.status : 502, { error: minraFailure(e) });
        }
        return;
      }
      if (route.startsWith("/workspaces/") && req.method === "PUT") {
        const workspace = parseWorkspace(input.workspace);
        const id = decodeURIComponent(route.slice("/workspaces/".length));
        if (workspace.id !== id)
          throw new Error("Çalışma alanı kimliği uyuşmuyor.");
        const store = storeOf(currentUser(env));
        const result = await serial(`${store.user}/${id}`, async () => {
          const previous = await saved(store, id);
          if (
            (previous?.serverRevision || undefined) !== input.expectedRevision
          ) {
            return { conflict: true };
          }
          const revision = randomUUID();
          const nextWorkspace = { ...workspace, serverRevision: revision };
          await mkdir(store.dataDir, { recursive: true });
          const target = fileFor(store, id),
            temporary = `${target}.${randomUUID()}.tmp`;
          await writeFile(temporary, JSON.stringify(nextWorkspace));
          await rename(temporary, target);
          return { revision };
        });
        json(res, "conflict" in result ? 409 : 200, result);
        return;
      }
      if (route === "/validate" && req.method === "POST") {
        json(res, 200, validateLocal(parseWorkspace(input.workspace)));
        return;
      }
      // Geliştirici devri GD-4: the plan's SAP steps (the plan itself is the brain's, read and changed via /minra/engine).
      // A draft (name-check, skeleton, method/<block>) never writes; the write paths run after the step's card.
      // GD-1 §7: Başla / a nudge (run), Onayla on the waiting card (approve), Devam (resume): the server goes on
      const planRun = /^\/plan\/(agt_[A-Za-z0-9_-]{1,60})\/(run|approve|resume)$/.exec(route);
      if (planRun && req.method === "POST") {
        const [, aid, what] = planRun;
        const given = (input || {}) as any;               // the body is read once, above
        try {
          const out = what === "run" ? await runner.run(aid, { start: given.start === true, again: Number(given.again) || 0 })
            : what === "approve" ? await runner.approve(aid, { package: given.package, request: given.request })
            : await runner.resume(aid);
          if (what !== "run") console.log(`[monx] /plan ${aid.slice(0, 12)} ${what} ${currentUser(env)}`);
          json(res, 200, out);
        } catch (e: any) {
          if (e instanceof PlanStepError) json(res, e.status, e.body);
          else json(res, e instanceof MinraError ? e.status : 502, { error: e?.message || String(e) });
        }
        return;
      }
      const planStep = /^\/plan\/(agt_[A-Za-z0-9_-]{1,60})\/(name-check|requests|new-request|packages|skeleton|skeleton\/write|quality|register|register\/approve|task-check|reconcile|undo\/[1-9][0-9]{0,2}|method\/([A-Za-z0-9_-]{1,64})(\/write)?)$/.exec(route);
      if (planStep && req.method === "POST") {
        const [, aid, what, block, write] = planStep;
        const given = (input || {}) as any;               // the body is read once, above (a second read is empty)
        const steps = createPlanSteps((m, p, b, s) => minra.engine(m, p, b, s), repository as any);
        const signal = AbortSignal.timeout(180_000);
        try {
          const out = what === "name-check" ? await steps.nameCheck(aid, signal)
            : what === "requests" ? await steps.requestOptions(aid, given, signal)
            : what === "new-request" ? await steps.createRequest(aid, given, currentUser(env), signal)
            : what === "packages" ? await steps.packageOptions(given, signal)
            : what === "skeleton" ? await steps.skeletonDraft(aid, signal)
            : what === "skeleton/write" ? await steps.skeletonWrite(aid, given, signal)
            : what === "quality" ? await steps.quality(aid, given, signal)
            : what === "register" ? await steps.registerCard(aid, signal)
            : what === "task-check" ? await steps.taskCheck(aid, currentUser(env), signal)
            : what === "register/approve" ? await steps.registerApprove(aid, given, signal)
            : what === "reconcile" ? await steps.reconcile(aid, signal)
            : what.startsWith("undo/") ? await steps.undo(aid, Number(what.slice(5)), given, signal)
            : write ? await steps.methodWrite(aid, block, given, signal)
            : await steps.methodDraft(aid, block, given, signal);
          if (/write|quality|undo|register|new-request/.test(what)) console.log(`[monx] /plan ${aid.slice(0, 12)} ${what} ${currentUser(env)}`);
          json(res, 200, out);
        } catch (e: any) {
          if (e instanceof PlanStepError) json(res, e.status, e.body);
          else json(res, e instanceof MinraError ? e.status : 502, { error: e?.message || String(e) });
        }
        return;
      }
      // Test et (editor): runs the workspace as it is in the editor, in a container
      if (route === "/test" && req.method === "POST") {
        const ws = parseWorkspace(input.workspace);
        if (ws.mode !== "agent") throw new Error("Yalnız otonom ajanlar test edilir.");
        const { record, result } = await agents.test(currentUser(env), ws);
        console.log(`[monx] /test ${ws.id.slice(0, 8)} #${record.n} ${record.status} ${currentUser(env)}`);
        json(res, 200, { ...result, run: record });
        return;
      }
      // Kuru çalıştır (plan kartı, GD-3): agent.py on sample data, nothing leaves Coder
      if (route === "/dry-run" && req.method === "POST") {
        const ws = parseWorkspace(input.workspace);
        if (ws.mode !== "agent") throw new Error("Yalnız otonom ajanlar çalıştırılır.");
        const { record, result } = await agents.dry(currentUser(env), ws);
        console.log(`[monx] /dry-run ${ws.id.slice(0, 8)} #${record.n} ${record.status} ${currentUser(env)}`);
        json(res, 200, { ...result, run: record });
        return;
      }
      const agentPost = /^\/agents\/([a-zA-Z0-9_-]{1,100})\/(start|secrets)$/.exec(route);
      if (agentPost && (req.method === "POST" || req.method === "PUT")) {
        const [, id, what] = agentPost;
        const user = currentUser(env);
        const ws = await saved(storeOf(user), id);
        if (!ws || ws.mode !== "agent") {
          json(res, 404, { error: "Ajan önce kaydedilmeli." });
          return;
        }
        if (what === "start") {
          const record = await agents.execute(user, ws, "run");
          console.log(`[monx] /agents/start ${id.slice(0, 8)} #${record.n} ${record.status} ${user}`);
          json(res, 200, { run: record });
        } else {
          json(res, 200, await agents.setSecret(user, id, String(input.name || ""), String(input.value ?? "")));
        }
        return;
      }
      if (route === "/publish" && req.method === "POST") {
        const store = storeOf(currentUser(env));
        const result = await serial(`${store.user}/${input.workspaceId}`, async () => {
          const ws = await saved(store, String(input.workspaceId));
          if (!ws || ws.serverRevision !== input.expectedRevision)
            return { conflict: true };
          if (
            typeof input.releaseNote !== "string" ||
            input.releaseNote.trim().length < 15
          )
            throw new Error("En az 15 karakterlik version notu gerekli.");
          if (validateLocal(ws).some((d) => d.severity === "error"))
            throw new Error("Doğrulama hatalarını düzeltin.");
          // geliştirici devri GD-7: a plan-built agent: the class as SAP has it now (the developer's own edits too) is
          // audited again right before the publish; the brain's gate refuses a read method that writes (H-8b)
          const flowId = flowAgentOf(ws);
          if (flowId) {
            const plan = (await minra.engine("GET", `/v1/agents/${flowId}/plan`, undefined, AbortSignal.timeout(30_000))).body?.plan;
            if (plan?.names?.class) {
              const info = await repository.classInfo(plan.names.class, AbortSignal.timeout(60_000));
              const audit = await minra.engine("POST", `/v1/agents/${flowId}/plan/audit`, { source: info.source },
                AbortSignal.timeout(30_000));
              if (audit.status >= 300 || !audit.body?.ok)
                throw new Error("Okuma metodunda SAP'ye yazan kod var; Yayımla kapalı.");
            }
          }
          // a passed test of exactly these files, or (no test) a written waiver
          const tested = ws.mode === "agent" && typeof input.testRunId === "string" &&
            await agents.passedTest(store.user, ws, input.testRunId);
          if (
            !tested &&
            (typeof input.waiverReason !== "string" ||
            input.waiverReason.trim().length < 15)
          )
            throw new Error(
              ws.mode === "agent"
                ? "Önce kaydedip Test et; bu kodla geçen bir test gerekli."
                : "İzole test servisi bağlı değil. Yerel version için yazılı muafiyet gerekli.",
            );
          const directory = resolve(store.versionDir, ws.id);
          await mkdir(directory, { recursive: true });
          const version = `local-${Date.now()}-${randomUUID().slice(0, 8)}`;
          const snapshot = JSON.stringify({
            workspace: ws,
            releaseNote: input.releaseNote,
            waiverReason: input.waiverReason,
          });
          const digest = createHash("sha256").update(snapshot).digest("hex");
          await writeFile(resolve(directory, `${version}.json`), snapshot, {
            flag: "wx",
          });
          return { version, digest, handoff: handoffOf(ws), agent: ws.mode === "agent" ? ws : null };
        });
        if ("conflict" in result) {
          json(res, 409, result);
          return;
        }
        // an agent made from a business user's template: they hear that it is ready (Fiori bell)
        let notified = false;
        if (result.handoff) {
          try {
            await minra.handoffReady(result.handoff, { note: String(input.releaseNote).trim(), version: result.version },
              AbortSignal.timeout(20000));
            notified = true;
          } catch (e: any) {
            console.error(`[monx] handoff ready not sent: ${e?.message || e}`);
          }
        }
        // a code agent: the brain keeps the published version and runs it on its trigger (schedule, mail)
        let live: unknown = null;
        let liveError: string | undefined;
        if (result.agent) {
          try {
            live = await agents.publishLive(result.agent, String(input.releaseNote).trim());
          } catch (e: any) {
            liveError = String(e?.message || e).slice(0, 300);
            console.error(`[monx] publish to the brain failed: ${liveError}`);
          }
        }
        json(res, 200, { version: result.version, digest: result.digest, notified, live, liveError });
        return;
      }
      json(res, 404, {
        error: "Bu işlem için canlı servis adaptörü henüz bağlı değil.",
      });
    } catch (e: any) {
      json(res, 400, {
        error:
          e.name === "AbortError"
            ? "İşlem zaman aşımına uğradı."
            : String(e.message || "İşlem tamamlanamadı.").slice(0, 500),
      });
    }
  }
}
