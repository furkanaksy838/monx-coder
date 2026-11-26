import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, request, type Server } from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.ts";
import { activationMessages, functionSource } from "./sap-repository.ts";
import { establish, SESSION_COOKIE } from "./sap-session.ts";

/**
 * "Uygula" through ADT (26 Nov 2026): SAP prepares (checks, request, log rows), Coder creates / writes / activates
 * through ADT as Eclipse does, then the outcome goes to SAP's log for the take-back.
 */
const env = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
};
const PROG = "/sap/bc/adt/programs/programs/zpo_gr_open_alv";
const INCL = "/sap/bc/adt/programs/includes/zpo_gr_open_alv_top";
const APPLY_ID = "a".repeat(32);
const calls: { method: string; path: string; query: string; body?: string }[] = [];
let activation = "<chkl:messages/>";
let prepared: any;

function fakeSap() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method || "GET";
    const path = url.pathname;
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ method, path, query: url.search, body });
    const csrf = { "x-csrf-token": "t1" };
    if (path.endsWith("/v1/me")) return new Response("{}", { status: 200, headers: csrf });
    if (path.endsWith("/v1/dev/apply")) {
      const sent = JSON.parse(body || "{}");
      if (sent.mode === "prepare") return Response.json(prepared);
      if (sent.mode === "record") return Response.json({ ok: true, recorded: true, apply_id: APPLY_ID });
      return Response.json({ ok: true, applied: true, via: "sap" });
    }
    if (path === "/sap/bc/adt/discovery") return new Response("<app/>", { status: 200, headers: csrf });
    if ((path === "/sap/bc/adt/programs/programs" || path === "/sap/bc/adt/programs/includes") && method === "POST")
      return new Response("<created/>", { status: 201 });
    if ((path === PROG || path === INCL) && url.searchParams.get("_action") === "LOCK")
      return new Response("<asx:abap><asx:values><DATA><LOCK_HANDLE>H1</LOCK_HANDLE></DATA></asx:values></asx:abap>", { status: 200 });
    if ((path === PROG || path === INCL) && url.searchParams.get("_action") === "UNLOCK") return new Response("", { status: 200 });
    if ((path === `${PROG}/source/main` || path === `${INCL}/source/main`) && method === "PUT") return new Response("", { status: 200 });
    if (path === "/sap/bc/adt/activation") return new Response(activation, { status: 200 });
    return new Response("not found", { status: 404 });
  });
}

let server: Server;
let base: string;
let sid = "";
let root = "";
function post(path: string, body: unknown) {
  return new Promise<{ status: number; data: any }>((done, fail) => {
    const req = request(`${base}/api/monx${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE}=${sid}` },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => done({ status: res.statusCode || 0, data: data ? JSON.parse(data) : undefined }));
    });
    req.on("error", fail);
    req.end(JSON.stringify(body));
  });
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "monx-apply-"));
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
  activation = "<chkl:messages/>";
});

const objects = [
  { type: "INCL", name: "ZPO_GR_OPEN_ALV_TOP", package: "ZBC", title: "Veriler", kind: "N", source: "DATA gv TYPE i." },
  { type: "PROG", name: "ZPO_GR_OPEN_ALV", package: "ZBC", title: "Mal girişi <açık>", kind: "N",
    source: "REPORT zpo_gr_open_alv.\nINCLUDE zpo_gr_open_alv_top." },
];
const input = { apply_id: APPLY_ID, request: "MBPK900728", objects, sha256: "b".repeat(64), activate: true };
const preparedOk = () => ({
  ok: true, applied: false, prepared: true, apply_id: APPLY_ID, request: "MBPK900728", correlationId: "c1",
  objects: [
    { seq: 1, type: "INCL", name: "ZPO_GR_OPEN_ALV_TOP", kind: "N", action: "CREATED", request: "MBPK900728", task: "MBPK900729", ok: true, errors: [] },
    { seq: 2, type: "PROG", name: "ZPO_GR_OPEN_ALV", kind: "N", action: "CREATED", request: "MBPK900728", task: "MBPK900729", ok: true, errors: [] },
  ],
});
const adtSteps = () => calls
  .filter((c) => c.path.startsWith("/sap/bc/adt/") && c.path !== "/sap/bc/adt/discovery")
  .map((c) => `${c.method} ${c.path.replace(PROG, "PROG").replace(INCL, "INCL")}` +
    `${c.query.includes("_action=LOCK") ? " LOCK" : c.query.includes("_action=UNLOCK") ? " UNLOCK" : ""}`);

describe("Uygula through ADT", () => {
  it("SAP prepares, ADT creates and writes in SAP's order, one activation, then the outcome in SAP's log", async () => {
    prepared = preparedOk();
    vi.stubGlobal("fetch", fakeSap());
    const r = await post("/minra/apply", input);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ applied: true, via: "adt", status: "DONE", request: "MBPK900728", activated: true });
    expect(r.data.objects.map((o: any) => `${o.name} ${o.action} ${o.task} ${o.ok}`))
      .toEqual(["ZPO_GR_OPEN_ALV_TOP CREATED MBPK900729 true", "ZPO_GR_OPEN_ALV CREATED MBPK900729 true"]);
    expect(adtSteps()).toEqual([
      "POST /sap/bc/adt/programs/includes", "POST INCL LOCK", "PUT INCL/source/main", "POST INCL UNLOCK",
      "POST /sap/bc/adt/programs/programs", "POST PROG LOCK", "PUT PROG/source/main", "POST PROG UNLOCK",
      "POST /sap/bc/adt/activation",
    ]);
    const create = calls.find((c) => c.path === "/sap/bc/adt/programs/programs")!;
    expect(create.query).toContain("corrNr=MBPK900728");
    expect(create.body).toContain('adtcore:description="Mal girişi &lt;açık&gt;"');
    expect(create.body).toContain('<adtcore:packageRef adtcore:name="ZBC"/>');
    expect(calls.find((c) => c.path === "/sap/bc/adt/activation")!.body).toContain(`adtcore:uri="${INCL}"`);
    // the two calls to the brain: prepare with the user's hash, record with its own approval
    const brain = calls.filter((c) => c.path.endsWith("/v1/dev/apply")).map((c) => JSON.parse(c.body!));
    expect(brain.map((b) => b.mode)).toEqual(["prepare", "record"]);
    expect(brain[0].sha256).toBe("b".repeat(64));
    expect(brain[1].sha256).toBe(createHash("sha256").update(`monx-apply-record-v1\n${APPLY_ID}`).digest("hex"));
    expect(brain[1].results).toEqual([{ seq: 1, ok: true, message: "" }, { seq: 2, ok: true, message: "" }]);
  });

  it("an activation error lands on its object with its line; the objects stay written (take-back works)", async () => {
    prepared = preparedOk();
    activation = `<chkl:messages xmlns:chkl="http://www.sap.com/abapxml/checklist"><msg objDescr="Program ZPO_GR_OPEN_ALV" type="E" line="1" href="${PROG}/source/main#start=189,6" forceSupported="true"><shortText><txt>"GROUP" is not allowed here.</txt></shortText></msg></chkl:messages>`;
    vi.stubGlobal("fetch", fakeSap());
    const r = await post("/minra/apply", input);
    expect(r.data).toMatchObject({ applied: true, status: "PARTIAL", activated: false });
    expect(r.data.objects[1].errors).toEqual([{ code: "activation", message: '"GROUP" is not allowed here.', line: 189 }]);
    expect(r.data.objects[0].ok).toBe(true);
    const record = JSON.parse(calls.filter((c) => c.path.endsWith("/v1/dev/apply"))[1].body!);
    expect(record.results.every((x: any) => x.ok)).toBe(true);           // written: the log keeps them for the take-back
  });

  it("SAP's pre-check refusal comes back as it is and nothing goes to ADT", async () => {
    prepared = { ok: true, applied: false, apply_id: APPLY_ID,
      precheck: [{ type: "PROG", name: "ZPO_GR_OPEN_ALV", ok: false, errors: [{ code: "syntax_error", message: "x", line: 3 }] }] };
    vi.stubGlobal("fetch", fakeSap());
    const r = await post("/minra/apply", input);
    expect(r.data.applied).toBe(false);
    expect(r.data.precheck[0].errors[0].line).toBe(3);
    expect(adtSteps()).toEqual([]);
  });

  it("an apply with another type keeps YCL_MONX_APPLY's own write", async () => {
    vi.stubGlobal("fetch", fakeSap());
    const r = await post("/minra/apply", { ...input, objects: [...objects, { ...objects[1], type: "VIEW", name: "ZV_X" }] });
    expect(r.data.via).toBe("sap");
    const brain = calls.filter((c) => c.path.endsWith("/v1/dev/apply")).map((c) => JSON.parse(c.body!));
    expect(brain.map((b) => b.mode)).toEqual([undefined]);
    expect(adtSteps()).toEqual([]);
  });
});

describe("Uygulamayı geri al through ADT", () => {
  it("SAP answers what to take back; ADT writes back the changed program and deletes the created include; SAP marks it", async () => {
    const base = fakeSap();
    const old = "REPORT zpo_gr_open_alv.\nWRITE 'eski'.";
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
      const url = new URL(String(u));
      if (url.pathname.endsWith("/v1/dev/apply/rollback")) {
        const sent = JSON.parse(String(init?.body));
        calls.push({ method: "POST", path: url.pathname, query: "", body: String(init?.body) });
        return Response.json(sent.mode === "prepare"
          ? { ok: true, prepared: true, apply_id: APPLY_ID, objects: [
            { seq: 2, type: "PROG", name: "ZPO_GR_OPEN_ALV", action: "CHANGED", request: "", task: "", old_b64: Buffer.from(old).toString("base64") },
            { seq: 1, type: "INCL", name: "ZPO_GR_OPEN_ALV_TOP", action: "CREATED", request: "MBPK900728", task: "", old_b64: "" }] }
          : { ok: true, recorded: true });
      }
      if ((init?.method || "GET") === "DELETE") {
        calls.push({ method: "DELETE", path: url.pathname, query: url.search });
        return new Response("", { status: 200 });
      }
      return base(u, init);
    }));
    const r = await post("/minra/apply/rollback", { apply_id: APPLY_ID, sha256: "c".repeat(64) });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ via: "adt", objects: [{ name: "ZPO_GR_OPEN_ALV", ok: true }, { name: "ZPO_GR_OPEN_ALV_TOP", ok: true }] });
    expect(calls.find((c) => c.method === "PUT")!.body).toBe(old);
    const del = calls.find((c) => c.method === "DELETE")!;
    expect(del.path).toBe(INCL);
    expect(del.query).toContain("corrNr=MBPK900728");
    const record = JSON.parse(calls.filter((c) => c.path.endsWith("/v1/dev/apply/rollback"))[1].body!);
    expect(record.mode).toBe("record");
    expect(record.results).toEqual([{ seq: 2, ok: true, message: "" }, { seq: 1, ok: true, message: "" }]);
  });
});

describe("Doğrula", () => {
  it("an existing program is checked by ADT (as Ctrl+F2), a new include by YCL_MONX_DEV; errors about the new include are left out", async () => {
    const base = fakeSap();
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
      const url = new URL(String(u));
      if (url.pathname === "/sap/bc/adt/checkruns") {
        calls.push({ method: "POST", path: url.pathname, query: url.search, body: String(init?.body) });
        return new Response(
          '<chkrun:checkMessageList xmlns:chkrun="http://www.sap.com/adt/checkrun">' +
          `<chkrun:checkMessage chkrun:uri="${PROG}/source/main#start=2,0" chkrun:type="E" chkrun:shortText="INCLUDE report &quot;ZPO_GR_OPEN_ALV_TOP&quot; not found."/>` +
          `<chkrun:checkMessage chkrun:uri="${PROG}/source/main#start=189,6" chkrun:type="E" chkrun:shortText="&quot;GROUP&quot; is not allowed here."/>` +
          `<chkrun:checkMessage chkrun:uri="${PROG}/source/main#start=7,0" chkrun:type="W" chkrun:shortText="a warning"/>` +
          "</chkrun:checkMessageList>", { status: 200 });
      }
      if (url.pathname.endsWith("/v1/dev/check")) {
        calls.push({ method: "POST", path: url.pathname, query: "", body: String(init?.body) });
        return Response.json({ objects: [{ type: "INCL", name: "ZPO_GR_OPEN_ALV_TOP", checked: false, ok: true, errors: [] }], correlationId: "c9" });
      }
      return base(u, init);
    }));
    const r = await post("/minra/check", { objects: [
      { ...objects[1], kind: "E" },
      objects[0],
    ] });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.objects[0]).toMatchObject({ name: "ZPO_GR_OPEN_ALV", checked: true, ok: false, via: "adt",
      errors: [{ code: "syntax_error", message: '"GROUP" is not allowed here.', line: 189 }] });
    expect(r.data.objects[1]).toMatchObject({ name: "ZPO_GR_OPEN_ALV_TOP", checked: false });
    const brain = JSON.parse(calls.find((c) => c.path.endsWith("/v1/dev/check"))!.body!);
    expect(brain.objects.map((o: any) => o.name)).toEqual(["ZPO_GR_OPEN_ALV_TOP"]);   // only what ADT cannot check
  });
});

describe("function modules through ADT", () => {
  it("the monX definition becomes Eclipse's source form (interface in the FUNCTION statement)", () => {
    expect(functionSource("Z_SD_READ", {
      group: "ZSD_GRP",
      importing: [{ name: "IV_VBELN", type: "VBELN_VA", by_value: true }, { name: "IV_MAX", type: "I", optional: true },
        { name: "IV_LANG", type: "SPRAS", default: "SY-LANGU" }],
      exporting: [{ name: "ET_ITEMS", type: "ZSD_TT_ITEMS" }],
      exceptions: ["NOT_FOUND"],
      body: "  SELECT * FROM vbap INTO TABLE @et_items WHERE vbeln = @iv_vbeln.\n",
    })).toBe([
      "FUNCTION z_sd_read",
      "  IMPORTING",
      "    VALUE(iv_vbeln) TYPE vbeln_va",
      "    iv_max TYPE i OPTIONAL",
      "    iv_lang TYPE spras DEFAULT SY-LANGU",
      "  EXPORTING",
      "    et_items TYPE zsd_tt_items",
      "  EXCEPTIONS",
      "    not_found.",
      "",
      "  SELECT * FROM vbap INTO TABLE @et_items WHERE vbeln = @iv_vbeln.",
      "ENDFUNCTION.",
    ].join("\n"));
    expect(functionSource("Z_PING", { group: "ZG", body: "" })).toBe("FUNCTION z_ping.\n\n\nENDFUNCTION.");
  });

  it("a new function module in a group that does not exist: the group first, both activated, CREATED_FG to SAP's log", async () => {
    const FM = "/sap/bc/adt/functions/groups/zsd_grp/fmodules/z_sd_read";
    prepared = { ok: true, applied: false, prepared: true, apply_id: APPLY_ID, request: "",
      objects: [{ seq: 1, type: "FUNC", name: "Z_SD_READ", kind: "N", action: "CREATED", request: "", task: "", ok: true, errors: [] }] };
    const base = fakeSap();
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
      const url = new URL(String(u));
      const method = init?.method || "GET";
      if (url.pathname === "/sap/bc/adt/functions/groups/zsd_grp" && method === "GET") {
        calls.push({ method, path: url.pathname, query: url.search });
        return new Response("not found", { status: 404 });
      }
      if (["/sap/bc/adt/functions/groups", "/sap/bc/adt/functions/groups/zsd_grp/fmodules"].includes(url.pathname) && method === "POST") {
        calls.push({ method, path: url.pathname, query: url.search, body: String(init?.body) });
        return new Response("<created/>", { status: 201 });
      }
      if (url.pathname === FM || url.pathname === `${FM}/source/main`) {
        calls.push({ method, path: url.pathname, query: url.search, body: typeof init?.body === "string" ? init.body : undefined });
        return url.searchParams.get("_action") === "LOCK"
          ? new Response("<LOCK_HANDLE>H9</LOCK_HANDLE>", { status: 200 }) : new Response("", { status: 200 });
      }
      return base(u, init);
    }));
    const def = { group: "ZSD_GRP", group_text: "SD okuma", description: "Sipariş oku", body: "WRITE 1." };
    const r = await post("/minra/apply", { ...input, request: "", objects: [
      { type: "FUGR", name: "ZSD_GRP", package: "$TMP", title: "SD okuma", kind: "N", source: "{}" },
      { type: "FUNC", name: "Z_SD_READ", package: "$TMP", title: "Sipariş oku", kind: "N", source: JSON.stringify(def) }] });
    expect(r.data).toMatchObject({ applied: true, via: "adt", status: "DONE" });
    expect(r.data.objects[0].action).toBe("CREATED_FG");
    const steps = calls.filter((c) => c.path.startsWith("/sap/bc/adt/functions") || c.path === "/sap/bc/adt/activation")
      .map((c) => `${c.method} ${c.path}${c.query.includes("LOCK") ? (c.query.includes("UNLOCK") ? " UNLOCK" : " LOCK") : ""}`);
    expect(steps).toEqual([
      "GET /sap/bc/adt/functions/groups/zsd_grp", "POST /sap/bc/adt/functions/groups",
      "POST /sap/bc/adt/functions/groups/zsd_grp/fmodules", `POST ${FM} LOCK`, `PUT ${FM}/source/main`, `POST ${FM} UNLOCK`,
      "POST /sap/bc/adt/activation",
    ]);
    expect(calls.find((c) => c.path === "/sap/bc/adt/functions/groups")!.body).toContain('<adtcore:packageRef adtcore:name="$TMP"/>');
    expect(calls.find((c) => c.method === "PUT")!.body).toBe("FUNCTION z_sd_read.\n\nWRITE 1.\nENDFUNCTION.");
    const activation = calls.find((c) => c.path === "/sap/bc/adt/activation")!.body!;
    expect(activation).toContain('adtcore:uri="/sap/bc/adt/functions/groups/zsd_grp"');
    expect(activation).toContain(`adtcore:uri="${FM}"`);
    const record = JSON.parse(calls.filter((c) => c.path.endsWith("/v1/dev/apply"))[1].body!);
    expect(record.results).toEqual([{ seq: 1, ok: true, message: "", action: "CREATED_FG" }]);
  });
});

describe("code completion and element info (ADT)", () => {
  it("Ctrl+Space and F2 ask SAP at the cursor (0-based column for ADT) with the unsaved source", async () => {
    const base = fakeSap();
    vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
      const url = new URL(String(u));
      if (url.pathname.endsWith("/codecompletion/proposal")) {
        calls.push({ method: "POST", path: url.pathname, query: url.search, body: String(init?.body) });
        return new Response("<asx:abap><asx:values><DATA><SCC_COMPLETION><KIND>1</KIND><IDENTIFIER>LV_TEXT</IDENTIFIER>" +
          "<PREFIXLENGTH>5</PREFIXLENGTH></SCC_COMPLETION></DATA></asx:values></asx:abap>", { status: 200 });
      }
      if (url.pathname.endsWith("/codecompletion/elementinfo"))
        return new Response('<abapsource:elementInfo adtcore:type="PROG/PD" adtcore:name="LV_TEXT"><abapsource:properties>' +
          '<abapsource:entry abapsource:key="abapType">TYPE STRING</abapsource:entry></abapsource:properties></abapsource:elementInfo>', { status: 200 });
      return base(u, init);
    }));
    const at = { sourceUri: `${PROG}/source/main`, source: "REPORT z.\nlv_te", line: 2, column: 6 };
    const c = await post("/sap/completion", at);
    expect(c.data.proposals).toEqual([{ text: "LV_TEXT", kind: 1, prefixLength: 5 }]);
    const sent = calls.find((x) => x.path.endsWith("/codecompletion/proposal"))!;
    expect(new URL(`http://x${sent.query}`).searchParams.get("uri")).toBe(`${PROG}/source/main#start=2,5`);
    expect(sent.body).toBe("REPORT z.\nlv_te");
    const i = await post("/sap/elementinfo", at);
    expect(i.data.info).toEqual({ name: "LV_TEXT", type: "PROG/PD", properties: [{ key: "abapType", value: "TYPE STRING" }] });
  });
});

describe("activationMessages", () => {
  it("reads the object and line of each error; warnings are left out", () => {
    const xml = `<msg type="W" href="${PROG}/source/main#start=3,1"><shortText><txt>w</txt></shortText></msg>` +
      `<msg type="E" href="${INCL}/source/main#start=12,0"><shortText><txt>Feld &quot;X&quot; unbekannt</txt></shortText></msg>`;
    expect(activationMessages(xml)).toEqual([{ text: 'Feld "X" unbekannt', uri: `${INCL}/source/main`, line: 12 }]);
  });
});

describe("atcFindings", () => {
  it("reads findings with line, most important first", async () => {
    const { atcFindings } = await import("./sap-repository.ts");
    const xml = `<atcworklist:worklist><atcworklist:objects><atcobject:object><atcobject:findings>`
      + `<atcfinding:finding adtcore:uri="/x/1" atcfinding:location="/sap/bc/adt/programs/programs/zp" atcfinding:priority="3" atcfinding:checkTitle="GUI" atcfinding:messageTitle="Menu bar not created"></atcfinding:finding>`
      + `<atcfinding:finding adtcore:uri="/x/2" atcfinding:location="/sap/bc/adt/programs/programs/zp/source/main#start=489,0" atcfinding:priority="2" atcfinding:checkTitle="Extended Program Check (SLIN)" atcfinding:messageTitle="Undefined &quot;TITLE0100&quot;"></atcfinding:finding>`
      + `</atcobject:findings></atcobject:object></atcworklist:objects></atcworklist:worklist>`;
    expect(atcFindings(xml)).toEqual([
      { priority: 2, checkTitle: "Extended Program Check (SLIN)", messageTitle: 'Undefined "TITLE0100"',
        uri: "/sap/bc/adt/programs/programs/zp/source/main", line: 489, column: 1 },
      { priority: 3, checkTitle: "GUI", messageTitle: "Menu bar not created", uri: "/sap/bc/adt/programs/programs/zp" },
    ]);
  });
});

describe("unitResult", () => {
  it("reads test methods, failed assertions with line, and passes", async () => {
    const { unitResult } = await import("./sap-repository.ts");
    const xml = `<aunit:runResult><program adtcore:uri="/p"><testClasses><testClass adtcore:uri="/p#testclass=LTC_DEMO" adtcore:name="LTC_DEMO"><testMethods>`
      + `<testMethod adtcore:uri="/p#m=FAILS" adtcore:name="FAILS" executionTime="0.02" unit="s"><alerts><alert kind="failedAssertion" severity="critical"><title>Critical Assertion Error: &apos;Bir iki degil&apos;</title><details><detail text="Different values"><details><detail text="Expected [2] Actual [1]"/></details></detail></details><stack><stackEntry adtcore:uri="/sap/bc/adt/programs/programs/zp/source/main#start=12,0" adtcore:name="ZP"/></stack></alert></alerts></testMethod>`
      + `<testMethod adtcore:uri="/p#m=PASSES" adtcore:name="PASSES" executionTime="0" unit="s"/>`
      + `</testMethods></testClass></testClasses></program></aunit:runResult>`;
    expect(unitResult(xml)).toEqual({
      methods: [
        { testClass: "LTC_DEMO", method: "FAILS", seconds: 0.02, alerts: [{ kind: "failedAssertion", severity: "critical",
          title: "Critical Assertion Error: 'Bir iki degil'", details: ["Different values", "Expected [2] Actual [1]"],
          uri: "/sap/bc/adt/programs/programs/zp/source/main", line: 12 }] },
        { testClass: "LTC_DEMO", method: "PASSES", seconds: 0, alerts: [] },
      ],
      alerts: [],
    });
  });
});

describe("versionList", () => {
  it("reads who, when, request and the content address, newest first", async () => {
    const { versionList } = await import("./sap-repository.ts");
    const xml = `<atom:feed><atom:title>Version List of ZP (REPS)</atom:title>`
      + `<atom:entry><atom:author><atom:name>MCELEN</atom:name></atom:author><atom:content type="text/plain" src="/sap/bc/adt/programs/programs/zp/source/main/versions/20240906124734/00005/content"/><atom:id>00005</atom:id><atom:link adtcore:name="MBPK900563" href="/x" rel="http://www.sap.com/adt/relations/transport/request"/><atom:title>ZEHO paket req</atom:title><atom:updated>2024-09-06T12:47:34Z</atom:updated></atom:entry>`
      + `<atom:entry><atom:author><atom:name>BAKTURK</atom:name></atom:author><atom:content type="text/plain" src="/sap/bc/adt/programs/programs/zp/source/main/versions/20240906124734/00000/content"/><atom:id>00000</atom:id><atom:updated>2023-03-23T07:55:36Z</atom:updated></atom:entry></atom:feed>`;
    expect(versionList(xml)).toEqual([
      { id: "00005", author: "MCELEN", date: "2024-09-06T12:47:34Z", request: "MBPK900563", title: "ZEHO paket req",
        contentUri: "/sap/bc/adt/programs/programs/zp/source/main/versions/20240906124734/00005/content" },
      { id: "00000", author: "BAKTURK", date: "2023-03-23T07:55:36Z", request: "", title: "",
        contentUri: "/sap/bc/adt/programs/programs/zp/source/main/versions/20240906124734/00000/content" },
    ]);
  });
});
