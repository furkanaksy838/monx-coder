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
    if (url.pathname.includes("/v1/agent-templates")) return new Response(JSON.stringify(brain.body), { status: brain.status });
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
    req.end(method === "POST" ? "{}" : undefined);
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
    brain = { status: 200, body: { templates: [{ id: ID, title: "Mal girişi geciken siparişler", status: "new" }] } };
    vi.stubGlobal("fetch", fakeSap());
    const r = await send("/minra/agent-templates");
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text).templates[0].id).toBe(ID);
    const call = asked.find((a) => a.path.endsWith("/v1/agent-templates"))!;
    expect(call.path).toBe("/sap/bc/ymonx/v1/agent-templates");
    expect(call.cookie ?? "").not.toContain("SAP_SESSIONID_OTHER");
  });

  it("take goes to the brain as a POST; someone else's template is told plainly", async () => {
    vi.stubGlobal("fetch", fakeSap());
    brain = { status: 200, body: { id: ID, status: "taken", taken_by: "FA-0021" } };
    let r = await send(`/minra/agent-templates/${ID}/take`, "POST");
    expect(r.status, r.text).toBe(200);
    const call = asked.find((a) => a.path.endsWith(`/v1/agent-templates/${ID}/take`))!;
    expect(call.method).toBe("POST");
    expect(call.cookie).toContain("SAP_SESSIONID_MBP_100=s1");
    brain = { status: 409, body: { error: { code: "already_taken", taken_by: "X" } } };
    r = await send(`/minra/agent-templates/${ID}/take`, "POST");
    expect(r.status).toBe(409);
    expect(JSON.parse(r.text).error).toContain("başka bir geliştirici");
  });

  it("a strange id never reaches SAP; no session, no list", async () => {
    vi.stubGlobal("fetch", fakeSap());
    expect((await send("/minra/agent-templates/..%2Fx")).status).toBe(400);
    expect((await send("/minra/agent-templates", "GET", false)).status).toBe(401);
    expect(asked.filter((a) => a.path.includes("agent-templates"))).toEqual([]);
  });
});
