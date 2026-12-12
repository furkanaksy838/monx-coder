import { describe, expect, it } from "vitest";
import { createPlanSteps, PlanStepError } from "./plan-steps.ts";

/** A brain that keeps one plan (the routes the steps call) and a SAP that keeps one class. */
function world(opts: { exists?: boolean; activationError?: string; checkError?: string; audit?: unknown[]; steps?: any[] } = {}) {
  const calls: { method: string; path: string; body: any }[] = [];
  const plan = {
    names: { class: "YCL_MONX_AABC_V1" },
    steps: opts.steps || [{ n: 5, kind: "skeleton" }, { n: 6, kind: "method", block: "read", produced: { body: "ev_outcome = `found`." } },
      { n: 7, kind: "quality" }],
  };
  const objects: any[] = [];
  const engine = async (method: any, path: string, body: any) => {
    calls.push({ method, path, body });
    const p = path.replace("/v1/agents/agt_abc", "");
    if (p === "/plan") return { status: 200, body: { plan } };
    if (p === "/plan/skeleton") return { status: 200, body: { class: "YCL_MONX_AABC_V1", source: "CLASS skeleton", problems: [] } };
    if (p === "/plan/merge") return { status: 200, body: { source: "CLASS merged " + body.body, problems: [], signatureOk: true,
      audit: opts.audit || [] } };
    if (p === "/plan/audit") return { status: 200, body: { ok: !(opts.audit || []).length, audit: {} } };
    if (p === "/plan/testclass") return { status: 200, body: { source: "CLASS ltc_contract" } };
    if (p === "/plan/name-check") return { status: 200, body: { decision: body.existsInSap ? "new_name" : "use" } };
    if (p === "/sap-objects") { objects.push(body); return { status: 200, body }; }
    if (/\/plan\/steps\/\d+\/attempt$/.test(p)) return { status: 200, body: { decision: { continue: true, attempt: 1, limit: 3 } } };
    return { status: 200, body: {} };
  };
  let source = opts.exists ? "CLASS existing" : "";
  const sap = { written: [] as any[], taken: [] as any[] };
  const repo = {
    async classInfo() { return { exists: !!source, active: true, package: "$TMP", source }; },
    async applyObjects(input: any) {
      sap.written.push(input.objects[0]);
      source = input.objects[0].source;
      return { results: [{ seq: 1, ok: true, errors: [] }], activated: !opts.activationError,
        activationErrors: opts.activationError ? [opts.activationError] : [] };
    },
    async syntaxCheck() { return opts.checkError ? [{ severity: "error", message: opts.checkError }] : []; },
    async writeTestClasses() { return { ok: true, errors: [] }; },
    async unitRun() { return { methods: [{ alerts: [] }, { alerts: [] }], alerts: [] }; },
    async takeBack(input: any) { sap.taken.push(input.objects[0]); source = ""; return { results: [{ seq: 1, ok: true, message: "" }] }; },
  };
  return { steps: createPlanSteps(engine as any, repo as any), calls, objects, sap };
}
const sig = () => AbortSignal.timeout(5000);
const posts = (calls: any[], path: string) => calls.filter((c) => c.method === "POST" && c.path.endsWith(path));

describe("plan steps (GD-4)", () => {
  it("writes the skeleton only after the card, records the approval, the object and the step", async () => {
    const w = world();
    const draft = await w.steps.skeletonDraft("agt_abc", sig());
    expect(draft).toMatchObject({ class: "YCL_MONX_AABC_V1", exists: false, problems: [] });
    expect(w.sap.written).toHaveLength(0);                                  // a draft never writes
    const out = await w.steps.skeletonWrite("agt_abc", { package: "$tmp", request: "" }, sig());
    expect(out.ok).toBe(true);
    expect(w.sap.written[0]).toMatchObject({ type: "CLAS", kind: "N", package: "$TMP", source: "CLASS skeleton" });
    expect(posts(w.calls, "/plan/approvals")[0].body.step).toBe(5);
    expect(w.objects[0]).toMatchObject({ type: "CLAS", name: "YCL_MONX_AABC_V1", state: "active" });
    expect(posts(w.calls, "/plan/steps/5").map((c) => c.body.state)).toEqual(["running", "done"]);
  });

  it("a failed activation is SAP'de yarım with its error, never ✓", async () => {
    const w = world({ activationError: "The source code of this class is incomplete" });
    const out = await w.steps.skeletonWrite("agt_abc", { package: "$TMP" }, sig());
    expect(out.ok).toBe(false);
    expect(w.objects[0]).toMatchObject({ state: "sap_half", lastError: "The source code of this class is incomplete" });
    const last = posts(w.calls, "/plan/steps/5").pop()!.body;
    expect(last).toMatchObject({ state: "sap_half" });
    expect(posts(w.calls, "/plan/steps/5/attempt")[0].body).toMatchObject({ phase: "after" });   // the brain decides
    expect(out.decision).toMatchObject({ continue: true });
  });

  it("a method's body is merged on the brain and checked without saving; a check error is a repair, not a write", async () => {
    const w = world({ exists: true, checkError: "Field LV_X is unknown" });
    const d = await w.steps.methodDraft("agt_abc", "read", {}, sig());
    expect(d.ok).toBe(false);
    expect(d.check[0].message).toBe("Field LV_X is unknown");
    expect(w.sap.written).toHaveLength(0);
    expect(posts(w.calls, "/plan/steps/6/attempt")[0].body).toMatchObject({ phase: "before", errors: 1 });
    expect(d.decision).toMatchObject({ continue: true });
    expect(posts(w.calls, "/plan/merge")[0].body).toMatchObject({ block: "read", source: "CLASS existing",
      body: "ev_outcome = `found`." });                                     // the model's body from the plan
  });

  it("a read method that writes never reaches SAP", async () => {
    const w = world({ exists: true, audit: [{ rule: "commit", line: 1 }] });
    const d = await w.steps.methodDraft("agt_abc", "read", { body: "COMMIT WORK." }, sig());
    expect(d.ok).toBe(false);
    expect(d.problems).toContain("read_audit:commit:1");
    await expect(w.steps.methodWrite("agt_abc", "read", { source: "x" }, sig())).rejects.toBeInstanceOf(PlanStepError);
    expect(w.sap.written).toHaveLength(0);
  });

  it("writes the method after the card and the quality step runs ABAP Unit", async () => {
    const w = world({ exists: true });
    const d = await w.steps.methodDraft("agt_abc", "read", {}, sig());
    expect(d.ok).toBe(true);
    expect((await w.steps.methodWrite("agt_abc", "read", { source: d.source, request: "mbpk900001" }, sig())).ok).toBe(true);
    expect(w.sap.written[0]).toMatchObject({ kind: "E", request: "MBPK900001" });
    expect(posts(w.calls, "/plan/steps/6").pop()!.body.state).toBe("done");
    const q = await w.steps.quality("agt_abc", {}, sig());
    expect(q).toMatchObject({ ok: true, tests: 2, alerts: 0 });
  });

  it("Geri al: the skeleton this plan created is deleted after its card; a method goes back to the version before", async () => {
    const w = world({ exists: true, steps: [
      { n: 5, kind: "skeleton", label: "Sınıf iskeleti", produced: { created: true } },
      { n: 6, kind: "method", block: "read", label: "Metot", produced: { previous: "CLASS before" } },
      { n: 7, kind: "quality" }] });
    const sk = await w.steps.undo("agt_abc", 5, {}, sig());
    expect(sk.ok).toBe(true);
    expect(w.sap.taken[0]).toMatchObject({ type: "CLAS", name: "YCL_MONX_AABC_V1", action: "CREATED" });
    expect(w.objects.pop()).toMatchObject({ state: "removed" });
    expect(posts(w.calls, "/plan/approvals").pop()!.body.what).toContain("Geri al");
    const m = await w.steps.undo("agt_abc", 6, {}, sig());
    expect(m.ok).toBe(true);
    expect(w.sap.written.pop()).toMatchObject({ kind: "E", source: "CLASS before" });          // the version before
    await expect(w.steps.undo("agt_abc", 7, {}, sig())).rejects.toThrow("nothing_to_undo");
  });

  it("the name check asks SAP and lets the brain decide; bad input is refused", async () => {
    const w = world({ exists: true });
    expect((await w.steps.nameCheck("agt_abc", sig())).decision).toBe("new_name");
    await expect(w.steps.skeletonWrite("agt_abc", { package: "$TMP", request: "bad" }, sig())).rejects.toThrow("invalid_request");
    await expect(w.steps.nameCheck("../x", sig())).rejects.toThrow("invalid_agent");
  });
});
