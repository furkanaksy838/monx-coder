import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// 25 Nov 2026: a restart of monX Coder logged every user out; the session table now survives it.
const KEY = Symbol.for("monx.sap-session");

async function freshModule(file: string) {
  process.env.MONX_SESSION_FILE = file;
  delete (globalThis as any)[KEY];               // a new process: no table in memory
  vi.resetModules();
  return import("./sap-session.ts");
}

describe("SAP sessions across a restart", () => {
  afterEach(() => {
    delete process.env.MONX_SESSION_FILE;
    delete (globalThis as any)[KEY];
  });

  it("restores a session written before the restart and drops an idle one", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "monx-sess-")), "sessions.json");
    const now = Date.now();
    writeFileSync(file, JSON.stringify([
      { id: "live", user: "FA-0021", cookies: [["SAP_SESSIONID_MBP_100", "x"]], createdAt: now, lastUsed: now },
      { id: "old", user: "AAKAL", cookies: [["SAP_SESSIONID_MBP_100", "y"]], createdAt: 0, lastUsed: now - 9 * 3600_000 },
    ]));
    const m = await freshModule(file);
    expect(m.sessionFor(`${m.SESSION_COOKIE}=live`)?.user).toBe("FA-0021");
    expect(m.sessionFor(`${m.SESSION_COOKIE}=live`)?.cookies.get("SAP_SESSIONID_MBP_100")).toBe("x");
    expect(m.sessionFor(`${m.SESSION_COOKIE}=old`)).toBeUndefined();
  });

  it("writes the table readable by its owner only, without dropped sessions", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "monx-sess-")), "sessions.json");
    const m = await freshModule(file);
    const respond = async () => ({ status: 200, text: JSON.stringify({ user: "FA-0021" }),
      cookies: ["SAP_SESSIONID_MBP_100=z; path=/"] });
    const env = { SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/x?sap-client=100", MONX_SSO: "1" };
    const session = await m.establish(env, "A".repeat(40), false, respond, AbortSignal.timeout(1000));
    await new Promise((r) => setTimeout(r, 700));             // the write is debounced
    const rows = JSON.parse(readFileSync(file, "utf8"));
    expect(rows.map((r: any) => r.id)).toEqual([session.id]);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    m.dropSession(session);
    await new Promise((r) => setTimeout(r, 700));
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
  });
});
