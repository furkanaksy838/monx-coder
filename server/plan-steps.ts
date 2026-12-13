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
  /** ADT transport check (read only): the class's package, its request lock and that request's tasks. */
  transportInfo?(uri: unknown, signal: AbortSignal): Promise<{ package: string; local: boolean;
    locked?: { request: string; owner: string; tasks: { task: string; owner: string }[] } }>;
  /** ADT transport check of one object (read only): its package, a request lock, the user's requests for it. */
  objectTransport?(o: { type: string; name: string; package: string; kind: string; uri: string }, signal: AbortSignal): Promise<{
    package: string; local: boolean; locked?: { request: string; text: string; owner: string };
    requests: { request: string; text: string; owner: string }[]; messages: string[] }>;
  newRequest?(input: { package: string; text: string; ref: string }, signal: AbortSignal): Promise<string>;
  search?(query: string, type: string, signal: AbortSignal): Promise<{ objects: { name: string; description?: string;
    packageName?: string }[] }>;
  takeBack(input: { objects: { seq: number; type: "CLAS"; name: string; action: "CREATED" | "CHANGED"; request: string; old: string }[] },
    signal: AbortSignal): Promise<{ results: { seq: number; ok: boolean; message: string }[] } | any>;
}

export class PlanStepError extends Error {
  constructor(public status: number, public body: any) {
    super(typeof body?.code === "string" ? body.code : `HTTP ${status}`);
  }
}

const AGENT = /^agt_[A-Za-z0-9_-]{1,60}$/;
/** SAP action (YMONX_ACTION, needs_approval X) over YCL_MONX_DISPATCH=>REGISTER; set up once per system. */
export const REGISTER_ACTION = "monx-dispatch-register";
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
  /** GD-5: a failed attempt goes to the brain, which decides whether the model may try again (limits, stop rules). */
  const attempt = (aid: string, n: number, phase: "before" | "after", messages: string[], signal: AbortSignal,
    extra: Record<string, unknown> = {}) =>
    call(aid, "POST", `/plan/steps/${n}/attempt`, { phase, signature: signature(messages[0] || ""), errors: messages.length || 1,
      ...extra }, signal).then((r) => r.decision);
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
          message: errors.join("\n") } }, signal);
        const decision = await attempt(aid, s.n, "after", errors, signal);
        return { ok: false, class: sk.class, errors, decision };
      }
      await record(aid, sk.class, "active", request, undefined, signal);
      await report(aid, s.n, { state: "done", produced: { class: sk.class, package: pkg, request, created: !info.exists,
        previous: info.exists ? info.source.slice(0, 200_000) : "" },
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
      let decision: any = null;
      if (!ok) {     // a repair before the write: counted, no approval (GD-5); the brain says whether it may go on
        const messages = [...problems, ...check.map((m: any) => m.message)];
        await report(aid, s.n, { error: { signature: signature(messages[0] || ""), message: messages.join("\n") } }, signal);
        decision = await attempt(aid, s.n, "before", messages, signal,
          merged.audit?.length ? { violations: [] } : {});
      }
      return { ok, step: s.n, source: merged.source, current: info.source, problems, check, decision };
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
      const before = await repo.classInfo(cls, signal);          // Geri al restores this (GD-5.4)
      await report(aid, s.n, { produced: { previous: before.source.slice(0, 200_000) } }, signal);
      const out = await repo.applyObjects({ objects: [{ seq: 1, type: "CLAS", name: cls, kind: "E", package: "",
        title: `monX ajanı ${aid}`.slice(0, 60), source: input.source, request }], activate: true }, signal);
      const errors = failedWrite(out);
      if (errors.length || !out.activated) {
        await record(aid, cls, "sap_half", request, errors.join(" · ").slice(0, 2000), signal);
        await report(aid, s.n, { state: "sap_half", error: { signature: signature(errors[0] || "activation"),
          message: errors.join("\n") } }, signal);
        return { ok: false, errors, decision: await attempt(aid, s.n, "after", errors, signal) };
      }
      await record(aid, cls, "active", request, undefined, signal);
      await report(aid, s.n, { state: "done", checks: [{ name: "etkin", ok: true }, { name: "imza", ok: true }] }, signal);
      return { ok: true };
    },

    /** GD-6 Devam: SAP read only — the record's objects still there and active? — the brain compares and moves the
     *  steps (missing ↺, inactive SAP'de yarım), checks the flow, then the plan goes on. */
    async reconcile(aid: string, signal: AbortSignal) {
      const objects = (await call(aid, "GET", "/sap-objects", undefined, signal)).objects || [];
      const seen = [];
      for (const o of objects.filter((x: any) => x.type === "CLAS" && x.state !== "removed")) {
        const info = await repo.classInfo(o.name, signal);
        seen.push({ type: "CLAS", name: o.name, exists: info.exists, active: info.active });
      }
      const out = await call(aid, "POST", "/plan/reconcile", { objects: seen }, signal);
      await call(aid, "POST", "/plan/resume", {}, signal);
      return out;
    },

    /** GD-5.4 Geri al, after its card: only what this step wrote. A class this plan created is deleted (the skeleton);
     *  otherwise the version before the step is written back. A released request is never touched: the undo goes into
     *  the plan's open request as a new change. */
    async undo(aid: string, n: number, input: { request?: string }, signal: AbortSignal) {
      const request = checkRequest(input.request);
      const p = await planOf(aid, signal);
      const s = p.steps.find((x: any) => x.n === n);
      if (!s || !["skeleton", "method"].includes(s.kind)) throw new PlanStepError(409, { code: "nothing_to_undo", step: n });
      const cls = p.names?.class;
      await call(aid, "POST", "/plan/approvals", { step: n, what: `Geri al: ${s.label} (${cls})` }, signal);
      if (s.kind === "skeleton" && s.produced?.created) {
        const back = await repo.takeBack({ objects: [{ seq: 1, type: "CLAS", name: cls, action: "CREATED", request, old: "" }] }, signal);
        const gone = !(await repo.classInfo(cls, signal)).exists;
        if (gone) {
          await record(aid, cls, "removed", request, undefined, signal);
          await report(aid, n, { state: "pending" }, signal);
        }
        return { ok: gone, results: back?.results };
      }
      const previous = String(s.produced?.previous || "");
      if (!previous) throw new PlanStepError(409, { code: "no_previous_version", step: n });
      const out = await repo.applyObjects({ objects: [{ seq: 1, type: "CLAS", name: cls, kind: "E", package: "",
        title: `monX ajanı ${aid}`.slice(0, 60), source: previous, request }], activate: true }, signal);
      const errors = failedWrite(out);
      await record(aid, cls, errors.length ? "sap_half" : "active", request, errors.join(" · ") || undefined, signal);
      if (!errors.length) await report(aid, n, { state: "pending" }, signal);
      return { ok: !errors.length, errors };
    },

    /** A.1-b: the class's operations for this agent in YMONX_ACTREG, on an approval card (never the dispatcher's DEV
     * self-registration). Prepares the card of SAP action monx-dispatch-register; nothing is written until approved. */
    async registerCard(aid: string, signal: AbortSignal) {
      const p = await planOf(aid, signal);
      const s = stepOf(p, "register");
      const cls = p.names?.class;
      if (!cls) throw new PlanStepError(409, { code: "names_missing" });
      const action = await engine("GET", `/v1/sap-actions/${REGISTER_ACTION}`, undefined, signal);
      if (action.status === 404) throw new PlanStepError(409, { code: "register_action_missing", action: REGISTER_ACTION });
      if (action.status >= 300) throw new PlanStepError(action.status, action.body);
      const out = await engine("POST", `/v1/sap-actions/${REGISTER_ACTION}/prepare`,
        { params: { IV_AGENT: aid, IV_CLASS: cls } }, signal);
      if (out.status >= 300) throw new PlanStepError(out.status, out.body);
      // the row must ask for approval: a registration that ran at once would skip the card A.1-b asks for
      if (out.body?.status !== "approval") throw new PlanStepError(409, { code: "register_needs_approval", action: REGISTER_ACTION });
      await report(aid, s.n, { state: "waiting_approval" }, signal);
      return { step: s.n, class: cls, card: out.body.card, proposalToken: out.body.proposalToken, sha256: out.body.sha256 };
    },

    /** The card approved: SAP registers (YCL_MONX_DISPATCH=>REGISTER, YMONX DEV, in this user's session). */
    async registerApprove(aid: string, input: { proposalToken?: string; sha256?: string }, signal: AbortSignal) {
      const p = await planOf(aid, signal);
      const s = stepOf(p, "register");
      if (!input?.proposalToken || !/^[0-9a-f]{64}$/i.test(String(input.sha256 || "")))
        throw new PlanStepError(400, { code: "invalid_body" });
      const out = await engine("POST", "/v1/actions/approve", { proposalToken: input.proposalToken, sha256: input.sha256 }, signal);
      if (out.status >= 300) throw new PlanStepError(out.status, out.body);
      const o = out.body?.outputs || {};
      const ok = o.EV_OK === true || o.EV_OK === "X";
      const message = String(o.EV_MESSAGE || "");
      let ops: unknown = o.EV_OPS;
      if (typeof ops === "string") try { ops = JSON.parse(ops); } catch { /* kept as text */ }
      if (!ok) {
        await report(aid, s.n, { state: "error", error: { signature: signature(message), message } }, signal);
        return { ok: false, message };
      }
      await call(aid, "POST", "/plan/approvals", { step: s.n, what: `İşlem kaydı (${p.names?.class})` }, signal);
      const count = Array.isArray(ops) ? ops.length : 0;
      await report(aid, s.n, { state: "done", produced: { ops: Array.isArray(ops) ? ops : [] },
        checks: [{ name: "YMONX_ACTREG", ok: true, detail: `${count} işlem kayıtlı` }] }, signal);
      return { ok: true, ops: count };
    },

    /** Devral (GD-6): the class's request must have a task of the new developer before the plan writes again. Read
     * only (ADT transport check); adding the task is the developer's (SE09) — request management in Coder is parked. */
    async taskCheck(aid: string, user: string, signal: AbortSignal) {
      const p = await planOf(aid, signal);
      if (!p.needsTask) return { needed: false, ok: true };
      const cls = p.names?.class;
      if (!cls || !repo.transportInfo) throw new PlanStepError(409, { code: "names_missing" });
      const info = await repo.transportInfo(`${classUri(cls)}/source/main`, signal);
      const me = String(user || "").toUpperCase();
      const lock = info.locked;
      const ok = info.local || !lock || lock.owner.toUpperCase() === me
        || lock.tasks.some((t) => t.owner.toUpperCase() === me);
      if (ok) await call(aid, "POST", "/plan/task-ok", { request: lock?.request || "" }, signal);
      return { needed: true, ok, request: lock?.request || "", owner: lock?.owner || "", local: info.local,
        tasks: lock?.tasks || [] };
    },

    /** F4 of the approval card's Request field: the requests SAP offers for the plan's class in this package (ADT's
     *  transport check, as Eclipse asks before a save; read only). A local package needs none; a class already locked
     *  in a request must go there. */
    async requestOptions(aid: string, input: { package?: string }, signal: AbortSignal) {
      const pkg = String(input.package || "").trim().toUpperCase();
      if (!/^[A-Z0-9_$/]{1,30}$/.test(pkg)) throw new PlanStepError(400, { code: "invalid_package" });
      if (!repo.objectTransport) throw new PlanStepError(501, { code: "not_supported" });
      const p = await planOf(aid, signal);
      const cls = p.names?.class;
      if (!cls) throw new PlanStepError(409, { code: "plan_not_prepared" });
      const info = await repo.classInfo(cls, signal);
      const t = await repo.objectTransport({ type: "CLAS", name: cls, package: pkg, kind: info.exists ? "E" : "N",
        uri: classUri(cls) }, signal);
      return { class: cls, package: t.package || pkg, local: t.local, locked: t.locked || null,
        requests: t.requests || [], messages: t.messages || [] };
    },

    /** F4 of the approval card's Paket field: SAP's packages by name (SE80's package search; the user's authorizations
     *  decide what he may develop in). Nothing typed: the Z* and Y* packages. Read only. */
    async packageOptions(input: { query?: string }, signal: AbortSignal) {
      const q = String(input.query || "").replace(/\s+/g, "").toUpperCase();
      if (q && !/^[A-Z0-9_$/*]{1,30}$/.test(q)) throw new PlanStepError(400, { code: "invalid_package" });
      if (!repo.search) throw new PlanStepError(501, { code: "not_supported" });
      const asks = !q ? ["Z*", "Y*"] : [q.includes("*") ? q : `${q}*`];
      const lists = await Promise.all(asks.map((a) => repo.search!(a, "DEVC", signal).then((r) => r.objects)));
      const seen = new Set<string>();
      const packages = lists.flat()
        .filter((o) => o.name && !seen.has(o.name.toUpperCase()) && seen.add(o.name.toUpperCase()))
        .slice(0, 40)
        .map((o) => ({ name: o.name.toUpperCase(), description: o.description || "", parent: o.packageName || "" }));
      return { query: q, packages };
    },

    /** "Yeni request aç" under the F4 list: a Workbench request for this package, made in SAP (ADT, as Eclipse's "Create a
     *  new request"), only on the developer's click. SAP is asked first, so a local package or a locked class gets none;
     *  the new request goes on the plan's trace under the skeleton step. */
    async createRequest(aid: string, input: { package?: string; text?: string }, user: string, signal: AbortSignal) {
      const pkg = String(input.package || "").trim().toUpperCase();
      if (!/^[A-Z0-9_$/]{1,30}$/.test(pkg)) throw new PlanStepError(400, { code: "invalid_package" });
      const text = String(input.text || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 60) throw new PlanStepError(400, { code: "invalid_request_text" });
      if (!repo.objectTransport || !repo.newRequest) throw new PlanStepError(501, { code: "not_supported" });
      const p = await planOf(aid, signal);
      const cls = p.names?.class;
      if (!cls) throw new PlanStepError(409, { code: "plan_not_prepared" });
      const sk = stepOf(p, "skeleton");
      if (sk.state === "done") throw new PlanStepError(409, { code: "request_fixed", request: sk.produced?.request || "" });
      const info = await repo.classInfo(cls, signal);
      const uri = classUri(cls);
      const t = await repo.objectTransport({ type: "CLAS", name: cls, package: pkg, kind: info.exists ? "E" : "N", uri }, signal);
      if (t.local) throw new PlanStepError(409, { code: "local_package" });
      if (t.locked?.request) throw new PlanStepError(409, { code: "class_locked", request: t.locked.request, owner: t.locked.owner });
      const request = await repo.newRequest({ package: t.package || pkg, text, ref: uri }, signal);
      const traced = await call(aid, "POST", "/plan/approvals", { step: sk.n,
        what: `Yeni request ${request} açıldı (paket ${t.package || pkg}): ${text}` }, signal).then(() => true, () => false);
      return { request, text, owner: String(user || "").toUpperCase(), package: t.package || pkg, traced };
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
