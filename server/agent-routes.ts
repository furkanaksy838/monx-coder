import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { parse } from "yaml";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import type { Diagnostic, Workspace } from "../src/contracts.ts";
import { agentSettings, dryCall, runAgent, samplesOf, type RunRecord } from "./agent-runner.ts";

/**
 * Code agent runs in monX Coder (Otonom ajanlar): Test (the editor's "Test et", POST /test), Başla, the run list,
 * secrets and the diff against the published version. Runs and secrets are kept per SAP user next to the
 * workspaces (server/.data/users/<user>/agent-runs, agent-secrets); a secret's value never goes back to the browser.
 */

type Engine = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, signal: AbortSignal) =>
  Promise<{ status: number; body: any }>;

/** The request (Fiori Şablonlar > Geliştiriciye gönder) a code agent was made from: monx.agent.yaml > handoff.id. */
/** Geliştirici devri GD-7: the drawn agent a code agent was made from (monx.agent.yaml handoff.fioriId); its plan's
 *  gate decides whether it may be published. */
export function flowAgentOf(ws: { files: { path: string; content: string }[] }): string {
  const yaml = ws.files.find((f) => f.path === "monx.agent.yaml")?.content || "";
  return yaml.match(/fioriId:\s*["']?(agt_[A-Za-z0-9_-]{1,60})/)?.[1] || "";
}

export function requestOf(ws: Workspace): string {
  try {
    const id = (parse(ws.files.find((f) => f.path === "monx.agent.yaml")?.content || "") || {})?.handoff?.id;
    return typeof id === "string" && /^[0-9a-f]{32}$/.test(id) ? id : "";
  } catch {
    return "";
  }
}

export const filesDigest = (ws: Workspace) =>
  createHash("sha256").update(JSON.stringify([...ws.files].sort((a, b) => a.path.localeCompare(b.path))
    .map((f) => [f.path, f.content]))).digest("hex");

/** A traceback line of agent.py as a diagnostic on its line; everything else as a message on agent.py. */
export function runDiagnostics(record: Pick<RunRecord, "status" | "error" | "cards" | "logs"> &
  { records?: unknown[]; recordsPosted?: { written?: number; error?: string } }): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (record.records?.length)
    out.push({ severity: record.recordsPosted?.error ? "warning" : "info", path: "agent.py", line: 1, source: "test",
      message: record.recordsPosted?.error ? `${record.records.length} kayıt Ajan Takip'e yazılamadı: ${record.recordsPosted.error}`
        : `${record.recordsPosted?.written ?? record.records.length} kayıt Ajan Takip'e yazıldı` });
  if (record.error) {
    // the deepest frame in the developer's files: a MonxError is raised inside the SDK (_monx/monx.py), but the
    // line to fix is the call in agent.py
    const lines = [...record.logs.join("\n").matchAll(/File "\/agent\/([^"]+)", line (\d+)/g)]
      .filter((m) => !m[1].startsWith("_monx/"));
    const last = lines[lines.length - 1];
    out.push({ severity: "error", path: last ? last[1] : "agent.py", line: last ? Number(last[2]) : 1, source: "test",
      message: record.error.split("\n").slice(-1)[0].slice(0, 500) });
  }
  for (const c of record.cards as any[])
    out.push({ severity: "info", path: "agent.py", line: 1, source: "test",
      message: `Onay bekleyen SAP içi ajan: ${c?.card?.title || c?.card?.actionId} (${c?.inbox?.approvers?.length
        ? `Onay Kutusu: ${c.inbox.approvers.join(", ")}`
        : c?.inbox?.error ? `Onay Kutusu'na gitmedi: ${c.inbox.error}; Koşular'dan onaylanır` : "Koşular'dan onaylanır"})` });
  return out;
}

/** A test's İnsan onayı card is checked this often, for at most this long. */
const WATCH_EVERY_MS = 10_000;
const WATCH_MS = 24 * 3600_000;

export function createAgentRoutes(opts: { home: (user: string) => string; engine: Engine }) {
  const runsDir = (user: string, id: string) => resolve(opts.home(user), "agent-runs", id);
  const secretsFile = (user: string, id: string) => resolve(opts.home(user), "agent-secrets", `${id}.json`);

  async function secrets(user: string, id: string): Promise<Record<string, string>> {
    try {
      return JSON.parse(await readFile(secretsFile(user, id), "utf8"));
    } catch (e: any) {
      if (e.code === "ENOENT") return {};
      throw e;
    }
  }
  async function runs(user: string, id: string): Promise<RunRecord[]> {
    let names: string[] = [];
    try {
      names = await readdir(runsDir(user, id));
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
    const out = await Promise.all(names.filter((n) => /^\d+\.json$/.test(n))
      .map(async (n) => JSON.parse(await readFile(resolve(runsDir(user, id), n), "utf8")) as RunRecord));
    return out.sort((a, b) => b.n - a.n);
  }

  /** Runs a workspace once: every SDK request goes to the brain through SAP in this user's session. */
  async function execute(user: string, ws: Workspace, mode: "test" | "run", resume?: Record<string, unknown>) {
    const settings = agentSettings(ws);
    const all = await secrets(user, ws.id);
    const given = Object.fromEntries(settings.secrets.filter((s) => s in all).map((s) => [s, all[s]]));
    const previous = await runs(user, ws.id);
    const n = (previous[0]?.n || 0) + 1;
    const signal = () => AbortSignal.timeout(240000);
    let waiting: { ref: string; node: string; approvers: string[] } | undefined;
    const call = async (op: string, args: any) => {
      if (op === "trigger") {
        // İnsan onayından sonra: the decision and the state the run kept (monx.approve)
        if (resume) return resume;
        // Test: a mail-triggered agent gets the newest mail to its address; otherwise how it was started
        if (settings.trigger?.type !== "mail") return { type: "manual" };
        const out = await opts.engine("POST", "/v1/code-agent/trigger", { trigger: settings.trigger }, signal());
        if (out.status === 404) throw new Error(`${settings.trigger.address || "Tetikleyici"} adresine henüz mail gelmedi; bir deneme maili gönderin.`);
        if (out.status >= 300) throw new Error(out.body?.message || out.body?.code || `HTTP ${out.status}`);
        return out.body;
      }
      if (op === "approval") {
        // İnsan onayı (monx.approve): the card goes to the Onay Kutusu; a test goes on when it is decided (watch)
        const out = await opts.engine("POST", "/v1/code-agent/approval-wait", {
          ...args, agentId: ws.id, agentName: ws.name, runRef: `${ws.id}:${n}`, test: mode === "test",
          approvers: args?.approvers?.length ? args.approvers : args?.role ? [] : settings.approvers,
        }, signal());
        if (out.status >= 300) throw new Error(out.body?.message || out.body?.error || out.body?.code || `HTTP ${out.status}`);
        waiting = { ref: String(out.body?.ref || ""), node: String(args?.node || ""), approvers: out.body?.approvers || [] };
        return out.body;
      }
      const path = op === "sap.read" ? "/v1/code-agent/sap-read" : op === "ai.ask" ? "/v1/code-agent/ai"
        : op === "notify" ? "/v1/code-agent/notify" : op === "report" ? "/v1/code-agent/report"
        : `/v1/sap-actions/${encodeURIComponent(String(args?.id || ""))}/prepare`;
      // monx.notify: the brain puts it in the Fiori bell (and Teams); a test run goes to the developer only
      const body = op === "agent.call" ? { params: args?.params || {} }
        : op === "notify" || op === "report"
          ? { ...args, agentId: ws.id, agentName: ws.name, runRef: `${ws.id}:${n}`, test: mode === "test",
              ...(op === "notify" ? { approvers: settings.approvers } : {}) }
        : args;
      const out = await opts.engine("POST", path, body, signal());
      if (out.status >= 300) throw new Error(out.body?.message || out.body?.error || out.body?.code || `HTTP ${out.status}`);
      return out.body;
    };
    const startedAt = new Date().toISOString();
    const done = await runAgent(ws, { settings, secrets: given, call, run: { n, mode, user, startedAt } });
    // every card also goes to the approvers' Onay Kutusu (Fiori > Ajan takibi), where they approve it in SAP
    for (const [i, c] of (done.cards as any[]).entries()) {
      if (c?.status !== "approval" || !c.proposalToken) continue;
      try {
        const out = await opts.engine("POST", "/v1/code-agent/approvals", {
          ref: `${ws.id}:${n}:${i}`, agentId: ws.id, agentName: ws.name, card: c.card,
          proposalToken: c.proposalToken, approvers: settings.approvers, test: mode === "test",
        }, signal());
        c.inbox = out.status < 300 ? { runId: out.body?.runId, approvers: out.body?.approvers || [] }
          : { error: out.body?.message || out.body?.code || `HTTP ${out.status}` };
      } catch (e: any) {
        c.inbox = { error: e?.message || String(e) };
      }
    }
    const t = settings.trigger;
    const trigger = t.type === "schedule" || t.schedule ? `Zamanlanmış ${t.schedule || ""}`.trim()
      : t.type === "mail" ? `E-posta ${t.address || ""}`.trim()
      : t.type === "event" ? `Olay ${t.event || ""}`.trim() : "Elle";
    // the agent's definition (monx.agent.yaml) for Ajan Takip > Tanım ve onay kuralları; a failure never fails the run
    // handoffId (26 Nov 2026): one request = one agent; the request shows this code agent as where it runs
    const handoffId = requestOf(ws);
    await opts.engine("POST", "/v1/code-agent/definition", {
      agentId: ws.id, agentName: ws.name, runRef: `${ws.id}:${n}`, ...(handoffId ? { handoffId } : {}),
      definition: { description: settings.description, trigger, approvers: settings.approvers,
        sapActions: settings.sapActions, sapRead: settings.sapRead },
    }, signal()).catch(() => undefined);
    // monx.record(...) of the run goes to the brain: Fiori > Ajan Takip > Kayıtlar
    let recordsPosted: { written?: number; error?: string } | undefined;
    if (done.records.length) {
      try {
        const out = await opts.engine("POST", "/v1/code-agent/records", {
          agentId: ws.id, agentName: ws.name, runRef: `${ws.id}:${n}`, test: mode === "test", trigger,
          records: done.records,
        }, signal());
        recordsPosted = out.status < 300 ? { written: Number(out.body?.written) || 0 }
          : { error: out.body?.message || out.body?.code || `HTTP ${out.status}` };
      } catch (e: any) {
        recordsPosted = { error: e?.message || String(e) };
      }
    }
    const record: RunRecord & { digest: string; recordsPosted?: typeof recordsPosted; waiting?: typeof waiting;
      resumedFrom?: unknown } = { n, mode, revision: ws.serverRevision || "", startedAt, startedBy: user, ...done,
      recordsPosted, digest: filesDigest(ws), ...(waiting ? { waiting } : {}),
      ...(resume ? { resumedFrom: { node: resume.node, decision: resume.decision, by: resume.by } } : {}) };
    await mkdir(runsDir(user, ws.id), { recursive: true });
    await writeFile(resolve(runsDir(user, ws.id), `${n}.json`), JSON.stringify(record));
    if (waiting?.ref && mode === "test" && record.status === "passed") watch(user, ws, waiting);
    return record;
  }

  /** A test that opened an İnsan onayı card: when it is decided (Onay Kutusu), the test goes on from that block with
   * the state it kept, as a new test run. Kept in memory: a restart of Coder ends the watch (Test again). */
  const watching = new Map<string, ReturnType<typeof setInterval>>();
  const testing = new Set<string>();
  function watch(user: string, ws: Workspace, w: { ref: string; node: string }) {
    const key = `${user}:${w.ref}`;
    if (watching.has(key)) return;
    const until = Date.now() + WATCH_MS;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if (Date.now() > until) return stop();
        const out = await opts.engine("GET", `/v1/code-agent/approvals/${encodeURIComponent(w.ref)}`, undefined,
          AbortSignal.timeout(30000));
        const st = out.body?.status;
        if (out.status === 404) return stop();
        if (out.status >= 300 || !["approved", "rejected", "expired", "failed"].includes(st)) return;
        // an SAP card: wait until SAP answered, then go on with its outputs (done) or its error (failed)
        if (out.body?.sap && st === "approved" && !out.body?.done) return;
        stop();
        const decision = out.body?.sap ? (st === "approved" ? "done" : st) : st;
        await execute(user, ws, "test", { type: "approval", node: out.body?.resume?.node || w.node, decision,
          by: out.body?.decidedBy || "", comment: out.body?.comment || out.body?.error?.message || null,
          state: out.body?.resume?.state || {}, outputs: out.body?.outputs || {} });
      } catch {
        // the SAP session may have ended or the brain restarted: try again on the next tick
      } finally {
        busy = false;
      }
    }, WATCH_EVERY_MS);
    const stop = () => { clearInterval(timer); watching.delete(key); };
    watching.set(key, timer);
  }

  /** Kod ajanını sil: off the brain first (Ajan Takip and its request; only the owner may), then its runs and secrets
   * here. The caller deletes the workspace itself. */
  async function remove(user: string, id: string) {
    const out = await opts.engine("DELETE", `/v1/code-agent/${encodeURIComponent(id)}`, undefined,
      AbortSignal.timeout(30000));
    if (out.status >= 300)
      throw new Error(out.body?.code === "not_owner" ? `Bu ajan ${out.body?.owner} kullanıcısına ait; yalnız o silebilir.`
        : out.body?.message || out.body?.error || out.body?.code || `HTTP ${out.status}`);
    await rm(runsDir(user, id), { recursive: true, force: true });
    await rm(secretsFile(user, id), { force: true });
  }

  /** A published version to the brain (30 Nov 2026): it then runs by itself on its trigger (schedule, mail). */
  async function publishLive(ws: Workspace, releaseNote: string) {
    const settings = agentSettings(ws);
    const out = await opts.engine("POST", "/v1/code-agent/publish", {
      agentId: ws.id, agentName: ws.name, releaseNote, flowAgentId: flowAgentOf(ws) || undefined,
      files: Object.fromEntries(ws.files.map((f) => [f.path, f.content])),
      settings: { trigger: settings.trigger, sapRead: settings.sapRead, sapActions: settings.sapActions,
        approvers: settings.approvers, description: settings.description },
    }, AbortSignal.timeout(30000));
    if (out.status >= 300) throw new Error(out.body?.message || out.body?.code || `HTTP ${out.status}`);
    return out.body;
  }

  return {
    execute,
    runs,
    remove,
    /** The editor's Test et: the workspace as it is in the editor. */
    async test(user: string, ws: Workspace) {
      // one test of an agent at a time (2 Dec 2026: a double Test et made two runs, two cards, two sales orders)
      const key = `${user}:${ws.id}`;
      if (testing.has(key)) throw new Error("Bu ajanın bir testi zaten çalışıyor; bitmesini bekleyin.");
      testing.add(key);
      let r: Awaited<ReturnType<typeof execute>>;
      try {
        // a new test ends the earlier ones: their open cards close and their watches stop, so an old card can no
        // longer carry an old test on (and open an SAP document)
        for (const [k, timer] of watching)
          if (k.startsWith(`${key}:`)) { clearInterval(timer); watching.delete(k); }
        await opts.engine("POST", "/v1/code-agent/approvals/close-tests", { agentId: ws.id },
          AbortSignal.timeout(20000)).catch(() => undefined);
        r = await execute(user, ws, "test");
      } finally {
        testing.delete(key);
      }
      const wait = (r as any).waiting;
      return { record: r, result: {
        runId: String(r.n), passed: r.status === "passed" ? 1 : 0, failed: r.status === "passed" ? 0 : 1,
        skipped: 0, diagnostics: runDiagnostics(r),
        summary: r.status === "passed"
          ? `Test #${r.n} geçti (${(r.durationMs / 1000).toFixed(1)} sn)${r.cards.length ? ` · ${r.cards.length} onay bekleyen SAP içi ajan` : ""}`
            + (wait ? ` · İnsan onayı bekliyor (Onay Kutusu: ${(wait.approvers || []).join(", ")}); kararınızdan sonra test o bloktan sürer` : "")
          : r.status === "timeout" ? `Test #${r.n}: süre doldu` : `Test #${r.n} başarısız: ${(r.error || "").split("\n").slice(-1)[0]}`,
      } };
    },
    /** Kuru çalıştır: agent.py on the workspace's sample data (monx.samples.json); nothing reaches the brain or SAP.
     * Kept as a run of its own (mode "dry"): it never counts as the passed test that Yayımla needs. */
    async dry(user: string, ws: Workspace) {
      const key = `${user}:${ws.id}`;
      if (testing.has(key)) throw new Error("Bu ajanın bir testi zaten çalışıyor; bitmesini bekleyin.");
      testing.add(key);
      try {
        const settings = agentSettings(ws);
        const samples = samplesOf(ws);
        const n = ((await runs(user, ws.id))[0]?.n || 0) + 1;
        const startedAt = new Date().toISOString();
        const done = await runAgent(ws, { settings, secrets: {}, call: dryCall(samples),
          run: { n, mode: "dry", user, startedAt } });
        const record: RunRecord & { digest: string } = { n, mode: "dry", revision: ws.serverRevision || "", startedAt,
          startedBy: user, ...done, digest: filesDigest(ws) };
        await mkdir(runsDir(user, ws.id), { recursive: true });
        await writeFile(resolve(runsDir(user, ws.id), `${n}.json`), JSON.stringify(record));
        const empty = Object.keys(samples).length ? "" : " · örnek veri yok (monx.samples.json)";
        return { record, result: {
          runId: String(n), passed: record.status === "passed" ? 1 : 0, failed: record.status === "passed" ? 0 : 1,
          skipped: 0, diagnostics: runDiagnostics(record),
          summary: record.status === "passed"
            ? `Kuru çalıştırma #${n} geçti (${(record.durationMs / 1000).toFixed(1)} sn)${empty}`
            : record.status === "timeout" ? `Kuru çalıştırma #${n}: süre doldu`
            : `Kuru çalıştırma #${n} başarısız: ${(record.error || "").split("\n").slice(-1)[0]}`,
        } };
      } finally {
        testing.delete(key);
      }
    },
    publishLive,
    /** Publishing needs a passed test of exactly these files (instead of a written waiver). */
    async passedTest(user: string, ws: Workspace, runId: string) {
      const r = (await runs(user, ws.id)).find((x) => String(x.n) === String(runId)) as (RunRecord & { digest?: string }) | undefined;
      return !!r && r.mode === "test" && r.status === "passed" && r.digest === filesDigest(ws);
    },
    async secretNames(user: string, ws: Workspace) {
      const all = await secrets(user, ws.id);
      return agentSettings(ws).secrets.map((name) => ({ name, set: name in all }));
    },
    async setSecret(user: string, id: string, name: string, value: string) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) throw new Error("Geçersiz secret adı.");
      if (value.length > 4000) throw new Error("Secret en fazla 4000 karakter olabilir.");
      const all = await secrets(user, id);
      if (value) all[name] = value;
      else delete all[name];
      await mkdir(resolve(opts.home(user), "agent-secrets"), { recursive: true });
      await writeFile(secretsFile(user, id), JSON.stringify(all), { mode: 0o600 });
      return { name, set: !!value };
    },
  };
}
