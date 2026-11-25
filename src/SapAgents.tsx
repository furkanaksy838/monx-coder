import { useEffect, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import { Icon } from "@ui5/webcomponents-react/Icon";
import type { DeveloperServices, SapActionCard, SapActionRegistration } from "./contracts";

/**
 * SAP içi ajanlar: methods of classes that implement YIF_MONX_ACTION, registered in SAP (YMONX_ACTION) with the
 * texts the AI reads, a PFCG role filter and an approval card. Everything goes to SAP in the developer's own
 * session through the brain (/v1/sap-actions); Başla runs one with a form, the card and the result.
 */

type Engine = NonNullable<DeveloperServices["engine"]>;
type ParamCfg = { text: string; mode: "ai" | "fixed"; value: string };
export type SapAgent = {
  id: string; title: string; descr: string; whenText: string; className: string; methodName: string;
  needsApproval: boolean; roles: string[]; screens: string[]; active: boolean; params: Record<string, ParamCfg>;
  changedBy?: string; changedAt?: string;
};
type Sig = { name: string; kind: string; type: string; optional: boolean; elementary?: boolean; abapType?: string;
  text?: string; components?: { name: string; type: string; text?: string }[] };

const KIND: Record<string, string> = { u: "grup", v: "grup", h: "liste" };
const EMPTY: SapAgent = { id: "", title: "", descr: "", whenText: "", className: "", methodName: "", needsApproval: true,
  roles: [], screens: [], active: true, params: {} };

async function ask(engine: Engine, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) {
  const out = await engine(method, path, body);
  if (out.status >= 400) {
    const b = out.body || {};
    const err: any = new Error(b.message || b.error || b.code || `HTTP ${out.status}`);
    err.body = b;
    throw err;
  }
  return out.body;
}

/** The id a title gets when none is typed: lower case, digits and dashes (YMONX_ACTION-ACTION_ID). */
export function actionId(title: string): string {
  return title.toLocaleLowerCase("tr").replace(/ı/g, "i").normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

/** What a parameter row shows: the type and, for a structure / table, "grup" / "liste". */
export function sigLabel(s: Sig): string {
  return s.elementary === false ? `${KIND[s.abapType || ""] || "grup"} · ${s.type}` : s.type;
}

/** The chat proposal the developer already saved or cancelled: the panel does not reopen it when it mounts again. */
let closedProposal = "";

export function SapAgentsPanel({ engine, proposed }: { engine: Engine; proposed?: SapActionRegistration }) {
  const [rows, setRows] = useState<SapAgent[] | null>(null);
  /** The chat's proposal (sap_action_propose_registration): a new-agent form filled in; saved only by the developer. */
  const [fromChat, setFromChat] = useState<SapAgent | null>(null);
  useEffect(() => {
    if (!proposed || proposed.key === closedProposal) return;
    const { key: _event, ...r } = proposed;
    setFromChat({ ...EMPTY, ...r, params: { ...r.params } });
    setEditing(null);
  }, [proposed]);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState("");
  const [editing, setEditing] = useState<SapAgent | null>(null);
  const [running, setRunning] = useState("");
  async function load() {
    setError("");
    try {
      const all = await engine("GET", "/sap-actions/all");                 // every row (YMONX DEV)
      const out = all.status === 403 ? await ask(engine, "GET", "/sap-actions") : all.status < 300 ? all.body : null;
      if (!out) throw new Error(all.body?.message || all.body?.code || `HTTP ${all.status}`);
      setRows(out.actions || []);
    } catch (e: any) {
      setError(e.message);
      setRows([]);
    }
  }
  useEffect(() => void load(), []);
  async function remove(a: SapAgent) {
    if (!window.confirm(`"${a.title}" SAP'den silinsin mi? Sohbet bu ajanı artık kullanamaz.`)) return;
    try {
      await ask(engine, "DELETE", `/sap-actions/${a.id}`);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }
  const q = search.trim().toLocaleLowerCase("tr");
  const list = (rows || []).filter((a) => !q || `${a.title} ${a.id} ${a.descr} ${a.className}`.toLocaleLowerCase("tr").includes(q));
  return (
    <div className="side-section sap-agents">
      <div className="panel-toolbar">
        <label className="panel-search">
          <Icon name="search" />
          <input aria-label="Ajan ara" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ajan ara" />
        </label>
        <Button design="Emphasized" icon="add" onClick={() => { setEditing({ ...EMPTY }); setOpen(""); }}>Yeni</Button>
        <Button design="Transparent" icon="refresh" accessibleName="Yenile" tooltip="Yenile" onClick={() => void load()} />
      </div>
      <p className="panel-hint">
        {rows ? `${rows.length} ajan · ` : ""}Bir ajana tıklayınca yapay zekânın gördüğü her şeyi (açıklama, ne zaman
        kullanılacağı, rol kısıtı, bağlı SAP metodu, parametreler) görür ve düzenleyebilirsiniz.
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {fromChat && (
        <div className="sap-agent-proposed">
          <p className="panel-hint"><Icon name="lightbulb" /> Sohbetin önerisi: <strong>{fromChat.className}=&gt;{fromChat.methodName}</strong>.
            Sınıf SAP'de aktif olduktan sonra <em>Parametreleri getir</em> ile kontrol edip <em>SAP'ye kaydet</em> deyin.</p>
          <AgentForm key={proposed?.key} engine={engine} initial={fromChat} isNew
            onDone={(saved) => { closedProposal = proposed?.key || ""; setFromChat(null); if (saved) void load(); }} />
        </div>
      )}
      {editing && !editing.id && (
        <AgentForm engine={engine} initial={editing} isNew onDone={(saved) => { setEditing(null); if (saved) void load(); }} />
      )}
      {rows === null ? (
        <div className="panel-empty"><p>SAP'den okunuyor…</p></div>
      ) : list.length ? (
        list.map((a) => (
          <article key={a.id} className={`panel-card sap-agent ${open === a.id ? "current" : ""}`}>
            <div className="card-title-row">
              <button className="card-title" onClick={() => setOpen(open === a.id ? "" : a.id)} aria-expanded={open === a.id}>
                <Icon name={open === a.id ? "slim-arrow-down" : "slim-arrow-right"} />
                <strong>{a.title}</strong>
              </button>
              {/* one emphasized action per area (Fiori): a row's action is a default button */}
              <Button design="Default" icon="play" onClick={() => { setRunning(running === a.id ? "" : a.id); setOpen(a.id); }}>
                Başla
              </Button>
            </div>
            <span className="card-chips">
              <span className="chip">{Object.keys(a.params || {}).length} alan</span>
              <span className="chip">1 aksiyon</span>
              {a.needsApproval && <span className="chip">onay kartı</span>}
              {!a.active && <span className="chip">pasif</span>}
            </span>
            {open === a.id && editing?.id !== a.id && (
              <div className="sap-agent-detail">
                <h5>Açıklama (yapay zekâ okur)</h5>
                <p>{a.descr || "-"}</p>
                <h5>Ne zaman kullanılır (yapay zekâ okur)</h5>
                <p>{a.whenText || "-"}</p>
                <h5>Rol kısıtı (PFCG)</h5>
                <p>{a.roles.length ? a.roles.join(", ") : "Kısıt yok: monX kullanıcılarının hepsi görür"}</p>
                <small className="card-meta">Rollerden en az birine sahip kullanıcı görür. Roller okunamazsa ajan gösterilmez.</small>
                <h5>Hangi ekranlarda</h5>
                <p>{a.screens.length ? a.screens.join(", ") : "Her ekran"}</p>
                <h5>SAP bağlantısı</h5>
                <p><code>{a.className}=&gt;{a.methodName}</code>{a.needsApproval ? " · onay kartı zorunlu" : ""}</p>
                <h5>Durum</h5>
                <p>{a.active ? "aktif" : "pasif"}{a.changedBy ? ` · ${a.changedBy}` : ""}</p>
                <div className="card-links">
                  <button onClick={() => setEditing({ ...a })}><Icon name="edit" />Düzenle</button>
                  <button onClick={() => void remove(a)}><Icon name="delete" />Sil</button>
                </div>
              </div>
            )}
            {editing?.id === a.id && (
              <AgentForm engine={engine} initial={editing} onDone={(saved) => { setEditing(null); if (saved) void load(); }} />
            )}
            {running === a.id && <RunForm engine={engine} agent={a} onClose={() => setRunning("")} />}
          </article>
        ))
      ) : (
        <div className="panel-empty">
          <Icon name="lightbulb" />
          <p>{search ? "Eşleşen ajan yok." : "Henüz SAP içi ajan yok. Yeni ile bir SAP metodunu ajan yapın."}</p>
        </div>
      )}
    </div>
  );
}

function AgentForm({ engine, initial, isNew, onDone }: { engine: Engine; initial: SapAgent; isNew?: boolean;
  onDone: (saved: boolean) => void }) {
  const [a, setA] = useState<SapAgent>(initial);
  const [sig, setSig] = useState<Sig[] | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<SapAgent>) => setA((x) => ({ ...x, ...patch }));
  async function signature(cls = a.className, method = a.methodName) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,29}$/.test(cls) || !/^[A-Za-z][A-Za-z0-9_]{0,29}$/.test(method)) return;
    setMsg("Metodun parametreleri SAP'den okunuyor…");
    try {
      const out = await ask(engine, "GET", `/sap-actions/methods/${cls.toUpperCase()}/${method.toUpperCase()}`);
      setSig(out.signature);
      setMsg("");
    } catch (e: any) {
      setSig(null);
      setMsg(e.message);
    }
  }
  useEffect(() => { if (!isNew) void signature(); }, []);
  async function save() {
    const id = isNew ? (a.id || actionId(a.title)) : a.id;
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) return setMsg("Kimlik küçük harf, rakam ve tire olmalı (2-40 karakter).");
    setBusy(true);
    setMsg("");
    try {
      await ask(engine, "PUT", `/sap-actions/${id}`, {
        title: a.title, descr: a.descr, whenText: a.whenText, className: a.className.toUpperCase(),
        methodName: a.methodName.toUpperCase(), needsApproval: a.needsApproval, roles: a.roles, screens: a.screens,
        active: a.active, params: a.params,
      });
      onDone(true);
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  const importing = (sig || []).filter((s) => s.kind === "importing");
  const outgoing = (sig || []).filter((s) => s.kind === "exporting" || s.kind === "returning");
  const cfg = (name: string): ParamCfg => a.params[name] || { text: "", mode: "ai", value: "" };
  const setCfg = (name: string, patch: Partial<ParamCfg>) => set({ params: { ...a.params, [name]: { ...cfg(name), ...patch } } });
  const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
  return (
    <div className="sap-agent-form">
      <label className="ad-field"><span>Başlık</span>
        <input value={a.title} onChange={(e) => set({ title: e.target.value })} placeholder="Olur talebi yarat" /></label>
      {isNew && (
        <label className="ad-field"><span>Kimlik</span>
          <input value={a.id} placeholder={actionId(a.title) || "olur-talebi-yarat"} onChange={(e) => set({ id: e.target.value })} /></label>
      )}
      <label className="ad-field"><span>Açıklama (yapay zekâ okur)</span>
        <textarea rows={2} value={a.descr} onChange={(e) => set({ descr: e.target.value })}
          placeholder="Personel için yeni olur talebi oluşturur." /></label>
      <label className="ad-field"><span>Ne zaman kullanılır (yapay zekâ okur)</span>
        <textarea rows={2} value={a.whenText} onChange={(e) => set({ whenText: e.target.value })}
          placeholder="Kullanıcı olur talebi oluşturmak istediğinde." /></label>
      <label className="ad-field"><span>Rol kısıtı (PFCG, virgülle; boş: herkes)</span>
        <input value={a.roles.join(", ")} onChange={(e) => set({ roles: list(e.target.value) })} /></label>
      <label className="ad-field"><span>Hangi ekranlar (işlem / uygulama, virgülle; boş: her ekran)</span>
        <input value={a.screens.join(", ")} onChange={(e) => set({ screens: list(e.target.value) })} /></label>
      <label className="ad-check"><input type="checkbox" checked={a.needsApproval} onChange={(e) => set({ needsApproval: e.target.checked })} />
        Onay kartı zorunlu (SAP'ye yazan ajanlarda açık bırakın)</label>
      <label className="ad-check"><input type="checkbox" checked={a.active} onChange={(e) => set({ active: e.target.checked })} />Aktif</label>
      <h5>SAP bağlantısı</h5>
      <div className="sap-agent-method">
        <input aria-label="ABAP sınıfı" placeholder="ZCL_AGENT_OLUR" value={a.className} onChange={(e) => set({ className: e.target.value })} />
        <input aria-label="Metot" placeholder="CREATE_OLUR_REQUEST" value={a.methodName} onChange={(e) => set({ methodName: e.target.value })} />
        <Button onClick={() => void signature()}>Parametreleri getir</Button>
      </div>
      <small className="card-meta">Sınıf YIF_MONX_ACTION arayüzünü uygulamalı, metot PUBLIC CLASS-METHOD olmalı.</small>
      {importing.length > 0 && (
        <>
          <h5>Aldığı bilgiler</h5>
          <small className="card-meta">AI: model sohbetten doldurur. Sabit: değeri buraya yazarsınız, sunucu her çağrıda ekler, model görmez.</small>
          {importing.map((s) => (
            <div key={s.name} className="sap-agent-param">
              <div><strong>{s.name}</strong> <em>{sigLabel(s)}</em>{s.optional ? "" : " *"}</div>
              {s.components?.length ? <small className="card-meta">Alanlar: {s.components.map((c) => c.name).join(", ")}</small> : null}
              <span className="sap-agent-mode">
                <label><input type="radio" checked={cfg(s.name).mode === "ai"} onChange={() => setCfg(s.name, { mode: "ai" })} />AI</label>
                <label><input type="radio" checked={cfg(s.name).mode === "fixed"} onChange={() => setCfg(s.name, { mode: "fixed" })} />Sabit</label>
              </span>
              {cfg(s.name).mode === "fixed" ? (
                <input aria-label={`${s.name} sabit değeri`} placeholder={s.elementary === false ? '{"ALAN": "değer"}' : "değer"}
                  value={cfg(s.name).value} onChange={(e) => setCfg(s.name, { value: e.target.value })} />
              ) : (
                <input aria-label={`${s.name} açıklaması`} placeholder={s.text || "Bu metin doğrudan modele gider"}
                  value={cfg(s.name).text} onChange={(e) => setCfg(s.name, { text: e.target.value })} />
              )}
            </div>
          ))}
        </>
      )}
      {outgoing.length > 0 && (
        <>
          <h5>Döndürdüğü bilgiler</h5>
          <ul className="sap-agent-out">{outgoing.map((s) => <li key={s.name}>{s.name} <em>{s.elementary === false ? "liste/grup" : "tekil"}</em></li>)}</ul>
        </>
      )}
      {msg && <p className="ad-issue">{msg}</p>}
      <div className="card-links">
        <Button design="Emphasized" disabled={busy || !a.title.trim() || !a.className || !a.methodName} onClick={() => void save()}>
          {busy ? "Kaydediliyor…" : "SAP'ye kaydet"}</Button>
        <Button design="Transparent" onClick={() => onDone(false)}>İptal</Button>
      </div>
    </div>
  );
}

function RunForm({ engine, agent, onClose }: { engine: Engine; agent: SapAgent; onClose: () => void }) {
  const [sig, setSig] = useState<Sig[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [card, setCard] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ask(engine, "GET", `/sap-actions/${agent.id}`)
      .then((b) => { setSig((b.signature || []).filter((s: Sig) => s.kind === "importing")); setMsg(b.signatureError || ""); })
      .catch((e) => setMsg(e.message));
  }, []);
  const asked = sig.filter((s) => agent.params[s.name]?.mode !== "fixed");
  async function run() {
    setBusy(true);
    setMsg("");
    setResult(null);
    try {
      const params = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
      const out = await ask(engine, "POST", `/sap-actions/${agent.id}/prepare`, { params });
      if (out.status === "approval") setCard(out);
      else setResult(out);
    } catch (e: any) {
      setMsg(e.body?.field ? `${e.body.field.replace("params.", "")}: ${e.body.rule || e.message}` : e.message);
    } finally {
      setBusy(false);
    }
  }
  async function approve() {
    setBusy(true);
    setMsg("");
    try {
      setResult(await ask(engine, "POST", "/actions/approve", { proposalToken: card.proposalToken, sha256: card.sha256 }));
      setCard(null);
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="sap-agent-run">
      <h5>Başla · {agent.title}</h5>
      {!card && !result && (
        <>
          {asked.map((s) => (
            <label key={s.name} className="ad-field">
              <span>{agent.params[s.name]?.text || s.text || s.name}{s.optional ? "" : " *"} <em>{sigLabel(s)}</em></span>
              {s.elementary === false ? (
                <textarea rows={3} value={values[s.name] || ""} onChange={(e) => setValues({ ...values, [s.name]: e.target.value })}
                  placeholder={s.abapType === "h" ? `[{${(s.components || []).slice(0, 3).map((c) => `"${c.name}": ""`).join(", ")}}]`
                    : `{${(s.components || []).slice(0, 3).map((c) => `"${c.name}": ""`).join(", ")}}`} />
              ) : (
                <input value={values[s.name] || ""} placeholder={s.abapType === "D" ? "19.11.2026" : ""}
                  onChange={(e) => setValues({ ...values, [s.name]: e.target.value })} />
              )}
            </label>
          ))}
          {sig.some((s) => agent.params[s.name]?.mode === "fixed") && (
            <small className="card-meta">Sabit parametreleri sunucu ekler; kartta görünürler.</small>
          )}
          <div className="card-links">
            <Button design="Emphasized" icon="play" disabled={busy} onClick={() => void run()}>{busy ? "SAP'ye soruluyor…" : "Çalıştır"}</Button>
            <Button design="Transparent" onClick={onClose}>Kapat</Button>
          </div>
        </>
      )}
      {card && (
        <div className="ad-card" role="alertdialog" aria-label="Onay kartı">
          <strong>{card.card.title}</strong>
          <p className="ad-meta">Onaylarsanız SAP'de sizin kullanıcınızla, tam olarak şu bilgilerle çalışır:</p>
          <table><tbody>{card.card.params.map((p: any) => (
            <tr key={p.name}><th>{p.label}{p.fixed ? " (sabit)" : ""}</th><td>{p.value}</td></tr>
          ))}</tbody></table>
          <small className="card-meta"><code>{card.card.method}</code></small>
          <span className="ad-actions">
            <Button design="Emphasized" icon="accept" disabled={busy} onClick={() => void approve()}>{busy ? "Çalışıyor…" : "Onayla"}</Button>
            <Button design="Transparent" icon="decline" disabled={busy} onClick={() => setCard(null)}>Vazgeç</Button>
          </span>
        </div>
      )}
      {result && (
        <div className="sap-agent-result">
          <p className="ad-ok">SAP'de çalıştı.</p>
          <table><tbody>{Object.entries(result.outputs || {}).map(([k, v]) => (
            <tr key={k}><th>{k}</th><td>{typeof v === "object" ? <pre>{JSON.stringify(v, null, 1)}</pre> : String(v)}</td></tr>
          ))}</tbody></table>
          <div className="card-links">
            <Button design="Transparent" icon="refresh" onClick={() => setResult(null)}>Tekrar</Button>
            <Button design="Transparent" onClick={onClose}>Kapat</Button>
          </div>
        </div>
      )}
      {msg && <p className="ad-issue">{msg}</p>}
    </div>
  );
}

/** The chat's card for an SAP içi ajan that needs approval: exactly what will run; Onayla runs it in SAP. */
export function ActionCardDialog({ engine, action, onClose }: { engine: Engine; action: SapActionCard; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [msg, setMsg] = useState("");
  async function approve() {
    setBusy(true);
    setMsg("");
    try {
      setResult(await ask(engine, "POST", "/actions/approve", { proposalToken: action.token, sha256: action.sha256 }));
    } catch (e: any) {
      setMsg(e.body?.code === "proposal_used" ? "Bu kart zaten çalıştırıldı."
        : e.body?.code === "proposal_expired" ? "Kartın süresi doldu; sohbette tekrar isteyin." : e.message);
    } finally {
      setBusy(false);
    }
  }
  const c = action.card;
  return (
    <div className="action-card-overlay" role="dialog" aria-modal="true" aria-label="SAP içi ajan onayı">
      <div className="ad-card action-card">
        <strong>{c.title}</strong>
        {c.descr && <p>{c.descr}</p>}
        {!result ? (
          <>
            <p className="ad-meta">Onaylarsanız SAP'de sizin kullanıcınızla, tam olarak şu bilgilerle çalışır:</p>
            <table><tbody>{c.params.map((p) => (
              <tr key={p.name}><th>{p.label}{p.fixed ? " (sabit)" : ""}</th><td>{p.value}</td></tr>
            ))}</tbody></table>
            {c.method && <small className="card-meta"><code>{c.method}</code></small>}
            <span className="ad-actions">
              <Button design="Emphasized" icon="accept" disabled={busy} onClick={() => void approve()}>{busy ? "Çalışıyor…" : "Onayla"}</Button>
              <Button design="Transparent" icon="decline" disabled={busy} onClick={onClose}>Vazgeç</Button>
            </span>
          </>
        ) : (
          <div className="sap-agent-result">
            <p className="ad-ok">SAP'de çalıştı.</p>
            <table><tbody>{Object.entries(result.outputs || {}).map(([k, v]) => (
              <tr key={k}><th>{k}</th><td>{typeof v === "object" ? <pre>{JSON.stringify(v, null, 1)}</pre> : String(v)}</td></tr>
            ))}</tbody></table>
            <Button design="Transparent" onClick={onClose}>Kapat</Button>
          </div>
        )}
        {msg && <p className="ad-issue">{msg}</p>}
      </div>
    </div>
  );
}
