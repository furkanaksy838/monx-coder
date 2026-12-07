import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import type { DeveloperServices } from "./contracts";

/**
 * MONX Coder "ajan uygulama" modu (Devir 2, 4 Dec 2026; monX-Beyin docs/agents/devir-2-furkan.md): the developer
 * writes the technical layer of an agent the business user sent. Every block shows its business text (read-only),
 * what the checker understood, the developer's open points and its implementation; the implementation is written
 * block by block (PUT agents/{id}/impl/blocks/{blockId}). Test inputs, Dene and Yayına hazır are here too. The Coder
 * assistant proposes implementations and writes the agent's business class when a block needs one (class_method).
 */

type Engine = NonNullable<DeveloperServices["engine"]>;
type UnitAlertLike = { severity: string };

const STATUS: Record<string, string> = { ready: "Hazır", none: "Yok", stale: "Güncel değil" };
const KIND_LABEL: Record<string, string> = {
  class_method: "İş sınıfı metodu", catalog_source: "Katalog kaynağı", table_read: "Tablo okuma",
  catalog_action: "Katalog aksiyonu", ai_task: "Yapay zekâ adımı", condition: "Koşul", approval: "İnsan onayı",
  request: "Bilgi isteği", notify: "Bildirim", report: "Rapor", trigger: "Tetik", none: "Uygulama yok",
};
/** A starting point per implementation kind (the technical editor's settings). */
const CONFIG_HINT: Record<string, unknown> = {
  table_read: { source: "sap:EKKO", fields: ["EBELN"], filters: [], maxRows: 100 },
  catalog_source: { source: "", fields: [], filters: [], maxRows: 100 },
  class_method: { class: "YCL_MONX_A000000_V1", method: "", input: {} },
  catalog_action: { action: "", params: {} },
  ai_task: { task: "summarize", input: "", fields: [], instruction: "", minConfidence: 0.8 },
  condition: { condition: { left: "", op: "not_empty" } },
  approval: { approvers: [], timeoutHours: 24, message: "" },
  request: { from: [], timeoutHours: 24, form: [] },
  notify: { channel: "email", to: { kind: "owner" }, subject: "", body: "" },
  report: { source: "", format: "xlsx", title: "", columns: [] },
  trigger: { trigger: { manual: true } },
};

/** Devir 3: the read decision order (replaces Devir 2's) with the admin's table_read allowlist as the brain has it. */
function readOrder(tables: Record<string, { fields?: string[]; org?: { field: string; object: string }[] }>): string {
  const names = Object.keys(tables);
  const list = names.length
    ? names.map((t) => `${t} (alanlar: ${(tables[t].fields || []).join(", ") || "-"}; yetki: ` +
        `${(tables[t].org || []).map((m) => `${m.field}→${m.object}`).join(", ") || "-"})`).join("; ")
    : "boş";
  return "Okuma için karar sırası: 1) katalogda tam uyumlu, onaylı ortak kaynak varsa catalog_source. " +
    "2) S/4HANA'da hedef sürümde desteklenen, DCL'i olumlu ve olumsuz kullanıcıyla sınanmış yayımlanmış bir CDS " +
    "görünümü ya da API varsa önce kataloga alınmasını öner, sonra catalog_source. 3) table_read yalnız yöneticinin " +
    "izin listesindeki tablo ve alanlarda ve organizasyon yetkisi eşlemesi olan tabloda; tablo erişim yetkisi tek " +
    `başına yetmez. İzin listesi: ${list}. Liste dışında kayıt 422 table_read_not_allowed döner. 4) Aksi halde ` +
    "class_method: ajanın iş sınıfında, yetki kontrolünü (AUTHORITY-CHECK) metodun içinde yapan bir metot.\n";
}

type UserValue = { key: string; text: string };
const USERS_MAX = 10;
const PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,11}$/;

/** Where an implementation keeps its SAP users: approvers, the people asked, the notification's recipients. Devir 2,
 * Mert's update (4 Dec 2026): these are SAP users picked with F4, never a role. null: the kind has none. */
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
      if (PREFIX_RE.test(text)) {                // the first list is 100 users: search the user names too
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

export function AgentImplDialog({ agentId, engine, onClose, onAsk, unitRun, atcCheck }: {
  agentId: string;
  engine: Engine;
  onClose: () => void;
  /** The Coder assistant: a proposal for one block (or the business class) from its business text. */
  onAsk?: (text: string) => void;
  /** Eclipse's ABAP Unit and ATC on the business class (the quality gate of Yayına hazır, Devir 2). */
  unitRun?: DeveloperServices["unitRun"];
  atcCheck?: DeveloperServices["atcCheck"];
}) {
  const [task, setTask] = useState<any>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<string>("");
  const [tab, setTab] = useState<"blocks" | "inputs">("blocks");
  const [kind, setKind] = useState("");
  const [config, setConfig] = useState("");
  const [inputs, setInputs] = useState("");
  const [saved, setSaved] = useState<any[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [run, setRun] = useState<any>(null);

  async function load(keep?: string) {
    const r = await engine("GET", `/agents/${agentId}/handoff`);
    if (r.status >= 300) {
      setError(r.body?.message || r.body?.code || `HTTP ${r.status}`);
      return;
    }
    setTask(r.body);
    // Devir 3: the test set (scenarios) replaces the sample inputs
    const t = await engine("GET", `/agents/${agentId}/tests`);
    setSaved(t.status < 300 ? (t.body.tests || []) : []);
    setInputs(JSON.stringify(t.status < 300 ? (t.body.tests || []) : [], null, 2));
    const first = keep || r.body.notReady?.[0]?.block || r.body.document?.blocks?.[0]?.id || "";
    pick(first, r.body);
  }
  useEffect(() => { void load(); }, [agentId]);

  const blocks: any[] = task?.document?.blocks || [];
  const block = useMemo(() => blocks.find((b) => b.id === sel), [blocks, sel]);
  const changed = new Set<string>([...(task?.diff?.added || []), ...(task?.diff?.changed || [])]);
  const devPoints: any[] = (task?.developerPoints || []).filter((p: any) => p.block === sel);
  const allowed: string[] = block ? task?.implKinds?.[block.type] || [] : [];
  const cfg = useMemo(() => {
    try {
      return JSON.parse(config || "{}");
    } catch {
      return null;
    }
  }, [config]);
  const picked = cfg ? usersOf(kind, cfg) : null;
  const mailStart = !!blocks.find((b) => b.type === "start")?.impl?.config?.trigger?.mail;
  const setCfg = (next: any) => setConfig(JSON.stringify(next, null, 2));

  function pick(id: string, t = task) {
    setSel(id);
    setNote(null);
    const b = (t?.document?.blocks || []).find((x: any) => x.id === id);
    if (!b) return;
    const k = b.impl?.kind && b.impl.kind !== "none" ? b.impl.kind : (t?.implKinds?.[b.type] || [])[0] || "none";
    setKind(k);
    const cfg = b.impl?.kind && b.impl.kind !== "none" ? b.impl.config : CONFIG_HINT[k] || {};
    setConfig(JSON.stringify(cfg, null, 2));
  }

  async function saveImpl() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(config || "{}");
    } catch {
      setNote({ ok: false, text: "Uygulama ayarı geçerli bir JSON değil." });
      return;
    }
    setBusy("impl");
    try {
      const r = await engine("PUT", `/agents/${agentId}/impl/blocks/${sel}`, { kind, config: parsed });
      if (r.status >= 300) {
        setNote({ ok: false, text: r.body?.message || r.body?.code || `HTTP ${r.status}` });
        return;
      }
      const issues = (r.body.issues || []).map((i: any) => i.message).join(" · ");
      setNote({ ok: !issues, text: issues ? `Kaydedildi; kontrol: ${issues}` : "Kaydedildi; blok hazır." });
      await load(sel);
    } finally {
      setBusy("");
    }
  }

  /** Devir 3: each scenario is saved on its own (PUT when it exists, POST when new); the brain checks it. */
  async function saveInputs() {
    let parsed: any[];
    try {
      parsed = JSON.parse(inputs || "[]");
      if (!Array.isArray(parsed)) throw new Error();
    } catch {
      setNote({ ok: false, text: "Senaryolar geçerli bir JSON listesi değil." });
      return;
    }
    setBusy("inputs");
    try {
      const have = new Set(saved.map((t) => t.id));
      for (const sc of parsed) {
        const r = have.has(sc?.id)
          ? await engine("PUT", `/agents/${agentId}/tests/${sc.id}`, sc)
          : await engine("POST", `/agents/${agentId}/tests`, sc);
        if (r.status >= 300) {
          setNote({ ok: false, text: `${sc?.name || sc?.id || "senaryo"}: ${r.body?.message || r.body?.code || `HTTP ${r.status}`}` });
          return;
        }
      }
      setNote({ ok: true, text: "Senaryolar kaydedildi." });
      await load(sel);
    } finally {
      setBusy("");
    }
  }

  /** Devir 3: the brain writes scenarios from the flow (outcomes, approvals, repeat windows); saved by the developer. */
  async function suggestInputs() {
    setBusy("suggest");
    setNote(null);
    try {
      const r = await engine("POST", `/agents/${agentId}/tests/suggest`, {});
      if (r.status >= 300) {
        setNote({ ok: false, text: r.body?.message || r.body?.code || `HTTP ${r.status}` });
        return;
      }
      setInputs(JSON.stringify(r.body.tests || [], null, 2));
      setNote({ ok: true, text: `Asistan ${(r.body.tests || []).length} senaryo yazdı; gözden geçirip kaydedin.` });
    } finally {
      setBusy("");
    }
  }
  const asked = useRef(false);
  useEffect(() => {
    // the first time the tab opens on an agent without sample inputs, the assistant writes them
    if (tab === "inputs" && task && !saved.length && !asked.current && (inputs || "[]").trim() === "[]") {
      asked.current = true;
      void suggestInputs();
    }
  }, [tab, task]);

  async function dryRun(inputId?: string) {
    setBusy("dry");
    setRun(null);
    try {
      const r = await engine("POST", `/agents/${agentId}/dry-run`, inputId ? { inputId } : {});
      if (r.status >= 300) {
        const waiting = (r.body?.blocks || []).map((b: any) => `${b.name} (${STATUS[b.implStatus] || b.implStatus})`).join(", ");
        setNote({ ok: false, text: waiting ? `Önce bu blokları uygulayın: ${waiting}` : r.body?.message || r.body?.code || `HTTP ${r.status}` });
        return;
      }
      setRun(r.body);
      setNote({ ok: true, text: `Dene başladı (${r.body.status}).` });
    } finally {
      setBusy("");
    }
  }

  /** ABAP Unit + ATC on the business class; the brain keeps the result and names what is missing (every outcome has
   * a test method <op>_<outcome>, ATC without errors and warnings). */
  async function quality(cls: string) {
    if (!unitRun || !atcCheck) return;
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
        setNote({ ok: false, text: r.body?.message || r.body?.code || `HTTP ${r.status}` });
        return;
      }
      const gaps: any[] = r.body.qualityGaps || [];
      setNote(gaps.length ? { ok: false, text: `Eksik: ${gaps.map((g) => g.message).join(" · ")}` }
        : { ok: true, text: `${cls}: ABAP Unit her sonucu kapsıyor, ATC temiz.` });
      await load(sel);
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy("");
    }
  }

  async function shadow() {
    setBusy("shadow");
    try {
      const r = await engine("POST", `/agents/${agentId}/shadow`, {});
      setNote(r.status < 300
        ? { ok: true, text: `Version ${r.body.version} gölgede. İş sahibi gölge sonuçlarını görüp yayımlar.` }
        : { ok: false, text: r.body?.code === "test_required" ? "Önce bu taslakta başarılı bir Dene gerekiyor."
          : r.body?.code === "quality_required" ? `Önce kalite: ${(r.body.gaps || []).map((g: any) => g.message).join(" · ")}`
          : r.body?.message || r.body?.code || `HTTP ${r.status}` });
    } finally {
      setBusy("");
    }
  }

  function ask() {
    if (!onAsk || !block) return;
    const outcomes = (block.business.outcomes || []).map((o: any) => `${o.label} (${o.id})`).join(", ") || "sonraki adım";
    const pts = devPoints.map((p) => `- ${p.text}`).join("\n");
    onAsk(
      `Ajan "${task?.name}" (${agentId}), blok "${block.business.name}" (${block.id}, tür ${block.type}).\n` +
      `İş metni: ${block.business.text || "(boş)"}\n` +
      `Sonuçlar: ${outcomes}\nİzinli uygulama türleri: ${allowed.join(", ")}\n` +
      (pts ? `Geliştirici açık noktaları:\n${pts}\n` : "") +
      (task?.handoff?.note ? `Geliştiriciye not: ${task.handoff.note}\n` : "") +
      (allowed.some((k) => ["approval", "request", "notify"].includes(k))
        ? "Onaycılar ve alıcılar SAP kullanıcısıdır, rol kullanma: iş metnindeki kişi ya da ekip adına göre SAP'de " +
          "kullanıcıları bul (USER_ADDR: BNAME, NAME_TEXTC) ve öner; geliştirici F4 ile onaylar. Süre metinde yoksa 24 " +
          "saat. Bildirimde alıcı {kind: users, users: [...]}, {kind: owner} ya da e-postayla başlayan ajanda " +
          "{kind: sender}; metinde tırnak içinde verilen ifade aynen kullanılır.\n" : "") +
      (block.type === "sap_read" ? readOrder(task?.tableReads || {}) : "") +
      (block.implStatus === "stale" && block.impl?.kind === "class_method"
        ? "Sınıf version kuralı: iş metnindeki değişiklik teknik davranışı değiştirmiyorsa ABAP yazma ve yeni sınıf " +
          "version'ı açma; mevcut impl'i aynen kaydet (builtForHash güncellenir). Yeni sınıf version'ı " +
          "(YCL_MONX_A<ajan no>_V<n+1>) yalnız sınıfın kodu değişecekse açılır.\n" : "") +
      "Bu bloğun uygulamasını öner: önce katalogda uygun ortak kaynak ya da aksiyon var mı bak; okuma bloğunda " +
      "yukarıdaki karar sırasına uy; aksi halde ajanın iş sınıfına (YCL_MONX_A<ajan no>_V<version>; YIF_MONX_ACTION ve " +
      "YIF_MONX_AGENT_OPS; şablon: monX-Beyin docs/agents/is-sinifi-sablonu.abap) bu blok için bir işlem ekle: DESCRIBE'da " +
      "id ve kind (read/write), VALIDATE, RUN bloğun her sonucunu (sonuç id'si) döner; SIMULATE kipinde hiçbir şey " +
      "yazmaz; COMMIT, RFC, e-posta yok (dispatcher commit eder); 7.40 sözdizimi. Sonuçta bu bloğa yazılacak impl'i " +
      "{kind, config} JSON olarak ver; class_method için config {class, method: işlem id'si, input: {ad: değer ya da " +
      "{{steps.<blok>.<alan>}}}}. İş sınıfına yerel test sınıfı da yaz: bloğun her sonucu için <işlem>_<sonuç> adlı " +
      "(en çok 30 karakter) bir test metodu; ATC'de hata ve uyarı kalmasın (Yayına hazır buna bağlı).",
    );
  }

  const counts = task?.document?.implSummary || {};
  return (
    <div className="action-card-overlay agent-ops-overlay" role="dialog" aria-modal="true" aria-label="Ajan uygulama">
      <div className="agent-ops agent-impl">
        <header className="agent-ops-head">
          <strong>Ajan uygulama · {task?.name || agentId}</strong>
          <span className="ad-actions">
            <Button design="Transparent" icon="decline" accessibleName="Kapat" onClick={onClose} />
          </span>
        </header>
        {error && <p className="form-error" role="alert">{error}</p>}
        {task && (
          <div className="agent-impl-sub">
            İş katmanı Version {task.businessRev} · {task.handoff ? `talep ${task.handoff.status}` : "talep yok"} ·
            {" "}Hazır {counts.ready || 0} · Yok {counts.none || 0} · Güncel değil {counts.stale || 0}
            <span className="ad-actions">
              <Button disabled={!!busy} onClick={() => void dryRun()}>{busy === "dry" ? "Çalışıyor…" : "Dene"}</Button>
              <Button design="Emphasized" disabled={!!busy || (task.notReady || []).length > 0 || (task.qualityGaps || []).length > 0}
                tooltip={(task.notReady || []).length ? "Bütün bloklar hazır olmalı"
                  : (task.qualityGaps || []).length ? "İş sınıfında ABAP Unit ve ATC eksik" : "Gölge kipine al"}
                onClick={() => void shadow()}>{busy === "shadow" ? "…" : "Yayına hazır"}</Button>
            </span>
          </div>
        )}
        {task?.handoff?.note && <p className="ad-meta agent-impl-note">Geliştiriciye not: {task.handoff.note}</p>}
        <nav className="agent-ops-tabs">
          <button className={tab === "blocks" ? "selected" : ""} onClick={() => setTab("blocks")}>Bloklar</button>
          <button className={tab === "inputs" ? "selected" : ""} onClick={() => setTab("inputs")}>Senaryolar</button>
        </nav>
        {note && <p className={note.ok ? "ad-ok" : "form-error"} role="status">{note.text}</p>}
        {run && (
          <p className="ad-meta">Dene koşusu {run.id}: {run.status}{run.reason ? ` · ${run.reason}` : ""}
            {run.inputId ? ` · girdi ${run.inputId}` : ""}</p>
        )}
        {tab === "blocks" ? (
          <div className="agent-impl-body">
            <ul className="agent-impl-list" aria-label="Bloklar">
              {blocks.map((b) => (
                <li key={b.id}>
                  <button className={`agent-impl-item ${b.id === sel ? "selected" : ""}`} onClick={() => pick(b.id)}>
                    <span className="agent-impl-name">{b.business.name || b.id}</span>
                    <span className={`object-status ${b.implStatus === "ready" ? "positive" : b.implStatus === "stale" ? "critical" : "neutral"}`}>
                      {STATUS[b.implStatus] || b.implStatus}</span>
                    {changed.has(b.id) && <span className="tag">değişti</span>}
                  </button>
                </li>
              ))}
            </ul>
            {block ? (
              <section className="agent-impl-detail">
                <h5>İş tarafı (salt okunur)</h5>
                <p className="agent-impl-text">{block.business.text || "—"}</p>
                {block.business.understood && <p className="ad-meta">Asistanın anladığı: {block.business.understood}</p>}
                <p className="ad-meta">Sonuçlar: {(block.business.outcomes || []).map((o: any) => o.label).join(" · ") || "sonraki adım"}</p>
                {devPoints.length > 0 && (
                  <>
                    <h5>Geliştirici açık noktaları</h5>
                    <ul className="agent-impl-points">{devPoints.map((p) => <li key={p.id}>{p.text}</li>)}</ul>
                  </>
                )}
                <h5>Uygulama</h5>
                <label className="agent-impl-kind">Tür
                  <select value={kind} onChange={(e) => {
                    setKind(e.target.value);
                    if (block.impl?.kind !== e.target.value) setConfig(JSON.stringify(CONFIG_HINT[e.target.value] || {}, null, 2));
                  }}>
                    {allowed.map((k) => <option key={k} value={k}>{KIND_LABEL[k] || k}</option>)}
                  </select>
                </label>
                {kind === "notify" && cfg && (
                  <div className="agent-impl-to" role="group" aria-label="Alıcı">
                    <Button design={cfg.to?.kind === "users" ? "Emphasized" : "Default"}
                      onClick={() => setCfg(withUsers("notify", cfg, usersOf("notify", cfg) || []))}>Kullanıcılar</Button>
                    <Button design={cfg.to?.kind === "owner" ? "Emphasized" : "Default"}
                      onClick={() => setCfg({ ...cfg, to: { kind: "owner" } })}>Ajan sahibi</Button>
                    {mailStart && (
                      <Button design={cfg.to?.kind === "sender" ? "Emphasized" : "Default"}
                        onClick={() => setCfg({ ...cfg, to: { kind: "sender" } })}>Maili gönderen</Button>
                    )}
                  </div>
                )}
                {picked && (kind !== "notify" || cfg?.to?.kind === "users") && (
                  <UserPicker engine={engine} users={picked} onChange={(u) => setCfg(withUsers(kind, cfg, u))} />
                )}
                <textarea className="agent-impl-config" spellCheck={false} value={config}
                  onChange={(e) => setConfig(e.target.value)} aria-label="Uygulama ayarı (JSON)" />
                <div className="card-links">
                  <Button design="Emphasized" disabled={!!busy || kind === "none"} onClick={() => void saveImpl()}>
                    {busy === "impl" ? "Kaydediliyor…" : "Uygulamayı kaydet"}</Button>
                  {onAsk && <Button disabled={!!busy} onClick={ask}>Asistana sor</Button>}
                </div>
                {block.impl?.kind === "class_method" && block.impl?.config?.class && (() => {
                  const cls = String(block.impl.config.class).toUpperCase();
                  const gaps = (task?.qualityGaps || []).filter((g: any) => g.class === cls
                    && (g.problem !== "outcome_untested" || g.block === block.id));
                  const first = (block.business.outcomes || [])[0]?.id || "sonuc";
                  return (
                    <div className="agent-impl-quality">
                      <h5>Kalite: ABAP Unit ve ATC</h5>
                      {gaps.length
                        ? <ul className="agent-impl-points">{gaps.map((g: any, i: number) => <li key={i}>{g.message}</li>)}</ul>
                        : <p className="ad-ok">Her sonucun testi var, ATC temiz.</p>}
                      <p className="ad-meta">Her sonuç için işlem_sonuç adlı bir test metodu (ör.{" "}
                        {`${String(block.impl.config.method || "islem")}_${first}`.slice(0, 30).toUpperCase()}); ATC'de hata ve uyarı yok.</p>
                      {unitRun && atcCheck && (
                        <Button disabled={!!busy} onClick={() => void quality(cls)}>
                          {busy === "quality" ? "Çalışıyor…" : "ABAP Unit + ATC çalıştır"}</Button>
                      )}
                    </div>
                  );
                })()}
              </section>
            ) : <p className="ad-meta">Bir blok seçin.</p>}
          </div>
        ) : (
          <section className="agent-impl-detail">
            <p className="ad-meta">Her senaryo: name, origin, trigger, now, state, fixtures, expectedPath, expect, rule.
              Okumalar fixtures ile sabitlenir; sabitlenmeyen okuma DEV'den okunur.</p>
            <textarea className="agent-impl-config tall" spellCheck={false} value={inputs}
              onChange={(e) => setInputs(e.target.value)} aria-label="Senaryolar (JSON)" />
            <div className="card-links">
              <Button design="Emphasized" disabled={!!busy} onClick={() => void saveInputs()}>
                {busy === "inputs" ? "Kaydediliyor…" : "Senaryoları kaydet"}</Button>
              <Button disabled={!!busy} onClick={() => void suggestInputs()}>
                {busy === "suggest" ? "Asistan yazıyor…" : "Asistan üretsin"}</Button>
              {(task?.testInputs || []).map((x: any) => (
                <Button key={x.id} disabled={!!busy} onClick={() => void dryRun(x.id)}>Dene: {x.name}</Button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
