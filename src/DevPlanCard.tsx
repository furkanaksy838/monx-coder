import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import type { DeveloperServices } from "./contracts";

/**
 * Geliştirici devri GD-4 / U-1 (13 Dec 2026): the one plan card of "Ajanı uygula", in its own chat in MONX Coder.
 *
 * As ref/16 §10.3: on top the plan, written from the business user's drawing (what the agent does, block by block);
 * under it the steps in their groups (Hazırlık, SAP, Bitiş); Başla and Geri gönder at the bottom. After Başla the
 * steps run on Coder's server (GD-1 §7, server/plan-runner.ts), not here: the card shows the plan record and polls it.
 * The plan stops only at an approval card (every SAP write, under its own step), an error, a pause or its end. A closed
 * browser does not stop it; a new chat or Duraklat pauses it; Devam (or "devam" in this chat) reads SAP, then goes on.
 */
type Engine = NonNullable<DeveloperServices["engine"]>;
type PlanStep = NonNullable<DeveloperServices["planStep"]>;
type Step = { n: number; kind: string; label: string; state: string; symbol: string; block?: string;
  produced: Record<string, any>; checks?: { name: string; ok: boolean; detail?: string }[];
  errors: { message: string; signature: string }[]; attempts: { before: number; after: number };
  stopped?: string | null; options?: string[] };
type Plan = { planId: string; status: string; steps: Step[]; names: { class?: string; methods?: Record<string, string> };
  owner?: string | null; needsTask?: boolean; approvals: { step: number; by: string; at: string; what: string }[];
  job: { state: string; step: number } | null; rev: number };
type Decisions = { required: { key: string; question: string; met: boolean }[]; missing: string[] };

const STOP_TEXT: Record<string, string> = {
  limit: "onarım sınırı doldu", same_error: "aynı hata iki kez geldi", more_errors: "hata sayısı arttı",
  same_prohibition: "aynı yasak ikinci kez denendi", step_tokens: "adımın model bütçesi doldu", rollback_limit: "geri dönüş sınırı doldu",
};
const STATE_TEXT: Record<string, string> = {
  pending: "bekliyor", running: "çalışıyor", waiting_approval: "onay bekliyor", paused: "duraklatıldı", recheck: "yeniden kontrol",
  done: "bitti", error: "hata", interrupted: "yarıda kaldı", sap_half: "SAP'de yarım",
};
const DOT: Record<string, string> = { pending: "", running: "", waiting_approval: "⏸", paused: "⏸", interrupted: "⏸",
  recheck: "↺", done: "✓", error: "✗", sap_half: "✗" };
const PREP = ["names", "contracts", "settings", "agent_py"];
const SAP = ["skeleton", "method", "quality", "register"];
const ERRORS: Record<string, string> = {
  nothing_to_approve: "Onay bekleyen adım yok; kart yenilendi.", write_in_progress: "Bir SAP yazması sürüyor.",
  invalid_package: "Paket adı geçersiz.", invalid_request: "Request numarası geçersiz (ör. MBPK900123).",
  plan_owned_by_other: "Bu plan başka bir geliştiricide.", plan_not_open: "Plan zaten başlamış.",
};

// "Son 24 saat…" → "son 24 saat…", but an acronym stays as it is ("ABAP", "SAP")
const lowerFirst = (t: string) => !t || /^[A-ZÇĞİÖŞÜ]{2}/.test(t) ? t : t.charAt(0).toLocaleLowerCase("tr-TR") + t.slice(1);
const sentence = (t: string) => { const x = t.trim(); return !x ? "" : /[.!?…]$/.test(x) ? x : `${x}.`; };

/** The plan in words, from the drawing: the blocks in the order the flow runs them (start → … → end). */
function writtenPlan(business: { blocks?: any[]; edges?: any[] } | undefined) {
  const blocks = business?.blocks || [];
  const edges = business?.edges || [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const order: any[] = [];
  const seen = new Set<string>();
  const queue = blocks.filter((b) => b.type === "start").map((b) => b.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    order.push(byId.get(id));
    for (const e of edges.filter((x) => x.from === id)) queue.push(e.to);
  }
  for (const b of blocks) if (!seen.has(b.id)) order.push(b);        // a block off the flow still shows
  const lines: { type: string; text: string }[] = [];
  for (const b of order) {
    if (b.type === "end" || b.type === "note") continue;
    const rows = String(b.text || "").split("\n").map((r) => r.trim()).filter(Boolean);
    const kv: Record<string, string> = {};
    const prose: string[] = [];
    for (const r of rows) {
      const m = /^([A-ZÇĞİÖŞÜa-zçğıöşü ]{2,24}):\s*(.+)$/.exec(r);
      if (m) kv[m[1].trim().toLocaleLowerCase("tr-TR")] = m[2].trim(); else prose.push(r);
    }
    const name = String(b.name || b.id);
    let text = "";
    if (b.type === "start") text = sentence(prose[0] || name);
    else if (b.type === "sap_read") {
      text = `SAP'den okur: ${lowerFirst(kv["ne"] || name)}${kv["şart"] ? ` (${kv["şart"].split(";")[0].trim()})` : ""}.`;
      if (kv["kayıt yoksa"]) text += ` Kayıt yoksa ${lowerFirst(sentence(kv["kayıt yoksa"]))}`;
    } else if (b.type === "sap_action") text = `SAP'de yapar: ${lowerFirst(sentence(kv["ne"] || prose[0] || name))} Her yazma onayla.`;
    else if (b.type === "ai") text = `Yapay zekâ ${lowerFirst(sentence(prose[0] || name))}`;
    else if (b.type === "notify") text = `${sentence(prose[0] || name)}${kv["kime"] ? ` Alıcı: ${kv["kime"]}.` : ""}`;
    else if (b.type === "approval") text = `Onay ister: ${lowerFirst(sentence(prose[0] || name))}`;
    else if (b.type === "decision") text = `Karar verir: ${lowerFirst(sentence(prose[0] || name))}`;
    else text = sentence(prose[0] || name);
    if (prose.length > 1 && b.type !== "start") text += ` ${prose.slice(1).map(sentence).join(" ")}`;
    lines.push({ type: b.type, text });
  }
  return lines;
}
const TYPE_MARK: Record<string, string> = { start: "▶", sap_read: "SAP", sap_action: "SAP", ai: "YZ", notify: "✉", approval: "✓",
  decision: "◇", wait: "◷", request: "?" };

type ReqInfo = { class: string; package: string; local: boolean; locked: { request: string; text: string; owner: string } | null;
  requests: { request: string; text: string; owner: string }[]; messages: string[] };
const PKG_OK = /^[A-Z0-9_$/]{1,30}$/;

/**
 * The Request field of the first approval card, with a value help like SAP's F4 (13 Dec 2026): the requests SAP offers
 * for this class in this package (ADT transport check, read only, as Eclipse asks before a save). F4, the search button
 * or typing opens it; arrows and Enter choose; Esc closes. A local package needs no request; a class already locked in
 * a request can only go there, so that one is filled in.
 */
function RequestPicker(props: { agentId: string; planStep: PlanStep; pkg: string; value: string; onChange: (v: string) => void;
  disabled?: boolean }) {
  const { agentId, planStep, pkg, value, onChange } = props;
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<ReqInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const cache = useRef(new Map<string, ReqInfo>());
  const inflight = useRef(new Map<string, Promise<ReqInfo | null>>());
  const box = useRef<HTMLDivElement>(null);
  const asked = useRef("");
  const valid = PKG_OK.test(pkg);

  const fetchFor = useCallback((p: string): Promise<ReqInfo | null> => {
    const hit = cache.current.get(p);
    if (hit) { setInfo(hit); setError(""); return Promise.resolve(hit); }
    asked.current = p;
    const running = inflight.current.get(p);
    setLoading(true);
    if (running) return running;                                   // typing does not ask SAP again
    setError("");
    const job = (async () => {
      try {
        const r = await planStep(agentId, "requests", { package: p });
        if (r.status >= 300) throw new Error(r.body?.code === "invalid_package" ? "Paket adı geçersiz."
          : r.body?.error || r.body?.code || `HTTP ${r.status}`);
        cache.current.set(p, r.body);                              // only an answer is kept: an error is asked again
        if (asked.current === p) setInfo(r.body);                  // else the package changed meanwhile
        return r.body as ReqInfo;
      } catch (e: any) {
        if (asked.current === p) { setInfo(null); setError(String(e?.message || e)); }
        return null;
      } finally {
        inflight.current.delete(p);
        if (asked.current === p) setLoading(false);
      }
    })();
    inflight.current.set(p, job);
    return job;
  }, [agentId, planStep]);

  // the package is known: ask SAP once (debounced), so a local package or a locked class shows before F4
  useEffect(() => {
    setInfo(null);
    setError("");
    setLoading(false);
    asked.current = pkg;                                           // an answer for the old package is dropped
    if (!valid) return;
    const t = setTimeout(() => { fetchFor(pkg).catch(() => undefined); }, cache.current.has(pkg) ? 0 : 600);
    return () => clearTimeout(t);
  }, [pkg, valid, fetchFor]);
  useEffect(() => {
    if (!info) return;
    if (info.local && value) onChange("");
    else if (info.locked?.request && value !== info.locked.request) onChange(info.locked.request);
  }, [info]);                                                      // eslint-disable-line react-hooks/exhaustive-deps
  // a click outside closes the list
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);

  const q = value.trim().toUpperCase();
  const all = info?.locked ? [info.locked] : info?.requests || [];
  const exact = all.some((r) => r.request === q);
  const list = !q || exact ? all : all.filter((r) => `${r.request} ${r.text} ${r.owner}`.toUpperCase().includes(q));
  const fixed = !!info?.local || !!info?.locked;

  const show = () => {
    if (props.disabled || fixed) return;
    setOpen(true);
    setActive(0);
    if (valid) fetchFor(pkg).catch(() => undefined);
  };
  const choose = (r: string) => { onChange(r); setOpen(false); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "F4" || (e.key === "ArrowDown" && !open)) { e.preventDefault(); show(); return; }
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" && list[active]) { e.preventDefault(); choose(list[active].request); }
  };

  const hint = !valid ? "Önce paketi girin; request listesi pakete göre gelir."
    : loading && !info ? "SAP'den request'ler okunuyor…"
    : error ? `Request listesi okunamadı: ${error}. Numarayı elle yazabilirsiniz.`
    : info?.local ? `${info.package || pkg} yerel paket: request gerekmez.`
    : info?.locked ? `${info.class} sınıfı ${info.locked.request} request'inde kilitli (${info.locked.owner}); o request kullanılır.`
    : info ? (info.requests.length ? "F4 ya da 🔍 ile SAP'deki request'lerinizden seçin." : "Bu paket için açık request'iniz yok; SE09'da açıp numarasını yazın.")
    : "";

  return (
    <div className="pc-req" ref={box}>
      <div className="pc-req-field">
        <input value={info?.local ? "" : value} disabled={props.disabled || fixed} placeholder={info?.local ? "yerel, gerekmez" : "MBPK900123"}
          role="combobox" aria-expanded={open} aria-autocomplete="list" title="F4: request listesi"
          onChange={(e) => { onChange(e.target.value.toUpperCase()); if (!open && !fixed) show(); setActive(0); }}
          onKeyDown={onKey} />
        <button type="button" className="pc-req-help" disabled={props.disabled || fixed || !valid}
          title="Request ara (F4)" aria-label="Request ara (F4)" onClick={() => (open ? setOpen(false) : show())}>
          {loading ? <span className="plan-spinner" /> : "🔍"}</button>
      </div>
      {open && (
        <div className="pc-req-list" role="listbox">
          {!valid ? <div className="pc-req-empty">Önce paketi girin.</div>
            : loading && !info ? <div className="pc-req-empty">SAP'den okunuyor…</div>
            : error ? <div className="pc-req-empty">{error}</div>
            : !list.length ? <div className="pc-req-empty">{all.length ? "Eşleşen request yok." : "Bu paket için açık request'iniz yok."}</div>
            : list.map((r, i) => (
              <button type="button" key={r.request} role="option" aria-selected={r.request === q}
                className={`pc-req-item${i === active ? " active" : ""}${r.request === q ? " chosen" : ""}`}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(r.request)}>
                <span className="pc-req-no">{r.request}</span>
                <span className="pc-req-text">{r.text || "—"}</span>
                <span className="pc-req-owner">{r.owner}</span>
              </button>
            ))}
          {!!info?.messages?.length && <div className="pc-req-msg">{info.messages.join(" · ")}</div>}
        </div>
      )}
      {hint && <div className="pc-hint">{hint}</div>}
    </div>
  );
}

export function DevPlanCard(props: {
  agentId: string; engine: Engine; planStep: PlanStep; onClose?: () => void;
  /** U-1: in the chat stream (Ajanı uygula's chat). */
  inline?: boolean;
  returnHandoff?: (id: string, note: string) => Promise<unknown>;
  /** The plan is done: its agent.py opens as the code agent (Test et, then Yayımla). */
  onCode?: (gen: any) => void;
}) {
  const { agentId, engine, planStep } = props;
  const [plan, setPlan] = useState<Plan | null>(null);
  const [decisions, setDecisions] = useState<Decisions | null>(null);
  const [task, setTask] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pkg, setPkg] = useState("");
  const [request, setRequest] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [prepOpen, setPrepOpen] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [taskInfo, setTaskInfo] = useState<{ request: string; owner: string } | null>(null);
  const alive = useRef(true);
  const nudged = useRef(false);

  const load = useCallback(async () => {
    const r = await engine("GET", `/agents/${agentId}/plan`);
    if (r.status >= 300) throw new Error(r.body?.code || r.body?.error || `HTTP ${r.status}`);
    let p = r.body.plan;
    if (!p) {
      const o = await engine("POST", `/agents/${agentId}/plan`, {});
      if (o.status >= 300) throw new Error(o.body?.code || `HTTP ${o.status}`);
      p = o.body.plan;
    }
    if (!alive.current) return;
    setPlan(p);
    if (p.status === "open") {
      const d = await engine("GET", `/agents/${agentId}/plan/decisions`);
      if (d.status < 300 && alive.current) setDecisions(d.body);
    }
    const sk = p.steps.find((s: Step) => s.kind === "skeleton");
    if (sk?.produced?.package) setPkg(sk.produced.package);
    if (sk?.produced?.request) setRequest(sk.produced.request);
  }, [agentId, engine]);

  useEffect(() => {
    alive.current = true;
    load().catch((e) => setError(String(e?.message || e)));
    engine("GET", `/agents/${agentId}/handoff`).then((r) => r.status < 300 && alive.current && setTask(r.body)).catch(() => undefined);
    return () => { alive.current = false; };
  }, [agentId, engine, load]);

  // The steps run on the server: the card follows the plan record (quick while a step works, slow while it waits)
  const working = plan?.steps.some((s) => s.state === "running") || plan?.job?.state === "running";
  useEffect(() => {
    if (!plan || ["open", "published", "returned", "cancelled"].includes(plan.status)) return;
    const t = setTimeout(() => load().catch(() => undefined), working ? 2000 : 6000);
    return () => clearTimeout(t);
  }, [plan, working, load]);
  // Opened again (a new tab, after a Coder restart): the server picks the plan up where it is
  useEffect(() => {
    if (!plan || nudged.current || !["running", "waiting_approval"].includes(plan.status)) return;
    nudged.current = true;
    planStep(agentId, "run", {}).then(() => load()).catch(() => undefined);
  }, [plan, agentId, planStep, load]);

  const must = async (r: Promise<{ status: number; body: any }>) => {
    const out = await r;
    if (out.status >= 300) throw new Error(ERRORS[out.body?.code] || (out.body?.code ? `${out.body.code}${out.body.missing ? ": "
      + out.body.missing.join(", ") : ""}` : out.body?.error || `HTTP ${out.status}`));
    return out.body;
  };
  async function act(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(String(e?.message || e));
      await load().catch(() => undefined);
    } finally {
      setBusy("");
    }
  }

  if (!plan) {
    return <div className="monx-plan-card inline pc">{error ? <MessageStrip design="Negative">{error}</MessageStrip> : <BusyIndicator active />}</div>;
  }

  const h = task?.handoff || {};
  const business = h.business || task?.document?.business;
  const lines = writtenPlan(business);
  const reads = (task?.reads || h.reads || []) as any[];
  const blocks = (business?.blocks || []) as any[];
  const started = plan.status !== "open";
  const missing = decisions?.missing || [];
  const steps = plan.steps;
  const total = steps.length;
  const doneCount = steps.filter((s) => s.state === "done").length;
  const current = steps.find((s) => s.state !== "done");
  const waiting = steps.find((s) => s.state === "waiting_approval" && s.produced?.draft);
  const prep = steps.filter((s) => PREP.includes(s.kind));
  const prepDone = prep.length > 0 && prep.every((s) => s.state === "done");
  const skel = steps.find((s) => s.kind === "skeleton");
  const usedPkg = skel?.produced?.package || "";
  const usedReq = skel?.produced?.request || "";
  const cls = plan.names?.class || "";
  // the server is on it: its step runs, or it is the next one of a running plan (no card, no error before it)
  const busyStep = (s: Step) => s.state === "running" || (plan.status === "running" && current?.n === s.n
    && ["pending", "recheck"].includes(s.state) && s.kind !== "finish");

  /** What a step will do (before) or did (after), in a short line (ref/16 §10.3, the column on the right). */
  const detail = (s: Step): string => {
    const o = s.produced || {};
    if (s.kind === "names") return cls ? [cls, ...Object.values(plan.names?.methods || {}).map((m) => String(m).toUpperCase())].join(" · ")
      : "sınıf ve metot adları, SAP'de çakışma kontrolü";
    if (s.kind === "contracts") {
      const fields = reads.reduce((n, r) => n + ((r.fields || []).length), 0);
      return s.state === "done" ? `${o.methods ?? reads.length} metot sözleşmesi${fields ? ` · çıktı: ${fields} alan` : ""}`
        : `girdiler ve çıktılar${fields ? ` · çıktı: ${fields} alan` : ""}`;
    }
    if (s.kind === "settings") {
      const parts = [blocks.find((b) => b.type === "start")?.name, blocks.some((b) => b.type === "ai") && "yapay zekâ talimatı",
        blocks.some((b) => b.type === "notify") && "e-posta metni"].filter(Boolean);
      return `${parts.join(" · ") || "ayarlar"}${s.state === "done" && Number(o.generated) > 0 ? ` · ${o.generated} alan üretildi` : ""}`;
    }
    if (s.kind === "agent_py") return s.state === "done" ? `${o.lines ? `${o.lines} satır · ` : ""}kuru çalıştırma geçti`
      : "SAP_METOTLAR tablosu dahil; örnek veriyle kuru çalıştırma";
    if (s.kind === "skeleton") return s.state === "done" ? [o.class || cls, o.package, o.request].filter(Boolean).join(" · ")
      : "bütün metot tanımları, gövdeler boş → onay → yaz → etkinleştir";
    if (s.kind === "method") {
      const op = String(plan.names?.methods?.[s.block || ""] || "").toUpperCase();
      return [op, s.state === "done" ? "yazıldı · etkin · imza ✓"
        : busyStep(s) ? (plan.job?.state === "running" && plan.job.step === s.n ? "monX gövdeyi yazıyor…" : "SAP'de kontrol ediliyor…")
        : "gövde → kontrol → onay → yaz → etkinleştir → imza kontrolü"].filter(Boolean).join(" · ");
    }
    if (s.kind === "quality") return s.state === "done" ? (s.checks || []).map((c) => c.detail || c.name).join(" · ") || "geçti"
      : "test sınıfı (onaylı) · ABAP Unit · ATC";
    if (s.kind === "register") return s.state === "done" ? `${(o.ops || []).length} işlem kayıtlı` : "sınıfın işlemleri bu ajana kaydedilir (onaylı)";
    if (s.kind === "finish") return "Test et ile deneyin (mail size gelir) · sonra Yayımla";
    return "";
  };
  const label = (s: Step) => s.kind === "finish" ? "Hazır" : s.kind === "method" ? s.label.replace(/^Metot:\s*/, "") : s.label;

  const dot = (s: Step) => {
    const spin = busyStep(s) || (busy && waiting?.n === s.n && busy.startsWith("SAP"));
    return spin ? <span className="pc-dot running"><span className="plan-spinner" /></span>
      : <span className={`pc-dot ${s.state}`} title={STATE_TEXT[s.state]}>{DOT[s.state] ?? ""}</span>;
  };

  /** The approval card of a SAP write, under its own step: what is written where; only Onayla writes. */
  const approval = (s: Step) => {
    const d = s.produced.draft || {};
    const first = s.kind === "skeleton";
    const what = s.kind === "skeleton" ? `${cls} sınıfı bütün metot tanımlarıyla SAP'ye yazılacak ve etkinleştirilecek.`
      : s.kind === "method" ? `${label(s)} metodunun gövdesi ${cls} sınıfına yazılacak ve etkinleştirilecek.`
      : s.kind === "quality" ? `Test sınıfı ${cls} sınıfına yazılacak, ABAP Unit çalışacak.`
      : `${cls} sınıfının işlemleri bu ajan için YMONX_ACTREG'e kaydedilecek.`;
    const code = d.source || (d.lines || []).join("\n");
    return (
      <div className="pc-approval">
        <div className="pc-approval-head">Onayınız gerekiyor</div>
        <div className="pc-approval-what">{what}</div>
        {code && <button type="button" className="pc-link" onClick={() => setShowCode(!showCode)}>
          {showCode ? "Kodu gizle" : s.kind === "register" ? "Kaydı göster" : "Kodu göster"}</button>}
        {code && showCode && <pre className="pc-source">{code}</pre>}
        {first ? (
          <div className="pc-transport">
            <label><span>Paket</span><input value={pkg} onChange={(e) => setPkg(e.target.value.toUpperCase())} placeholder="Z_MONX_DEVIR_TEST" /></label>
            <div className="pc-transport-row"><span>Request</span>
              <RequestPicker agentId={agentId} planStep={planStep} pkg={pkg.trim()} value={request} onChange={setRequest} disabled={!!busy} /></div>
            <div className="pc-hint">Paket ve request bir kez sorulur; sonraki adımlar aynısını kullanır.</div>
          </div>
        ) : (usedPkg || usedReq) && <div className="pc-hint">Paket {usedPkg || "—"} · Request {usedReq || "yerel"}</div>}
        <div className="pc-approval-actions">
          <Button design="Emphasized" disabled={!!busy || (first && !pkg)}
            onClick={() => act("SAP'ye yazılıyor", async () => {
              const out = await must(planStep(agentId, "approve", first ? { package: pkg, request } : {}));
              if (out.ok === false) throw new Error(out.message || (out.errors || []).join(" · ") || "SAP yazmadı.");
              setShowCode(false);
            })}>Onayla ve SAP'ye yaz</Button>
        </div>
      </div>
    );
  };

  /** A step stopped: what happened and what the developer can do (GD-5 options). */
  const stopped = (s: Step) => (
    <div className="pc-stop">
      {s.errors.slice(-2).map((e, i) => <div key={i} className="pc-error-text">{e.message}</div>)}
      {s.stopped && <div className="pc-hint">Adım durdu: {STOP_TEXT[s.stopped] || s.stopped}</div>}
      <div className="pc-row-actions">
        {(s.options || []).includes("retry") && <Button disabled={!!busy} onClick={() => act("monX tekrar deniyor", async () => {
          await must(engine("POST", `/agents/${agentId}/plan/steps/${s.n}/retry`, {}));
          await must(planStep(agentId, "run", {}));
        })}>monX tekrar denesin</Button>}
        {!(s.options || []).length && s.state === "error" && <Button disabled={!!busy} onClick={() => act("Tekrar deneniyor", async () => {
          await must(planStep(agentId, "run", { again: s.n }));
        })}>Tekrar dene</Button>}
        {(s.options || []).includes("self_fix") && <Button design="Transparent" onClick={() => setNote(
          "Editörde Sorunlar panelinden ya da 'monX düzeltsin' ile düzeltin; sonra Tekrar dene.")}>Kendim düzelteyim</Button>}
        {(s.options || []).includes("rollback") && ["skeleton", "method"].includes(s.kind) &&
          <Button design="Transparent" disabled={!!busy} onClick={() => {
            if (window.confirm(`${label(s)}: bu adımın SAP'ye yazdıkları geri alınsın mı?`))
              act("Geri alınıyor", async () => {
                const out = await must(planStep(agentId, `undo/${s.n}`, { request: usedReq }));
                if (out.ok === false) throw new Error((out.errors || []).join(" · ") || "Geri alınamadı.");
                await must(planStep(agentId, "run", {}));
              });
          }}>Geri al</Button>}
      </div>
    </div>
  );

  const row = (s: Step) => {
    const isOpen = open === s.n;
    const stuck = s.state === "error" || s.state === "sap_half";
    return (
      <li key={s.n} className={`pc-step ${s.state}${current?.n === s.n && started ? " current" : ""}`}>
        {dot(s)}
        <div className="pc-step-main">
          <button type="button" className="pc-step-head" onClick={() => setOpen(isOpen ? null : s.n)}>
            <span className="pc-step-label">{label(s)}</span>
            {(s.state === "waiting_approval" || s.state === "interrupted" || s.state === "sap_half" || s.state === "paused") &&
              <span className={`pc-badge ${s.state}`}>{STATE_TEXT[s.state]}</span>}
          </button>
          <div className="pc-step-detail">{detail(s)}</div>
          {stuck && stopped(s)}
          {waiting?.n === s.n && approval(s)}
          {isOpen && (
            <div className="pc-step-more">
              {(s.checks || []).map((c, i) => <div key={i}>{c.ok ? "✓" : "✗"} {c.name}{c.detail ? ` · ${c.detail}` : ""}</div>)}
              {(s.attempts.before > 0 || s.attempts.after > 0) && <div>Onarım: yazmadan önce {s.attempts.before}/3 · sonra {s.attempts.after}/2</div>}
              {plan.approvals.filter((a) => a.step === s.n).map((a, i) => <div key={i}>Onay: {a.what} · {a.by} · {a.at.slice(0, 16).replace("T", " ")}</div>)}
              {!stuck && s.errors.slice(-2).map((e, i) => <div key={i} className="pc-error-text">{e.message}</div>)}
              {!(s.checks || []).length && !s.attempts.before && !s.attempts.after && !s.errors.length &&
                <div>Durum: {STATE_TEXT[s.state] || s.state}</div>}
            </div>
          )}
        </div>
      </li>
    );
  };

  const group = (title: string, hint: string, list: Step[]) => list.length > 0 && (
    <section className="pc-group">
      <div className="pc-group-title">{title}<span>{hint}</span></div>
      <ol className="pc-steps">{list.map(row)}</ol>
    </section>
  );

  const pausedText = plan.status === "paused" ? "Duraklatıldı. Plan bu sohbette bekliyor; Devam'a basın ya da \"devam\" yazın."
    : plan.status === "interrupted" || steps.some((s) => s.state === "interrupted")
      ? "Bir adım yarıda kaldı (Coder yeniden başladı). Devam önce SAP'yi okur, sonra kaldığı yerden sürer." : "";
  const finished = started && current?.kind === "finish";

  return (
    <div className="monx-plan-card inline pc" data-plan={plan.planId}>
      <header className="pc-head">
        <div className="pc-kicker">Plan{started ? ` · ${doneCount}/${total}` : ""}</div>
        <div className="pc-title">{h.title || task?.name || agentId}</div>
        <div className="pc-meta">
          {[h.sentBy && `İş kullanıcısı ${h.sentBy}`, (h.businessRev || task?.businessRev) && `Akış sürümü ${h.businessRev || task?.businessRev}`,
            plan.owner && started && `Geliştirici ${plan.owner}`].filter(Boolean).join(" · ")}
        </div>
        {started && <div className="pc-progress"><span style={{ width: `${Math.round((doneCount / Math.max(total, 1)) * 100)}%` }} /></div>}
      </header>

      {lines.length > 0 && (
        <section className="pc-summary">
          <div className="pc-section-title">Ajan ne yapacak</div>
          <ol className="pc-flow">
            {lines.map((l, i) => (
              <li key={i}><span className={`pc-mark t-${l.type}`}>{TYPE_MARK[l.type] || "•"}</span><span>{l.text}</span></li>
            ))}
          </ol>
          {h.note && <div className="pc-note">Geliştiriciye not: {h.note}</div>}
        </section>
      )}

      {!started && missing.length > 0 && (
        <section className="pc-decisions">
          <MessageStrip design="Critical" hideCloseButton>
            İş kullanıcısının vermediği zorunlu kararlar var; Başla bunlar olmadan açılmaz. Kararı siz verin ya da Geri gönderin.
          </MessageStrip>
          {decisions!.required.filter((r) => !r.met).map((r) => (
            <div key={r.key} className="pc-decision">
              <div>{r.question}</div>
              <input value={answers[r.key] || ""} onChange={(e) => setAnswers({ ...answers, [r.key]: e.target.value })} />
              <Button disabled={!(answers[r.key] || "").trim() || !!busy} onClick={() => act("Karar kaydediliyor", async () => {
                await must(engine("POST", `/agents/${agentId}/plan/decisions`, { key: r.key, answer: (answers[r.key] || "").trim() }));
              })}>Uygula</Button>
            </div>
          ))}
        </section>
      )}

      <div className="pc-section-title pc-plan-title">Uygulama planı</div>
      {prepDone && !prepOpen ? (
        <section className="pc-group">
          <div className="pc-group-title">Hazırlık<span>otomatik, SAP'ye yazmaz</span></div>
          <ol className="pc-steps">
            <li className="pc-step done pc-folded">
              <span className="pc-dot done">✓</span>
              <div className="pc-step-main">
                <button type="button" className="pc-step-head" onClick={() => setPrepOpen(true)}>
                  <span className="pc-step-label">Hazırlık bitti</span><span className="pc-more">göster</span>
                </button>
                <div className="pc-step-detail">{prep.map(detail).filter(Boolean)[0]} · {prep.length} adım ✓</div>
              </div>
            </li>
          </ol>
        </section>
      ) : group("Hazırlık", "otomatik, SAP'ye yazmaz", prep)}
      {group("SAP", "her yazma onay kartıyla", steps.filter((s) => SAP.includes(s.kind)))}
      {group("Bitiş", "", steps.filter((s) => s.kind === "finish"))}

      {started && plan.needsTask && (
        <section className="pc-decisions">
          <MessageStrip design="Critical" hideCloseButton>
            {taskInfo?.request
              ? `Sınıf ${taskInfo.request} request'inde (sahibi ${taskInfo.owner}). SE09'da bu request'e kendinize görev ekleyin ya da sahibinden ekletin; sonra tekrar kontrol edin.`
              : "Plan devralındı: SAP'ye yeniden yazmadan önce request'te sizin göreviniz olmalı."}
          </MessageStrip>
          <Button disabled={!!busy} onClick={() => act("Request kontrol ediliyor", async () => {
            const r = await must(planStep(agentId, "task-check", {}));            // read only (ADT transport check)
            setTaskInfo(r.ok ? null : { request: r.request, owner: r.owner });
            if (r.ok) await must(planStep(agentId, "run", {}));
          })}>Request'i kontrol et</Button>
        </section>
      )}

      {error && <MessageStrip design="Negative" hideCloseButton>{error}</MessageStrip>}
      {note && <MessageStrip design="Information" onClose={() => setNote("")}>{note}</MessageStrip>}

      <footer className="pc-foot">
        {!started && (
          <>
            <span className="pc-foot-text">Başla'dan sonra adımlar kendiliğinden ilerler; yalnız SAP'ye yazmadan önce onayınızı ister.</span>
            <div className="pc-foot-actions">
              {props.returnHandoff && h.id && (
                <Button design="Transparent" disabled={!!busy} onClick={() => {
                  const why = window.prompt("Geri gönderme nedeni (iş kullanıcısına gider):") || "";
                  if (why.trim()) act("Geri gönderiliyor", async () => { await props.returnHandoff!(h.id, why); });
                }}>Geri gönder</Button>
              )}
              <Button design="Emphasized" disabled={!!busy || missing.length > 0}
                onClick={() => act("Başlatılıyor", async () => {
                  nudged.current = true;
                  await must(planStep(agentId, "run", { start: true }));
                })}>Başla</Button>
            </div>
          </>
        )}
        {started && !finished && (
          <>
            <span className="pc-foot-text">
              {busy ? `${busy}…` : pausedText || [`Durum: ${doneCount}/${total}`, usedPkg && `paket ${usedPkg}`, usedReq && `request ${usedReq}`,
                waiting ? "onayınızı bekliyor" : working || (current && busyStep(current)) ? `çalışıyor: ${label(current!)}`
                  : STATE_TEXT[current?.state || ""]].filter(Boolean).join(" · ")}
            </span>
            <div className="pc-foot-actions">
              {plan.status !== "paused" && !pausedText &&
                <Button design="Transparent" disabled={!!busy} onClick={() => act("Duraklatılıyor", async () => {
                  await must(engine("POST", `/agents/${agentId}/plan/pause`, { reason: "button" }));
                })}>Duraklat</Button>}
              {pausedText && <Button design="Emphasized" disabled={!!busy} onClick={() => act("SAP ile karşılaştırılıyor", async () => {
                const r = await must(planStep(agentId, "resume", {}));               // read only, then the plan goes on
                const notes = [...(r.diffs || []).map((d: any) => `${d.name}: ${d.now === "missing" ? "SAP'de yok" : d.now === "locked" ? "kilitli" : "etkin değil"}`),
                  ...(r.flow?.changed ? [`Akış değişti: ${[...r.flow.changedBlocks, ...r.flow.added, ...r.flow.removed].join(", ")} ↺`] : []),
                  ...(r.requestClosed ? ["Request kapalı: yeni request seçin"] : [])];
                if (notes.length) setNote(notes.join(" · "));
              })}>Devam</Button>}
              {error.includes("başka bir geliştiricide") &&
                <Button design="Emphasized" disabled={!!busy} onClick={() => act("Devralınıyor", async () => {
                  await must(engine("POST", `/agents/${agentId}/plan/takeover`, {}));
                })}>Devral</Button>}
            </div>
          </>
        )}
        {finished && (
          <>
            <span className="pc-foot-text pc-ready">Hazır · Test et ile deneyin · sonra Yayımla</span>
            {props.onCode && <div className="pc-foot-actions">
              <Button design="Emphasized" disabled={!!busy} onClick={() => act("agent.py açılıyor", async () => {
                const gen = await must(engine("POST", `/agents/${agentId}/codegen`, {}));
                const py = await must(engine("POST", `/agents/${agentId}/plan/agent-py`, {}));
                if (py.problems?.length) throw new Error(py.problems.map((x: any) => x.message).join(" · "));
                props.onCode!({ ...gen, files: { ...(gen.files || {}), "agent.py": py.agentPy } });
              })}>Kod ajanı olarak aç</Button>
            </div>}
          </>
        )}
      </footer>
    </div>
  );
}
