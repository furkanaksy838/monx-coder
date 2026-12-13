import { useCallback, useEffect, useRef, useState } from "react";
import { Bar } from "@ui5/webcomponents-react/Bar";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import { Title } from "@ui5/webcomponents-react/Title";
import type { DeveloperServices } from "./contracts";

/**
 * Geliştirici devri GD-4 (12 Dec 2026): the plan card. "Ajanı uygula" opens it instead of the step screens (Ajan modu)
 * when the new flow is on. The whole plan is shown first: the business request on top, the steps below, Başla and Geri
 * gönder at the bottom. Başla does the preparation (names, contracts: no SAP write), then the SAP steps one by one, each
 * write after its card (the skeleton, every method, quality). The plan lives on the brain: a closed browser or a new
 * chat loses nothing; Duraklat / Devam stop and go on.
 */
type Engine = NonNullable<DeveloperServices["engine"]>;
type PlanStep = NonNullable<DeveloperServices["planStep"]>;
type Step = { n: number; kind: string; label: string; state: string; symbol: string; block?: string;
  produced: Record<string, any>; errors: { message: string; signature: string }[]; attempts: { before: number; after: number };
  stopped?: string | null; options?: string[] };
type Plan = { planId: string; status: string; steps: Step[]; names: { class?: string; methods?: Record<string, string> };
  needsTask?: boolean; approvals: { step: number; by: string; at: string; what: string }[]; job: { state: string; step: number } | null; rev: number };
type Decisions = { required: { key: string; question: string; met: boolean }[]; missing: string[]; ledger: { question: string; answer: string }[] };
type Card = { step: number; kind: "skeleton" | "method" | "quality" | "register"; title: string; source?: string; current?: string;
  register?: { proposalToken: string; sha256: string; card: any };
  problems?: string[]; check?: { message: string; line?: number }[]; ok: boolean; block?: string; stopped?: boolean };

const CODE_TEXT: Record<string, string> = {
  register_action_missing: "Bu sistemde monx-dispatch-register SAP işlemi tanımlı değil (YCL_MONX_DISPATCH / REGISTER, onaylı). "
    + "Bir kez SAP içi ajanlar panelinden kaydedin.",
  register_needs_approval: "monx-dispatch-register onay istemiyor; işlem kaydı yalnız onay kartıyla yapılır (needs_approval X).",
};
const STOP_TEXT: Record<string, string> = {
  limit: "onarım sınırı doldu", same_error: "aynı hata iki kez geldi", more_errors: "hata sayısı arttı",
  same_prohibition: "aynı yasak ikinci kez denendi", step_tokens: "adımın model bütçesi doldu", rollback_limit: "geri dönüş sınırı doldu",
};
const STATE_TEXT: Record<string, string> = {
  pending: "bekliyor", running: "çalışıyor", waiting_approval: "onay bekliyor", paused: "duraklatıldı", recheck: "yeniden kontrol",
  done: "bitti", error: "hata", interrupted: "yarıda kaldı", sap_half: "SAP'de yarım",
  // the plan's own states (the card's Durum line)
  open: "başlamadı", ready: "hazır", published: "yayımlandı", returned: "geri gönderildi", cancelled: "iptal edildi",
};

export function DevPlanCard(props: {
  agentId: string; engine: Engine; planStep: PlanStep; onClose?: () => void;
  /** U-1: in the chat stream (Ajanı uygula's chat), not over the editor. */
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
  const [card, setCard] = useState<Card | null>(null);
  const [pkg, setPkg] = useState("");
  const [request, setRequest] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [taskInfo, setTaskInfo] = useState<{ request: string; owner: string } | null>(null);
  // GD-1 §5: the step being worked on shows a spinner (● çalışıyor) until its result is in
  const [working, setWorking] = useState<number | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const alive = useRef(true);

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
    const d = await engine("GET", `/agents/${agentId}/plan/decisions`);
    if (d.status < 300) setDecisions(d.body);
    const sk = p.steps.find((s: Step) => s.kind === "skeleton");
    if (sk?.produced?.package) setPkg(sk.produced.package);
    if (sk?.produced?.request) setRequest(sk.produced.request);
  }, [agentId, engine]);

  useEffect(() => {
    alive.current = true;
    load().catch((e) => setError(String(e?.message || e)));
    engine("GET", `/agents/${agentId}/handoff`).then((r) => r.status < 300 && setTask(r.body)).catch(() => undefined);
    return () => { alive.current = false; };
  }, [agentId, engine, load]);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy("");
      setWorking(null);
    }
  }
  const must = async (r: Promise<{ status: number; body: any }>) => {
    const out = await r;
    if (out.status >= 300 && CODE_TEXT[out.body?.code]) throw new Error(CODE_TEXT[out.body.code]);
    if (out.status >= 300) throw new Error(out.body?.code ? `${out.body.code}${out.body.missing ? ": " + out.body.missing.join(", ") : ""}`
      : out.body?.error || `HTTP ${out.status}`);
    return out.body;
  };
  const current = plan?.steps.find((s) => !["done"].includes(s.state));
  const started = plan && plan.status !== "open";
  // GD-1 §5: the finished steps at the top fold into one line; the working step stays open
  const doneHead: Step[] = [];
  for (const s of plan?.steps || []) { if (s.state !== "done" || s.kind === "finish") break; doneHead.push(s); }
  const missing = decisions?.missing || [];

  async function start() {
    const at = (kind: string) => setWorking(plan?.steps.find((s) => s.kind === kind)?.n ?? null);
    await run("Başlatılıyor", async () => {
      await must(engine("POST", `/agents/${agentId}/plan/start`, {}));
      at("names");
      await must(engine("POST", `/agents/${agentId}/plan/prepare`, {}));       // names and contracts, no SAP write
      await must(planStep(agentId, "name-check", {}));                         // SAP read only
      await load();
      at("settings");
      await must(engine("POST", `/agents/${agentId}/plan/settings`, {}));      // the drawn settings, as they are
      await load();
      at("agent_py");
      const py = await must(engine("POST", `/agents/${agentId}/plan/agent-py`, {}));   // agent.py + its dry check
      if (py.problems?.length) setError(py.problems.map((x: any) => x.message).join(" · "));
    });
  }
  async function decide(key: string) {
    const answer = (answers[key] || "").trim();
    if (!answer) return;
    await run("Karar kaydediliyor", async () => {
      await must(engine("POST", `/agents/${agentId}/plan/decisions`, { key, answer }));
    });
  }
  async function waitBody(n: number) {
    for (let i = 0; i < 120; i++) {
      const p = (await must(engine("GET", `/agents/${agentId}/plan`))).plan as Plan;
      const s = p.steps.find((x) => x.n === n)!;
      if (p.job && p.job.step === n && p.job.state !== "running" && p.job.state !== "done")
        throw new Error(`Model işi: ${p.job.state}`);
      if (s.produced?.body && (!p.job || p.job.state !== "running")) return;
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error("Gövde 4 dakikada gelmedi.");
  }
  async function next(repair?: { error: string; body: string }) {
    if (!current) return;
    setWorking(current.n);
    if (current.kind === "skeleton") {
      await run("İskelet hazırlanıyor", async () => {
        const d = await must(planStep(agentId, "skeleton", {}));
        setCard({ step: current.n, kind: "skeleton", title: `Sınıf iskeleti · ${d.class}`, source: d.source, current: d.current,
          problems: d.problems, ok: !d.problems?.length });
      });
    } else if (current.kind === "method") {
      await run(repair ? "monX düzeltiyor" : "Gövde yazılıyor", async () => {
        if (repair || !current.produced?.body) {
          await must(engine("POST", `/agents/${agentId}/plan/steps/${current.n}/generate`, repair ? { repair } : {}));
          await waitBody(current.n);
        }
        const d = await must(planStep(agentId, `method/${current.block}`, {}));
        setCard({ step: current.n, kind: "method", block: current.block, title: current.label, source: d.source, current: d.current,
          problems: d.problems, check: d.check, ok: d.ok, stopped: d.decision && d.decision.continue === false });
      });
    } else if (current.kind === "quality") {
      setCard({ step: current.n, kind: "quality", title: "Test sınıfı ve ABAP Unit", ok: true });
    } else if (current.kind === "register") {
      // A.1-b: SAP prepares the card (nothing written); the operations go to YMONX_ACTREG only on Onayla
      await run("Kayıt kartı hazırlanıyor", async () => {
        const d = await must(planStep(agentId, "register", {}));
        const fields = (d.card?.fields || d.card?.params || []) as any[];
        setCard({ step: current.n, kind: "register", title: `İşlem kaydı · ${d.class} (YMONX_ACTREG)`, ok: true,
          source: [`Ajan: ${agentId}`, `Sınıf: ${d.class}`, ...fields.map((f: any) => `${f.label || f.name}: ${f.value ?? ""}`)]
            .join("\n") + "\n\nSınıfın DESCRIBE listesindeki işlemler bu ajan için kaydedilir. Satırlar transport'a girmez; "
            + "her sistemde ayrıca kaydedilir.",
          register: { proposalToken: d.proposalToken, sha256: d.sha256, card: d.card } });
      });
    }
  }
  async function approve() {
    if (!card) return;
    await run("SAP'ye yazılıyor", async () => {
      const input = { package: pkg, request };
      const out = card.kind === "skeleton" ? await must(planStep(agentId, "skeleton/write", input))
        : card.kind === "method" ? await must(planStep(agentId, `method/${card.block}/write`, { source: card.source, request }))
        : card.kind === "register" ? await must(planStep(agentId, "register/approve",
            { proposalToken: card.register!.proposalToken, sha256: card.register!.sha256 }))
        : await must(planStep(agentId, "quality", { request }));
      if (out.ok === false && card.kind === "register") throw new Error(out.message || "SAP kaydetmedi.");
      if (out.ok === false) throw new Error((out.errors || []).join(" · ") || "SAP yazmadı.");
      setCard(null);
    });
  }

  // GD-1 §6 (İ-8): after Başla the steps go on by themselves; the plan stops only at an approval card (every SAP
  // write), an error, a decision, a pause or the plan's end. No "Sıradaki adım" click between steps.
  useEffect(() => {
    if (!plan || plan.status === "open" || plan.status === "paused" || plan.needsTask) return;
    if (busy || card || error || !current) return;
    if (!["skeleton", "method", "quality", "register"].includes(current.kind)) return;
    if (current.state === "error" || current.state === "sap_half") return;
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, busy, card, error]);

  if (!plan) {
    return <div className={props.inline ? "monx-plan-card inline" : "monx-plan-card"}>{error ? <MessageStrip design="Negative">{error}</MessageStrip> : <BusyIndicator active />}</div>;
  }
  const stepBody = (s: Step) => (
    <div className="plan-step-body">
      {Object.keys(s.produced || {}).filter((k) => k !== "body").map((k) => <div key={k}>{k}: {String(s.produced[k])}</div>)}
      {s.errors.slice(-3).map((e, i) => <MessageStrip key={i} design="Critical" hideCloseButton>{e.message}</MessageStrip>)}
      {s.state === "error" && (s.options || []).length > 0 && (
        <div className="plan-stop">
          <MessageStrip design="Negative" hideCloseButton>Adım durdu: {STOP_TEXT[s.stopped || ""] || s.stopped}</MessageStrip>
          {s.options!.includes("retry") && <Button disabled={!!busy} onClick={() => run("monX tekrar deniyor", async () => {
            await must(engine("POST", `/agents/${agentId}/plan/steps/${s.n}/retry`, {}));
          })}>monX tekrar denesin</Button>}
          {s.options!.includes("self_fix") && <Button design="Transparent" onClick={() => setError(
            "Editörde Sorunlar panelinden ya da 'monX düzeltsin' ile düzeltin; bitince bu adımda Sıradaki adım ile kontrol edilir.")}>
            Kendim düzelteyim</Button>}
          {s.options!.includes("rollback") && ["skeleton", "method"].includes(s.kind) &&
            <Button design="Transparent" disabled={!!busy} onClick={() => {
              if (window.confirm(`${s.label}: bu adımın SAP'ye yazdıkları geri alınsın mı?`))
                run("Geri alınıyor", async () => {
                  const out = await must(planStep(agentId, `undo/${s.n}`, { request }));
                  if (out.ok === false) throw new Error((out.errors || []).join(" · ") || "Geri alınamadı.");
                });
            }}>Geri al</Button>}
        </div>
      )}
      {plan.approvals.filter((a) => a.step === s.n).map((a, i) =>
        <div key={i} className="plan-approval">✓ {a.what} · {a.by} · {a.at}</div>)}
    </div>
  );
  const sapCard = card && (
    <section className="plan-sap-card">
      <Title level="H5">{card.title}</Title>
      {card.problems?.length ? <MessageStrip design="Critical" hideCloseButton>{card.problems.join(" · ")}</MessageStrip> : null}
      {card.check?.length ? <MessageStrip design="Negative" hideCloseButton>
        {card.check.map((m) => `${m.line ? m.line + ": " : ""}${m.message}`).join(" · ")}</MessageStrip> : null}
      {card.source && <button type="button" className="pf-link" onClick={() => setShowCode(!showCode)}>{showCode ? "Kodu gizle" : "Kodu göster"}</button>}
      {card.source && showCode && <pre className="plan-source">{card.source}</pre>}
      {card.kind === "skeleton" && (
        <div className="plan-transport">
          <label>Paket <input value={pkg} onChange={(e) => setPkg(e.target.value.toUpperCase())} placeholder="Z_MONX_DEVIR_TEST" /></label>
          <label>Request <input value={request} onChange={(e) => setRequest(e.target.value.toUpperCase())} placeholder="MBPK900123" /></label>
        </div>
      )}
      <div className="plan-card-actions">
        {card.ok
          ? <Button design="Emphasized" disabled={!!busy || (card.kind === "skeleton" && !pkg)} onClick={approve}>Onayla ve SAP'ye yaz</Button>
          : card.kind === "method" && !card.stopped && <Button design="Emphasized" disabled={!!busy}
              onClick={() => { const c = card; setCard(null); next({ error: [...(c.problems || []), ...(c.check || []).map((m) => m.message)].join("\n"),
                body: "" }); }}>monX düzeltsin</Button>}
        <Button design="Transparent" onClick={() => setCard(null)}>Vazgeç</Button>
      </div>
    </section>
  );
  const taskSection = started && plan.needsTask && (
    <section className="plan-decisions">
      <MessageStrip design="Critical" hideCloseButton>
        {taskInfo?.request
          ? `Sınıf ${taskInfo.request} request'inde (sahibi ${taskInfo.owner}). SE09'da bu request'e kendinize görev ekleyin ya da sahibinden ekletin; sonra tekrar kontrol edin.`
          : "Plan devralındı: SAP'ye yeniden yazmadan önce request'te sizin göreviniz olmalı."}
      </MessageStrip>
      <Button disabled={!!busy} onClick={() => run("Request kontrol ediliyor", async () => {
        const r = await must(planStep(agentId, "task-check", {}));            // read only (ADT transport check)
        setTaskInfo(r.ok ? null : { request: r.request, owner: r.owner });
      })}>Request'i kontrol et</Button>
    </section>
  );
  const decisionsSection = !started && missing.length > 0 && (
    <section className="plan-decisions">
      <MessageStrip design="Critical" hideCloseButton>
        İş kullanıcısının vermediği zorunlu kararlar var; Başla bunlar olmadan açılmaz. Kararı siz verin ya da Geri gönderin.
      </MessageStrip>
      {decisions!.required.filter((r) => !r.met).map((r) => (
        <div key={r.key} className="plan-decision">
          <div>{r.question}</div>
          <input value={answers[r.key] || ""} onChange={(e) => setAnswers({ ...answers, [r.key]: e.target.value })} />
          <Button disabled={!(answers[r.key] || "").trim() || !!busy} onClick={() => decide(r.key)}>Uygula</Button>
        </div>
      ))}
    </section>
  );
  const actions = (
  <>
    {!started && <Button design="Emphasized" disabled={!!busy || missing.length > 0} onClick={start}>Başla</Button>}
    {!started && props.returnHandoff && task?.handoff?.id && (
      <Button design="Transparent" disabled={!!busy} onClick={() => {
        const note = window.prompt("Geri gönderme nedeni (iş kullanıcısına gider):") || "";
        if (note.trim()) run("Geri gönderiliyor", async () => { await props.returnHandoff!(task.handoff.id, note); });
      }}>Geri gönder</Button>
    )}
    {started && plan.status !== "paused" && !plan.needsTask && current && !card && !busy && error &&
      ["skeleton", "method", "quality", "register"].includes(current.kind) &&
      <Button design="Emphasized" onClick={() => { setError(""); }}>Tekrar dene: {current.label}</Button>}
    {started && current?.kind === "finish" &&
      <MessageStrip design="Positive" hideCloseButton>Hazır · Test et ile deneyin · sonra Yayımla</MessageStrip>}
    {started && current?.kind === "finish" && props.onCode &&
      <Button design="Emphasized" disabled={!!busy} onClick={() => run("agent.py açılıyor", async () => {
        const gen = await must(engine("POST", `/agents/${agentId}/codegen`, {}));
        const py = await must(engine("POST", `/agents/${agentId}/plan/agent-py`, {}));
        if (py.problems?.length) throw new Error(py.problems.map((x: any) => x.message).join(" · "));
        props.onCode!({ ...gen, files: { ...(gen.files || {}), "agent.py": py.agentPy } });
      })}>Kod ajanı olarak aç</Button>}
    {started && plan.status !== "paused" &&
      <Button design="Transparent" disabled={!!busy} onClick={() => run("Duraklatılıyor", async () => {
        await must(engine("POST", `/agents/${agentId}/plan/pause`, { reason: "button" }));
      })}>Duraklat</Button>}
    {plan.status === "paused" &&
      <Button design="Emphasized" disabled={!!busy} onClick={() => run("SAP ile uzlaştırılıyor", async () => {
        const r = await must(planStep(agentId, "reconcile", {}));            // read only, then the plan goes on
        const notes = [...(r.diffs || []).map((d: any) => `${d.name}: ${d.now === "missing" ? "SAP'de yok" : d.now}`),
          ...(r.flow?.changed ? [`Akış değişti: ${[...r.flow.changedBlocks, ...r.flow.added, ...r.flow.removed].join(", ")}`] : []),
          ...(r.requestClosed ? ["Request kapalı: yeni request seçin"] : [])];
        if (notes.length) setError(notes.join(" · "));
      })}>Devam</Button>}
    {error.includes("plan_owned_by_other") &&
      <Button design="Emphasized" disabled={!!busy} onClick={() => run("Devralınıyor", async () => {
        await must(engine("POST", `/agents/${agentId}/plan/takeover`, {}));
      })}>Devral</Button>}
  </>
  );
  // U-1 (13 Dec 2026, Furkan): in the chat the plan reads as a message flow. On top the steps in short; under it what
  // each step did, the step at work (spinner) and the approval card, one message after the other, as monX writes them.
  function flow() {
    const p = plan!;
    const h = task?.handoff || {};
    const blocks = ((h.business || {}).blocks || []) as any[];
    const about = blocks.filter((b) => b.type !== "end").map((b) => b.name).filter(Boolean).join(" · ");
    // what a finished step did, in a sentence (its produced fields are for the record, not for reading)
    const doneText = (s: Step): string => {
      const o = s.produced || {};
      if (s.kind === "names") return o.class ? `Sınıf adı ${o.class}; adı SAP'de kontrol edildi.` : "";
      if (s.kind === "contracts") return o.methods ? `${o.methods} metodun sözleşmesi hazır.` : "";
      if (s.kind === "settings") return `Ayarlar çizimden alındı${Number(o.generated) > 0 ? `; ${o.generated} alanı monX doldurdu` : ""}.`;
      if (s.kind === "agent_py") return `agent.py hazır${o.lines ? ` (${o.lines} satır)` : ""}; örnek veriyle kuru çalıştırma geçti.`;
      if (s.kind === "skeleton") return o.class ? `${o.class} SAP'ye yazıldı${o.request ? ` · ${o.request}` : ""}.` : "SAP'ye yazıldı.";
      if (s.kind === "method") return `Metot SAP'ye yazıldı ve etkinleştirildi${o.request ? ` · ${o.request}` : ""}.`;
      if (s.kind === "quality") return "ABAP Unit geçti; ATC sonucu kayıtta.";
      if (s.kind === "register") return "İşlemler YMONX_ACTREG'e kaydedildi.";
      return "";
    };
    const symOf = (s: Step) => (card && card.step === s.n ? "⏸" : s.symbol);
    const msgs = p.steps.filter((s) => s.state === "done" || s.state === "error" || s.state === "sap_half" || working === s.n
      || (s.state === "running" && !card) || (card && card.step === s.n));
    return (
      <div className="monx-plan-card inline flow" data-plan={p.planId}>
        <div className="pf-head">
          <div className="pf-title">{h.title || task?.name || agentId}</div>
          {about && <div className="pf-sub">{about}</div>}
          {h.note && <div className="pf-note">Not: {h.note}</div>}
        </div>
        <ol className="pf-steps">
          {p.steps.map((s) => (
            <li key={s.n} className={`pf-step state-${s.state}${current?.n === s.n && started ? " current" : ""}`} title={STATE_TEXT[s.state]}>
              {working === s.n || (s.state === "running" && !card) ? <span className="plan-spinner" /> : <span className="pf-sym">{symOf(s)}</span>}
              <span>{s.label}</span>
            </li>
          ))}
        </ol>
        {decisionsSection}
        {(msgs.length > 0 || error || taskSection) && (
          <div className="pf-feed">
            {msgs.map((s) => (
              <div key={s.n} className={`pf-msg state-${s.state}`}>
                <div className="pf-msg-head">
                  {working === s.n || (s.state === "running" && !card) ? <span className="plan-spinner" /> : <span className="pf-sym">{symOf(s)}</span>}
                  <b>{s.label}</b>
                  {working === s.n && <span className="pf-dim">çalışıyor…</span>}
                  {card && card.step === s.n && <span className="pf-dim">onayınızı bekliyor</span>}
                </div>
                {s.state === "done" && doneText(s) && <div className="pf-dim">{doneText(s)}</div>}
                {(s.state === "error" || s.state === "sap_half") && stepBody(s)}
                {card && card.step === s.n && <div className="pf-approval">{sapCard}</div>}
              </div>
            ))}
            {taskSection}
            {error && <MessageStrip design="Negative" hideCloseButton>{error}</MessageStrip>}
          </div>
        )}
        <div className="pf-actions">{actions}</div>
      </div>
    );
  }
  if (props.inline) return flow();
  return (
    <div className={props.inline ? "monx-plan-card inline" : "monx-plan-card"} data-plan={plan.planId}>
      <Bar startContent={<Title level="H4">{task?.name || agentId}</Title>}
        endContent={props.onClose ? <Button design="Transparent" onClick={props.onClose}>Kapat</Button> : undefined} />
      <section className="plan-summary">
        <div className="plan-request">{task?.document?.description || task?.handoff?.note || "İş isteği"}</div>
        <div className="plan-status">Durum: <b>{STATE_TEXT[plan.status] || plan.status}</b>
          {plan.names?.class ? <> · Sınıf <code>{plan.names.class}</code></> : null}</div>
      </section>
      {error && <MessageStrip design="Negative" hideCloseButton>{error}</MessageStrip>}
      {busy && <MessageStrip design="Information" hideCloseButton>{busy}…</MessageStrip>}

      <ol className="plan-steps">
        {doneHead.length > 1 && (
          <li className="plan-step state-done plan-done-summary">
            <button type="button" className="plan-step-head" onClick={() => setShowDone(!showDone)}>
              <span className="plan-symbol">✓</span>
              <span className="plan-label">{doneHead.map((s) => s.label).join(" · ")}</span>
              <span className="plan-attempts">{showDone ? "gizle" : "göster"}</span>
            </button>
          </li>
        )}
        {plan.steps.filter((s) => showDone || doneHead.length < 2 || !doneHead.includes(s)).map((s) => (
          <li key={s.n} className={`plan-step state-${s.state} ${current?.n === s.n ? "current" : ""}`}>
            <button type="button" className="plan-step-head" onClick={() => setOpen(open === s.n ? null : s.n)}>
              {working === s.n || (s.state === "running" && !card)
                ? <span className="plan-symbol"><span className="plan-spinner" title="çalışıyor" /></span>
                : <span className="plan-symbol" title={STATE_TEXT[s.state]}>{s.symbol}</span>}
              <span className="plan-label">{s.n}. {s.label}</span>
              {(s.attempts.before > 0 || s.attempts.after > 0) &&
                <span className="plan-attempts">Onarım {s.attempts.before}/3 · {s.attempts.after}/2</span>}
            </button>
            {open === s.n && (
              stepBody(s)
            )}
          </li>
        ))}
      </ol>

      {sapCard}

      {taskSection}

      {decisionsSection}

      <Bar className="plan-actions" endContent={actions} />
    </div>
  );
}
