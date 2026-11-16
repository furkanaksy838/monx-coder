import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, request, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.ts";
import { establish, SESSION_COOKIE } from "./sap-session.ts";

/**
 * Voice assistant: Coder keeps no Google key. The token comes from the monX brain (its portal's voice model),
 * asked through SAP in the user's own session; without a session nothing is asked.
 */
const env = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
};
const SETUP = { model: "models/gemini-3.8-live", tools: [{ functionDeclarations: [{ name: "monx_sor" }] }] };
let brain: { status: number; body: unknown } = { status: 200, body: {} };
const asked: { path: string; method: string; cookie: string | null }[] = [];
function fakeSap() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    asked.push({ path: url.pathname, method: init?.method || "GET", cookie: headers.get("cookie") });
    if (url.pathname.endsWith("/v1/me")) return new Response("{}", { status: 200, headers: { "x-csrf-token": "t1" } });
    if (url.pathname.endsWith("/v1/voice/token")) return new Response(JSON.stringify(brain.body), { status: brain.status });
    return new Response("not found", { status: 404 });
  });
}
let root = "";
let sid = "";
let server: Server;
let base = "";
function post(cookie = true) {
  return new Promise<{ status: number; text: string }>((done, fail) => {
    const req = request(`${base}/api/monx/voice/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `${SESSION_COOKIE}=${sid}` } : {}) },
    }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => done({ status: res.statusCode || 0, text }));
    });
    req.on("error", fail);
    req.end("{}");
  });
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "monx-voice-"));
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

describe("voice token", () => {
  it("comes from the monX brain, through SAP, in the user's own session", async () => {
    brain = {
      status: 200,
      body: { token: "auth_tokens/abc123", socket: "wss://generativelanguage.googleapis.com/ws/x.BidiGenerateContentConstrained", setup: SETUP, model: "gemini-3.8-live" },
    };
    vi.stubGlobal("fetch", fakeSap());
    const r = await post();
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text)).toEqual(brain.body);
    const call = asked.find((a) => a.path.endsWith("/v1/voice/token"))!;
    expect(call.path).toBe("/sap/bc/ymonx/v1/voice/token");
    expect(call.method).toBe("POST");
    expect(call.cookie).toContain("SAP_SESSIONID_MBP_100=s1");      // the user's SAP session, not a shared one
  });

  it("the portal without a voice model, or a strange answer, is told plainly", async () => {
    vi.stubGlobal("fetch", fakeSap());
    brain = { status: 501, body: { error: { code: "voice_not_configured" } } };
    let r = await post();
    expect(r.status).toBe(501);
    expect(JSON.parse(r.text).error).toContain("portal");
    brain = { status: 200, body: { token: "x", socket: "wss://evil.example/ws", setup: {} } };
    r = await post();
    expect(r.status).toBe(502);
  });

  it("no session, no token: SAP is not asked", async () => {
    vi.stubGlobal("fetch", fakeSap());
    expect((await post(false)).status).toBe(401);
    expect(asked).toEqual([]);
  });
});
