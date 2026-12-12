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
// Which model each chat request asked the brain for (none = the portal's active model)
const chatModels: { user: string; model: string | null }[] = [];
// What the brain received for projects (folders) and new chats
const brainWrites: { user: string; method: string; path: string; body: any }[] = [];
const FOLDER = "f".repeat(32);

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
        : new Response(JSON.stringify({ id: url.pathname.slice(-32), ...JSON.parse(String(init?.body)) }), { status: 200 });
    }
    if (url.pathname.includes("/v1/folders") && method !== "GET") {
      if (headers.get("x-csrf-token") !== `csrf-${user}`) return new Response("csrf", { status: 403 });
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      brainWrites.push({ user, method, path: url.pathname.replace(/^.*\/v1/, "/v1"), body });
      if (body?.name === "Var olan")
        return new Response(JSON.stringify({ error: { code: "folder_exists" } }), { status: 409 });
      if (method === "DELETE") return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ id: FOLDER, name: body?.name }), { status: method === "POST" ? 201 : 200 });
    }
    if (url.pathname.endsWith("/v1/models"))
      return new Response(JSON.stringify({ active: "nvidia", models: [
        { id: "nvidia", name: "NVIDIA", model: "nvidia/nemotron", vendor: "NVIDIA" },
        { id: "claude", name: "claude", model: "claude-sonnet-5-5", vendor: "Anthropic" }] }), { status: 200 });
    if (url.pathname.endsWith("/v1/conversations"))
      return new Response(JSON.stringify([{ id: `${user}-chat`, title: `${user} sohbeti` }]), { status: 200 });
    if (url.pathname.endsWith("/v1/chat")) {
      if (headers.get("x-csrf-token") !== `csrf-${user}`) return new Response("csrf", { status: 403 });
      chatModels.push({ user, model: JSON.parse(String(init?.body)).model ?? null });
      brainWrites.push({ user, method, path: "/v1/chat", body: JSON.parse(String(init?.body)) });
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
    // a new chat also pauses the caller's own running plans (geliştirici devri GD-6): in their own session too
    const posts = sapCalls.filter((c) => c.method === "POST");
    expect(posts.map((c) => [c.user, c.csrf])).toEqual([["FA-0021", "csrf-FA-0021"], ["FA-0021", "csrf-FA-0021"],
      ["MCELEN", "csrf-MCELEN"], ["MCELEN", "csrf-MCELEN"]]);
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

  it("a picked model applies only to that user's chats; the portal's active model is untouched", async () => {
    vi.stubGlobal("fetch", fakeSap());
    sapCalls.length = 0;
    chatModels.length = 0;
    expect((await call("FA", "GET", "/minra/models")).data).toEqual({ active: "nvidia", chosen: null, options: [
      { id: "nvidia", name: "NVIDIA", model: "nvidia/nemotron", vendor: "NVIDIA" },
      { id: "claude", name: "claude", model: "claude-sonnet-5-5", vendor: "Anthropic" }] });
    expect((await call("FA", "PUT", "/minra/models", { model: "claude" })).data).toEqual({ chosen: "claude" });
    expect((await call("FA", "GET", "/minra/models")).data.chosen).toBe("claude");
    expect((await call("MC", "GET", "/minra/models")).data.chosen).toBeNull();
    await call("FA", "POST", "/minra/chat", { message: "selam" });
    await call("MC", "POST", "/minra/chat", { message: "selam" });
    expect(chatModels).toEqual([{ user: "FA-0021", model: "claude" }, { user: "MCELEN", model: null }]);
    // nothing is written to the brain's settings
    expect(sapCalls.some((c) => c.path.includes("/v1/admin/") || c.method === "PUT")).toBe(false);
    // only the brain's models can be picked; null goes back to the portal's active model
    expect((await call("FA", "PUT", "/minra/models", { model: "yok" })).status).toBe(400);
    expect((await call("FA", "PUT", "/minra/models", { model: null })).data).toEqual({ chosen: null });
    await call("FA", "POST", "/minra/chat", { message: "selam" });
    expect(chatModels.at(-1)).toEqual({ user: "FA-0021", model: null });
  });

  it("projects: create, rename, move a chat in and out, start a chat in one, delete", async () => {
    vi.stubGlobal("fetch", fakeSap());
    brainWrites.length = 0;
    const chat = "c".repeat(32);
    expect((await call("FA", "POST", "/minra/folders", { name: " ZSD raporları " })).data).toEqual({ id: FOLDER, name: "ZSD raporları" });
    expect((await call("FA", "PATCH", `/minra/folders/${FOLDER}`, { name: "SD" })).data).toEqual({ id: FOLDER, name: "SD" });
    expect((await call("FA", "PATCH", `/minra/conversations/${chat}`, { folderId: FOLDER })).data).toEqual({ id: chat, folder_id: FOLDER });
    expect((await call("FA", "PATCH", `/minra/conversations/${chat}`, { folderId: null })).data).toEqual({ id: chat, folder_id: null });
    await call("FA", "POST", "/minra/chat", { message: "yeni", folderId: FOLDER });
    // a chat that already has a conversation keeps it; the project applies only to a new one
    await call("FA", "POST", "/minra/chat", { message: "devam", conversationId: chat, folderId: FOLDER });
    expect((await call("FA", "DELETE", `/minra/folders/${FOLDER}`)).data).toEqual({ deleted: true });
    expect(brainWrites.map((w) => [w.method, w.path, w.body])).toEqual([
      ["POST", "/v1/folders", { name: "ZSD raporları" }],
      ["PATCH", `/v1/folders/${FOLDER}`, { name: "SD" }],
      ["POST", "/v1/chat", { message: "yeni", app: "coder", folder_id: FOLDER }],
      ["POST", "/v1/chat", { message: "devam", app: "coder", conversation_id: chat }],
      ["DELETE", `/v1/folders/${FOLDER}`, null],
    ]);
    expect(brainWrites.every((w) => w.user === "FA-0021")).toBe(true);
    // the brain's error code becomes a readable message; bad input never reaches the brain
    expect((await call("FA", "POST", "/minra/folders", { name: "Var olan" })).data.error).toBe("Bu adda bir projeniz zaten var.");
    expect((await call("FA", "POST", "/minra/folders", { name: "" })).status).toBe(400);
    expect((await call("FA", "PATCH", `/minra/conversations/${chat}`, { folderId: "../x" })).status).toBe(400);
    expect((await call("FA", "DELETE", "/minra/folders/..%2Fx")).status).toBe(400);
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
