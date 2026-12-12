/**
 * Geliştirici devri GD-4 (12 Dec 2026): the SAP steps of an agent's plan, run by MONX Coder's server.
 *
 * The plan lives on the brain (/v1/agents/{id}/plan, GD-1); this module does what needs SAP through ADT and writes the
 * outcome back to the plan: the step's state, the approval (who, when), the agent–object record (what was written, its
 * request, its last state). A step's draft never writes; the write runs only after the developer approved its card.
 *
 * - name check: the class read from SAP (read only); someone else's class gets the next name on the brain (GD-3.2b)
 * - skeleton: the platform's whole class (every method declared, empty bodies) created / written and activated
 * - method: the model's body merged into its method on the brain, completeness, signature and the read-method audit,
 *   then ADT's check without saving; the write after the card; a failed activation is "SAP'de yarım" with its error
 * - quality: the test class (from the contracts) into the testclasses include, ABAP Unit
 */
export type EngineCall = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, signal: AbortSignal) =>
  Promise<{ status: number; body: any }>;

export interface PlanRepo {
  classInfo(name: string, signal: AbortSignal): Promise<{ exists: boolean; active: boolean; package: string; source: string }>;
  applyObjects(input: { objects: any[]; activate: boolean }, signal: AbortSignal): Promise<{
    results: { seq: number; ok: boolean; errors: { code: string; message: string; line?: number }[] }[];
    activated: boolean; activationErrors: string[] }>;
  syntaxCheck(input: { uri: string; sourceUri: string; source: string }, signal: AbortSignal): Promise<any[]>;
  writeTestClasses(input: { name: string; source: string; request: string }, signal: AbortSignal): Promise<{ ok: boolean; errors: string[] }>;
  unitRun(input: { uri: string }, signal: AbortSignal): Promise<{ methods: { alerts: unknown[] }[]; alerts: unknown[] }>;
}

export class PlanStepError extends Error {
  constructor(public status: number, public body: any) {
    super(typeof body?.code === "string" ? body.code : `HTTP ${status}`);
  }
}

const AGENT = /^agt_[A-Za-z0-9_-]{1,60}$/;
const REQUEST = /^([A-Z0-9]{3}K\d{6})?$/;
const classUri = (cls: string) => `/sap/bc/adt/oo/classes/${encodeURIComponent(cls.toLowerCase())}`;
const signature = (text: string) => text.replace(/\s+/g, " ").replace(/line \d+/gi, "").trim().slice(0, 200);

export function createPlanSteps(engine: EngineCall, repo: PlanRepo) {
  const call = async (aid: string, method: "GET" | "POST", path: string, body: unknown, signal: AbortSignal) => {
    if (!AGENT.test(aid)) throw new PlanStepError(400, { code: "invalid_agent" });
    const r = await engine(method, `/v1/agents/${aid}${path}`, body, signal);
    if (r.status >= 300) throw new PlanStepError(r.status, r.body);
    return r.body;
  };
  const planOf = async (aid: string, signal: AbortSignal) => {
    const p = (await call(aid, "GET", "/plan", undefined, signal)).plan;
    if (!p) throw new PlanStepError(404, { code: "plan_not_found" });
    return p;
  };
  const stepOf = (p: any, kind: string, block?: string) => {
    const s = p.steps.find((x: any) => x.kind === kind && (!block || x.block === block));
    if (!s) throw new PlanStepError(404, { code: "step_not_found", kind, block });
    return s;
  };
  const report = (aid: string, n: number, body: Record<string, unknown>, signal: AbortSignal) =>
    call(aid, "POST", `/plan/steps/${n}`, body, signal);
  const record = (aid: string, cls: string, state: string, request: string, lastError: string | undefined,
    signal: AbortSignal) => call(aid, "POST", "/sap-objects", { type: "CLAS", name: cls, state, request: request || undefined,
    lastError }, signal);
  const checkRequest = (request: unknown) => {
    const r = String(request || "").toUpperCase();
    if (!REQUEST.test(r)) throw new PlanStepError(400, { code: "invalid_request" });
    return r;
  };
  const failedWrite = (out: Awaited<ReturnType<PlanRepo["applyObjects"]>>) =>
    out.results.flatMap((r) => r.errors.map((e) => e.message)).concat(out.activationErrors);

  return {
    /** GD-3.2b: SAP read only; the brain decides (use / reuse / new_name). */
    async nameCheck(aid: string, signal: AbortSignal) {
      const p = await planOf(aid, signal);
      const cls = p.names?.class;
      if (!cls) throw new PlanStepError(409, { code: "plan_not_prepared" });
      const info = await repo.classInfo(cls, signal);
      return call(aid, "POST", "/plan/name-check", { existsInSap: info.exists }, signal);
    },

    /** The skeleton's approval card: the whole class and what SAP has now (nothing written). */
    async skeletonDraft(aid: string, signal: AbortSignal) {
      const sk = await call(aid, "GET", "/plan/skeleton", undefined, signal);
      const info = await repo.classInfo(sk.class, signal);
      return { class: sk.class, source: sk.source, problems: sk.problems, exists: info.exists, current: info.source };
    },

    /** After the card: the class created (or rewritten when it is this agent's) and activated. */
    async skeletonWrite(aid: string, input: { package: string; request?: string; approvedBy?: string }, signal: AbortSignal) {
      const request = checkRequest(input.request);
      const pkg = String(input.package || "").toUpperCase();
      if (!/^[A-Z0-9_$/]{1,30}$/.test(pkg)) throw new PlanStepError(400, { code: "invalid_package" });
      const p = await planOf(aid, signal);
      const s = stepOf(p, "skeleton");
      const sk = await call(aid, "GET", "/plan/skeleton", undefined, signal);
      if (sk.problems?.length) throw new PlanStepError(409, { code: "skeleton_incomplete", problems: sk.problems });
      const info = await repo.classInfo(sk.class, signal);
      await report(aid, s.n, { state: "running" }, signal);
      await call(aid, "POST", "/plan/approvals", { step: s.n, what: `Sınıf iskeleti ${sk.class} (${pkg}${request ? ", " + request : ""})` }, signal);
      const out = await repo.applyObjects({ objects: [{ seq: 1, type: "CLAS", name: sk.class, kind: info.exists ? "E" : "N",
        package: pkg, title: `monX ajanı ${aid}`.slice(0, 60), source: sk.source, request }], activate: true }, signal);
      const errors = failedWrite(out);
      const wrote = out.results.some((r) => r.ok) || info.exists;
      if (errors.length || !out.activated) {
        if (wrote) await record(aid, sk.class, "sap_half", request, errors.join(" · ").slice(0, 2000), signal);
        await report(aid, s.n, { state: wrote ? "sap_half" : "error", error: { signature: signature(errors[0] || "activation"),
          message: errors.join("\n") }, attempt: "after" }, signal);
        return { ok: false, class: sk.class, errors };
      }
      await record(aid, sk.class, "active", request, undefined, signal);
      await report(aid, s.n, { state: "done", produced: { class: sk.class, package: pkg, request },
        checks: [{ name: "etkin", ok: true }] }, signal);
      return { ok: true, class: sk.class };
    },

    /** A method's draft: the body (given, or the model's on the plan) merged on the brain, checked without saving. */
    async methodDraft(aid: string, block: string, input: { body?: string }, signal: AbortSignal) {
      const p = await planOf(aid, signal);
      const s = stepOf(p, "method", block);
      const body = String(input.body ?? s.produced?.body ?? "");
      if (!body.trim()) throw new PlanStepError(409, { code: "body_missing", step: s.n });
      const cls = p.names?.class;
      const info = await repo.classInfo(cls, signal);
      if (!info.exists) throw new PlanStepError(409, { code: "skeleton_missing", class: cls });
      const merged = await call(aid, "POST", "/plan/merge", { block, source: info.source, body }, signal);
      const problems: string[] = [...(merged.problems || [])];
      if (!merged.signatureOk) problems.push("signature_changed");
      if (merged.audit?.length) problems.push(...merged.audit.map((a: any) => `read_audit:${a.rule}:${a.line}`));
      let check: any[] = [];
      if (!problems.length) {
        const uri = classUri(cls);
        check = (await repo.syntaxCheck({ uri, sourceUri: `${uri}/source/main`, source: merged.source }, signal))
          .filter((m: any) => m.severity === "error");
      }
      const ok = !problems.length && !check.length;
      if (!ok)       // a repair before the write: counted, no approval (GD-5)
        await report(aid, s.n, { error: { signature: signature(problems[0] || check[0]?.message || ""),
          message: [...problems, ...check.map((m: any) => m.message)].join("\n") }, attempt: "before" }, signal);
      return { ok, step: s.n, method: merged.method, source: merged.source, current: info.source, problems, check };
    },

    /** After the card: the merged class written and activated; the method's step done or "SAP'de yarım". */
    async methodWrite(aid: string, block: string, input: { source: string; request?: string }, signal: AbortSignal) {
      const request = checkRequest(input.request);
      const p = await planOf(aid, signal);
      const s = stepOf(p, "method", block);
      const cls = p.names?.class;
      const audit = await call(aid, "POST", "/plan/audit", { source: input.source }, signal);
      if (!audit.ok) throw new PlanStepError(422, { code: "read_audit_failed", audit: audit.audit });
      await call(aid, "POST", "/plan/approvals", { step: s.n, what: `Metot ${s.block} (${cls}${request ? ", " + request : ""})` }, signal);
      const out = await repo.applyObjects({ objects: [{ seq: 1, type: "CLAS", name: cls, kind: "E", package: "",
        title: `monX ajanı ${aid}`.slice(0, 60), source: input.source, request }], activate: true }, signal);
      const errors = failedWrite(out);
      if (errors.length || !out.activated) {
        await record(aid, cls, "sap_half", request, errors.join(" · ").slice(0, 2000), signal);
        await report(aid, s.n, { state: "sap_half", error: { signature: signature(errors[0] || "activation"),
          message: errors.join("\n") }, attempt: "after" }, signal);
        return { ok: false, errors };
      }
      await record(aid, cls, "active", request, undefined, signal);
      await report(aid, s.n, { state: "done", checks: [{ name: "etkin", ok: true }, { name: "imza", ok: true }] }, signal);
      return { ok: true };
    },

    /** Quality: the contracts' test class in its include, ABAP Unit; a failing test keeps the step from ✓. */
    async quality(aid: string, input: { request?: string }, signal: AbortSignal) {
      const request = checkRequest(input.request);
      const p = await planOf(aid, signal);
      const s = stepOf(p, "quality");
      const cls = p.names?.class;
      const tc = await call(aid, "GET", "/plan/testclass", undefined, signal);
      await call(aid, "POST", "/plan/approvals", { step: s.n, what: `Test sınıfı (${cls})` }, signal);
      const written = await repo.writeTestClasses({ name: cls, source: tc.source, request }, signal);
      if (!written.ok) {
        await report(aid, s.n, { state: "error", error: { signature: signature(written.errors[0] || ""),
          message: written.errors.join("\n") }, attempt: "after" }, signal);
        return { ok: false, errors: written.errors };
      }
      const unit = await repo.unitRun({ uri: classUri(cls) }, signal);
      const alerts = unit.alerts.length + unit.methods.reduce((n, m) => n + m.alerts.length, 0);
      await report(aid, s.n, { state: alerts ? "error" : "done", checks: [{ name: "ABAP Unit", ok: !alerts,
        detail: `${unit.methods.length} test, ${alerts} uyarı` }], ...(alerts ? { attempt: "after" } : {}) }, signal);
      return { ok: !alerts, tests: unit.methods.length, alerts };
    },
  };
}
