import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import type { AgentTemplate, DeveloperServices } from "./contracts";
import type { AgentModeCodegen } from "./module-domain";
import {
  agentSummary, businessClass, cronTime, currentStep, dailyCron, dataSources, earlierBlocks, flowOrder, nextStep,
  readMethod, steps, TYPE_LABEL, withProposal,
  type AgentBlock, type AgentStep, type AgentTask,
} from "./agent-mode";

/**
 * MONX Coder "Ajan modu" (10 Dec 2026; replaces Devir 2's Ajanı uygula dialog): one agent on the whole screen, the
 * developer walks it step by step. Left: the business user's flow (read only). Middle: the current step, with a form
 * for its kind (JSON only under Gelişmiş). Right: the chat, which gets the step only on Asistana sor (MonxDeveloper).
 * Path: ① Anla (take the request or give it back) › one step per block › agent.py: written from the drawn agent with
 * the developer's settings (POST agents/{id}/codegen), opened as a code agent; then the old way (Test, Yayımla, the
 * published agent runs agent.py). SAP reads are the developer's ABAP methods in the agent's business class (one
 * class per agent, one method per read); agent.py calls them through YCL_MONX_DISPATCH.
 */

type Engine = NonNullable<DeveloperServices["engine"]>;
type UnitAlertLike = { severity: string };

const KIND_LABEL: Record<string, string> = {
  class_method: "İş sınıfı metodu", catalog_source: "Katalog kaynağı", table_read: "Tablo okuma",
  catalog_action: "Katalog aksiyonu", ai_task: "Yapay zekâ adımı", condition: "Koşul", approval: "İnsan onayı",
  request: "Bilgi isteği", notify: "Bildirim", report: "Rapor", trigger: "Tetik", none: "Uygulama yok",
};
/** A starting point per implementation kind. */
const CONFIG_HINT: Record<string, unknown> = {
  catalog_source: { source: "", fields: [], filters: [], maxRows: 100 },
  class_method: { class: "", method: "", input: {} },
  catalog_action: { action: "", params: {} },
  ai_task: { task: "summarize", input: "", fields: [], instruction: "", minConfidence: 0.8 },
  condition: { condition: { left: "", op: "not_empty" } },
  approval: { approvers: [], timeoutHours: 24, message: "" },
  request: { from: [], timeoutHours: 24, form: [] },
  notify: { channel: "email", to: { kind: "owner" }, subject: "", body: "" },
  trigger: { trigger: { manual: true } },
};
/** What the developer does in a step of this kind, in one sentence. */
const HOW: Record<string, string> = {
  start: "Ajanın ne zaman başlayacağını bağlayın (elle, zamanlı ya da mail ile).",
  sap_read: "Bu okuma, ajanın iş sınıfında bir ABAP metodu olacak. Asistan metodu yazar, siz bakıp SAP'ye yazarsınız.",
  sap_action: "Bu işlem, ajanın iş sınıfında onaydan sonra çalışan bir ABAP metodu olacak.",
  notify: "Kime, hangi kanaldan, ne yazılacağını belirleyin.",
  approval: "Kimin onaylayacağını SAP kullanıcısı olarak seçin.",
  request: "Bilginin kimden isteneceğini SAP kullanıcısı olarak seçin.",
  decision: "Kararın hangi bilgiye bakacağını bağlayın.",
  ai: "Yapay zekânın ne yapacağını ve hangi bilgileri çıkaracağını yazın.",
  wait: "Ne kadar bekleneceğini belirleyin.",
};

/** The settings a proposal filled from the business text, as the banner names them. */
const FIELD_LABEL: Record<string, string> = {
  to: "alıcı", content: "gelen veri", emptyText: "veri yoksa", subject: "konu", body: "metin", schedule: "başlama saati",
  instruction: "ne yapacak",
};

type UserValue = { key: string; text: string };
const USERS_MAX = 10;
const PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,11}$/;

/** Where an implementation keeps its SAP users (approvers, the people asked, recipients); null: none. */
function usersOf(kind: string, cfg: any): string[] | null {
  if (kind === "approval") return Array.isArray(cfg?.approvers) ? cfg.approvers : [];
  if (kind === "request") return Array.isArray(cfg?.from) ? cfg.from : [];
  if (kind === "notify") return cfg?.to?.kind === "users" && Array.isArray(cfg.to.users) ? cfg.to.users : [];
  return null;
}

function withUsers(kind: string, cfg: any, users: string[]): any {
  if (kind === "approval") return { ...cfg, approvers: users };
  if (kind === "request") return { ...cfg, from: users };
  return { ...cfg, to: { kind: "users", users } };
}

/** F4: SAP users by name or user name (the brain's value help, read in the developer's own SAP session). */
function UserPicker({ engine, users, onChange }: { engine: Engine; users: string[]; onChange: (u: string[]) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<UserValue[]>([]);
  const [err, setErr] = useState("");
  const all = useRef<UserValue[] | null>(null);
  useEffect(() => {
    const text = q.trim();
    if (!text) {
      setFound([]);
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      if (!all.current) {
        const r = await engine("GET", "/agent-values/users");
        all.current = r.status < 300 ? r.body?.values || [] : [];
        if (r.status >= 300) setErr(r.body?.message || r.body?.code || `HTTP ${r.status}`);
      }
      const low = text.toLocaleLowerCase("tr");
      const hits = (all.current || []).filter((v) => v.key.toLocaleLowerCase("tr").includes(low)
        || v.text.toLocaleLowerCase("tr").includes(low));
      if (PREFIX_RE.test(text)) {
        const r = await engine("GET", `/agent-values/users/search/${encodeURIComponent(text)}`);
        for (const v of (r.status < 300 ? r.body?.values : []) || []) {
          if (!hits.some((h) => h.key === v.key)) hits.push(v);
        }
      }
      if (live) setFound(hits.slice(0, 8));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);
  return (
    <div className="agent-impl-users">
      <div className="agent-impl-tokens">
        {users.length === 0 && <span className="ad-meta">Henüz kullanıcı seçilmedi.</span>}
        {users.map((u) => (
          <span key={u} className="tag">{u}
            <button aria-label={`${u} çıkar`} onClick={() => onChange(users.filter((x) => x !== u))}>×</button>
          </span>
        ))}
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} disabled={users.length >= USERS_MAX}
        placeholder={users.length >= USERS_MAX ? `En çok ${USERS_MAX} kullanıcı` : "Ad ya da SAP kullanıcısı yazın (F4)"}
        aria-label="SAP kullanıcısı ara" />
      {err && <p className="form-error" role="alert">{err}</p>}
      {found.length > 0 && (
        <ul className="agent-impl-found" aria-label="Bulunan kullanıcılar">
          {found.map((v) => (
            <li key={v.key}>
              <button onClick={() => {
                if (!users.includes(v.key)) onChange([...users, v.key]);
                setQ("");
              }}>{v.key}{v.text ? ` · ${v.text}` : ""}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function errText(r: { status: number; body: any }): string {
  return r.body?.message || r.body?.code || `HTTP ${r.status}`;
}

export function AgentMode({ agentId, engine, onClose, onStep, onAsk, unitRun, atcCheck, takeHandoff, returnHandoff,
  loadTemplate, onCode }: {
  agentId: string;
  engine: Engine;
  /** Back to Geliştirme modu. */
  onClose: () => void;
  /** The step the developer is on: the chat sends it with every message (null when the mode closes). */
  onStep?: (task: AgentTask, step: AgentStep) => void;
  /** Ask the assistant now about the current step (only then: the chat never asks by itself). */
  onAsk?: () => void;
  unitRun?: DeveloperServices["unitRun"];
  atcCheck?: DeveloperServices["atcCheck"];
  takeHandoff?: DeveloperServices["takeAgentTemplate"];
  returnHandoff?: DeveloperServices["returnAgentTemplate"];
  loadTemplate?: DeveloperServices["agentTemplate"];
  /** The last step: agent.py is written; the screen opens it as a code agent (new, or a proposal over the existing). */
  onCode?: (gen: AgentModeCodegen, template: AgentTemplate | null) => void;
}) {
  const [task, setTask] = useState<AgentTask | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [kind, setKind] = useState("");
  const [config, setConfig] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [giveBack, setGiveBack] = useState<string | null>(null);
  // the proposal from the business text the form opened with (10 Dec 2026): which settings it filled, its notes
  const [proposal, setProposal] = useState<{ fromText: string[]; notes: string[] } | null>(null);
  const [proposing, setProposing] = useState(false);
  const pickSeq = useRef(0);

  async function load(keep?: string) {
    const r = await engine("GET", `/agents/${agentId}/handoff`);
    if (r.status >= 300) {
      setError(errText(r));
      return;
    }
    setError("");
    const t = r.body as AgentTask;
    setTask(t);
    const all = steps(t);
    pick(keep && all.some((s) => s.key === keep) ? keep : currentStep(all), t);
  }
  useEffect(() => { void load(); }, [agentId]);

  const all = useMemo(() => (task ? steps(task) : []), [task]);
  const step = all.find((s) => s.key === sel);
  const block: AgentBlock | undefined = step && "block" in step ? step.block : undefined;
  const allowed: string[] = block ? task?.implKinds?.[block.type] || [] : [];
  const cfg = useMemo(() => {
    try {
      return JSON.parse(config || "{}");
    } catch {
      return null;
    }
  }, [config]);
  const picked = cfg ? usersOf(kind, cfg) : null;
  const mailStart = !!task?.document?.blocks.find((b) => b.type === "start")?.impl?.config?.trigger?.mail;
  const setCfg = (next: any) => setConfig(JSON.stringify(next, null, 2));
  const who = task?.handoff?.sentBy || task?.owner || "iş kullanıcısı";

  useEffect(() => {
    if (task && step) onStep?.(task, step);
  }, [task, sel]);

  function pick(key: string, t = task) {
    pickSeq.current++;
    setProposing(false);
    setSel(key);
    setNote(null);
    setGiveBack(null);
    const b = t?.document?.blocks.find((x) => x.id === key);
    if (!t || !b) return;
    const kinds = t.implKinds?.[b.type] || [];
    const has = b.impl?.kind && b.impl.kind !== "none";
    // a read is a method of the agent's business class (10 Dec 2026), whatever the registry lists first
    const k = has ? b.impl!.kind! : b.type === "sap_read" && kinds.includes("class_method") ? "class_method" : kinds[0] || "none";
    setKind(k);
    let c: any = has ? b.impl!.config : CONFIG_HINT[k] || {};
    if (k === "class_method" && !has) c = { class: businessClass(t), method: readMethod(b), input: {} };
    setConfig(JSON.stringify(c, null, 2));
    setProposal(null);
    // a kind without a form opens on the JSON
    setAdvanced(!["class_method", "notify", "approval", "request", "trigger", "ai_task"].includes(k));
    // a step not ready yet opens with what the business user wrote (Kime, Ek, Veri yoksa, the time, the AI's task)
    if (b.implStatus !== "ready") void propose(b.id, c);
  }

  /** The step's settings from the business text (the brain reads the arrows, the time and, with the model, the mail);
   * what the developer already filled in stays. */
  async function propose(blockId: string, saved: any) {
    const seq = ++pickSeq.current;
    setProposing(true);
    try {
      const r = await engine("POST", `/agents/${agentId}/impl/blocks/${blockId}/propose`, {});
      if (seq !== pickSeq.current || r.status >= 300 || !r.body?.kind) return;
      setKind(r.body.kind);
      setConfig(JSON.stringify(withProposal(saved, r.body.config), null, 2));
      setProposal({ fromText: r.body.fromText || [], notes: r.body.notes || [] });
    } finally {
      if (seq === pickSeq.current) setProposing(false);
    }
  }

  async function save(go: boolean) {
    if (!block) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(config || "{}");
    } catch {
      setNote({ ok: false, text: "Ayarlar geçerli bir JSON değil (Gelişmiş)." });
      return;
    }
    setBusy("impl");
    try {
      const r = await engine("PUT", `/agents/${agentId}/impl/blocks/${block.id}`, { kind, config: parsed });
      if (r.status >= 300) {
        setNote({ ok: false, text: errText(r) });
        return;
      }
      const issues = (r.body.issues || []).map((i: any) => i.message).join(" · ");
      if (issues) {
        setNote({ ok: false, text: `Kaydedildi ama eksik var: ${issues}` });
        await load(block.id);
        return;
      }
      const fresh = await engine("GET", `/agents/${agentId}/handoff`);
      const t = fresh.status < 300 ? (fresh.body as AgentTask) : task!;
      setTask(t);
      const to = go ? nextStep(steps(t), block.id) : block.id;
      pick(to || block.id, t);
      setNote({ ok: true, text: go && to ? "Kaydedildi. Sıradaki adım açıldı." : "Kaydedildi; adım hazır." });
    } finally {
      setBusy("");
    }
  }

  async function take() {
    if (!task?.handoff || !takeHandoff) return;
    setBusy("take");
    try {
      await takeHandoff(task.handoff.id);
      const fresh = await engine("GET", `/agents/${agentId}/handoff`);
      const t = fresh.status < 300 ? (fresh.body as AgentTask) : task;
      setTask(t);
      pick(nextStep(steps(t), "anla") || "teslim", t);
      setNote({ ok: true, text: `Üstlendiniz; ${who} bildirim aldı. İlk adım açıldı.` });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  }

  async function sendBack() {
    if (!task?.handoff || !returnHandoff || !giveBack?.trim()) return;
    setBusy("return");
    try {
      await returnHandoff(task.handoff.id, giveBack.trim());
      setGiveBack(null);
      setNote({ ok: true, text: `${who} kullanıcısına geri gönderildi; notunuz zilinde.` });
      await load("anla");
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  }

  /** ABAP Unit + ATC on the business class; the brain keeps the result and names what is missing. */
  async function quality(cls: string) {
    if (!unitRun || !atcCheck || !block) return;
    setBusy("quality");
    setNote(null);
    const uri = `/sap/bc/adt/oo/classes/${cls.toLowerCase()}`;
    const signal = AbortSignal.timeout(300000);
    try {
      const unit = await unitRun(uri, signal);
      const atc = await atcCheck(uri, signal);
      const bad = (a: UnitAlertLike) => a.severity === "critical" || a.severity === "fatal";
      const r = await engine("PUT", `/agents/${agentId}/impl/quality`, {
        class: cls,
        unit: { methods: unit.methods.map((m) => ({ name: m.method, passed: !m.alerts.some(bad) })) },
        atc: { errors: atc.filter((f) => f.priority === 1).length, warnings: atc.filter((f) => f.priority === 2).length,
          notes: atc.filter((f) => f.priority >= 3).length },
      });
      if (r.status >= 300) {
        setNote({ ok: false, text: errText(r) });
        return;
      }
      const gaps: any[] = r.body.qualityGaps || [];
      setNote(gaps.length ? { ok: false, text: `Eksik: ${gaps.map((g) => g.message).join(" · ")}` }
        : { ok: true, text: `${cls}: ABAP Unit her sonucu kapsıyor, ATC temiz.` });
      await load(block.id);
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy("");
    }
  }

  /** agent.py from the steps: the brain translates the drawn agent with the developer's settings. */
  async function writeCode() {
    if (!onCode) return;
    setBusy("code");
    setNote(null);
    try {
      const r = await engine("POST", `/agents/${agentId}/codegen`, {});
      if (r.status >= 300) {
        setNote({ ok: false, text: `agent.py üretilemedi: ${errText(r)}` });
        return;
      }
      const template = task?.handoff?.id && loadTemplate ? await loadTemplate(task.handoff.id) : null;
      onCode(r.body as AgentModeCodegen, template);
    } catch (e) {
      setNote({ ok: false, text: `agent.py üretilemedi: ${(e as Error).message}` });
    } finally {
      setBusy("");
    }
  }

  const index = all.findIndex((s) => s.key === sel);
  const read = block ? (task?.reads || []).find((r) => r.blockId === block.id) : undefined;
  const devPoints = block ? (task?.developerPoints || []).filter((p) => p.block === block.id) : [];
  const status = task?.handoff?.status;
  const open = !!task?.handoff && !["taken", "ready", "rework", "accepted"].includes(status || "");
  const notReady = all.filter((s) => "block" in s && !s.done);
  const gaps = task?.qualityGaps || [];

  return (
    <section className="agent-mode" aria-label="Ajan modu">
      <header className="agent-mode-head">
        <div className="agent-mode-title">
          <strong>{task?.name || agentId}</strong>
          <span className="ad-meta">{who}'den · iş katmanı Version {task?.businessRev ?? "?"}
            {task?.handoff?.takenBy ? ` · üstlenen ${task.handoff.takenBy}` : ""}</span>
        </div>
        <ol className="agent-mode-path" aria-label="Yol">
          {all.map((s, i) => (
            <li key={s.key}>
              <button className={`${s.key === sel ? "current" : ""} ${s.done ? "done" : ""}`} onClick={() => pick(s.key)}
                title={s.title}>
                <span className="agent-mode-no">{s.done ? "✔" : i + 1}</span>
                {"block" in s ? TYPE_LABEL[s.block.type] || s.block.type : s.title}
              </button>
            </li>
          ))}
        </ol>
        <Button design="Transparent" icon="nav-back" onClick={onClose}>Geliştirme moduna dön</Button>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      {task && (
        <div className="agent-mode-body">
          <nav className="agent-mode-flow" aria-label={`${who} kullanıcısının çizimi`}>
            <h5>{who} kullanıcısının çizimi</h5>
            <p className="ad-meta">Salt okunur. Değişiklik gerekiyorsa {who} çizer.</p>
            <ol>
              {flowOrder(task).filter((b) => b.type !== "note").map((b) => (
                <li key={b.id}>
                  <button className={`agent-mode-flow-item ${b.id === sel ? "selected" : ""}`}
                    disabled={b.type === "end"} onClick={() => pick(b.id)}>
                    <span className="agent-mode-flow-type">{b.type === "end" ? "Bitiş" : TYPE_LABEL[b.type] || b.type}</span>
                    <span className="agent-mode-flow-name">{b.business.name || b.id}</span>
                    {b.type !== "end" && <span aria-label={b.implStatus === "ready" ? "hazır" : "yapılacak"}>
                      {b.implStatus === "ready" ? "✔" : b.implStatus === "stale" ? "↻" : "⚠"}</span>}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className="agent-mode-work">
            {note && <p className={note.ok ? "ad-ok" : "form-error"} role="status">{note.text}</p>}
            {sel === "anla" && (
              <>
                <h3>{index + 1}. Anla: {who} ne istiyor?</h3>
                <pre className="agent-mode-summary">{agentSummary(task)}</pre>
                {(task.reads || []).length > 0 && (
                  <p className="ad-meta">SAP'den okunacaklar: {(task.reads || []).map((r) =>
                    `${r.name}${r.fields.length ? ` (${r.fields.join(", ")})` : ""}`).join(" · ")}</p>
                )}
                {task.handoff?.returnedNote && <p className="ad-meta">Son geri gönderme notu: {task.handoff.returnedNote}</p>}
                <p className="agent-mode-hint">İsterseniz <b>Asistana sor</b>: talebi özetler, belirsiz noktaları çıkarır.</p>
                {!task.handoff && <p className="ad-meta">Bu ajan için açık bir talep yok; doğrudan adımlara geçebilirsiniz.</p>}
                <div className="card-links">
                  {open && takeHandoff && (
                    <Button design="Emphasized" disabled={!!busy} onClick={() => void take()}>
                      {busy === "take" ? "…" : "Anladım, üstleniyorum"}</Button>
                  )}
                  {!open && (
                    <Button design="Emphasized" onClick={() => pick(nextStep(all, "anla") || "teslim")}>Sıradaki adım →</Button>
                  )}
                  {onAsk && <Button disabled={!!busy} onClick={onAsk}>Asistana sor</Button>}
                  {task.handoff && returnHandoff && giveBack === null && (
                    <Button disabled={!!busy} onClick={() => setGiveBack("")}>Anlaşılmayan bir şey var: {who}'e geri gönder</Button>
                  )}
                </div>
                {giveBack !== null && (
                  <div className="agent-mode-giveback">
                    <textarea value={giveBack} onChange={(e) => setGiveBack(e.target.value)} maxLength={2000}
                      placeholder={`${who} neyi netleştirmeli? (ör. "Satınalmacı kim: siparişteki satınalma grubu mu?")`}
                      aria-label="Geri gönderme notu" />
                    <div className="card-links">
                      <Button design="Emphasized" disabled={!!busy || !giveBack.trim()} onClick={() => void sendBack()}>Geri gönder</Button>
                      <Button design="Transparent" onClick={() => setGiveBack(null)}>Vazgeç</Button>
                    </div>
                  </div>
                )}
              </>
            )}
            {block && (
              <>
                <h3>{index + 1}. {TYPE_LABEL[block.type] || block.type}: {block.business.name || block.id}</h3>
                <div className="agent-mode-card">
                  <h5>{who} ne istiyor</h5>
                  <p className="agent-impl-text">{block.business.text || "—"}</p>
                  {block.business.understood && <p className="ad-meta">Kontrol turunun anladığı: {block.business.understood}</p>}
                  {!!read?.fields.length && (
                    <p className="agent-mode-chips">Gereken bilgiler: {read.fields.map((f) => <span key={f} className="tag">{f}</span>)}</p>
                  )}
                  {!!read?.clarifications.length && (
                    <ul className="agent-impl-points">{read.clarifications.map((c, i) => <li key={i}>{c}</li>)}</ul>
                  )}
                  <p className="ad-meta">Sonuçlar: {(block.business.outcomes || []).map((o) => o.label).join(" · ") || "sonraki adım"}</p>
                  {devPoints.length > 0 && (
                    <>
                      <h5>Sizin için açık noktalar</h5>
                      <ul className="agent-impl-points">{devPoints.map((p) => <li key={p.id}>{p.text}</li>)}</ul>
                    </>
                  )}
                  {block.implStatus === "stale" && (
                    <p className="form-error">{who} bu adımı değiştirdi; bağlantıyı gözden geçirip yeniden kaydedin.</p>
                  )}
                </div>
                <div className="agent-mode-card">
                  <h5>Nasıl yapılacak</h5>
                  <p>{HOW[block.type] || "Bu adımın teknik bağlantısını belirleyin."}</p>
                  {proposing && <p className="ad-meta">{who} kullanıcısının yazdığından dolduruluyor…</p>}
                  {proposal && (
                    <div className="agent-mode-proposal" role="status">
                      <b>{who} kullanıcısının yazdığından dolduruldu</b>
                      {proposal.fromText.length > 0 && <>: {proposal.fromText.map((f) => FIELD_LABEL[f] || f).join(", ")}</>}.
                      {" "}Kontrol edip kaydedin.
                      {proposal.notes.map((x, i) => <div key={i} className="ad-meta">{x}</div>)}
                    </div>
                  )}
                  {kind === "class_method" && cfg && (
                    <>
                      <ol className="agent-mode-todo">
                        <li><b>Asistana sor</b>'a basın: <b>{cfg.class || businessClass(task)}</b> sınıfına <b>{cfg.method || "metot"}</b> metodunu yazar.</li>
                        <li>Asistanın kartında paketi ve request'i seçip SAP'ye yazın, aktive edin.</li>
                        <li>Aşağıda sınıf ve metot doğruysa <b>Kaydet ve sıradaki</b>.</li>
                        <li>Sınıfın testleri: <b>ABAP Unit + ATC çalıştır</b> (her sonuç için bir test metodu).</li>
                      </ol>
                      <div className="agent-mode-form">
                        <label>Sınıf<input value={cfg.class || ""} onChange={(e) => setCfg({ ...cfg, class: e.target.value.toUpperCase() })} /></label>
                        <label>Metot (işlem)<input value={cfg.method || ""} onChange={(e) => setCfg({ ...cfg, method: e.target.value })} /></label>
                      </div>
                    </>
                  )}
                  {kind === "trigger" && cfg && (() => {
                    const trig = cfg.trigger || {};
                    const at = cronTime(trig.schedule?.cron);
                    const schedule = (time: string, weekdays: boolean) =>
                      setCfg({ ...cfg, trigger: { schedule: { cron: dailyCron(time, weekdays), timezone: "Europe/Istanbul" } } });
                    return trig.mail ? (
                      <p className="ad-meta">Ajan gelen e-postayla başlıyor ({trig.mail.address || "adres yok"}); ayarı Gelişmiş'te.</p>
                    ) : (
                      <div className="agent-mode-form">
                        <div className="agent-impl-to" role="group" aria-label="Ne zaman başlar">
                          <span>Başlar</span>
                          <Button design={trig.schedule ? "Default" : "Emphasized"}
                            onClick={() => setCfg({ ...cfg, trigger: { manual: true } })}>Elle</Button>
                          <Button design={trig.schedule ? "Emphasized" : "Default"}
                            onClick={() => schedule(at?.time || "17:00", !!at?.weekdays)}>Zamanlı</Button>
                        </div>
                        {trig.schedule && (at ? (
                          <>
                            <label>Saat (Türkiye)<input type="time" value={at.time}
                              onChange={(e) => schedule(e.target.value, at.weekdays)} /></label>
                            <label className="agent-mode-check-row"><input type="checkbox" checked={at.weekdays}
                              onChange={(e) => schedule(at.time, e.target.checked)} />Yalnız hafta içi</label>
                          </>
                        ) : <p className="ad-meta">Takvim: {trig.schedule.cron} (Gelişmiş'te değiştirin).</p>)}
                      </div>
                    );
                  })()}
                  {kind === "ai_task" && cfg && (() => {
                    const before = earlierBlocks(task, block.id).filter((b) => b.type === "sap_read"
                      || (b.type === "start" && b.impl?.config?.trigger?.mail));
                    return (
                      <div className="agent-mode-form">
                        <label>Gelen veri<select value={cfg.input || ""} onChange={(e) => setCfg({ ...cfg, input: e.target.value })}>
                          <option value="">— seçin —</option>
                          {before.map((b) => <option key={b.id} value={b.id}>
                            {b.type === "start" ? "Gelen e-posta" : `SAP okuma: ${b.business.name || b.id}`}</option>)}
                        </select></label>
                        <label>Ne yapacak<textarea value={cfg.instruction || ""}
                          placeholder="ör. Dumpları açıklama ve kritiklik sütunlarıyla bir tablo yap."
                          onChange={(e) => setCfg({ ...cfg, instruction: e.target.value })} /></label>
                        <label>Gönderilecek alanlar<input value={(cfg.fields || []).join(", ")}
                          placeholder="Boş: okumanın bütün alanları"
                          onChange={(e) => setCfg({ ...cfg, fields: e.target.value.split(/[,;\s]+/).filter(Boolean) })} /></label>
                        <p className="ad-meta">Sonucu sonraki adımlara gider (ör. mailin metnine).</p>
                      </div>
                    );
                  })()}
                  {kind === "notify" && cfg && (() => {
                    const email = (cfg.channel || "email") === "email";
                    const sources = dataSources(task, block.id);
                    const src = sources.find((b) => b.id === cfg.content?.source);
                    const setSource = (id: string) => {
                      const b = sources.find((x) => x.id === id);
                      setCfg({ ...cfg, content: b ? (b.type === "ai" ? { source: b.id, as: "text" }
                        : { source: b.id, as: "attachment", title: b.business.name || b.id }) : undefined });
                    };
                    return (
                      <div className="agent-mode-form">
                        <label>Kanal<select value={cfg.channel || "email"} onChange={(e) => {
                          const channel = e.target.value;
                          const k2 = cfg.to?.kind;
                          const to = channel === "email"
                            ? (k2 === "email" || k2 === "sender" ? cfg.to : { kind: "email", emails: [] })
                            : (k2 === "email" ? { kind: "owner" } : cfg.to);
                          setCfg({ ...cfg, channel, to });
                        }}>
                          <option value="email">E-posta (monX)</option><option value="sap_mail">E-posta (SAP)</option><option value="teams">Teams</option>
                        </select></label>
                        <div className="agent-impl-to" role="group" aria-label="Alıcı">
                          <span>Alıcı</span>
                          {email ? (
                            <Button design={cfg.to?.kind === "email" ? "Emphasized" : "Default"}
                              onClick={() => setCfg({ ...cfg, to: { kind: "email", emails: cfg.to?.emails || [] } })}>E-posta adresleri</Button>
                          ) : (
                            <>
                              <Button design={cfg.to?.kind === "users" ? "Emphasized" : "Default"}
                                onClick={() => setCfg(withUsers("notify", cfg, usersOf("notify", cfg) || []))}>Kullanıcılar</Button>
                              <Button design={cfg.to?.kind === "owner" ? "Emphasized" : "Default"}
                                onClick={() => setCfg({ ...cfg, to: { kind: "owner" } })}>Ajan sahibi</Button>
                            </>
                          )}
                          {mailStart && (
                            <Button design={cfg.to?.kind === "sender" ? "Emphasized" : "Default"}
                              onClick={() => setCfg({ ...cfg, to: { kind: "sender" } })}>Maili gönderen</Button>
                          )}
                        </div>
                        {email && cfg.to?.kind === "email" && (
                          <label>Adresler<input value={(cfg.to.emails || []).join(", ")} placeholder="ad@firma.com, ..."
                            onChange={(e) => setCfg({ ...cfg, to: { kind: "email",
                              emails: e.target.value.split(/[,;]/).map((x) => x.trim()) } })} /></label>
                        )}
                        <label>Konu<input value={cfg.subject || ""} onChange={(e) => setCfg({ ...cfg, subject: e.target.value })} /></label>
                        <label>Metin<textarea value={cfg.body || ""} placeholder="ör. Merhaba, bugün alınan dumplar aşağıdadır."
                          onChange={(e) => setCfg({ ...cfg, body: e.target.value })} /></label>
                        {sources.length > 0 && (
                          <label>Gelen veri<select value={src?.id || ""} onChange={(e) => setSource(e.target.value)}>
                            {sources.map((b) => <option key={b.id} value={b.id}>
                              {b.type === "ai" ? `${b.business.name || b.id} (yapay zekâ sonucu)` : `${b.business.name || b.id} (SAP okuma)`}</option>)}
                            <option value="">Veri gönderilmesin</option>
                          </select></label>
                        )}
                        {src && (
                          <p className="ad-meta">{src.type === "ai" ? "Yapay zekânın sonucu metnin altına eklenir."
                            : "Okunan kayıtlar Excel eki olarak gider."}</p>
                        )}
                        {src && (
                          <label>Veri yoksa<input value={cfg.emptyText || ""} placeholder="ör. Bugün kayıt bulunamadı."
                            onChange={(e) => setCfg({ ...cfg, emptyText: e.target.value })} /></label>
                        )}
                      </div>
                    );
                  })()}
                  {(kind === "approval" || kind === "request") && cfg && (
                    <div className="agent-mode-form">
                      <label>Süre (saat)<input type="number" min={1} value={cfg.timeoutHours ?? 24}
                        onChange={(e) => setCfg({ ...cfg, timeoutHours: Number(e.target.value) || 24 })} /></label>
                    </div>
                  )}
                  {picked && (kind !== "notify" || cfg?.to?.kind === "users") && (
                    <UserPicker engine={engine} users={picked} onChange={(u) => setCfg(withUsers(kind, cfg, u))} />
                  )}
                  <details className="agent-mode-advanced" open={advanced} onToggle={(e) => setAdvanced((e.target as HTMLDetailsElement).open)}>
                    <summary>Gelişmiş: tür ve ayarlar (JSON)</summary>
                    <label className="agent-impl-kind">Tür
                      <select value={kind} onChange={(e) => {
                        setKind(e.target.value);
                        if (block.impl?.kind !== e.target.value) setConfig(JSON.stringify(CONFIG_HINT[e.target.value] || {}, null, 2));
                      }}>
                        {allowed.map((k) => <option key={k} value={k}>{KIND_LABEL[k] || k}</option>)}
                      </select>
                    </label>
                    <textarea className="agent-impl-config" spellCheck={false} value={config}
                      onChange={(e) => setConfig(e.target.value)} aria-label="Ayarlar (JSON)" />
                  </details>
                </div>
                <div className="card-links">
                  <Button design="Emphasized" disabled={!!busy || kind === "none"} onClick={() => void save(true)}>
                    {busy === "impl" ? "Kaydediliyor…" : "Kaydet ve sıradaki →"}</Button>
                  {["start", "ai", "notify"].includes(block.type) && (
                    <Button disabled={!!busy || proposing} onClick={() => void propose(block.id, {})}>
                      {proposing ? "Dolduruluyor…" : `${who}'in yazdığından doldur`}</Button>
                  )}
                  {onAsk && <Button disabled={!!busy} onClick={onAsk}>Asistana sor</Button>}
                  {kind === "class_method" && cfg?.class && unitRun && atcCheck && (
                    <Button disabled={!!busy} onClick={() => void quality(String(cfg.class).toUpperCase())}>
                      {busy === "quality" ? "Çalışıyor…" : "ABAP Unit + ATC çalıştır"}</Button>
                  )}
                </div>
                {kind === "class_method" && gaps.some((g) => g.block === block.id || !g.block) && (
                  <ul className="agent-impl-points">{gaps.filter((g) => g.block === block.id || !g.block)
                    .map((g, i) => <li key={i}>{g.message}</li>)}</ul>
                )}
              </>
            )}
            {sel === "teslim" && (
              <>
                <h3>{index + 1}. agent.py</h3>
                <ul className="agent-mode-check">
                  {all.filter((s) => "block" in s).map((s) => (
                    <li key={s.key}><button onClick={() => pick(s.key)}>{s.done ? "✔" : "⚠"} {s.title}</button></li>
                  ))}
                </ul>
                {gaps.length > 0 && <ul className="agent-impl-points">{gaps.map((g, i) => <li key={i}>{g.message}</li>)}</ul>}
                <p>Adımlarda bağladıklarınızdan agent.py yazılır ve kod ajanı olarak açılır: okumalar iş sınıfındaki
                  metotları çağırır, bildirim ve onaylar seçtiğiniz kişilere gider. Sonrası her zamanki gibi: kodu gözden
                  geçirin, <b>Test</b> edin, <b>Yayımla</b> deyin; yayımlanan ajanı agent.py çalıştırır.
                  {" "}Bu ajanın kod ajanı zaten varsa yeni agent.py öneri olarak gelir, kendi kodunuz ezilmez.</p>
                <div className="card-links">
                  <Button design="Emphasized" disabled={!!busy || !onCode || notReady.length > 0}
                    tooltip={notReady.length ? "Önce ⚠ işaretli adımları tamamlayın" : ""}
                    onClick={() => void writeCode()}>{busy === "code" ? "Yazılıyor…" : "agent.py'yi oluştur ve aç"}</Button>
                  {onAsk && <Button disabled={!!busy} onClick={onAsk}>Asistana kontrol ettir</Button>}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
