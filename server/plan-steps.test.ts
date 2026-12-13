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

describe("İşlem kaydı (A.1-b): YMONX_ACTREG on an approval card", () => {
  const steps = [{ n: 8, kind: "register" }];
  function sap(opts: { missing?: boolean; noApproval?: boolean; ok?: boolean } = {}) {
    const calls: { method: string; path: string; body: any }[] = [];
    const engine = async (method: any, path: string, body: any) => {
      calls.push({ method, path, body });
      const p = path.replace("/v1/agents/agt_abc", "");
      if (p === "/plan") return { status: 200, body: { plan: { names: { class: "YCL_MONX_AABC_V1" }, steps } } };
      if (path === "/v1/sap-actions/monx-dispatch-register")
        return opts.missing ? { status: 404, body: { code: "not_found" } } : { status: 200, body: { action: {} } };
      if (path.endsWith("/prepare")) return { status: 200, body: opts.noApproval
        ? { status: "done", outputs: {} } : { status: "approval", card: { title: "Kayıt" }, proposalToken: "t".repeat(40), sha256: "a".repeat(64) } };
      if (path === "/v1/actions/approve") return { status: 200, body: { status: "done", outputs: opts.ok === false
        ? { EV_OK: "", EV_MESSAGE: "YMONX DEV yetkisi gerekli." } : { EV_OK: "X", EV_OPS: [{ op: "read_x" }, { op: "do_y" }] } } };
      return { status: 200, body: {} };
    };
    return { calls, s: createPlanSteps(engine as any, {} as any) };
  }
  const signal = new AbortController().signal;

  it("prepares the card with the agent and its class; nothing is written before approval", async () => {
    const { calls, s } = sap();
    const out = await s.registerCard("agt_abc", signal);
    expect(out).toMatchObject({ step: 8, class: "YCL_MONX_AABC_V1", proposalToken: "t".repeat(40) });
    expect(calls.find((c) => c.path.endsWith("/prepare"))!.body).toEqual({ params: { IV_AGENT: "agt_abc", IV_CLASS: "YCL_MONX_AABC_V1" } });
    expect(calls.find((c) => c.path.endsWith("/plan/steps/8"))!.body).toEqual({ state: "waiting_approval" });
    expect(calls.some((c) => c.path === "/v1/actions/approve")).toBe(false);
  });

  it("refuses an action row that would register without a card, and a missing row", async () => {
    await expect(sap({ noApproval: true }).s.registerCard("agt_abc", signal)).rejects.toMatchObject({ status: 409,
      body: { code: "register_needs_approval" } });
    await expect(sap({ missing: true }).s.registerCard("agt_abc", signal)).rejects.toMatchObject({ status: 409,
      body: { code: "register_action_missing" } });
  });

  it("approved: the approval is traced and the step is done with the registered operations", async () => {
    const { calls, s } = sap();
    expect(await s.registerApprove("agt_abc", { proposalToken: "t".repeat(40), sha256: "a".repeat(64) }, signal))
      .toEqual({ ok: true, ops: 2 });
    expect(calls.find((c) => c.path.endsWith("/plan/approvals"))!.body).toMatchObject({ step: 8 });
    expect(calls.find((c) => c.path.endsWith("/plan/steps/8"))!.body).toMatchObject({ state: "done", produced: { ops: [{ op: "read_x" }, { op: "do_y" }] } });
  });

  it("SAP refused (no YMONX DEV): the step is an error, never done", async () => {
    const { calls, s } = sap({ ok: false });
    expect(await s.registerApprove("agt_abc", { proposalToken: "t".repeat(40), sha256: "a".repeat(64) }, signal))
      .toEqual({ ok: false, message: "YMONX DEV yetkisi gerekli." });
    expect(calls.find((c) => c.path.endsWith("/plan/steps/8"))!.body.state).toBe("error");
    expect(calls.some((c) => c.path.endsWith("/plan/approvals"))).toBe(false);
    await expect(s.registerApprove("agt_abc", { proposalToken: "x", sha256: "nothex" }, signal)).rejects.toBeInstanceOf(PlanStepError);
  });
});

describe("Devral: the new developer's task in the class's request (read only)", () => {
  function world(lock: any, needsTask = true, local = false) {
    const calls: { path: string; body: any }[] = [];
    const engine = async (_m: any, path: string, body: any) => {
      calls.push({ path, body });
      if (path.endsWith("/plan")) return { status: 200, body: { plan: { needsTask, names: { class: "YCL_MONX_AABC_V1" }, steps: [] } } };
      return { status: 200, body: {} };
    };
    const repo = { async transportInfo(uri: string) { calls.push({ path: `adt:${uri}`, body: null }); return { package: "Z", local, locked: lock }; } };
    return { calls, s: createPlanSteps(engine as any, repo as any) };
  }
  const signal = new AbortController().signal;
  const lock = { request: "MBPK900675", owner: "MCELEN", tasks: [{ task: "MBPK900676", owner: "MCELEN" }] };

  it("no task of mine: not confirmed, the card says whose request it is", async () => {
    const { calls, s } = world(lock);
    expect(await s.taskCheck("agt_abc", "fa-0021", signal)).toMatchObject({ needed: true, ok: false, request: "MBPK900675", owner: "MCELEN" });
    expect(calls.some((c) => c.path.endsWith("/plan/task-ok"))).toBe(false);
    expect(calls.find((c) => c.path.startsWith("adt:"))!.path).toBe("adt:/sap/bc/adt/oo/classes/ycl_monx_aabc_v1/source/main");
  });

  it("my task is there (or the class is local): the brain is told and the plan goes on", async () => {
    const mine = world({ ...lock, tasks: [...lock.tasks, { task: "MBPK900680", owner: "FA-0021" }] });
    expect(await mine.s.taskCheck("agt_abc", "FA-0021", signal)).toMatchObject({ ok: true });
    expect(mine.calls.find((c) => c.path.endsWith("/plan/task-ok"))!.body).toEqual({ request: "MBPK900675" });
    const local = world(undefined, true, true);
    expect(await local.s.taskCheck("agt_abc", "FA-0021", signal)).toMatchObject({ ok: true, local: true });
  });

  it("a plan that does not need a task reads nothing from SAP", async () => {
    const { calls, s } = world(lock, false);
    expect(await s.taskCheck("agt_abc", "FA-0021", signal)).toEqual({ needed: false, ok: true });
    expect(calls.some((c) => c.path.startsWith("adt:"))).toBe(false);
  });
});

describe("Request F4 on the first approval card: SAP's requests for the class in the package (read only)", () => {
  function world(exists: boolean, answer: any = { package: "ZFURKAN", local: false, requests: [
    { request: "MBPK900700", text: "monX ajan", owner: "FA-0021" }], messages: [] }) {
    const calls: { path: string; body: any }[] = [];
    const engine = async (_m: any, path: string, body: any) => {
      calls.push({ path, body });
      if (path.endsWith("/plan")) return { status: 200, body: { plan: { names: { class: "YCL_MONX_AABC_V2" }, steps: [] } } };
      return { status: 200, body: {} };
    };
    const asked: any[] = [];
    const repo = {
      async classInfo() { return { exists, active: true, package: "ZFURKAN", source: exists ? "CLASS x" : "" }; },
      async objectTransport(o: any) { asked.push(o); return answer; },
    };
    return { calls, asked, s: createPlanSteps(engine as any, repo as any) };
  }
  const signal = new AbortController().signal;

  it("a new class is asked as new (R3TR CLAS in the package); the list comes back as SAP gave it", async () => {
    const w = world(false);
    expect(await w.s.requestOptions("agt_abc", { package: " zfurkan " }, signal)).toEqual({ class: "YCL_MONX_AABC_V2",
      package: "ZFURKAN", local: false, locked: null, requests: [{ request: "MBPK900700", text: "monX ajan", owner: "FA-0021" }], messages: [] });
    expect(w.asked[0]).toEqual({ type: "CLAS", name: "YCL_MONX_AABC_V2", package: "ZFURKAN", kind: "N",
      uri: "/sap/bc/adt/oo/classes/ycl_monx_aabc_v2" });
    expect(w.calls.filter((c) => !c.path.endsWith("/plan"))).toEqual([]);   // nothing written to the brain either
  });

  it("an existing class is asked by its address; a lock comes back for the card to fill in", async () => {
    const lock = { request: "MBPK900675", text: "eski", owner: "MCELEN" };
    const w = world(true, { package: "ZFURKAN", local: false, locked: lock, requests: [], messages: ["kilitli"] });
    expect(await w.s.requestOptions("agt_abc", { package: "ZFURKAN" }, signal)).toMatchObject({ locked: lock, messages: ["kilitli"] });
    expect(w.asked[0].kind).toBe("E");
  });

  it("a bad package name is refused before SAP is asked", async () => {
    const w = world(false);
    await expect(w.s.requestOptions("agt_abc", { package: "Z FURKAN" }, signal)).rejects.toBeInstanceOf(PlanStepError);
    await expect(w.s.requestOptions("agt_abc", {}, signal)).rejects.toMatchObject({ status: 400 });
    expect(w.asked).toEqual([]);
  });
});

describe("Yeni request aç and Paket F4 on the first approval card", () => {
  function world(t: any = { package: "ZFURKAN", local: false, requests: [], messages: [] }, skeletonState = "waiting_approval") {
    const calls: { path: string; body: any }[] = [];
    const engine = async (_m: any, path: string, body: any) => {
      calls.push({ path, body });
      if (path.endsWith("/plan")) return { status: 200, body: { plan: { names: { class: "YCL_MONX_AABC_V2" },
        steps: [{ n: 5, kind: "skeleton", state: skeletonState, produced: { request: "MBPK900111" } }] } } };
      return { status: 200, body: {} };
    };
    const made: any[] = [];
    const searched: string[] = [];
    const repo = {
      async classInfo() { return { exists: false, active: false, package: "", source: "" }; },
      async objectTransport() { return t; },
      async newRequest(input: any) { made.push(input); return "MBPK900777"; },
      async search(q: string, type: string) {
        searched.push(`${type}:${q}`);
        return { objects: q.startsWith("Z") ? [{ name: "ZFURKAN", description: "Furkan", packageName: "ZMONX" },
          { name: "ZMONX", description: "monX" }] : [{ name: "YTEST", description: "" }, { name: "zfurkan", description: "aynı" }] };
      },
    };
    return { calls, made, searched, s: createPlanSteps(engine as any, repo as any) };
  }
  const signal = new AbortController().signal;

  it("a new request is made in SAP for the class's package, and goes on the plan's trace", async () => {
    const w = world();
    expect(await w.s.createRequest("agt_abc", { package: "zfurkan", text: "  monX ajan:  sipariş  " }, "fa-0021", signal))
      .toEqual({ request: "MBPK900777", text: "monX ajan: sipariş", owner: "FA-0021", package: "ZFURKAN", traced: true });
    expect(w.made).toEqual([{ package: "ZFURKAN", text: "monX ajan: sipariş", ref: "/sap/bc/adt/oo/classes/ycl_monx_aabc_v2" }]);
    const trace = w.calls.find((c) => c.path.endsWith("/plan/approvals"))!;
    expect(trace.body).toEqual({ step: 5, what: "Yeni request MBPK900777 açıldı (paket ZFURKAN): monX ajan: sipariş" });
  });

  it("no request is made for a local package, a locked class, a written skeleton or a bad text", async () => {
    const local = world({ package: "$TMP", local: true, requests: [], messages: [] });
    await expect(local.s.createRequest("agt_abc", { package: "$TMP", text: "x" }, "U", signal)).rejects.toMatchObject({ status: 409,
      body: { code: "local_package" } });
    const locked = world({ package: "ZFURKAN", local: false, locked: { request: "MBPK900675", owner: "MCELEN" }, requests: [] });
    await expect(locked.s.createRequest("agt_abc", { package: "ZFURKAN", text: "x" }, "U", signal)).rejects.toMatchObject({
      body: { code: "class_locked", request: "MBPK900675" } });
    const done = world(undefined, "done");
    await expect(done.s.createRequest("agt_abc", { package: "ZFURKAN", text: "x" }, "U", signal)).rejects.toMatchObject({
      body: { code: "request_fixed", request: "MBPK900111" } });
    const w = world();
    await expect(w.s.createRequest("agt_abc", { package: "ZFURKAN", text: " " }, "U", signal)).rejects.toMatchObject({ status: 400 });
    await expect(w.s.createRequest("agt_abc", { package: "ZFURKAN", text: "x".repeat(61) }, "U", signal)).rejects.toMatchObject({ status: 400 });
    expect([...local.made, ...locked.made, ...done.made, ...w.made]).toEqual([]);
  });

  it("Paket F4: the typed start (with *), or the Z*/Y* packages when nothing is typed; one row per package", async () => {
    const w = world();
    expect(await w.s.packageOptions({ query: " zfu " }, signal)).toEqual({ query: "ZFU", packages: [
      { name: "ZFURKAN", description: "Furkan", parent: "ZMONX" }, { name: "ZMONX", description: "monX", parent: "" }] });
    expect(w.searched).toEqual(["DEVC:ZFU*"]);
    const all = await w.s.packageOptions({}, signal);
    expect(all.packages.map((p) => p.name)).toEqual(["ZFURKAN", "ZMONX", "YTEST"]);
    expect(w.searched.slice(1)).toEqual(["DEVC:Z*", "DEVC:Y*"]);
    await expect(w.s.packageOptions({ query: "Z;DROP" }, signal)).rejects.toMatchObject({ status: 400 });
  });
});
