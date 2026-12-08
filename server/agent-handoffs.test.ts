import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, request, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.ts";
import { establish, SESSION_COOKIE } from "./sap-session.ts";

/**
 * Otonom ajanlar > Şablonlar: designs sent from the Fiori agent screen come from the monX brain through SAP,
 * in the user's own session; take goes the same way. Without a session nothing is asked.
 */
const env = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
};
const ID = "b".repeat(32);
let brain: { status: number; body: unknown } = { status: 200, body: {} };
const asked: { path: string; method: string; cookie: string | null }[] = [];
function fakeSap() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    asked.push({ path: url.pathname, method: init?.method || "GET", cookie: headers.get("cookie") });
    if (url.pathname.endsWith("/v1/me")) return new Response("{}", { status: 200, headers: { "x-csrf-token": "t1" } });
    if (url.pathname.includes("/v1/agent-handoffs")) return new Response(JSON.stringify(brain.body), { status: brain.status });
    if (/\/v1\/(agents|specs|registry|agent-runs|agent-values|agent-templates|sap-actions|actions)/.test(url.pathname))
      return new Response(JSON.stringify(brain.body), { status: brain.status });
    return new Response("not found", { status: 404 });
  });
}
let root = "";
let sid = "";
let server: Server;
let base = "";
function send(path: string, method = "GET", cookie = true) {
  return new Promise<{ status: number; text: string }>((done, fail) => {
    const req = request(`${base}/api/monx${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `${SESSION_COOKIE}=${sid}` } : {}) },
    }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => done({ status: res.statusCode || 0, text }));
    });
    req.on("error", fail);
    req.end(method === "POST" || method === "PUT" ? "{}" : undefined);
  });
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "monx-templates-"));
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
  asked.length = 0;
});

describe("agent templates", () => {
  it("are listed from the monX brain, through SAP, in the user's own session", async () => {
    brain = { status: 200, body: { handoffs: [{ id: ID, title: "Mal girişi geciken siparişler", status: "new" }] } };
    vi.stubGlobal("fetch", fakeSap());
    const r = await send("/minra/agent-handoffs");
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text).handoffs[0].id).toBe(ID);
    const call = asked.find((a) => a.path.endsWith("/v1/agent-handoffs"))!;
    expect(call.path).toBe("/sap/bc/ymonx/v1/agent-handoffs");
    expect(call.cookie ?? "").not.toContain("SAP_SESSIONID_OTHER");
  });

  it("take goes to the brain as a POST; someone else's template is told plainly", async () => {
    vi.stubGlobal("fetch", fakeSap());
    brain = { status: 200, body: { id: ID, status: "taken", takenBy: "FA-0021" } };
    let r = await send(`/minra/agent-handoffs/${ID}/take`, "POST");
    expect(r.status, r.text).toBe(200);
    const call = asked.find((a) => a.path.endsWith(`/v1/agent-handoffs/${ID}/take`))!;
    expect(call.method).toBe("POST");
    expect(call.cookie).toContain("SAP_SESSIONID_MBP_100=s1");
    brain = { status: 409, body: { code: "already_taken", takenBy: "X", correlationId: "c" } };
    r = await send(`/minra/agent-handoffs/${ID}/take`, "POST");
    expect(r.status).toBe(409);
    expect(JSON.parse(r.text).error).toContain("başka bir geliştirici");
  });

  it("a strange id never reaches SAP; no session, no list", async () => {
    vi.stubGlobal("fetch", fakeSap());
    expect((await send("/minra/agent-handoffs/..%2Fx")).status).toBe(400);
    expect((await send("/minra/agent-handoffs", "GET", false)).status).toBe(401);
    expect(asked.filter((a) => a.path.includes("agent-handoffs"))).toEqual([]);
  });
});

describe("SAP'deki ajanlar (the brain's agent engine)", () => {
  const AGT = "agt_" + "a".repeat(20);
  it("design calls go through SAP in the user's session; the brain's answer comes back as it is", async () => {
    vi.stubGlobal("fetch", fakeSap());
    brain = { status: 200, body: { agentId: AGT, rev: 2 } };
    let r = await send(`/minra/engine/agents/${AGT}/draft`, "PUT");
    expect(r.status, r.text).toBe(200);
    const call = asked.find((a) => a.path.endsWith(`/v1/agents/${AGT}/draft`))!;
    expect(call.path).toBe(`/sap/bc/ymonx/v1/agents/${AGT}/draft`);
    expect(call.method).toBe("PUT");
    expect(call.cookie).toContain("SAP_SESSIONID_MBP_100=s1");
    // a refusal keeps its body: the designer shows the validator's issues and the Dene rule's tables
    brain = { status: 409, body: { code: "table_not_tested", tables: ["EKPO (items)"], correlationId: "c" } };
    r = await send(`/minra/engine/agents/${AGT}/publish`, "POST");
    expect(r.status).toBe(409);
    expect(JSON.parse(r.text)).toMatchObject({ code: "table_not_tested", tables: ["EKPO (items)"] });
    brain = { status: 200, body: { table: "EKPO", fields: [] } };
    expect((await send("/minra/engine/agent-values/tables/EKPO/fields")).status).toBe(200);
    // the F4 of approvers and recipients in "Ajanı uygula" (SAP users, no role)
    brain = { status: 200, body: { kind: "users", values: [{ key: "MCELEN", text: "Mert Çelen" }], truncated: false } };
    expect((await send("/minra/engine/agent-values/users/search/MC")).status).toBe(200);
    expect(asked.some((a) => a.path === "/sap/bc/ymonx/v1/agent-values/users/search/MC")).toBe(true);
    // the assistant's scenarios for the test set (Devir 3), written from the business text
    brain = { status: 200, body: { tests: [], saved: false } };
    expect((await send(`/minra/engine/agents/${AGT}/tests/suggest`, "POST")).status).toBe(200);
    expect(asked.some((a) => a.path === `/sap/bc/ymonx/v1/agents/${AGT}/tests/suggest`)).toBe(true);
    // an SAP action card of a Dene is approved on the path where the SAP gate passes the hash
    brain = { status: 200, body: { status: "succeeded" } };
    expect((await send("/minra/engine/actions/approve", "POST")).status).toBe(200);
    expect(asked.some((a) => a.path === "/sap/bc/ymonx/v1/actions/approve" && a.method === "POST")).toBe(true);
  });

  it("only the designer's paths and methods are open", async () => {
    vi.stubGlobal("fetch", fakeSap());
    for (const [path, method] of [
      [`/minra/engine/agents/${AGT}/bindings/MBP-100`, "PUT"],     // agents are written as code: no flow binding
      ["/minra/engine/agent-runtime/lease", "POST"],                // the runner job's own path
      [`/minra/engine/agents/${AGT}/draft`, "POST"],
      ["/minra/engine/agents/../me", "GET"],
      ["/minra/engine/agent-values/tables/A%2FB/fields", "GET"],
      ["/minra/engine/agent-values/users/search/A%2FB", "GET"],
      [`/minra/engine/agents/${AGT}/test-inputs/suggest`, "POST"],     // Devir 3: removed
      [`/minra/engine/agents/${AGT}/dry-run`, "POST"],
      [`/minra/engine/agents/${AGT}/check`, "POST"],
    ] as const) {
      const r = await send(path, method);
      expect(r.status, path).toBe(404);
    }
    expect(asked.filter((a) => !a.path.endsWith("/v1/me"))).toEqual([]);
  });
});
