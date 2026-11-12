import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, request, type Server } from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApi } from "./api.ts";
import { establish, SESSION_COOKIE, userFolder } from "./sap-session.ts";
import { createWorkspace } from "../src/domain.ts";

/**
 * Two SAP users (FA-0021, MCELEN) on one monX Coder: neither can list or open the other's workspaces,
 * versions or chat history, and every SAP request carries only the caller's own SAP session.
 */
const env = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
  SAP_USER: "SHARED",
  SAP_PASSWORD: "never-used",
};
const TICKET = "AjQxMDMBABhYAEkATQBQAFIATwBWAEEANgA2ACAgAQAH";
// SAP's session cookie names the user it belongs to
const SAP_USERS: Record<string, string> = { "sid-fa": "FA-0021", "sid-mc": "MCELEN" };
const sapCalls: { path: string; method: string; user: string; csrf?: string }[] = [];
// The brain's model settings: only FA-0021 is an installation admin
const brainModels = { active: "nvidia", version: 3, puts: [] as { user: string; ifMatch: string | null; body: any }[] };

function fakeSap() {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const sid = /SAP_SESSIONID_MBP_100=([^;]+)/.exec(headers.get("cookie") || "")?.[1] || "";
    const user = SAP_USERS[sid] || "";
    const method = init?.method || "GET";
    sapCalls.push({ path: url.pathname, method, user, csrf: headers.get("x-csrf-token") || undefined });
    if (!user) return new Response("{}", { status: 401 });
    if (url.pathname.endsWith("/v1/me")) {
      // A CSRF token is valid only in the SAP session it was issued for
      return new Response(JSON.stringify({ user }), { status: 200, headers: { "x-csrf-token": `csrf-${user}` } });
    }
    if (/\/v1\/conversations\/[0-9a-f]{32}$/.test(url.pathname) && (method === "DELETE" || method === "PATCH")) {
      if (headers.get("x-csrf-token") !== `csrf-${user}`) return new Response("csrf", { status: 403 });
      return method === "DELETE"
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ id: url.pathname.slice(-32), pinned: JSON.parse(String(init?.body)).pinned }), { status: 200 });
    }
    if (url.pathname.endsWith("/v1/admin/providers")) {
      if (user !== "FA-0021") return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
      return new Response(JSON.stringify([
        { id: "nvidia", name: "NVIDIA", models: [{ id: "nvidia/nemotron" }] },
        { id: "claude", name: "claude", models: [{ id: "claude-sonnet-5-5" }] },
      ]), { status: 200 });
    }
    if (url.pathname.endsWith("/v1/admin/config/install/models")) {
      if (user !== "FA-0021") return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
      if (method === "PUT") {
        if (headers.get("x-csrf-token") !== `csrf-${user}`) return new Response("csrf", { status: 403 });
        brainModels.puts.push({ user, ifMatch: headers.get("if-match"), body: JSON.parse(String(init?.body)) });
        brainModels.active = JSON.parse(String(init?.body)).value.tasks.chat.primary.provider;
        brainModels.version++;
      }
      const ref = (p: string) => ({ provider: p, model: p === "claude" ? "claude-sonnet-5-5" : "nvidia/nemotron" });
      return new Response(JSON.stringify({
        version: brainModels.version, permissions: { edit: true, reason: null },
        effective: { tasks: { chat: { primary: ref(brainModels.active), fallback: [] },
          dev: { primary: ref("nvidia"), fallback: [] }, vision: { primary: ref("nvidia"), fallback: [] } }, canary: null },
      }), { status: 200 });
    }
    if (url.pathname.endsWith("/v1/conversations"))
      return new Response(JSON.stringify([{ id: `${user}-chat`, title: `${user} sohbeti` }]), { status: 200 });
    if (url.pathname.endsWith("/v1/chat")) {
      if (headers.get("x-csrf-token") !== `csrf-${user}`) return new Response("csrf", { status: 403 });
      return new Response(JSON.stringify({ conversation_id: "0".repeat(32), reply: `merhaba ${user}` }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });
}

let server: Server;
let root: string;
let base: string;
const sid: Record<string, string> = {};

function call(user: "FA" | "MC" | "NONE", method: string, path: string, body?: unknown) {
  return new Promise<{ status: number; data: any }>((done, fail) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = request(`${base}/api/monx${path}`, {
      method,
      headers: {
        ...(user === "NONE" ? {} : { Cookie: `${SESSION_COOKIE}=${sid[user]}` }),
        ...(text ? { "Content-Type": "application/json" } : {}),
      },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => done({ status: res.statusCode || 0, data: data ? JSON.parse(data) : undefined }));
    });
    req.on("error", fail);
    req.end(text);
  });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "monx-users-"));
  const login = (sapSid: string, user: string) =>
    establish(env, TICKET, false, async () => ({
      status: 200, text: JSON.stringify({ user }), cookies: [`SAP_SESSIONID_MBP_100=${sapSid}; path=/`],
    }), AbortSignal.timeout(1000));
  sid.FA = (await login("sid-fa", "FA-0021")).id;
  sid.MC = (await login("sid-mc", "MCELEN")).id;
  const api = createApi(env, root);
  server = createServer((req, res) => void api(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((ok) => server.close(ok));
  await rm(root, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("each SAP user has their own monX Coder data", () => {
  it("lists and opens only one's own workspaces; same id is a different workspace per user", async () => {
    const workspace = { ...createWorkspace("FA çalışması"), id: "shared-id-1" };
    expect((await call("FA", "PUT", "/workspaces/shared-id-1", { workspace })).status).toBe(200);

    const fa = await call("FA", "GET", "/workspaces");
    const mc = await call("MC", "GET", "/workspaces");
    expect(fa.data.map((w: any) => w.name)).toEqual(["FA çalışması"]);
    expect(mc.data).toEqual([]);

    // MCELEN writing the same id creates MCELEN's own workspace and leaves FA-0021's untouched
    const mine = { ...createWorkspace("MC çalışması"), id: "shared-id-1" };
    expect((await call("MC", "PUT", "/workspaces/shared-id-1", { workspace: mine })).status).toBe(200);
    expect((await call("FA", "GET", "/workspaces")).data.map((w: any) => w.name)).toEqual(["FA çalışması"]);
    expect((await call("MC", "GET", "/workspaces")).data.map((w: any) => w.name)).toEqual(["MC çalışması"]);

    // On disk: one folder per user, nothing shared
    expect((await readdir(join(root, "server/.data/users"))).sort()).toEqual(["FA-0021", "MCELEN"]);
  });

  it("lists only one's own versions", async () => {
    const workspace = { ...createWorkspace("Sürümlü", "sap"), id: "versioned-1" };
    const saved = await call("FA", "PUT", "/workspaces/versioned-1", { workspace });
    const published = await call("FA", "POST", "/publish", {
      workspaceId: "versioned-1",
      expectedRevision: saved.data.revision,
      releaseNote: "İlk sürüm, test için yayımlandı.",
      waiverReason: "Test servisi yok, yerel sürüm yeterli.",
    });
    expect(published.status, JSON.stringify(published.data)).toBe(200);
    expect((await call("FA", "GET", "/versions/versioned-1")).data).toHaveLength(1);
    expect((await call("MC", "GET", "/versions/versioned-1")).data).toEqual([]);
    // MCELEN cannot publish FA-0021's workspace either: it does not exist for MCELEN
    const foreign = await call("MC", "POST", "/publish", {
      workspaceId: "versioned-1",
      expectedRevision: saved.data.revision,
      releaseNote: "Başkasının sürümü olmamalı.",
      waiverReason: "Başkasının sürümü olmamalı.",
    });
    expect(foreign.status).toBe(409);
    expect((await call("FA", "GET", "/versions/versioned-1")).data).toHaveLength(1);
  });

  it("chat history and chat go to SAP in the caller's own session only", async () => {
    vi.stubGlobal("fetch", fakeSap());
    sapCalls.length = 0;
    expect((await call("FA", "GET", "/minra/conversations")).data).toEqual([{ id: "FA-0021-chat", title: "FA-0021 sohbeti" }]);
    expect((await call("MC", "GET", "/minra/conversations")).data).toEqual([{ id: "MCELEN-chat", title: "MCELEN sohbeti" }]);
    // FA-0021 opens a CSRF session first; MCELEN's POST must not travel with FA-0021's cookies or token
    expect((await call("FA", "POST", "/minra/chat", { message: "selam" })).data.reply).toBe("merhaba FA-0021");
    expect((await call("MC", "POST", "/minra/chat", { message: "selam" })).data.reply).toBe("merhaba MCELEN");
    const posts = sapCalls.filter((c) => c.method === "POST");
    expect(posts.map((c) => [c.user, c.csrf])).toEqual([["FA-0021", "csrf-FA-0021"], ["MCELEN", "csrf-MCELEN"]]);
    expect(sapCalls.every((c) => c.user === "FA-0021" || c.user === "MCELEN")).toBe(true);
  });

  it("deletes and pins a conversation in the caller's own SAP session", async () => {
    vi.stubGlobal("fetch", fakeSap());
    sapCalls.length = 0;
    const id = "a".repeat(32);
    expect((await call("MC", "PATCH", `/minra/conversations/${id}`, { pinned: true })).data).toEqual({ id, pinned: true });
    expect((await call("MC", "DELETE", `/minra/conversations/${id}`)).data).toEqual({ deleted: true });
    expect((await call("MC", "DELETE", "/minra/conversations/..%2Fadmin")).status).toBe(400);
    const writes = sapCalls.filter((c) => c.method === "PATCH" || c.method === "DELETE");
    expect(writes.map((c) => [c.method, c.user, c.csrf])).toEqual([
      ["PATCH", "MCELEN", "csrf-MCELEN"], ["DELETE", "MCELEN", "csrf-MCELEN"]]);
  });

  it("an admin makes a portal model active; others only see that they cannot", async () => {
    vi.stubGlobal("fetch", fakeSap());
    const fa = await call("FA", "GET", "/minra/models");
    expect(fa.data).toEqual({ editable: true, active: "nvidia", options: [
      { id: "nvidia", name: "NVIDIA", model: "nvidia/nemotron" },
      { id: "claude", name: "claude", model: "claude-sonnet-5-5" }] });
    expect((await call("FA", "PUT", "/minra/models", { provider: "claude" })).data).toEqual({ active: "claude" });
    // Like the portal's "Aktif yap": only the chat task changes, based on the version that was read
    expect(brainModels.puts).toEqual([{ user: "FA-0021", ifMatch: '"3"', body: {
      value: { tasks: {
        chat: { primary: { provider: "claude", model: "claude-sonnet-5-5" }, fallback: [] },
        dev: { primary: { provider: "nvidia", model: "nvidia/nemotron" }, fallback: [] },
        vision: { primary: { provider: "nvidia", model: "nvidia/nemotron" }, fallback: [] } }, canary: null },
      reason: "monX Coder'dan aktif model seçildi" } }]);
    expect((await call("FA", "GET", "/minra/models")).data.active).toBe("claude");
    // MCELEN has no admin role: no list, and a change is refused before anything is written
    expect((await call("MC", "GET", "/minra/models")).data).toEqual({ editable: false, active: null, options: [] });
    expect((await call("MC", "PUT", "/minra/models", { provider: "nvidia" })).status).toBe(403);
    expect((await call("FA", "PUT", "/minra/models", { provider: "yok" })).status).toBe(404);
    expect(brainModels.puts).toHaveLength(1);
  });

  it("without a session nothing is listed and SAP is not called", async () => {
    const fetchMock = fakeSap();
    vi.stubGlobal("fetch", fetchMock);
    expect((await call("NONE", "GET", "/workspaces")).status).toBe(401);
    expect((await call("NONE", "GET", "/versions/versioned-1")).status).toBe(401);
    expect((await call("NONE", "GET", "/minra/conversations")).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("makes a safe, unambiguous folder name of a SAP user", () => {
    expect(userFolder("fa-0021")).toBe("FA-0021");
    expect(userFolder("..")).toBe("_2E_2E");
    expect(userFolder("A/B")).toBe("A_2FB");
    expect(userFolder("A_2FB")).toBe("A_5F2FB");
    expect(userFolder("a\\b")).toBe("A_5CB");
    expect(() => userFolder("")).toThrow();
  });
});
