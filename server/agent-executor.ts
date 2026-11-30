import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Workspace } from "../src/contracts.ts";
import { agentSettings, runAgent } from "./agent-runner.ts";

/**
 * Published code agents run by themselves (30 Nov 2026: one kind of agent). The brain decides when a published
 * agent runs (its schedule, a mail to its address) and queues the run; this loop leases the runs on the brain's
 * executor port (VPS-internal, MONX_EXECUTOR_URL + MONX_EXECUTOR_TOKEN) and runs them in the same throw-away
 * container as a Test (no network, read-only). Every SDK call goes to the executor port, where the brain checks it
 * against the published settings and makes it as the agent's owner; SAP reads go through the runner job there.
 * Cards and records go with the finish call; the brain puts them in the Onay Kutusu and Ajan Takip.
 */

export interface ExecutorOptions {
  url: string;
  token: string;
  /** a user's data folder (server/.data/users/<user>): the owner's secrets of the agent */
  home: (user: string) => string;
  everyMs?: number;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export function workspaceOf(run: any): Workspace {
  return {
    id: String(run.agentId), name: String(run.agentName || run.agentId), mode: "agent",
    files: Object.entries(run.files || {}).map(([path, content]) => ({ path, content: String(content) })),
  } as unknown as Workspace;
}

async function ownerSecrets(home: string, agentId: string): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(resolve(home, "agent-secrets", `${agentId}.json`), "utf8"));
  } catch {
    return {};
  }
}

/** Leases one run and runs it; returns false when the queue was empty. */
export async function runOnce(opts: ExecutorOptions): Promise<boolean> {
  const f = opts.fetchImpl || fetch;
  const headers = { "Content-Type": "application/json", "X-Monx-Executor-Token": opts.token, "X-Monx-Executor": "coder" };
  const post = async (path: string, body: unknown) => {
    const r = await f(`${opts.url}${path}`, { method: "POST", headers, body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(240000) });
    const text = await r.text();
    const data = text ? JSON.parse(text) : {};
    if (r.status >= 300) throw new Error(data?.message || data?.code || `HTTP ${r.status}`);
    return data;
  };
  const run = (await post("/executor/lease", {}))?.run;
  if (!run) return false;
  const ws = workspaceOf(run);
  const log = opts.log || ((line: string) => console.log(line));
  log(`[monx] executor run ${run.runId} ${run.agentId} v${run.version} (${run.trigger})`);
  try {
    const settings = agentSettings(ws);
    const all = await ownerSecrets(opts.home(String(run.owner)), ws.id);
    const secrets = Object.fromEntries(settings.secrets.filter((s) => s in all).map((s) => [s, all[s]]));
    const done = await runAgent(ws, {
      settings, secrets,
      call: (op, args) => post(`/executor/runs/${run.runId}/call`, { op, args }),
      run: { n: run.n, mode: "run", user: run.owner, startedAt: new Date().toISOString(), trigger: run.trigger },
    });
    await post(`/executor/runs/${run.runId}/finish`, { status: done.status, logs: done.logs, result: done.result,
      error: done.error, cards: done.cards, records: done.records });
    log(`[monx] executor run ${run.runId} ${done.status}`);
  } catch (e: any) {
    // a run that could not even start (bad yaml, docker down) is finished as failed, never left running
    await post(`/executor/runs/${run.runId}/finish`, { status: "failed", error: String(e?.message || e).slice(0, 2000),
      logs: [], cards: [], records: [] }).catch(() => undefined);
    log(`[monx] executor run ${run.runId} failed: ${e?.message || e}`);
  }
  return true;
}

let started = false;

/** The loop: one run at a time; an empty queue is asked again after everyMs (default 5 s). */
export function startExecutor(opts: ExecutorOptions): boolean {
  if (started || !opts.url || (opts.token || "").length < 24) return false;
  started = true;
  const every = opts.everyMs ?? 5000;
  const tick = async () => {
    let busy = true;
    try {
      while (busy) busy = await runOnce(opts);
    } catch (e: any) {
      (opts.log || console.error)(`[monx] executor: ${e?.message || e}`);
    } finally {
      setTimeout(tick, every);
    }
  };
  setTimeout(tick, every);
  return true;
}
