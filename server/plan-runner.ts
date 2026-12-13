import { createPlanSteps, PlanStepError, type EngineCall, type PlanRepo } from "./plan-steps.ts";

/**
 * Geliştirici devri GD-1 §7 / GD-6: the plan's steps run on MONX Coder's server, not in the browser.
 *
 * After Başla, and after every approved SAP write, the runner goes on by itself (İ-8) until the next approval card, an
 * error, a pause or the plan's end. An approval card is a step in "waiting_approval" whose draft (the class, the
 * merged method, the test class, the registration card) is on the plan record: the chat card only shows it, and
 * Onayla sends nothing but the package and the request. So a closed browser does not stop the plan; it goes on to its
 * next card and waits there. A Coder restart leaves the step that was running "yarıda kaldı": the next run finds it
 * so and stops; Devam reconciles with SAP (read only) and goes on.
 */
const SAP_KINDS = ["skeleton", "method", "quality", "register"];
const RUNNABLE = ["running", "waiting_approval", "interrupted"];
const CODE_TEXT: Record<string, string> = {
  register_action_missing: "Bu sistemde monx-dispatch-register SAP işlemi tanımlı değil (YCL_MONX_DISPATCH / REGISTER, onaylı). "
    + "Bir kez SAP içi ajanlar panelinden kaydedin.",
  register_needs_approval: "monx-dispatch-register onay istemiyor; işlem kaydı yalnız onay kartıyla yapılır (needs_approval X).",
  plan_job_running: "Bu planın model işi zaten çalışıyor.",
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: any) => e instanceof PlanStepError
  ? CODE_TEXT[e.body?.code] || [e.body?.code || e.message, ...(e.body?.problems || e.body?.missing || [])].join(": ")
  : String(e?.message || e);

export function createPlanRunner(engine: EngineCall, repo: PlanRepo, log: (line: string) => void = console.log) {
  const steps = createPlanSteps(engine, repo);
  const active = new Map<string, Promise<void>>();     // agent id → its run in this process (one at a time)
  const again = new Set<string>();                     // kicked while running: one more pass after it
  const writing = new Set<string>();                   // an approved write in flight (its step shows "running")
  const call = async (aid: string, method: "GET" | "POST", path: string, body?: unknown) => {
    const r = await engine(method, `/v1/agents/${aid}${path}`, body, AbortSignal.timeout(180_000));
    if (r.status >= 300) throw new PlanStepError(r.status, r.body);
    return r.body;
  };
  const planOf = async (aid: string) => (await call(aid, "GET", "/plan")).plan;
  const report = (aid: string, n: number, body: Record<string, unknown>) => call(aid, "POST", `/plan/steps/${n}`, body);
  const fail = (aid: string, n: number, message: string) =>
    report(aid, n, { state: "error", error: { signature: message.slice(0, 200), message } });

  /** A method body comes from the brain's model job: wait for it (the job runs on the brain, not here). */
  async function waitJob(aid: string, n: number): Promise<string> {
    for (let i = 0; i < 150; i++) {
      const p = await planOf(aid);
      if (p.status === "paused") return "paused";
      const s = p.steps.find((x: any) => x.n === n);
      if (p.job && p.job.step === n && p.job.state === "running") { await sleep(2000); continue; }
      if (p.job && p.job.step === n && p.job.state !== "done") return p.job.state;
      if (s?.produced?.body) return "done";
      await sleep(2000);
    }
    return "timeout";
  }

  /** One step forward. False: the plan waits (a card, an error, a pause, the end) or there is nothing to do. */
  async function once(aid: string): Promise<boolean> {
    const p = await planOf(aid);
    if (!p || !RUNNABLE.includes(p.status) || p.needsTask) return false;
    const s = p.steps.find((x: any) => x.state !== "done");
    if (!s || s.kind === "finish") return false;
    if (s.state === "running") {
      if (writing.has(aid)) return false;
      if (s.kind === "method" && p.job?.step === s.n && p.job.state === "running") {
        const job = await waitJob(aid, s.n);
        if (job !== "done") return false;
        await report(aid, s.n, { state: "pending" });
        return true;
      }
      // nothing in this process runs it: Coder stopped in the middle of it (GD-6)
      await report(aid, s.n, { state: "interrupted" });
      log(`[monx] plan ${aid.slice(0, 12)} step ${s.n} yarıda kaldı`);
      return false;
    }
    // a card without its draft (a plan from before this runner): the draft is made again; nothing was written
    const redraft = s.state === "waiting_approval" && !s.produced?.draft && s.kind !== "register";
    if (s.state !== "pending" && s.state !== "recheck" && !redraft) return false;   // waiting, error, SAP'de yarım, paused
    await report(aid, s.n, { state: "running", produced: { draft: null } });
    const signal = AbortSignal.timeout(240_000);
    try {
      if (s.kind === "names" || s.kind === "contracts") {
        await call(aid, "POST", "/plan/prepare", {});            // names and contracts, no SAP write
        await steps.nameCheck(aid, signal);                       // SAP read only
      } else if (s.kind === "settings") {
        await call(aid, "POST", "/plan/settings", {});            // the drawn settings, as they are
      } else if (s.kind === "agent_py") {
        const py = await call(aid, "POST", "/plan/agent-py", {}); // agent.py and its dry check (the brain sets ✓ / ✗)
        if (py.problems?.length) return false;
      } else if (s.kind === "skeleton") {
        const d = await steps.skeletonDraft(aid, signal);
        if (d.problems?.length) { await fail(aid, s.n, `İskelet eksik: ${d.problems.join(" · ")}`); return false; }
        await report(aid, s.n, { state: "waiting_approval", produced: { draft: { title: `Sınıf iskeleti · ${d.class}`,
          source: d.source, exists: d.exists } } });
        return false;
      } else if (s.kind === "method") {
        let repair: { error: string; body: string } | undefined;
        for (let i = 0; i < 8; i++) {                             // the brain's limits stop it far earlier (GD-5)
          const now = (await planOf(aid)).steps.find((x: any) => x.n === s.n);
          if (repair || !now?.produced?.body) {
            await call(aid, "POST", `/plan/steps/${s.n}/generate`, repair ? { repair } : {});
            const job = await waitJob(aid, s.n);
            if (job === "paused") return false;
            if (job !== "done") { await fail(aid, s.n, `Model işi: ${job}`); return false; }
          }
          const d = await steps.methodDraft(aid, s.block, {}, signal);
          if (d.ok) {
            await report(aid, s.n, { state: "waiting_approval", produced: { draft: { title: s.label, source: d.source } } });
            return false;
          }
          if (d.decision && d.decision.continue === false) return false;      // stopped: its options are on the step
          repair = { error: [...(d.problems || []), ...(d.check || []).map((m: any) => m.message)].join("\n"), body: "" };
        }
        await fail(aid, s.n, "Onarım bitmedi.");
        return false;
      } else if (s.kind === "quality") {
        const tc = await call(aid, "GET", "/plan/testclass");
        await report(aid, s.n, { state: "waiting_approval", produced: { draft: { title: "Test sınıfı ve ABAP Unit",
          source: tc.source || "" } } });
        return false;
      } else if (s.kind === "register") {
        const d = await steps.registerCard(aid, signal);          // SAP prepares the card; nothing written
        const fields = (d.card?.fields || d.card?.params || []) as any[];
        await report(aid, s.n, { produced: { draft: { title: `İşlem kaydı · ${d.class} (YMONX_ACTREG)`,
          lines: [`Ajan: ${aid}`, `Sınıf: ${d.class}`, ...fields.map((f: any) => `${f.label || f.name}: ${f.value ?? ""}`)],
          proposalToken: d.proposalToken, sha256: d.sha256 } } });
        return false;
      }
      return true;
    } catch (e: any) {
      await fail(aid, s.n, messageOf(e)).catch(() => undefined);
      log(`[monx] plan ${aid.slice(0, 12)} step ${s.n}: ${messageOf(e)}`);
      return false;
    }
  }

  async function loop(aid: string) {
    let last = "";
    for (let i = 0; i < 60; i++) {
      if (!(await once(aid))) return;
      const p = await planOf(aid);
      const s = p.steps.find((x: any) => x.state !== "done");
      const at = `${s?.n}:${s?.state}`;
      if (at === last) return;                                   // no progress: never spin
      last = at;
    }
  }

  /** Runs the plan on from where it is, in the background (the caller's SAP session goes with it). */
  function kick(aid: string): boolean {
    if (active.has(aid)) { again.add(aid); return false; }
    const run = loop(aid)
      .catch((e) => log(`[monx] plan ${aid.slice(0, 12)} runner: ${messageOf(e)}`))
      .finally(() => {
        active.delete(aid);
        if (again.delete(aid)) kick(aid);
      });
    active.set(aid, run);
    return true;
  }

  return {
    kick,
    running: (aid: string) => active.has(aid) || writing.has(aid),

    /** Başla (the plan is open) or a nudge (the card opened, a step to try again): the plan goes on by itself. */
    async run(aid: string, input: { start?: boolean; again?: number }) {
      let p = await planOf(aid);
      if (input.start && p.status === "open") p = (await call(aid, "POST", "/plan/start", {})).plan || p;
      const n = Number(input.again || 0);
      const s = p.steps.find((x: any) => x.n === n);
      if (s && s.state === "error" && !(s.options || []).length) await report(aid, n, { state: "pending" });
      return { running: kick(aid) || active.has(aid) };
    },

    /** Onayla on the waiting card: the write as the step's draft says, then the plan goes on to the next card. */
    async approve(aid: string, input: { package?: string; request?: string }) {
      if (writing.has(aid)) throw new PlanStepError(409, { code: "write_in_progress" });
      const p = await planOf(aid);
      const s = p.steps.find((x: any) => x.state === "waiting_approval");
      if (!s || !SAP_KINDS.includes(s.kind)) throw new PlanStepError(409, { code: "nothing_to_approve" });
      const d = s.produced?.draft || {};
      const sk = p.steps.find((x: any) => x.kind === "skeleton");
      const request = String(input.request ?? sk?.produced?.request ?? "").toUpperCase();
      const signal = AbortSignal.timeout(240_000);
      writing.add(aid);
      try {
        await report(aid, s.n, { state: "running" });
        const out: any = s.kind === "skeleton" ? await steps.skeletonWrite(aid, { package: String(input.package || ""), request }, signal)
          : s.kind === "method" ? await steps.methodWrite(aid, s.block, { source: String(d.source || ""), request }, signal)
          : s.kind === "quality" ? await steps.quality(aid, { request }, signal)
          : await steps.registerApprove(aid, { proposalToken: d.proposalToken, sha256: d.sha256 }, signal);
        if (out.ok) await report(aid, s.n, { produced: { draft: null } });
        return out;
      } catch (e) {
        // refused before anything was written (a wrong package, request or token): the card stays
        if (e instanceof PlanStepError && e.status < 500) await report(aid, s.n, { state: "waiting_approval" }).catch(() => undefined);
        throw e;
      } finally {
        writing.delete(aid);
        kick(aid);
      }
    },

    /** Devam (GD-6), the button or "devam" in the plan's chat: SAP read only, the brain compares, then on. */
    async resume(aid: string) {
      const out = await steps.reconcile(aid, AbortSignal.timeout(120_000));
      kick(aid);
      return out;
    },
  };
}
