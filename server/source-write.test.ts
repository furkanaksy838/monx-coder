import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, request, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApi, sourceGate } from "./api.ts";
import { activationErrors, adtMessage, createSapRepository, parseNavigationTarget, WRITABLE_SOURCE } from "./sap-repository.ts";
import { establish, SESSION_COOKIE, withRequestSession } from "./sap-session.ts";

/**
 * The user's own change of any source object goes to SAP as in Eclipse ADT (lock, save with the request,
 * unlock, activate) in the user's session, after monX's rules, and lands in SAP's log.
 */
const env = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
};
const FM = "/sap/bc/adt/functions/groups/zace_sop/fmodules/zace_sop_client_read";
const calls: { method: string; path: string; query: string; stateful: boolean; body?: string }[] = [];
let logEndpoint = true;

function fakeSap() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const method = init?.method || "GET";
    const path = url.pathname;
    calls.push({ method, path, query: url.search, stateful: headers.get("x-sap-adt-sessiontype") === "stateful",
      body: typeof init?.body === "string" ? init.body : undefined });
    const csrf = { "x-csrf-token": "t1" };
    if (path.endsWith("/v1/me")) return new Response("{}", { status: 200, headers: csrf });
    if (path.endsWith("/v1/dev/log"))
      return logEndpoint ? new Response('{"ok":true}', { status: 200 }) : new Response('{"error":"unknown_path"}', { status: 404 });
    if (path === "/sap/bc/adt/discovery") return new Response("<app/>", { status: 200, headers: csrf });
    if (path === `${FM}/source/main` && method === "GET") return new Response("FUNCTION x.\nENDFUNCTION.", { status: 200 });
    if (path === FM && url.searchParams.get("_action") === "LOCK")
      return new Response("<asx:abap><asx:values><DATA><LOCK_HANDLE>H123</LOCK_HANDLE><CORRNR>MBPK900675</CORRNR></DATA></asx:values></asx:abap>", { status: 200 });
    if (path === `${FM}/source/main` && method === "PUT") return new Response("", { status: 200 });
    if (path === FM && url.searchParams.get("_action") === "UNLOCK") return new Response("", { status: 200 });
    if (path === "/sap/bc/adt/activation") return new Response("<chkl:messages/>", { status: 200 });
    if (path === "/sap/bc/adt/navigation/target")
      return new Response('<adtcore:objectReference xmlns:adtcore="http://www.sap.com/adt/core" adtcore:uri="/sap/bc/adt/programs/includes/ymono_akt_p023_cls/source/main#start=120,4" adtcore:type="PROG/I" adtcore:name="YMONO_AKT_P023_CLS"/>', { status: 200 });
    return new Response("not found", { status: 404 });
  });
}

let server: Server;
let base: string;
let sid = "";
function post(path: string, body: unknown) {
  return new Promise<{ status: number; data: any }>((done, fail) => {
    const text = JSON.stringify(body);
    const req = request(`${base}/api/monx${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE}=${sid}` },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => done({ status: res.statusCode || 0, data: data ? JSON.parse(data) : undefined }));
    });
    req.on("error", fail);
    req.end(text);
  });
}
let root = "";
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "monx-write-"));
  sid = (await establish(env, "AjQxMDMBABhYAEkATQBQAFIATwBWAEEANgA2ACAgAQAH", false, async () => ({
    status: 200, text: '{"user":"FA-0021"}', cookies: ["SAP_SESSIONID_MBP_100=s1; path=/"],
  }), AbortSignal.timeout(1000))).id;
  const api = createApi(env, root);
  server = createServer((req, res) => void api(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((ok) => server.close(ok));
  await rm(root, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
  logEndpoint = true;
});

const fmInput = (extra: Record<string, unknown> = {}) => ({
  name: "ZACE_SOP_CLIENT_READ", type: "FUGR/FF", package: "ZSD", uri: FM, sourceUri: `${FM}/source/main`,
  source: "FUNCTION zace_sop_client_read.\n  WRITE 'x'.\nENDFUNCTION.", transport: "MBPK900675", ...extra,
});

describe("Kaydet / Aktive et for every source object (Eclipse ADT's way)", () => {
  it("a function module: rights first, then lock -> save with the request -> unlock -> activate, then the log", async () => {
    vi.stubGlobal("fetch", fakeSap());
    const r = await post("/sap/source/activate", fmInput());
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    const steps = calls.filter((c) => !c.path.endsWith("/v1/me") && c.path !== "/sap/bc/adt/discovery")
      .map((c) => `${c.method} ${c.path.replace(FM, "FM")}${c.query.includes("_action=LOCK") ? " LOCK" : c.query.includes("_action=UNLOCK") ? " UNLOCK" : ""}`);
    expect(steps).toEqual([
      "POST /sap/bc/ymonx/v1/dev/log",            // precheck: YMONX DEV, proven by SAP
      "GET FM/source/main",                       // the source before (for the log)
      "POST FM LOCK",
      "PUT FM/source/main",
      "POST FM UNLOCK",
      "POST /sap/bc/adt/activation",
      "POST /sap/bc/ymonx/v1/dev/log",            // the write in SAP's log
    ]);
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.query).toContain("lockHandle=H123");
    expect(put.query).toContain("corrNr=MBPK900675");
    expect(calls.filter((c) => c.path.startsWith("/sap/bc/adt/")).every((c) => c.stateful)).toBe(true);
    const log = JSON.parse(calls.filter((c) => c.path.endsWith("/v1/dev/log")).at(-1)!.body!);
    expect(log).toMatchObject({ action: "coder_activate", objtype: "FUGR", name: "ZACE_SOP_CLIENT_READ", status: "OK",
      transport: "MBPK900675", lines_new: 3, lines_old: 2 });
    expect(Buffer.from(log.prev_b64, "base64").toString()).toBe("FUNCTION x.\nENDFUNCTION.");
  });

  it("Kaydet saves inactive: no activation", async () => {
    vi.stubGlobal("fetch", fakeSap());
    expect((await post("/sap/source/save", fmInput())).data).toEqual({ saved: true, transport: "MBPK900675", task: "" });
    expect(calls.some((c) => c.path === "/sap/bc/adt/activation")).toBe(false);
  });

  it("monX's rules refuse before SAP is asked", async () => {
    vi.stubGlobal("fetch", fakeSap());
    expect((await post("/sap/source/save", fmInput({ name: "BAPI_X" }))).status).toBe(400);
    expect((await post("/sap/source/save", fmInput({ source: "FUNCTION x.\nEXEC SQL.\nENDFUNCTION." }))).data.error)
      .toContain("EXEC SQL");
    expect(calls).toEqual([]);
  });

  it("without SAP's log endpoint yet: only programs, through YCL_MONX_DEV; others are told what is missing", async () => {
    logEndpoint = false;
    vi.stubGlobal("fetch", fakeSap());
    const r = await post("/sap/source/save", fmInput());
    expect(r.status).toBe(501);
    expect(r.data.error).toContain("ycl_monx_http.abap");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("double-click: SAP says where the name is defined, from the unsaved source (Eclipse F3)", async () => {
    vi.stubGlobal("fetch", fakeSap());
    const program = "/sap/bc/adt/programs/programs/ymono_akt_p023/source/main";
    const r = await post("/sap/navigation", { sourceUri: program, source: "REPORT x.\r\ngo_main->init( ).", line: 14, start: 12, end: 16, implementation: true });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.target).toEqual({ uri: "/sap/bc/adt/programs/includes/ymono_akt_p023_cls", sourceUri: "/sap/bc/adt/programs/includes/ymono_akt_p023_cls/source/main",
      type: "PROG/I", name: "YMONO_AKT_P023_CLS", line: 120, column: 5 });
    const ask = calls.find((c) => c.path === "/sap/bc/adt/navigation/target")!;
    const query = new URLSearchParams(ask.query);
    expect(query.get("uri")).toBe(`${program}#start=14,11;end=14,15`);   // ADT columns start at 0
    expect(query.get("filter")).toBe("implementation");
    expect(ask.body).toBe("REPORT x.\ngo_main->init( ).");
    // the include SAP pointed to opens without a search first (the server remembers SAP named it)
    const open = await new Promise<string>((done) =>
      request(`${base}/api/monx/sap/source?uri=${encodeURIComponent("/sap/bc/adt/programs/includes/ymono_akt_p023_cls")}`,
        { headers: { Cookie: `${SESSION_COOKIE}=${sid}` } }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => done(`${res.statusCode} ${t}` as any)); }).end());
    expect(open).not.toContain("SAP aramas");
    expect(calls.some((c) => c.path.startsWith("/sap/bc/adt/programs/includes/ymono_akt_p023_cls") && c.method === "GET"), open).toBe(true);
    // Theia's SAP service has its own repository: it opens what the HTTP API's navigation found
    calls.length = 0;
    const theia = createSapRepository(env);
    const opened = await withRequestSession(env, `${SESSION_COOKIE}=${sid}`, () =>
      theia.open("/sap/bc/adt/programs/includes/ymono_akt_p023_cls", AbortSignal.timeout(1000)).then(() => "ok", (e) => String(e?.message)));
    expect(opened).not.toContain("SAP aramas");
    // only source objects; a bad position is refused before SAP is asked
    calls.length = 0;
    expect((await post("/sap/navigation", { sourceUri: "/sap/bc/adt/ddic/tables/zt/source/main", source: "x", line: 1, start: 1, end: 2 })).status).toBe(502);
    expect((await post("/sap/navigation", { sourceUri: program, source: "x", line: 0, start: 1, end: 2 })).status).toBe(502);
    expect(calls).toEqual([]);
    expect(parseNavigationTarget("<nothing/>")).toBeUndefined();
    expect(parseNavigationTarget('<adtcore:objectReference adtcore:uri="https://evil/x"/>')).toBeUndefined();
  });

  it("knows the writable objects and reads ADT's messages", () => {
    for (const ok of ["/sap/bc/adt/programs/programs/zp", "/sap/bc/adt/programs/includes/zp_frm", "/sap/bc/adt/oo/classes/zcl_x",
      "/sap/bc/adt/oo/interfaces/zif_x", FM, "/sap/bc/adt/functions/groups/zace_sop/includes/lzace_sopf01"])
      expect(WRITABLE_SOURCE.test(ok)).toBe(true);
    for (const no of ["/sap/bc/adt/ddic/tables/zt", "/sap/bc/adt/programs/programs/zp/source/main", "/sap/bc/adt/../x"])
      expect(WRITABLE_SOURCE.test(no)).toBe(false);
    expect(sourceGate("ZCL_X", "x")).toBeUndefined();
    expect(sourceGate("LZACE_SOPF01", "x")).toBeUndefined();
    expect(sourceGate("CL_ABAP", "x")).toBeDefined();
    expect(adtMessage('<exc:exception><message lang="EN">Object ZX is locked by user MCELEN</message></exc:exception>'))
      .toBe("Object ZX is locked by user MCELEN");
    expect(activationErrors('<msg type="E"><shortText><txt>Field X is unknown</txt></shortText></msg><msg type="W"><shortText><txt>w</txt></shortText></msg>'))
      .toEqual(["Field X is unknown"]);
  });
});
