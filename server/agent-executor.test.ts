import { describe, expect, it, vi } from "vitest";
import * as runner from "./agent-runner.ts";
import { runOnce, workspaceOf } from "./agent-executor.ts";

const RUN = {
  runId: "crun_1", agentId: "siparis-ajani", agentName: "Sipariş ajanı", system: "MBP-100", version: 1, n: 3,
  owner: "FA-0021", trigger: "mail", input: { type: "mail" },
  files: { "agent.py": "import monx\n", "monx.agent.yaml": "trigger:\n  type: mail\n  address: \"+siparis\"\n" },
  settings: {}, digest: "x",
};

function fakeFetch(answers: Record<string, any>, seen: { path: string; body: any; headers: any }[]) {
  return (async (url: string, init: any) => {
    const path = String(url).replace("http://brain", "");
    seen.push({ path, body: JSON.parse(init.body), headers: init.headers });
    const key = Object.keys(answers).find((k) => path.endsWith(k));
    return { status: 200, text: async () => JSON.stringify(key ? answers[key] : {}) } as any;
  }) as typeof fetch;
}

describe("agent executor", () => {
  it("turns a leased run into a workspace", () => {
    const ws = workspaceOf(RUN);
    expect(ws.id).toBe("siparis-ajani");
    expect(ws.files.map((f) => f.path).sort()).toEqual(["agent.py", "monx.agent.yaml"]);
  });

  it("an empty queue does nothing", async () => {
    const seen: any[] = [];
    const ran = await runOnce({ url: "http://brain", token: "t".repeat(32), home: () => "/nope",
      fetchImpl: fakeFetch({ "/executor/lease": { run: null } }, seen), log: () => undefined });
    expect(ran).toBe(false);
    expect(seen.map((s) => s.path)).toEqual(["/executor/lease"]);
    expect(seen[0].headers["X-Monx-Executor-Token"]).toBe("t".repeat(32));
  });

  it("runs the leased run, sends its SDK calls to the executor port and finishes it", async () => {
    const seen: any[] = [];
    const spy = vi.spyOn(runner, "runAgent").mockImplementation(async (_ws, opts) => {
      const t = await opts.call("trigger", {});
      expect(t).toEqual({ type: "mail", mail: { subject: "Sipariş" } });
      return { status: "passed", durationMs: 5, logs: ["ok"], result: { n: 1 }, error: null,
        cards: [{ status: "approval", proposalToken: "p".repeat(20), card: { title: "Sipariş" } }],
        records: [{ key: "mail-a", status: "created" }], calls: [] } as any;
    });
    const ran = await runOnce({ url: "http://brain", token: "t".repeat(32), home: () => "/nope",
      fetchImpl: fakeFetch({ "/executor/lease": { run: RUN },
        "/call": { type: "mail", mail: { subject: "Sipariş" } }, "/finish": { status: "passed" } }, seen),
      log: () => undefined });
    expect(ran).toBe(true);
    expect(seen.map((s) => s.path)).toEqual(["/executor/lease", "/executor/runs/crun_1/call",
      "/executor/runs/crun_1/finish"]);
    expect(seen[1].body).toEqual({ op: "trigger", args: {} });
    expect(seen[2].body.status).toBe("passed");
    expect(seen[2].body.cards).toHaveLength(1);
    expect(seen[2].body.records).toEqual([{ key: "mail-a", status: "created" }]);
    spy.mockRestore();
  });

  it("a run that cannot start is finished as failed", async () => {
    const seen: any[] = [];
    const spy = vi.spyOn(runner, "runAgent").mockRejectedValue(new Error("docker yok"));
    await runOnce({ url: "http://brain", token: "t".repeat(32), home: () => "/nope",
      fetchImpl: fakeFetch({ "/executor/lease": { run: RUN } }, seen), log: () => undefined });
    expect(seen[1].path).toBe("/executor/runs/crun_1/finish");
    expect(seen[1].body).toMatchObject({ status: "failed", error: "docker yok" });
    spy.mockRestore();
  });
});

describe("monx.trigger in the SDK", () => {
  it("is allowed without a budget and documented", () => {
    const settings = runner.agentSettings({ files: [{ path: "monx.agent.yaml", content: "trigger:\n  type: mail\n  address: \"+siparis\"\n" }] } as any);
    expect(settings.trigger).toEqual({ type: "mail", address: "+siparis" });
    expect(() => runner.guard(settings, "trigger", {}, { tokens: 0, calls: 0 })).not.toThrow();
    expect(runner.SDK).toContain("def trigger():");
  });
});
