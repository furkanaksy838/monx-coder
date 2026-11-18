import { useEffect, useMemo, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import { Icon } from "@ui5/webcomponents-react/Icon";
import type { DeveloperServices } from "./contracts";

/**
 * SAP'deki ajanlar: the brain's autonomous agents (monx.agent/1), designed in Coder.
 * Blocks are edited with forms (start, SAP read, report, end, request) or as JSON (the rest); every change is
 * checked by the brain's validator. Dene runs the draft against SAP in the developer's own session; Yayımla needs a
 * passing Dene on the same revision (and, for SAP table reads, every table read in it).
 */

type Engine = NonNullable<DeveloperServices["engine"]>;
type Node = { id: string; type: string; name?: string; note?: string; props: Record<string, any> };
type Edge = { from: string; port: string; to: string };
type Spec = { schema: string; name: string; description: string; level: string; params: Record<string, any>; nodes: Node[]; edges: Edge[] };
type Issue = { code: string; severity: string; group: string; node?: string; field?: string; message: string };
type Draft = {
  agentId: string; rev: number; spec: Spec; layout: Record<string, any>; request: string; tables: string[];
  issues: Issue[]; checklist: { group: string; label: string; ok: boolean }[]; canTest: boolean; canEdit: boolean;
  savedBy: string; savedAt: string;
};
type Field = { name: string; label: string; type: string };
type Registry = {
  blocks: Record<string, { group: string; inputs: number; ports: string[] }>;
  datasources: Record<string, { status: string; maxRows: number; note?: string; fields: { name: string; label: string; type: string }[] }>;
  reportFormats: string[]; endReasons: string[]; limits: Record<string, number>;
  operators: { condition: Record<string, string[]>; unary: string[]; sapFilter: Record<string, string[]> };
};

export const BLOCK_LABELS: Record<string, string> = {
  start: "Başlangıç", end: "Bitiş", sap_read: "SAP okuma", ai: "Yapay zekâ", approval: "İnsan onayı",
  decision: "Karar", report: "Rapor", notify: "Bildirim", request: "İstek", note: "Not", sap_action: "SAP aksiyonu",
};
const PORT_LABELS: Record<string, string> = {
  out: "Sonra", found: "Bulundu", empty: "Boş", yes: "Evet", no: "Hayır", result: "Sonuç",
  low_confidence: "Düşük güven", invalid: "Geçersiz", approved: "Onaylandı", rejected: "Reddedildi", expired: "Süresi doldu",
  done: "Tamamlandı", failed: "Hata", skipped: "Atlandı",
};
const OP_LABELS: Record<string, string> = { "=": "=", "!=": "≠", ">": ">", ">=": "≥", "<": "<", "<=": "≤", in: "içinde" };
const AGENT_STATUS: Record<string, string> = {
  draft: "taslak", published: "yayımlandı", shadow: "gölge", live: "canlı", paused: "durduruldu",
};
const STATUS: Record<string, string> = {
  running: "Çalışıyor", waiting_sap: "SAP bekleniyor", waiting_approval: "Onay bekleniyor", succeeded: "Tamamlandı",
  failed: "Hata", cancelled: "İptal",
};

/** Fields of an SAP read block, catalog source or SAP table ("sap:EKPO" with its picked columns). */
export function readFields(props: Record<string, any>, reg: Registry | null): Field[] {
  const src = String(props?.source || "");
  if (src.startsWith("sap:"))
    return Object.entries(props.columns || {}).map(([name, c]: [string, any]) => ({ name, label: c?.label || name, type: c?.type || "text" }));
  return reg?.datasources[src]?.fields.map((f) => ({ name: f.name, label: f.label, type: f.type })) ?? [];
}

/** A new block of a type with the props the validator expects filled in. */
export function newNode(type: string, nodes: Node[]): Node {
  let n = 1;
  while (nodes.some((x) => x.id === `${type}${n}`)) n++;
  const props: Record<string, any> =
    type === "start" ? { trigger: { manual: true } }
      : type === "end" ? { outcome: "done", reason: "DONE" }
        : type === "sap_read" ? { source: "", fields: [], filters: [], maxRows: 100 }
          : type === "report" ? { source: "", format: "xlsx", title: "", columns: [] }
            : type === "request" ? { text: "" }
              : type === "sap_action" ? { action: "", params: {} }
                : {};
  return { id: `${type}${n}`, type, name: BLOCK_LABELS[type] || type, props };
}

/** Points a block's port at another block (or nowhere); one arrow per port. */
export function connect(edges: Edge[], from: string, port: string, to: string): Edge[] {
  const rest = edges.filter((e) => !(e.from === from && e.port === port));
  return to ? [...rest, { from, port, to }] : rest;
}

async function ask(engine: Engine, method: "GET" | "POST" | "PUT", path: string, body?: unknown) {
  const out = await engine(method, path, body);
  if (out.status >= 400) {
    const b = out.body || {};
    const err: any = new Error(b.message || b.error || b.code || `HTTP ${out.status}`);
    err.body = b;
    throw err;
  }
  return out.body;
}

export function AgentList({ engine, onOpen }: { engine: Engine; onOpen: (agentId: string) => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  const [templates, setTemplates] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    setError("");
    try {
      const [agents, tpls] = await Promise.all([ask(engine, "GET", "/agents"), ask(engine, "GET", "/agent-templates")]);
      setRows(Array.isArray(agents) ? agents : agents.agents ?? []);
      setTemplates(Array.isArray(tpls) ? tpls : []);
    } catch (e: any) {
      setError(e.message);
      setRows([]);
    }
  }
  useEffect(() => void load(), []);
  async function create() {
    setBusy(true);
    setError("");
    try {
      const d = await ask(engine, "POST", "/agents", from ? { templateId: from, ...(name.trim() ? { name: name.trim() } : {}) } : { name: name.trim() || "Yeni ajan" });
      setName("");
      onOpen(d.agentId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="agent-new">
        <input aria-label="Yeni ajanın adı" placeholder="Yeni ajanın adı" value={name} onChange={(e) => setName(e.target.value)} />
        <select aria-label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Boş ajan</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.origin === "builtin" ? "Hazır: " : "Şablon: "}
              {t.name}
            </option>
          ))}
        </select>
        <Button design="Emphasized" icon="add" disabled={busy} onClick={() => void create()}>
          Oluştur
        </Button>
        <Button design="Transparent" icon="refresh" accessibleName="Yenile" tooltip="Yenile" onClick={() => void load()} />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {rows === null ? (
        <div className="panel-empty"><p>Ajanlar yükleniyor…</p></div>
      ) : rows.length ? (
        rows.map((a) => (
          <article key={a.id ?? a.agentId} className="panel-card">
            <div className="card-title-row">
              <button className="card-title" onClick={() => onOpen(a.id ?? a.agentId)}>
                <strong>{a.name}</strong>
              </button>
            </div>
            <span className="card-chips">
              {a.owner && <span className="chip">{a.owner}</span>}
              <span className="chip">{AGENT_STATUS[a.status] || a.status}</span>
              {a.version ? <span className="chip">v{a.version}</span> : null}
            </span>
            <div className="card-links">
              <button onClick={() => onOpen(a.id ?? a.agentId)}>
                <Icon name="edit" />
                Tasarla ve dene
              </button>
            </div>
          </article>
        ))
      ) : (
        <div className="panel-empty">
          <Icon name="machine" />
          <p>Bu sistemde henüz ajan yok. Yukarıdan bir tane oluşturun.</p>
        </div>
      )}
    </>
  );
}

export function AgentDesigner({ engine, agentId, onClose }: { engine: Engine; agentId: string; onClose: () => void }) {
  const [reg, setReg] = useState<Registry | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [spec, setSpec] = useState<Spec | null>(null);
  const [request, setRequest] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [run, setRun] = useState<any>(null);
  const [publishNote, setPublishNote] = useState("");
  const [published, setPublished] = useState("");

  async function load() {
    try {
      const [r, d] = await Promise.all([ask(engine, "GET", "/registry/agent-blocks"), ask(engine, "GET", `/agents/${agentId}/draft`)]);
      setReg(r);
      take(d);
    } catch (e: any) {
      setError(e.message);
    }
  }
  function take(d: Draft) {
    setDraft(d);
    setSpec(d.spec);
    setRequest(d.request || "");
    setIssues(d.issues);
    setDirty(false);
  }
  useEffect(() => void load(), [agentId]);

  // live check after every change (the brain's validator, the same one Dene and Yayımla use)
  useEffect(() => {
    if (!spec || !dirty) return;
    const t = setTimeout(() => {
      ask(engine, "POST", "/specs/validate", { spec }).then((v) => setIssues(v.issues)).catch(() => {});
    }, 500);
    return () => clearTimeout(t);
  }, [spec, dirty]);

  function change(next: Spec) {
    setSpec(next);
    setDirty(true);
    setPublished("");
  }
  function setNode(id: string, patch: Partial<Node>) {
    if (!spec) return;
    change({ ...spec, nodes: spec.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  }
  function setProps(id: string, props: Record<string, any>) {
    setNode(id, { props });
  }

  async function save(): Promise<Draft | null> {
    if (!spec || !draft) return null;
    setBusy("save");
    setError("");
    try {
      const d = await ask(engine, "PUT", `/agents/${agentId}/draft`, { spec, layout: draft.layout || {}, expectedRev: draft.rev, request });
      take(d);
      return d;
    } catch (e: any) {
      setError(e.body?.code === "draft_conflict" ? `Taslak bu arada ${e.body.by} tarafından değiştirildi; yenileyin.` : e.message);
      return null;
    } finally {
      setBusy("");
    }
  }
  async function dene() {
    const d = dirty ? await save() : draft;
    if (!d) return;
    setBusy("run");
    setError("");
    setRun(null);
    try {
      setRun(await ask(engine, "POST", `/agents/${agentId}/test-runs`, {}));
    } catch (e: any) {
      if (e.body?.issues) setIssues(e.body.issues);
      setError(e.body?.code === "invalid_spec" ? "Ajanda düzeltilmesi gereken sorunlar var (Kontrol)." : e.message);
    } finally {
      setBusy("");
    }
  }
  /** The SAP action card of a Dene: approved, the call runs in SAP (in the same request) and Dene goes on. */
  async function decide(approve: boolean) {
    const card = run?.actionCard;
    if (!card) return;
    setBusy("card");
    setError("");
    try {
      setRun(approve
        ? await ask(engine, "POST", "/actions/approve", { proposalToken: card.proposalToken, sha256: card.sha256 })
        : await ask(engine, "POST", `/agent-runs/${run.runId}/action-decline`, { taskId: card.taskId }));
    } catch (e: any) {
      setError(e.body?.code === "proposal_expired" ? "Kartın süresi doldu; Dene'yi yeniden başlatın." : e.message);
    } finally {
      setBusy("");
    }
  }
  async function publish() {
    setBusy("publish");
    setError("");
    try {
      const v = await ask(engine, "POST", `/agents/${agentId}/publish`, { note: publishNote });
      setPublished(`Sürüm ${v.version} yayımlandı${v.tables?.length ? ` · okunan SAP tabloları: ${v.tables.join(", ")}` : ""}.`);
      setPublishNote("");
    } catch (e: any) {
      const b = e.body || {};
      setError(
        b.code === "test_required" ? "Önce bu taslağı Dene ile başarıyla çalıştırın."
          : b.code === "table_not_tested" ? `Bu tablolar Dene'de okunmadı: ${(b.tables || []).join(", ")}. Dene'yi bu dallara girecek şekilde çalıştırın.`
            : b.code === "note_too_short" ? `Sürüm notu en az ${reg?.limits.publishNoteMin ?? 15} karakter olmalı.`
              : b.code === "no_changes" ? "Son sürümden bu yana değişiklik yok."
                : e.message,
      );
    } finally {
      setBusy("");
    }
  }

  const byNode = useMemo(() => {
    const m: Record<string, Issue[]> = {};
    for (const i of issues) if (i.node) (m[i.node] ||= []).push(i);
    return m;
  }, [issues]);

  if (error && !spec) return <div className="agent-designer"><p className="form-error">{error}</p><Button onClick={onClose}>Kapat</Button></div>;
  if (!spec || !reg || !draft) return <div className="agent-designer"><p>Ajan yükleniyor…</p></div>;
  const errors = issues.filter((i) => i.severity === "error");
  const flowNodes = spec.nodes.filter((n) => n.type !== "note");

  return (
    <div className="agent-designer">
      <header className="ad-head">
        <Button design="Transparent" icon="nav-back" accessibleName="Geri" tooltip="Ajan listesine dön" onClick={onClose} />
        <input className="ad-name" aria-label="Ajan adı" value={spec.name} onChange={(e) => change({ ...spec, name: e.target.value })} />
        <span className={`object-state ${dirty ? "unsaved" : "saved"}`}>
          {dirty ? "Kaydedilmedi" : `Revizyon ${draft.rev} · ${draft.savedBy}`}
        </span>
        <span className="ad-actions">
          <Button design="Transparent" icon="save" disabled={!!busy || !dirty} onClick={() => void save()}>
            {busy === "save" ? "Kaydediliyor…" : "Kaydet"}
          </Button>
          <Button design="Emphasized" icon="play" disabled={!!busy || errors.length > 0} onClick={() => void dene()}
            tooltip={errors.length ? "Önce Kontrol'deki sorunları düzeltin" : "Taslağı SAP'den gerçek veriyle, kendi oturumunuzda çalıştırır"}>
            {busy === "run" ? "Çalışıyor…" : "Dene"}
          </Button>
        </span>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="ad-body">
        <section className="ad-blocks">
          <label className="ad-field">
            <span>Bu ajan ne yapsın?</span>
            <textarea rows={2} value={request} onChange={(e) => { setRequest(e.target.value); setDirty(true); }} />
          </label>
          <label className="ad-field">
            <span>Açıklama</span>
            <input value={spec.description} onChange={(e) => change({ ...spec, description: e.target.value })} />
          </label>
          {spec.nodes.map((n) => (
            <BlockCard key={n.id} node={n} spec={spec} reg={reg} engine={engine} issues={byNode[n.id] || []}
              flowNodes={flowNodes}
              onName={(name) => setNode(n.id, { name })}
              onProps={(p) => setProps(n.id, p)}
              onConnect={(port, to) => change({ ...spec, edges: connect(spec.edges, n.id, port, to) })}
              onRemove={() => change({ ...spec, nodes: spec.nodes.filter((x) => x.id !== n.id),
                edges: spec.edges.filter((e) => e.from !== n.id && e.to !== n.id) })}
            />
          ))}
          <div className="ad-add">
            <span>Blok ekle:</span>
            {Object.keys(reg.blocks).map((t) => (
              <button key={t} onClick={() => change({ ...spec, nodes: [...spec.nodes, newNode(t, spec.nodes)] })}>
                {BLOCK_LABELS[t] || t}
              </button>
            ))}
          </div>
        </section>
        <aside className="ad-side">
          <h4>Kontrol</h4>
          <ul className="ad-checklist">
            {(draft.checklist || []).map((c) => {
              const bad = errors.some((i) => i.group === c.group);
              return <li key={c.group} className={bad ? "bad" : "ok"}><Icon name={bad ? "error" : "accept"} />{c.label}</li>;
            })}
          </ul>
          {errors.filter((i) => !i.node).map((i, k) => <p key={k} className="ad-issue">{i.message}</p>)}
          {draft.tables?.length > 0 && <p className="ad-meta">Doğrudan okunan SAP tabloları: {draft.tables.join(", ")}</p>}
          <h4>Dene sonucu</h4>
          {!run ? (
            <p className="ad-meta">Dene, taslağı SAP'den gerçek veriyle kendi SAP oturumunuzda çalıştırır; e-posta gönderilmez.</p>
          ) : (
            <RunView run={run} spec={spec} busy={busy === "card"}
              onApprove={() => void decide(true)} onDecline={() => void decide(false)} />
          )}
          <h4>Yayımla</h4>
          <textarea rows={2} placeholder="Sürüm notu (ne değişti, kimin için)" value={publishNote} onChange={(e) => setPublishNote(e.target.value)} />
          <Button icon="upload-to-cloud" disabled={!!busy || dirty} onClick={() => void publish()}
            tooltip={dirty ? "Önce kaydedip deneyin" : ""}>
            {busy === "publish" ? "Yayımlanıyor…" : "Yayımla"}
          </Button>
          {published && <p className="ad-ok">{published}</p>}
        </aside>
      </div>
    </div>
  );
}

function RunView({ run, spec, busy, onApprove, onDecline }: {
  run: any; spec: Spec; busy: boolean; onApprove: () => void; onDecline: () => void;
}) {
  const names = Object.fromEntries(spec.nodes.map((n) => [n.id, n.name || BLOCK_LABELS[n.type] || n.id]));
  const card = run.actionCard;
  return (
    <div className="ad-run">
      {card && (
        <div className="ad-card" role="alertdialog" aria-label="SAP aksiyonu onayı">
          <strong>{card.title}</strong>
          {card.descr && <p>{card.descr}</p>}
          <p className="ad-meta">Onaylarsanız SAP'de sizin kullanıcınızla, tam olarak şu bilgilerle çalışır:</p>
          <table>
            <tbody>
              {card.params.map((p: any) => <tr key={p.name}><th>{p.label}</th><td>{p.value}</td></tr>)}
            </tbody>
          </table>
          <span className="ad-actions">
            <Button design="Emphasized" icon="accept" disabled={busy} onClick={onApprove}>{busy ? "Çalışıyor…" : "Onayla"}</Button>
            <Button design="Transparent" icon="decline" disabled={busy} onClick={onDecline}>Reddet</Button>
          </span>
        </div>
      )}
      <p className={`ad-run-status ${run.status}`}>
        {STATUS[run.status] || run.status}
        {run.outcome ? ` · ${run.outcome}` : ""}
        {run.reason ? ` · ${run.reason}` : ""}
      </p>
      <ol>
        {(run.steps || []).map((s: any) => {
          const rows = s.output?.rows;
          return (
            <li key={s.seq} className={s.status}>
              <strong>{names[s.nodeId] || s.nodeId}</strong> · {s.status}
              {s.port ? ` → ${PORT_LABELS[s.port] || s.port}` : ""}
              {typeof s.output?.rowCount === "number" && ` · ${s.output.rowCount} satır`}
              {s.status === "failed" && s.detail && <pre>{JSON.stringify(s.detail, null, 1)}</pre>}
              {Array.isArray(rows) && rows.length > 0 && (
                <table>
                  <thead><tr>{Object.keys(rows[0]).map((k) => <th key={k}>{k}</th>)}</tr></thead>
                  <tbody>{rows.slice(0, 10).map((r: any, i: number) => <tr key={i}>{Object.values(r).map((v: any, j) => <td key={j}>{String(v ?? "")}</td>)}</tr>)}</tbody>
                </table>
              )}
              {s.output?.summary && <p>{s.output.summary}</p>}
            </li>
          );
        })}
      </ol>
      {run.files?.length > 0 && <p className="ad-meta">Dosyalar: {run.files.map((f: any) => f.name).join(", ")}</p>}
    </div>
  );
}

function BlockCard({ node, spec, reg, engine, issues, flowNodes, onName, onProps, onConnect, onRemove }: {
  node: Node; spec: Spec; reg: Registry; engine: Engine; issues: Issue[]; flowNodes: Node[];
  onName: (name: string) => void; onProps: (p: Record<string, any>) => void;
  onConnect: (port: string, to: string) => void; onRemove: () => void;
}) {
  const ports = reg.blocks[node.type]?.ports ?? [];
  const p = node.props || {};
  return (
    <article className={`ad-block ${issues.some((i) => i.severity === "error") ? "bad" : ""}`}>
      <div className="ad-block-head">
        <span className="ad-type">{BLOCK_LABELS[node.type] || node.type}</span>
        <input aria-label="Blok adı" value={node.name || ""} onChange={(e) => onName(e.target.value)} />
        <Button design="Transparent" icon="delete" accessibleName="Bloğu sil" tooltip="Bloğu sil" onClick={onRemove} />
      </div>
      {node.type === "start" && <StartForm p={p} onProps={onProps} />}
      {node.type === "sap_read" && <SapReadForm p={p} reg={reg} engine={engine} onProps={onProps} />}
      {node.type === "report" && <ReportForm p={p} reg={reg} spec={spec} onProps={onProps} />}
      {node.type === "end" && <EndForm p={p} reg={reg} onProps={onProps} />}
      {node.type === "request" && (
        <label className="ad-field">
          <span>İstek (geliştirici gerçek bloklara dönüştürür)</span>
          <textarea rows={2} value={p.text || ""} onChange={(e) => onProps({ ...p, text: e.target.value })} />
        </label>
      )}
      {node.type === "sap_action" && <SapActionForm p={p} engine={engine} onProps={onProps} />}
      {!["start", "sap_read", "report", "end", "request", "sap_action"].includes(node.type) && <JsonForm p={p} onProps={onProps} />}
      {ports.length > 0 && (
        <div className="ad-ports">
          {ports.map((port) => (
            <label key={port}>
              <span>{PORT_LABELS[port] || port} →</span>
              <select value={spec.edges.find((e) => e.from === node.id && e.port === port)?.to || ""}
                onChange={(e) => onConnect(port, e.target.value)}>
                <option value="">bağlı değil</option>
                {flowNodes.filter((n) => n.id !== node.id && n.type !== "start").map((n) => (
                  <option key={n.id} value={n.id}>{n.name || n.id}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {issues.map((i, k) => <p key={k} className="ad-issue">{i.message}</p>)}
    </article>
  );
}

/** SAP aksiyonu: one of the user's SAP actions (YCL_MONX_ACTION); its IMPORTING parameters come from SAP. Values may
 * use {{...}} (e.g. {{steps.read.rowCount}}, {{run.today}}). Whether a card is asked is SAP's record, not this form. */
function SapActionForm({ p, engine, onProps }: { p: any; engine: Engine; onProps: (p: any) => void }) {
  const [actions, setActions] = useState<any[] | null>(null);
  const [sig, setSig] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    ask(engine, "GET", "/sap-actions").then((b) => setActions(b.actions || [])).catch((e) => { setActions([]); setMsg(e.message); });
  }, []);
  useEffect(() => {
    if (!p.action) return setSig([]);
    ask(engine, "GET", `/sap-actions/${p.action}`)
      .then((b) => { setSig((b.signature || []).filter((s: any) => s.kind === "importing")); setMsg(b.signatureError || ""); })
      .catch((e) => setMsg(e.message));
  }, [p.action]);
  const chosen = actions?.find((a) => a.id === p.action);
  return (
    <div className="ad-grid">
      <label className="ad-field"><span>Aksiyon</span>
        <select value={p.action || ""} onChange={(e) => {
          const a = actions?.find((x) => x.id === e.target.value);
          onProps({ action: e.target.value, title: a?.title || "", needsApproval: !!a?.needsApproval, params: {} });
        }}>
          <option value="">{actions === null ? "Yükleniyor…" : "Seçin"}</option>
          {(actions || []).map((a) => <option key={a.id} value={a.id}>{a.title}{a.needsApproval ? " (onaylı)" : ""}</option>)}
        </select></label>
      {chosen && <small className="ad-meta">{chosen.descr} · {chosen.className}=&gt;{chosen.methodName}</small>}
      {sig.map((s) => (
        <label key={s.name} className="ad-field"><span>{chosen?.params?.[s.name] || s.text || s.name}{s.optional ? "" : " *"} <em>{s.type}</em></span>
          <input value={p.params?.[s.name] ?? ""} placeholder={s.abapType === "D" ? "2026-11-19 ya da {{run.today}}" : ""}
            onChange={(e) => onProps({ ...p, params: { ...(p.params || {}), [s.name]: e.target.value } })} /></label>
      ))}
      {msg && <small className="ad-issue">{msg}</small>}
    </div>
  );
}

function StartForm({ p, onProps }: { p: any; onProps: (p: any) => void }) {
  const trig = p.trigger || {};
  const sched = trig.schedule;
  return (
    <div className="ad-grid">
      <label className="ad-check"><input type="checkbox" checked={!!trig.manual}
        onChange={(e) => onProps({ ...p, trigger: { ...trig, manual: e.target.checked } })} />Elle başlatılabilir</label>
      <label className="ad-check"><input type="checkbox" checked={!!sched}
        onChange={(e) => onProps({ ...p, trigger: { ...trig, schedule: e.target.checked ? { cron: "0 8 * * 1-5", timezone: "Europe/Istanbul" } : undefined } })} />Takvimle</label>
      {sched && (
        <>
          <label className="ad-field"><span>Cron</span>
            <input value={sched.cron} onChange={(e) => onProps({ ...p, trigger: { ...trig, schedule: { ...sched, cron: e.target.value } } })} /></label>
          <label className="ad-field"><span>Saat dilimi</span>
            <input value={sched.timezone} onChange={(e) => onProps({ ...p, trigger: { ...trig, schedule: { ...sched, timezone: e.target.value } } })} /></label>
        </>
      )}
    </div>
  );
}

function SapReadForm({ p, reg, engine, onProps }: { p: any; reg: Registry; engine: Engine; onProps: (p: any) => void }) {
  const isTable = String(p.source || "").startsWith("sap:");
  const [table, setTable] = useState(isTable ? p.source.slice(4) : "");
  const [catalog, setCatalog] = useState<any[] | null>(null);
  const [msg, setMsg] = useState("");
  const fields = readFields(p, reg);
  async function pick() {
    setMsg("Alanlar SAP'den okunuyor…");
    try {
      const out = await ask(engine, "GET", `/agent-values/tables/${encodeURIComponent(table.trim().toUpperCase())}/fields`);
      setCatalog(out.fields);
      setMsg(`${out.fields.length} alan. Okunacak alanları seçin.`);
    } catch (e: any) {
      setMsg(e.body?.code === "table_not_allowed" ? "Bu tablo ajanlara kapalı (hassas veri)." : e.body?.code === "table_not_found" ? "Tablo bulunamadı." : e.message);
    }
  }
  function toggleColumn(f: any, on: boolean) {
    const cols = { ...(p.columns || {}) };
    if (on) cols[f.key] = { type: f.type, label: f.text };
    else delete cols[f.key];
    const chosen = Object.keys(cols);
    onProps({ ...p, source: `sap:${table.trim().toUpperCase()}`, columns: cols, fields: (p.fields || []).filter((x: string) => chosen.includes(x)).concat(on ? [f.key] : []),
      filters: (p.filters || []).filter((x: any) => chosen.includes(x.field)) });
  }
  const opsFor = (field: string) => reg.operators.sapFilter[fields.find((f) => f.name === field)?.type || ""] || [];
  return (
    <div className="ad-grid">
      <label className="ad-field"><span>Kaynak</span>
        <select value={isTable ? "__table" : p.source || ""} onChange={(e) => {
          const v = e.target.value;
          onProps(v === "__table" ? { ...p, source: "sap:", columns: {}, fields: [], filters: [] } : { source: v, fields: [], filters: [], maxRows: p.maxRows || 100 });
        }}>
          <option value="">Seçin</option>
          {Object.entries(reg.datasources).map(([id, d]) => (
            <option key={id} value={id}>{id}{d.status !== "verified" ? " (doğrulanmadı)" : ""}</option>
          ))}
          <option value="__table">SAP tablosu…</option>
        </select>
      </label>
      {isTable && (
        <div className="ad-table-pick">
          <input aria-label="SAP tablosu" placeholder="Tablo, ör. EKPO" value={table} onChange={(e) => setTable(e.target.value)} />
          <Button disabled={!/^[A-Za-z][A-Za-z0-9_]{1,29}$/.test(table.trim())} onClick={() => void pick()}>Alanları getir</Button>
          {msg && <small>{msg}</small>}
          {catalog && (
            <div className="ad-columns">
              {catalog.map((f) => (
                <label key={f.key} className="ad-check" title={`${f.sapType} ${f.length ?? ""}`}>
                  <input type="checkbox" checked={!!p.columns?.[f.key]} onChange={(e) => toggleColumn(f, e.target.checked)} />
                  {f.key} · {f.text} <em>{f.type}</em>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {!isTable && fields.length > 0 && (
        <div className="ad-columns">
          {fields.map((f) => (
            <label key={f.name} className="ad-check">
              <input type="checkbox" checked={(p.fields || []).includes(f.name)}
                onChange={(e) => onProps({ ...p, fields: e.target.checked ? [...(p.fields || []), f.name] : (p.fields || []).filter((x: string) => x !== f.name) })} />
              {f.label} <em>{f.type}</em>
            </label>
          ))}
        </div>
      )}
      {isTable && fields.length > 0 && <small className="ad-meta">Okunacak: {(p.fields || []).join(", ") || "-"}</small>}
      <div className="ad-filters">
        <span>Filtreler (en az bir)</span>
        {(p.filters || []).map((f: any, k: number) => {
          const ftype = fields.find((x) => x.name === f.field)?.type;
          const set = (patch: any) => onProps({ ...p, filters: p.filters.map((x: any, j: number) => (j === k ? { ...x, ...patch } : x)) });
          return (
            <div key={k} className="ad-filter">
              <select value={f.field || ""} onChange={(e) => set({ field: e.target.value, op: opsFor(e.target.value)[0] || "=" })}>
                <option value="">Alan</option>
                {fields.map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}
              </select>
              <select value={f.op || ""} onChange={(e) => set({ op: e.target.value })}>
                {opsFor(f.field).map((o) => <option key={o} value={o}>{OP_LABELS[o] || o}</option>)}
              </select>
              {ftype === "date" ? (
                <select value={f.value?.kind === "relative_date" ? String(f.value.days) : "const"}
                  onChange={(e) => set({ value: e.target.value === "const" ? { kind: "const", value: "" } : { kind: "relative_date", days: Number(e.target.value) } })}>
                  <option value="0">bugün</option>
                  <option value="-7">7 gün önce</option>
                  <option value="-30">30 gün önce</option>
                  <option value="-90">90 gün önce</option>
                  <option value="const">tarih gir</option>
                </select>
              ) : null}
              {(ftype !== "date" || f.value?.kind === "const") && (
                <input placeholder={ftype === "date" ? "2026-11-18" : f.op === "in" ? "virgülle ayırın" : "değer"}
                  value={Array.isArray(f.value?.value) ? f.value.value.join(",") : f.value?.value ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = ["number", "quantity", "amount"].includes(ftype || "");
                    const value = f.op === "in" ? raw.split(",").map((x) => x.trim()).filter(Boolean)
                      : num && raw.trim() !== "" && !isNaN(Number(raw)) ? Number(raw) : raw;
                    set({ value: { kind: "const", value } });
                  }} />
              )}
              <Button design="Transparent" icon="decline" accessibleName="Filtreyi sil" onClick={() => onProps({ ...p, filters: p.filters.filter((_: any, j: number) => j !== k) })} />
            </div>
          );
        })}
        <button className="ad-link" disabled={!fields.length}
          onClick={() => onProps({ ...p, filters: [...(p.filters || []), { field: "", op: "=", value: { kind: "const", value: "" } }] })}>+ Filtre ekle</button>
      </div>
      <label className="ad-field"><span>En fazla satır</span>
        <input type="number" min={1} value={p.maxRows ?? 100} onChange={(e) => onProps({ ...p, maxRows: Number(e.target.value) })} /></label>
    </div>
  );
}

function ReportForm({ p, reg, spec, onProps }: { p: any; reg: Registry; spec: Spec; onProps: (p: any) => void }) {
  const sources = spec.nodes.filter((n) => n.type === "sap_read");
  const src = sources.find((n) => n.id === p.source);
  const cols = src ? readFields(src.props, reg).filter((f) => (src.props.fields || []).includes(f.name)) : [];
  return (
    <div className="ad-grid">
      <label className="ad-field"><span>Kaynak</span>
        <select value={p.source || ""} onChange={(e) => onProps({ ...p, source: e.target.value, columns: [] })}>
          <option value="">Seçin</option>
          {sources.map((n) => <option key={n.id} value={n.id}>{n.name || n.id}</option>)}
        </select></label>
      <label className="ad-field"><span>Biçim</span>
        <select value={p.format || "xlsx"} onChange={(e) => onProps({ ...p, format: e.target.value })}>
          {reg.reportFormats.map((f) => <option key={f} value={f}>{f}</option>)}
        </select></label>
      <label className="ad-field"><span>Başlık</span>
        <input value={p.title || ""} placeholder="Geciken siparişler {{run.today}}" onChange={(e) => onProps({ ...p, title: e.target.value })} /></label>
      <label className="ad-field"><span>Dosya adı</span>
        <input value={p.fileName || ""} placeholder="geciken-{{run.today}}" onChange={(e) => onProps({ ...p, fileName: e.target.value })} /></label>
      {cols.length > 0 && (
        <div className="ad-columns">
          <span>Kolonlar</span>
          {cols.map((f) => (
            <label key={f.name} className="ad-check">
              <input type="checkbox" checked={(p.columns || []).includes(f.name)}
                onChange={(e) => onProps({ ...p, columns: e.target.checked ? [...(p.columns || []), f.name] : (p.columns || []).filter((x: string) => x !== f.name) })} />
              {f.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function EndForm({ p, reg, onProps }: { p: any; reg: Registry; onProps: (p: any) => void }) {
  return (
    <div className="ad-grid">
      <label className="ad-field"><span>Sonuç</span>
        <select value={p.outcome || "done"} onChange={(e) => onProps({ ...p, outcome: e.target.value })}>
          <option value="done">tamamlandı</option>
          <option value="skipped">atlandı</option>
          <option value="rejected">reddedildi</option>
        </select></label>
      <label className="ad-field"><span>Neden</span>
        <select value={p.reason || "DONE"} onChange={(e) => onProps({ ...p, reason: e.target.value })}>
          {reg.endReasons.map((r) => <option key={r} value={r}>{r}</option>)}
        </select></label>
    </div>
  );
}

function JsonForm({ p, onProps }: { p: any; onProps: (p: any) => void }) {
  const [text, setText] = useState(JSON.stringify(p, null, 2));
  const [bad, setBad] = useState(false);
  return (
    <label className="ad-field">
      <span>Ayarlar (JSON){bad ? " · geçersiz JSON" : ""}</span>
      <textarea className="ad-json" rows={6} value={text} onChange={(e) => {
        setText(e.target.value);
        try {
          onProps(JSON.parse(e.target.value));
          setBad(false);
        } catch {
          setBad(true);
        }
      }} />
    </label>
  );
}
