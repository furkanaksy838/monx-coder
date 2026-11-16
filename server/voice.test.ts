import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, request, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.ts";
import { establish, SESSION_COOKIE } from "./sap-session.ts";

/** Voice assistant trial: the Google key never leaves the server; a signed-in user gets a locked one-use token. */
const KEY = "test-google-key-123";
const base = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
};
let root = "";
let sid = "";
const servers: Server[] = [];
async function serve(env: Record<string, string>) {
  const api = createApi(env, root);
  const server = createServer((req, res) => void api(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
function post(url: string, cookie = true) {
  return new Promise<{ status: number; text: string }>((done, fail) => {
    const req = request(`${url}/api/monx/voice/token`, {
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
const google: { url: string; key: string | null; body: any }[] = [];
function fakeGoogle() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    google.push({ url: String(input), key: headers.get("x-goog-api-key"), body: JSON.parse(String(init?.body || "{}")) });
    return new Response(JSON.stringify({ name: "auth_tokens/abc123" }), { status: 200 });
  });
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "monx-voice-"));
  sid = (await establish(base, "AjQxMDMBABhYAEkATQBQAFIATwBWAEEANgA2ACAgAQAH", false, async () => ({
    status: 200, text: '{"user":"FA-0021"}', cookies: ["SAP_SESSIONID_MBP_100=s1; path=/"],
  }), AbortSignal.timeout(1000))).id;
});
afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise((ok) => s.close(ok))));
  await rm(root, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  google.length = 0;
});

describe("voice token", () => {
  it("a signed-in user gets a one-use token locked to the model; the key stays on the server", async () => {
    const url = await serve({ ...base, MONX_VOICE_GOOGLE_KEY: KEY });
    vi.stubGlobal("fetch", fakeGoogle());
    const r = await post(url);
    expect(r.status, r.text).toBe(200);
    expect(r.text).not.toContain(KEY);
    const body = JSON.parse(r.text);
    expect(body.token).toBe("auth_tokens/abc123");
    expect(body.socket).toMatch(/^wss:\/\/generativelanguage\.googleapis\.com\/.*BidiGenerateContentConstrained$/);
    expect(body.setup.tools[0].functionDeclarations[0].name).toBe("monx_sor");
    expect(google).toHaveLength(1);
    expect(google[0].key).toBe(KEY);
    expect(google[0].body.uses).toBe(1);
    const locked = google[0].body.bidiGenerateContentSetup;
    expect(locked.model).toBe("models/gemini-3.8-live");
    expect(locked.generationConfig).toEqual({ responseModalities: ["AUDIO"], speechConfig: { languageCode: "tr-TR" } });
    expect(locked.systemInstruction.parts[0].text).toContain("monx_sor");
    expect(locked.tools[0].functionDeclarations[0].name).toBe("monx_sor");
    expect(locked).toEqual(body.setup);
    const life = Date.parse(google[0].body.expireTime) - Date.now();
    expect(life).toBeGreaterThan(25 * 60_000);
    expect(life).toBeLessThanOrEqual(30 * 60_000);
    // one token per few seconds per user
    expect((await post(url)).status).toBe(429);
  });

  it("no session, no token; without the key the feature is off", async () => {
    const on = await serve({ ...base, MONX_VOICE_GOOGLE_KEY: KEY });
    vi.stubGlobal("fetch", fakeGoogle());
    expect((await post(on, false)).status).toBe(401);
    const off = await serve(base);
    expect((await post(off)).status).toBe(501);
    expect(google).toEqual([]);
  });
});
