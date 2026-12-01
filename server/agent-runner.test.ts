import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { stringify } from "yaml";
import { agentSettings, dockerArgs, guard, runAgent } from "./agent-runner.ts";
import { createAgentRoutes, requestOf, runDiagnostics } from "./agent-routes.ts";
import { mkdtemp, mkdir, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Workspace } from "../src/contracts.ts";

/** Code agents run in a container without network; their SDK requests are checked against monx.agent.yaml. */
function ws(code: string, perms = { sap_read: ["EKKO"], sap_actions: ["olur-talebi"], egress: [] }): Workspace {
  return { schemaVersion: 1, id: "a1", name: "Deneme", mode: "agent", files: [
    { path: "agent.py", content: code, language: "python" },
    { path: "monx.agent.yaml", language: "yaml", content: stringify({ name: "deneme", trigger: { type: "manual" },
      budget: { tokens_per_run: 1000, timeout_s: 60 }, permissions: perms, secrets: ["API_KEY"] }) },
  ] } as Workspace;
}

let docker = false;
try {
  execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], { stdio: "pipe", timeout: 15000 });
  docker = true;
} catch {}

describe("one request = one agent (26 Nov 2026)", () => {
  it("knows the request a code agent was made from", () => {
    const made = (manifest: object) => ({ schemaVersion: 1, id: "a1", name: "x", mode: "agent",
      files: [{ path: "monx.agent.yaml", language: "yaml", content: stringify(manifest) }] }) as Workspace;
    expect(requestOf(made({ name: "x", handoff: { id: "a".repeat(32) } }))).toBe("a".repeat(32));
    expect(requestOf(made({ name: "x", handoff: { id: "../x" } }))).toBe("");
    expect(requestOf(made({ name: "x" }))).toBe("");
  });

  it("deletes a code agent in the brain first, then its runs and secrets; someone else's stays", async () => {
    const home = await mkdtemp(join(tmpdir(), "monx-agent-del-"));
    await mkdir(join(home, "agent-runs", "ws1"), { recursive: true });
    await writeFile(join(home, "agent-runs", "ws1", "1.json"), "{}");
    let answer = { status: 403, body: { code: "not_owner", owner: "MCELEN" } as any };
    const asked: string[] = [];
    const routes = createAgentRoutes({ home: () => home, engine: async (method, path) => {
      asked.push(`${method} ${path}`);
      return answer;
    } });
    await expect(routes.remove("FA-0021", "ws1")).rejects.toThrow("MCELEN");
    expect(await readdir(join(home, "agent-runs"))).toEqual(["ws1"]);            // the brain said no: nothing gone
    answer = { status: 204, body: {} };
    await routes.remove("FA-0021", "ws1");
    expect(await readdir(join(home, "agent-runs"))).toEqual([]);
    expect(asked).toEqual(["DELETE /v1/code-agent/ws1", "DELETE /v1/code-agent/ws1"]);
  });
});

describe("code agent runner", () => {
  it("allows only what monx.agent.yaml lists, within the budget", () => {
    const s = agentSettings(ws(""));
    const spent = { tokens: 0, calls: 0 };
    expect(() => guard(s, "sap.read", { table: "ekko", maxRows: 100 }, spent)).not.toThrow();
    expect(() => guard(s, "sap.read", { table: "ekko", maxRows: 200 }, spent)).toThrow(/1 ile 100/);
    expect(() => guard(s, "sap.read", { table: "LFA1" }, spent)).toThrow(/sap_read/);
    expect(() => guard(s, "agent.call", { id: "izin-talebi" }, spent)).toThrow(/sap_actions/);
    expect(() => guard(s, "shell", {}, spent)).toThrow(/Bilinmeyen/);
    expect(() => guard(s, "ai.ask", {}, { tokens: 1000, calls: 0 })).toThrow(/bütçe/);
  });

  it("opens one İnsan onayı per run (monx.approve; the decision starts the agent again)", () => {
    const s = agentSettings(ws(""));
    const spent = { tokens: 0, calls: 0 };
    expect(() => guard(s, "approval", { node: "" }, spent)).toThrow(/node/);
    const fresh = { tokens: 0, calls: 0 };
    expect(() => guard(s, "approval", { node: "gate" }, fresh)).not.toThrow();
    expect(() => guard(s, "approval", { node: "gate" }, fresh)).toThrow(/bir İnsan onayı/);
  });

  it("reads the approvers of the Onay Kutusu and says where a card went", () => {
    const w = ws("");
    w.files[1].content = stringify({ name: "deneme", description: "Bildirimlerden sipariş", approvers: ["fa-0021", "MCELEN"], permissions: {} });
    expect(agentSettings(w).approvers).toEqual(["FA-0021", "MCELEN"]);
    expect(agentSettings(w).description).toBe("Bildirimlerden sipariş");
    expect(agentSettings(ws("")).approvers).toEqual([]);
    const card = { status: "approval", card: { title: "Bakım siparişi aç" } };
    const msg = (c: any) => runDiagnostics({ status: "passed", error: null, logs: [], cards: [c] })[0].message;
    expect(msg({ ...card, inbox: { approvers: ["FA-0021", "MCELEN"] } })).toContain("Onay Kutusu: FA-0021, MCELEN");
    expect(msg({ ...card, inbox: { error: "HTTP 503" } })).toContain("Onay Kutusu'na gitmedi: HTTP 503");
  });

  it("points an SDK error at the call in agent.py, not inside the SDK", () => {
    const logs = ['Traceback (most recent call last):', '  File "/agent/_monx/main.py", line 12, in <module>',
      '  File "/agent/agent.py", line 36, in acik_bildirimler', '  File "/agent/_monx/monx.py", line 23, in _rpc',
      'monx.MonxError: agent read: maxrows 1 to 100.'];
    const d = runDiagnostics({ status: "failed", error: logs.join("\n"), logs, cards: [] })[0];
    expect(d).toMatchObject({ path: "agent.py", line: 36, message: "monx.MonxError: agent read: maxrows 1 to 100." });
  });

  it("says how many records went to Ajan Takip", () => {
    const base = { status: "passed" as const, error: null, logs: [], cards: [] };
    expect(runDiagnostics({ ...base, records: [{}, {}], recordsPosted: { written: 2 } })[0].message)
      .toBe("2 kayıt Ajan Takip'e yazıldı");
    expect(runDiagnostics({ ...base, records: [{}], recordsPosted: { error: "HTTP 503" } })[0])
      .toMatchObject({ severity: "warning", message: "1 kayıt Ajan Takip'e yazılamadı: HTTP 503" });
    expect(() => guard(agentSettings(ws("")), "record", {}, { tokens: 0, calls: 10_000 })).not.toThrow();
  });

  it("isolates the container: no network, read-only, no capabilities, limits", () => {
    const a = dockerArgs("/tmp/x").join(" ");
    for (const flag of ["--network none", "--read-only", "--cap-drop ALL", "--security-opt no-new-privileges",
      "--user 65534:65534", "--memory 512m", "--pids-limit 128", "readonly"]) expect(a).toContain(flag);
  });

  it.skipIf(!docker)("runs agent.py: SAP reads through monX, refusals, no network, the result and a traceback line", async () => {
    const code = [
      "import monx, socket",
      "def main():",
      "    rows = monx.sap.read('EKKO', ['EBELN'], [('BSART', '=', 'NB')], max_rows=2)",
      "    try:",
      "        monx.sap.read('LFA1', ['LIFNR'])",
      "        denied = False",
      "    except monx.MonxError:",
      "        denied = True",
      "    try:",
      "        socket.create_connection(('1.1.1.1', 443), timeout=3)",
      "        net = True",
      "    except OSError:",
      "        net = False",
      "    try:",
      "        open('/agent/x.txt', 'w')",
      "        writable = True",
      "    except OSError:",
      "        writable = False",
      "    card = monx.agents.call('olur-talebi', IV_TEXT='Merhaba')",
      "    monx.log('satır', len(rows))",
      "    monx.record('siparis:4500000001', 'skipped', 'Öneri yok', type='NB', plant='1010', info={'Satır': 1})",
      "    return {'rows': rows, 'denied': denied, 'net': net, 'writable': writable, 'card': card['status'],",
      "            'secret': monx.secret('API_KEY')}",
    ].join("\n");
    const asked: any[] = [];
    const out = await runAgent(ws(code), {
      settings: agentSettings(ws(code)), secrets: { API_KEY: "s3cr3t" }, run: { n: 1 },
      call: async (op, args) => {
        asked.push([op, args]);
        if (op === "sap.read") return { rows: [{ EBELN: "4500000001" }], truncated: false };
        return { status: "approval", card: { title: "Olur" }, proposalToken: "t", sha256: "0".repeat(64) };
      },
    });
    expect(out.error, out.logs.join("\n")).toBeNull();
    expect(out.status).toBe("passed");
    expect(out.result).toEqual({ rows: [{ EBELN: "4500000001" }], denied: true, net: false, writable: false,
      card: "approval", secret: "s3cr3t" });
    expect(asked.map((a) => a[0])).toEqual(["sap.read", "agent.call"]);       // LFA1 never left the runner
    expect(out.cards).toHaveLength(1);
    expect(out.records).toMatchObject([{ key: "siparis:4500000001", status: "skipped", message: "Öneri yok",
      type: "NB", plant: "1010", info: { "Satır": 1 } }]);                // kept here, not a brain call
    expect(out.logs).toContain("[monx] satır 1");

    const broken = await runAgent(ws("def main():\n    x = 1\n    return 1 / 0\n"), {
      settings: agentSettings(ws("")), secrets: {}, run: {}, call: async () => null,
    });
    expect(broken.status).toBe("failed");
    const diag = runDiagnostics({ ...broken, cards: [] });
    expect(diag[0]).toMatchObject({ severity: "error", path: "agent.py", line: 3 });
    expect(diag[0].message).toMatch(/ZeroDivisionError/);
  }, 180000);
});

describe("monx.notify (26 Nov 2026)", () => {
  it("is allowed without a permission, needs a subject and stops at ten per run", () => {
    const settings = agentSettings({ files: [] } as any);
    const spent = { tokens: 0, calls: 0 };
    for (let i = 0; i < 10; i++) expect(() => guard(settings, "notify", { subject: "Konu" }, spent)).not.toThrow();
    expect(() => guard(settings, "notify", { subject: "Konu" }, spent)).toThrow(/en fazla 10 bildirim/);
    expect(() => guard(settings, "notify", { subject: " " }, { tokens: 0, calls: 0 })).toThrow(/konu boş/);
  });
});

describe("monx.report (26 Nov 2026)", () => {
  it("needs a title and a list of rows, at most five files per run", () => {
    const settings = agentSettings({ files: [] } as any);
    const spent = { tokens: 0, calls: 0 };
    for (let i = 0; i < 5; i++) expect(() => guard(settings, "report", { title: "R", rows: [] }, spent)).not.toThrow();
    expect(() => guard(settings, "report", { title: "R", rows: [] }, spent)).toThrow(/en fazla 5 rapor/);
    expect(() => guard(settings, "report", { title: "", rows: [] }, { tokens: 0, calls: 0 })).toThrow(/başlık/);
    expect(() => guard(settings, "report", { title: "R", rows: "x" }, { tokens: 0, calls: 0 })).toThrow(/liste/);
  });
});

describe("monx.notify e-posta (26 Nov 2026)", () => {
  it("needs at least one address and at most twenty", () => {
    const settings = agentSettings({ files: [] } as any);
    expect(() => guard(settings, "notify", { subject: "K", channel: "email", emails: ["a@monotis.com"] },
      { tokens: 0, calls: 0 })).not.toThrow();
    expect(() => guard(settings, "notify", { subject: "K", channel: "email", emails: [] }, { tokens: 0, calls: 0 }))
      .toThrow(/emails/);
    const many = Array.from({ length: 21 }, (_, i) => `k${i}@monotis.com`);
    expect(() => guard(settings, "notify", { subject: "K", channel: "email", emails: many }, { tokens: 0, calls: 0 }))
      .toThrow(/20/);
  });
});
