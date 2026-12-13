import { describe, expect, it, vi } from "vitest";
import { createPlanRunner } from "./plan-runner.ts";

/** A brain that keeps one plan as the real one does (step reports, the plan's status) and a SAP with one class. */
function world(opts: { status?: string; states?: Record<number, string> } = {}) {
  const kinds = ["names", "contracts", "settings", "agent_py", "skeleton", "method", "quality", "register", "finish"];
  const plan: any = {
    planId: "pln_1", status: opts.status || "open", names: {}, job: null, needsTask: false,
    steps: kinds.map((kind, i) => ({ n: i + 1, kind, label: kind, state: opts.states?.[i + 1] || "pending", produced: {},
      ...(kind === "method" ? { block: "read" } : {}) })),
  };
  const calls: { method: string; path: string; body: any }[] = [];
  const status = () => {
    if (["open", "paused", "published"].includes(plan.status)) return plan.status;
    const st = plan.steps.map((s: any) => s.state);
    return st.includes("sap_half") ? "sap_half" : st.includes("interrupted") ? "interrupted"
      : st.includes("waiting_approval") ? "waiting_approval" : "running";
  };
  const step = (n: number) => plan.steps.find((s: any) => s.n === n);
  const done = (...ks: string[]) => plan.steps.filter((s: any) => ks.includes(s.kind)).forEach((s: any) => { s.state = "done"; });
  const engine = async (method: string, path: string, body: any) => {
    calls.push({ method, path, body });
    const p = path.replace("/v1/agents/agt_abc", "");
    let m: RegExpExecArray | null;
    if (p === "/plan") return { status: 200, body: { plan: structuredClone(plan) } };
    if (p === "/plan/start") { plan.status = "running"; return { status: 200, body: { plan } }; }
    if (p === "/plan/prepare") { plan.names = { class: "YCL_MONX_AABC_V1", methods: { read: "READ_ERRORS" } }; done("names", "contracts"); }
    else if (p === "/plan/name-check") return { status: 200, body: { decision: "use" } };
    else if (p === "/plan/settings") done("settings");
    else if (p === "/plan/agent-py") { done("agent_py"); return { status: 200, body: { problems: [] } }; }
    else if (p === "/plan/skeleton") return { status: 200, body: { class: "YCL_MONX_AABC_V1", source: "CLASS skeleton", problems: [] } };
    else if (p === "/plan/merge") return { status: 200, body: { source: `CLASS merged ${body.body}`, problems: [], signatureOk: true, audit: [] } };
    else if (p === "/plan/audit") return { status: 200, body: { ok: true } };
    else if (p === "/plan/testclass") return { status: 200, body: { source: "CLASS ltc_contract" } };
    else if (p === "/plan/reconcile") {
      plan.steps.forEach((s: any) => { if (s.state === "interrupted") s.state = "pending"; });
      return { status: 200, body: { diffs: [], flow: { changed: false } } };
    } else if (p === "/plan/resume") { if (plan.status === "paused") plan.status = "running"; }
    else if ((m = /^\/plan\/steps\/(\d+)\/generate$/.exec(p))) {
      step(+m[1]).produced.body = "ev_outcome = `found`.";
      plan.job = { step: +m[1], state: "done" };
      return { status: 200, body: { job: plan.job } };
    } else if ((m = /^\/plan\/steps\/(\d+)$/.exec(p))) {
      const s = step(+m[1]);
      if (body.produced) Object.assign(s.produced, body.produced);
      if (body.state) s.state = body.state;
      if (body.error) s.error = body.error;
    } else if (p === "/sap-objects") return { status: 200, body: { objects: [] } };
    plan.status = status();
    return { status: 200, body: { plan } };
  };
  let source = "";
  const sap = { written: [] as any[] };
  const repo = {
    async classInfo() { return { exists: !!source, active: true, package: "$TMP", source }; },
    async applyObjects(input: any) {
      sap.written.push(input.objects[0]);
      source = input.objects[0].source;
      return { results: [{ seq: 1, ok: true, errors: [] }], activated: true, activationErrors: [] };
    },
    async syntaxCheck() { return []; },
    async writeTestClasses() { return { ok: true, errors: [] }; },
    async unitRun() { return { methods: [{ alerts: [] }], alerts: [] }; },
    async takeBack() { return { results: [] }; },
  };
  const runner = createPlanRunner(engine as any, repo as any, () => undefined);
  const settle = () => vi.waitFor(() => expect(runner.running("agt_abc")).toBe(false));
  return { plan, calls, sap, runner, settle, step };
}

describe("plan runner (GD-1 §7: the steps run on Coder's server)", () => {
  it("Başla runs the preparation by itself and stops at the skeleton's approval card; nothing is written to SAP", async () => {
    const w = world();
    await w.runner.run("agt_abc", { start: true });
    await w.settle();
    expect(w.plan.steps.slice(0, 4).map((s: any) => s.state)).toEqual(["done", "done", "done", "done"]);
    expect(w.step(5)).toMatchObject({ state: "waiting_approval", produced: { draft: { source: "CLASS skeleton" } } });
    expect(w.plan.status).toBe("waiting_approval");
    expect(w.sap.written).toHaveLength(0);
  });

  it("Onayla writes the waiting step from its draft, then the plan goes on by itself to the next card", async () => {
    const w = world();
    await w.runner.run("agt_abc", { start: true });
    await w.settle();
    const out = await w.runner.approve("agt_abc", { package: "z_monx_test", request: "" });
    expect(out.ok).toBe(true);
    await w.settle();
    expect(w.sap.written).toHaveLength(1);
    expect(w.sap.written[0]).toMatchObject({ name: "YCL_MONX_AABC_V1", package: "Z_MONX_TEST", source: "CLASS skeleton" });
    expect(w.step(5)).toMatchObject({ state: "done", produced: { draft: null } });
    // the method: the model's body, checked without saving, and its card — not written
    expect(w.step(6)).toMatchObject({ state: "waiting_approval", produced: { draft: { source: "CLASS merged ev_outcome = `found`." } } });
    expect(w.sap.written).toHaveLength(1);
    await w.runner.approve("agt_abc", {});
    await w.settle();
    expect(w.sap.written[1].source).toBe("CLASS merged ev_outcome = `found`.");     // the draft the card showed
    expect(w.step(7)).toMatchObject({ state: "waiting_approval", produced: { draft: { source: "CLASS ltc_contract" } } });
  });

  it("a step left running (Coder stopped) is yarıda kaldı; Devam reads SAP and goes on", async () => {
    const w = world({ status: "running", states: { 1: "done", 2: "done", 3: "running" } });
    await w.runner.run("agt_abc", {});
    await w.settle();
    expect(w.step(3).state).toBe("interrupted");
    expect(w.step(4).state).toBe("pending");                                   // it did not go on by itself
    await w.runner.resume("agt_abc");
    await w.settle();
    expect(w.calls.some((c) => c.path.endsWith("/plan/reconcile"))).toBe(true);
    expect(w.step(3).state).toBe("done");
    expect(w.step(5).state).toBe("waiting_approval");
  });

  it("a paused plan does not move; an approval with no card waiting is refused", async () => {
    const w = world({ status: "paused", states: { 1: "done", 2: "done" } });
    await w.runner.run("agt_abc", {});
    await w.settle();
    expect(w.step(3).state).toBe("pending");
    await expect(w.runner.approve("agt_abc", {})).rejects.toMatchObject({ status: 409 });
    expect(w.sap.written).toHaveLength(0);
  });
});
