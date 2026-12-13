import { useEffect, useRef, useState } from "react";
import { EmptyState } from "./EmptyState";
import { parse } from "yaml";
import { Button } from "@ui5/webcomponents-react/Button";
import { Icon } from "@ui5/webcomponents-react/Icon";
import { applyCodegen, codegenSpec, createAgentFromTemplate, createModuleWorkspace, empty, updateFromTemplate } from "./module-domain";
import type { ModuleFields } from "./module-domain";
import { SapRepositorySearch } from "./SapRepositorySearch";
import { devBadge, devPlanOn } from "./dev-plan";
import { AgentOpsDialog, runChip, type OpsTab } from "./AgentOps";
import type { AgentTemplate, CodeProposal, DeveloperServices, SourceFile, Workspace, WorkspaceMode } from "./contracts";

type OpenWorkspace = (workspace: Workspace, path?: string) => void;

function fileContent(ws: Workspace, path: string) {
  return ws.files.find((file) => file.path === path)?.content ?? "";
}
function readJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function matches(ws: Workspace, search: string) {
  return ws.name.toLocaleLowerCase("tr").includes(search.toLocaleLowerCase("tr"));
}

function PanelToolbar({
  search,
  onSearch,
  placeholder,
  createLabel,
  onCreate,
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  createLabel: string;
  onCreate: () => void;
}) {
  return (
    <div className="panel-toolbar">
      <label className="panel-search">
        <Icon name="search" />
        <input
          aria-label={placeholder}
          placeholder={placeholder}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
      </label>
      <Button design="Emphasized" icon="add" onClick={onCreate}>
        {createLabel}
      </Button>
    </div>
  );
}

function Tabs<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="panel-tabs" role="tablist">
      {options.map((option) => (
        <button
          key={option.id}
          role="tab"
          aria-selected={value === option.id}
          className={value === option.id ? "selected" : ""}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** SAP-side assistant capabilities: what the model reads before it acts in SAP. */
export function CapabilityPanel({
  workspaces,
  currentId,
  onOpen,
  onCreate,
}: {
  workspaces: Workspace[];
  currentId: string;
  onOpen: OpenWorkspace;
  onCreate: () => void;
}) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState("");
  const rows = workspaces.filter((ws) => ws.mode === "capability" && matches(ws, search));
  return (
    <div className="side-section">
      <PanelToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Ajan ara"
        createLabel="Yeni"
        onCreate={onCreate}
      />
      <p className="panel-hint">
        Kartı açınca modelin SAP içinde okuduğu tanımı görürsünüz: açıklama, ne zaman
        kullanılacağı, rol kısıtı, bağlı SAP aksiyonu ve parametreler.
      </p>
      {rows.length ? (
        rows.map((ws) => {
          const data = readJson(fileContent(ws, "capability.json")) || {};
          const params: any[] = Array.isArray(data.parameters) ? data.parameters : [];
          const roles: string[] = Array.isArray(data.pfcg_roles) ? data.pfcg_roles : [];
          const screens: string[] = Array.isArray(data.target_screens) ? data.target_screens : [];
          const open = expanded === ws.id;
          return (
            <article
              key={ws.id}
              className={`panel-card ${ws.id === currentId ? "current" : ""}`}
            >
              <button
                className="card-head"
                aria-expanded={open}
                onClick={() => setExpanded(open ? "" : ws.id)}
              >
                <Icon name={open ? "slim-arrow-down" : "slim-arrow-right"} />
                <div>
                  <strong>{ws.name}</strong>
                  <span className="card-chips">
                    <span className="chip">{params.length} parametre</span>
                    <span className="chip">{data.sap_action ? "1 aksiyon" : "aksiyon yok"}</span>
                    <span className={`chip ${data.enabled ? "positive" : ""}`}>
                      {data.enabled ? "aktif" : "pasif"}
                    </span>
                  </span>
                </div>
              </button>
              {open && (
                <div className="card-body">
                  <dl className="card-fields">
                    <dt>Açıklama · model okur</dt>
                    <dd>{data.description || "—"}</dd>
                    <dt>Ne zaman kullanılır · model okur</dt>
                    <dd>{data.trigger || "—"}</dd>
                    <dt>Rol kısıtı (PFCG)</dt>
                    <dd>{roles.length ? roles.join(", ") : "Kısıt yok"}</dd>
                    <dt>Ekranlar</dt>
                    <dd>{screens.length ? screens.join(", ") : "Tüm ekranlar"}</dd>
                  </dl>
                  <div className="card-action">
                    <span className="meta-label">SAP aksiyonu</span>
                    {data.sap_action ? (
                      <>
                        <code>
                          {data.sap_action.provider} → {data.sap_action.method}
                        </code>
                        {data.sap_action.approval_required && (
                          <span className="chip critical">Onay gerekli</span>
                        )}
                      </>
                    ) : (
                      <span className="muted">Bağlı aksiyon yok; yalnız okuma.</span>
                    )}
                  </div>
                  {params.length > 0 && (
                    <table className="param-table">
                      <tbody>
                        {params.map((param, index) => (
                          <tr key={index}>
                            <td>
                              <code>{String(param.name ?? "—")}</code>
                              {param.description && <small>{String(param.description)}</small>}
                            </td>
                            <td>{param.required ? "zorunlu" : "opsiyonel"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <div className="card-buttons">
                    <Button design="Transparent" icon="edit" onClick={() => onOpen(ws, "capability.json")}>
                      Düzenle
                    </Button>
                    <Button design="Transparent" icon="document-text" onClick={() => onOpen(ws, "README.md")}>
                      Doküman
                    </Button>
                  </div>
                </div>
              )}
            </article>
          );
        })
      ) : (
        <EmptyState search={!!search} title={search ? "Eşleşen ajan yok." : "Henüz SAP içi ajan tanımlanmadı."} />
      )}
    </div>
  );
}

const TEMPLATE_STATUS: Record<NonNullable<AgentTemplate["stage"]>, string> = {
  new: "yeni",
  taken: "üstlenildi",
  returned: "geri gönderildi",
  ready: "danışman deniyor",
  rework: "düzeltme istendi",
  accepted: "onaylandı · yayınlanabilir",
  published: "yayınlandı",
  shadow: "deneme modunda",
  live: "canlıda",
  paused: "durduruldu",
};

function templateTrigger(t: AgentTemplate) {
  return t.trigger === "cron" ? `cron · ${t.schedule}` : t.trigger === "event" ? `olay · ${t.event || "?"}` : "manuel";
}

/** Designs a consultant sent from the Fiori agent screen ("Geliştiriciye gönder"), newest first. */
function TemplateList({
  focusId,
  focusN,
  onImplement,
  services,
  workspaces,
  onOpen,
  onAdopt,
  onProposeUpdate,
}: {
  /** A notification's request: scrolled to and marked. */
  focusId?: string;
  focusN?: number;
  /** monx.agent/2 (Devir 2): the request opens the agent's ajan uygulama view instead of a code agent. */
  onImplement?: (agentId: string) => void;
  services: DeveloperServices;
  workspaces: Workspace[];
  onOpen: OpenWorkspace;
  onAdopt: (ws: Workspace) => void;
  /** A new version of a request: the existing code agent opens with the change as a proposal. */
  onProposeUpdate?: (proposal: CodeProposal) => void;
}) {
  const [items, setItems] = useState<AgentTemplate[] | null>(null);
  // API-3: the development badge of each request's drawn agent, from the same source as Fiori (plan card on only)
  const [dev, setDev] = useState<Record<string, { text: string; warn: boolean; owner?: string } | null>>({});
  useEffect(() => {
    if (!items || !services.engine || !devPlanOn()) return;
    const ids = [...new Set(items.map((t) => t.sourceId).filter((id) => /^agt_[A-Za-z0-9_-]{1,60}$/.test(id || "")))];
    let live = true;
    Promise.all(ids.map(async (id) => {
      const r = await services.engine!("GET", `/agents/${id}/dev-status`).catch(() => null);
      const d = r && r.status < 300 ? r.body : null;
      const b = devBadge(d);
      return [id, b ? { ...b, owner: d?.owner || undefined } : null] as const;
    })).then((rows) => { if (live) setDev(Object.fromEntries(rows)); });
    return () => { live = false; };
  }, [items, services.engine]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (!focusId || !items) return;
    const el = document.querySelector(`[data-template-id="${CSS.escape(focusId)}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusId, focusN, items]);
  // "Danışmana geri gönder" (25 Nov 2026): the request goes back to the business user with the developer's note
  const [returning, setReturning] = useState("");
  const [returnNote, setReturnNote] = useState("");
  // after the business user accepted: the developer publishes that version (26 Nov 2026)
  async function publish(t: AgentTemplate) {
    if (!services.publishAgentTemplate) return;
    setBusy(t.id);
    setError("");
    try {
      await services.publishAgentTemplate(t.id, "");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function giveBack(t: AgentTemplate) {
    if (!services.returnAgentTemplate || !returnNote.trim()) return;
    setBusy(t.id);
    setError("");
    try {
      await services.returnAgentTemplate(t.id, returnNote.trim());
      setReturning("");
      setReturnNote("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function load() {
    if (!services.agentTemplates) return setError("Şablon servisi bu kurulumda yok.");
    setError("");
    try {
      setItems(await services.agentTemplates());
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  // a template already opened here: its workspace carries the template id in the manifest
  const opened = (id: string) =>
    workspaces.find((ws) => ws.mode === "agent" && fileContent(ws, "monx.agent.yaml").includes(`id: ${id}`));
  /** The code agent an earlier version of this request became: same Fiori source, else the same name. */
  function earlier(t: AgentTemplate): Workspace | undefined {
    const agents = workspaces.filter((ws) => ws.mode === "agent");
    const handoff = (ws: Workspace) => {
      try {
        return (parse(fileContent(ws, "monx.agent.yaml")) || {}).handoff || {};
      } catch {
        return {};
      }
    };
    return agents.find((ws) => t.sourceId && handoff(ws).fioriId === t.sourceId && handoff(ws).id !== t.id)
      || agents.find((ws) => handoff(ws).id && handoff(ws).id !== t.id && ws.name.trim() === t.title.trim());
  }
  async function update(t: AgentTemplate, ws: Workspace) {
    setBusy(t.id);
    setError("");
    try {
      const full = await services.agentTemplate!(t.id);
      await services.takeAgentTemplate!(t.id);
      const spec = codegenSpec(full);
      const gen = services.engine && spec
        ? await services.engine("POST", "/agents/codegen", { spec }).catch(() => null) : null;
      onProposeUpdate?.(updateFromTemplate(ws, full, gen && gen.status < 300 ? gen.body : null));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function adopt(t: AgentTemplate) {
    const existing = opened(t.id);
    if (existing) return onOpen(existing, "design.json");
    setBusy(t.id);
    setError("");
    try {
      const full = await services.agentTemplate!(t.id);
      await services.takeAgentTemplate!(t.id);
      const ws = createAgentFromTemplate(full);
      // a drawn design (monx.agent/1) opens as code that runs it; a sketch (monx.sketch/1) as a skeleton with the
      // business user's words in every step: never as an empty file
      const spec = codegenSpec(full);
      if (services.engine && spec) {
        const gen = await services.engine("POST", "/agents/codegen", { spec }).catch(() => null);
        if (gen && gen.status < 300) applyCodegen(ws, gen.body);
      }
      onAdopt(ws);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  const q = search.trim().toLocaleLowerCase("tr");
  const rows = (items || []).filter(
    (t) => !q || `${t.title} ${t.description} ${t.request ?? ""} ${t.sentBy}`.toLocaleLowerCase("tr").includes(q),
  );
  return (
    <>
      <div className="panel-toolbar">
        <label className="panel-search">
          <Icon name="search" />
          <input aria-label="Şablon ara" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Şablon ara" />
        </label>
        <Button design="Transparent" icon="refresh" accessibleName="Yenile" tooltip="Yenile" onClick={() => void load()} />
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {items === null && !error ? (
        <div className="panel-empty">
          <p>Şablonlar yükleniyor…</p>
        </div>
      ) : rows.length ? (
        rows.map((t) => {
          const mine = opened(t.id);
          return (
            <article key={t.id} data-template-id={t.id} className={`panel-card${t.id === focusId ? " focused" : ""}`}>
              <div className="card-title-row">
                <strong>{t.title}</strong>
              </div>
              {t.request && <p className="card-text">İstek: {t.request}</p>}
              {t.description && <p className="card-text">{t.description}</p>}
              <span className="card-chips">
                {t.version && t.version > 1 ? <span className="chip">version {t.version}</span> : null}
                <span className="chip">{templateTrigger(t)}</span>
                <span className="chip">{TEMPLATE_STATUS[t.stage || t.status] || t.stage || t.status}</span>
                {dev[t.sourceId] && (
                  <span className={`chip${dev[t.sourceId]!.warn ? " warn" : ""}`} title="Coder'daki plan (Fiori'de de aynı durum)">
                    {dev[t.sourceId]!.text}{dev[t.sourceId]!.owner ? ` · ${dev[t.sourceId]!.owner}` : ""}
                  </span>
                )}
                {(t.life?.systems || []).map((b) => (
                  <span key={b.system} className="chip">{b.system} · version {b.version}</span>
                ))}
                <span className="chip">{t.sentBy}</span>
              </span>
              <small className="card-meta">
                {new Date(t.sentAt).toLocaleString("tr-TR")}
                {t.takenBy ? ` · ${t.takenBy} üstlendi` : ""}
              </small>
              {t.note && <small className="card-meta">Not: {t.note}</small>}
              {t.status === "rework" && t.reworkNote && (
                <small className="card-meta">Danışmanın düzeltme isteği: {t.reworkNote}</small>
              )}
              {t.status === "ready" && (
                <small className="card-meta">Danışman deniyor; onaylayınca yayınlayabilirsiniz.</small>
              )}
              {t.status === "accepted" && t.acceptedBy && !t.publishedVersion && (
                <small className="card-meta">{t.acceptedBy} onayladı; yayınlayabilirsiniz.</small>
              )}
              {t.publishedVersion && (
                <small className="card-meta">
                  Yayınlandı · version {t.publishedVersion}
                  {t.publishedAt ? ` · ${t.publishedAt.slice(0, 16).replace("T", " ")}` : ""}
                </small>
              )}
              {t.status === "returned" && t.returnedNote && (
                <small className="card-meta">Danışmana geri gönderildi: {t.returnedNote}</small>
              )}
              {t.specFormat === "monx.agent/2" && onImplement && (
                <div className="card-links">
                  <button disabled={!!busy} onClick={() => onImplement(t.sourceId)}
                    title="Ajan modunda açar: talebi anlayın, adımları sırayla bağlayın, iş kullanıcısına teslim edin">
                    <Icon name="wrench" />
                    Ajanı uygula
                  </button>
                </div>
              )}
              {/* monx.agent/2 (10 Dec 2026): only Ajan modu; an agent.py from it would be an empty skeleton (the code
                  generator reads monx.agent/1 nodes) and a second object beside the drawn agent */}
              {t.specFormat !== "monx.agent/2" && <div className="card-links">
                {/* someone else's template: the brain answers 409 already_taken and the message is shown */}
                {!mine && earlier(t) ? (
                  // a new version of an agent the developer already writes: its code agent gets the change as a
                  // proposal (Değişiklikler), the developer's own code is never overwritten without review
                  <button disabled={!!busy} onClick={() => void update(t, earlier(t)!)}
                    title={`${earlier(t)!.name} kod ajanına bu version'ın değişikliklerini öneri olarak getirir`}>
                    <Icon name="synchronize" />
                    Kod ajanını güncelle{t.version && t.version > 1 ? ` (version ${t.version})` : ""}
                  </button>
                ) : (
                  <button disabled={!!busy} onClick={() => void adopt(t)}>
                    <Icon name={mine ? "folder-blank" : "add-document"} />
                    {mine ? "Kod ajanını aç" : "Kod ajanı olarak aç"}
                  </button>
                )}
                {services.publishAgentTemplate && t.status === "accepted" && !t.publishedVersion && (
                  <button disabled={!!busy} onClick={() => void publish(t)}
                    title="Danışmanın onayladığı version'ı yayınlar; danışman Fiori'deki zilinden görür">
                    <Icon name="upload-to-cloud" />
                    Yayınla
                  </button>
                )}
                {services.returnAgentTemplate && ["new", "taken", "rework"].includes(t.status) && (
                  <button disabled={!!busy} aria-expanded={returning === t.id}
                    title="Talebi notunuzla danışmana geri gönderir; danışman Fiori'deki zilinden görür"
                    onClick={() => { setReturning(returning === t.id ? "" : t.id); setReturnNote(""); }}>
                    <Icon name="undo" />
                    Danışmana geri gönder
                  </button>
                )}
              </div>}
              {returning === t.id && (
                <div className="template-return">
                  <textarea aria-label="Geri gönderme notu" rows={3} maxLength={2000} value={returnNote} autoFocus
                    placeholder="Neden? Örn. Bildirim kime gidecek belli değil / Bu SAP'de yapılamıyor"
                    onChange={(e) => setReturnNote(e.target.value)} />
                  <div className="card-links">
                    <button disabled={!!busy || !returnNote.trim()} onClick={() => void giveBack(t)}>
                      <Icon name="paper-plane" />
                      Gönder
                    </button>
                    <button disabled={!!busy} onClick={() => setReturning("")}>
                      <Icon name="decline" />
                      Vazgeç
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })
      ) : (
        <EmptyState
          search={!!search}
          title={search ? "Eşleşen şablon yok." : "Henüz gönderilmiş şablon yok."}
          text={search ? undefined : "Danışman Fiori'deki Ajanlar ekranında \"Geliştiriciye gönder\" dediğinde burada görünür."}
        />
      )}
    </>
  );
}

function agentMeta(ws: Workspace) {
  try {
    const data = parse(fileContent(ws, "monx.agent.yaml")) || {};
    const trigger =
      data.trigger?.type === "cron" ? `cron · ${data.trigger.schedule}` : "manuel";
    return { slug: String(data.name || ""), owner: String(data.owner || ""), trigger };
  } catch {
    return { slug: "", owner: "", trigger: "manifest okunamadı" };
  }
}

/** Python agents the developer builds; templates arrive from the monX AI designer. */
/** What a notification asks the Otonom ajanlar panel to show: a request (Şablonlar) or an agent (its runs). */
export type PanelFocus = { kind: "handoff" | "agent"; id: string; n: number };

export function AgentPanel({
  focus,
  onImplement,
  workspaces,
  currentId,
  services,
  onOpen,
  onCreate,
  onExport,
  onAdopt,
  onProposeUpdate,
  onDeleted,
}: {
  focus?: PanelFocus | null;
  onImplement?: (agentId: string) => void;
  workspaces: Workspace[];
  currentId: string;
  services: DeveloperServices;
  onOpen: OpenWorkspace;
  onCreate: () => void;
  onExport: (ws: Workspace) => void;
  /** Kod ajanını sil: the workspace is gone (server and brain); the catalog and its tab drop it. */
  onDeleted?: (ws: Workspace) => void;
  /** A workspace made from a template: added to the catalog and opened. */
  onAdopt: (ws: Workspace) => void;
  onProposeUpdate?: (proposal: CodeProposal) => void;
}) {
  const [tab, setTab] = useState<"agents" | "templates">("agents");
  const [search, setSearch] = useState("");
  const [versionsOf, setVersionsOf] = useState<Workspace | null>(null);
  const [ops, setOps] = useState<{ ws: Workspace; tab: OpsTab } | null>(null);
  const [lastRuns, setLastRuns] = useState<Record<string, { n: number; mode: string; status: string }>>({});
  const [focusNote, setFocusNote] = useState("");
  useEffect(() => {
    if (!focus) return;
    setSearch("");
    setFocusNote("");
    if (focus.kind === "handoff") {
      setTab("templates");
      return;
    }
    setTab("agents");
    const ws = workspaces.find((w) => w.id === focus.id);
    if (ws && ws.serverRevision) setOps({ ws, tab: "runs" });
    else setFocusNote("Bu ajan sizin ajan listenizde değil (başka bir geliştiricinin olabilir).");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);
  useEffect(() => {
    if (!services.agentApi || tab !== "agents") return;
    services.agentApi("GET", "/agents/runs-summary").then(setLastRuns).catch(() => undefined);
  }, [tab, ops, workspaces.length]);
  const rows = workspaces.filter((ws) => ws.mode === "agent" && matches(ws, search));
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState("");
  // 26 Nov 2026: a code agent is deleted here, also from Fiori > Ajan Takip and from the request it was made from
  async function remove(ws: Workspace) {
    if (!services.agentApi) return;
    if (!window.confirm(`"${ws.name}" kod ajanı silinsin mi? Kodu, koşuları ve secret'ları silinir; Fiori Ajan Takip'ten `
      + "ve çıktığı talepten de kalkar. Geri alınamaz.")) return;
    setDeleting(ws.id);
    setDeleteError("");
    try {
      await services.agentApi("DELETE", `/agents/${encodeURIComponent(ws.id)}`);
      onDeleted?.(ws);
    } catch (e) {
      setDeleteError((e as Error).message);
    } finally {
      setDeleting("");
    }
  }
  return (
    <div className="side-section">
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { id: "agents", label: "Ajanlar" },
          { id: "templates", label: "Şablonlar" },
        ]}
      />
      {tab === "agents" ? (
        <>
          <PanelToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Ajan ara"
            createLabel="Yeni"
            onCreate={onCreate}
          />
          {deleteError && (
            <p className="form-error" role="alert">
              {deleteError}
            </p>
          )}
          {focusNote && <p className="card-meta" role="status">{focusNote}</p>}
          {rows.length ? (
            rows.map((ws) => {
              const meta = agentMeta(ws);
              return (
                <article
                  key={ws.id}
                  className={`panel-card ${ws.id === currentId ? "current" : ""}`}
                >
                  <div className="card-title-row">
                    <button className="card-title" onClick={() => onOpen(ws, "agent.py")}>
                      <strong>{ws.name}</strong>
                      {meta.slug && <small>#{meta.slug}</small>}
                    </button>
                  </div>
                  <span className="card-chips">
                    <span className="chip">{meta.trigger}</span>
                    <span className="chip">{ws.serverRevision ? "kayıtlı" : "taslak"}</span>
                    {meta.owner && <span className="chip">{meta.owner}</span>}
                    {lastRuns[ws.id] && (
                      <button className={`chip run-chip ${lastRuns[ws.id].status}`} onClick={() => setOps({ ws, tab: "runs" })}>
                        {runChip(lastRuns[ws.id])}</button>
                    )}
                  </span>
                  {services.agentApi && (
                    <div className="card-links">
                      <button disabled={!ws.serverRevision} title={ws.serverRevision ? "" : "Önce kaydedin"}
                        onClick={() => setOps({ ws, tab: "runs" })}><Icon name="media-play" />Başla · Koşular</button>
                      <button disabled={!ws.serverRevision} onClick={() => setOps({ ws, tab: "secrets" })}><Icon name="key" />Secrets</button>
                      <button disabled={!ws.serverRevision} onClick={() => setOps({ ws, tab: "diff" })}><Icon name="compare" />Fark</button>
                    </div>
                  )}
                  <div className="card-links">
                    <button onClick={() => onOpen(ws, "agent.py")}>
                      <Icon name="source-code" />
                      Kod
                    </button>
                    <button onClick={() => onOpen(ws, "README.md")}>
                      <Icon name="document-text" />
                      Doküman
                    </button>
                    <button onClick={() => (services.agentApi ? setOps({ ws, tab: "versions" }) : setVersionsOf(ws))}
                      title="Yayımlanan version'lar: ne değişti, SAP'de neyi kullanıyor, SAP işlem kaydı">
                      <Icon name="history" />
                      Version'lar
                    </button>
                    <button onClick={() => onExport(ws)}>
                      <Icon name="download" />
                      Dışa aktar
                    </button>
                    <button onClick={() => onOpen(ws)}>
                      <Icon name="folder-blank" />
                      Dosyalar · {ws.files.length}
                    </button>
                    {services.agentApi && onDeleted && (
                      <button disabled={deleting === ws.id} onClick={() => void remove(ws)}>
                        <Icon name="delete" />
                        Sil
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          ) : (
            <EmptyState search={!!search} title={search ? "Eşleşen ajan yok." : "Henüz otonom ajan oluşturulmadı."} />
          )}
        </>
      ) : (
        <TemplateList focusId={focus?.kind === "handoff" ? focus.id : ""} focusN={focus?.n || 0}
          onImplement={onImplement} services={services} workspaces={workspaces} onOpen={onOpen} onAdopt={onAdopt}
          onProposeUpdate={onProposeUpdate} />
      )}
      {ops && services.agentApi && (
        <AgentOpsDialog api={services.agentApi} engine={services.engine} workspace={ops.ws} tab={ops.tab}
          onClose={() => setOps(null)} />
      )}
      {versionsOf && (
        <VersionsDialog
          workspace={versionsOf}
          services={services}
          onClose={() => setVersionsOf(null)}
        />
      )}
    </div>
  );
}

function VersionsDialog({
  workspace,
  services,
  onClose,
}: {
  workspace: Workspace;
  services: DeveloperServices;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<{ version: string; releaseNote: string; digest: string }[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
    if (!services.versions) {
      setError("Version servisi bağlı değil.");
      return;
    }
    void services
      .versions(workspace.id)
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [workspace.id, services]);
  return (
    <dialog className="monx-dialog" ref={ref} onClose={onClose} onCancel={onClose}>
      <div className="dialog-title">
        <h2>{workspace.name} · Version'lar</h2>
        <Button design="Transparent" icon="decline" accessibleName="Kapat" onClick={onClose} />
      </div>
      <div className="dialog-body">
        {error && <p className="form-error">{error}</p>}
        {!error && !rows && <p className="muted">Yükleniyor…</p>}
        {rows &&
          (rows.length ? (
            <table className="module-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Not</th>
                  <th>SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.version}>
                    <td>{row.version}</td>
                    <td>{row.releaseNote}</td>
                    <td className="digest-cell">{row.digest}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">
              Henüz version yok. Ajanı açıp kaydettikten sonra Version oluştur ile ilk
              version'ı yayınlayabilirsiniz.
            </p>
          ))}
      </div>
      <div className="dialog-footer">
        <Button design="Transparent" onClick={onClose}>
          Kapat
        </Button>
      </div>
    </dialog>
  );
}

/** Project folders: functional and technical specifications kept side by side. */
export function ProjectPanel({
  workspaces,
  currentId,
  onOpen,
  onCreate,
}: {
  workspaces: Workspace[];
  currentId: string;
  onOpen: OpenWorkspace;
  onCreate: () => void;
}) {
  const [search, setSearch] = useState("");
  const rows = workspaces.filter((ws) => ws.mode === "project" && matches(ws, search));
  return (
    <div className="side-section">
      <PanelToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Proje ara"
        createLabel="Yeni"
        onCreate={onCreate}
      />
      {rows.length ? (
        rows.map((ws) => {
          const has = (path: string) => ws.files.some((f) => f.path === path);
          return (
            <article key={ws.id} className={`panel-card ${ws.id === currentId ? "current" : ""}`}>
              <button className="card-title" onClick={() => onOpen(ws)}>
                <strong>{ws.name}</strong>
                <small>{ws.files.length} dosya</small>
              </button>
              <span className="card-chips">
                <span className="chip">{ws.serverRevision ? "kayıtlı" : "taslak"}</span>
              </span>
              <div className="card-links">
                <button disabled={!has("functional-spec.md")} onClick={() => onOpen(ws, "functional-spec.md")}>
                  <Icon name="document-text" />
                  Fonksiyonel (FS)
                </button>
                <button disabled={!has("technical-spec.md")} onClick={() => onOpen(ws, "technical-spec.md")}>
                  <Icon name="document-text" />
                  Teknik (TS)
                </button>
                <button onClick={() => onOpen(ws)}>
                  <Icon name="folder-blank" />
                  Dosyalar · {ws.files.length}
                </button>
              </div>
            </article>
          );
        })
      ) : (
        <EmptyState search={!!search} title={search ? "Eşleşen proje yok." : "Henüz proje oluşturulmadı."} />
      )}
    </div>
  );
}

/** UI5 apps: local working copies and BSP applications already in SAP. */
export function FioriPanel({
  workspaces,
  currentId,
  services,
  onOpen,
  onCreate,
}: {
  workspaces: Workspace[];
  currentId: string;
  services: DeveloperServices;
  onOpen: OpenWorkspace;
  onCreate: () => void;
}) {
  const [tab, setTab] = useState<"local" | "bsp">("local");
  const [search, setSearch] = useState("");
  const rows = workspaces.filter((ws) => ws.mode === "fiori" && matches(ws, search));
  return (
    <div className="side-section">
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { id: "local", label: "Yerel" },
          { id: "bsp", label: "Sistemdeki BSP" },
        ]}
      />
      {tab === "local" ? (
        <>
          <PanelToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Uygulama ara"
            createLabel="Yeni"
            onCreate={onCreate}
          />
          {rows.length ? (
            rows.map((ws) => {
              const manifest = readJson(fileContent(ws, "webapp/manifest.json")) || {};
              const deployment = manifest["monx.deployment"] || {};
              return (
                <article
                  key={ws.id}
                  className={`panel-card ${ws.id === currentId ? "current" : ""}`}
                >
                  <button className="card-title" onClick={() => onOpen(ws, "webapp/manifest.json")}>
                    <strong>{ws.name}</strong>
                    <small>{manifest["sap.app"]?.id || "—"}</small>
                  </button>
                  <span className="card-chips">
                    <span className="chip">{deployment.bsp ? `BSP: ${deployment.bsp}` : "BSP seçilmedi"}</span>
                    <span className="chip">{deployment.status || "taslak"}</span>
                  </span>
                  <div className="card-links">
                    <button onClick={() => onOpen(ws)}>
                      <Icon name="folder-blank" />
                      Dosyalar
                    </button>
                    <button disabled title="Dağıtım adaptörü henüz bağlı değil">
                      <Icon name="upload-to-cloud" />
                      Dağıt
                    </button>
                  </div>
                </article>
              );
            })
          ) : (
            <EmptyState search={!!search} title={search ? "Eşleşen uygulama yok." : "Henüz yerel Fiori uygulaması yok."} />
          )}
        </>
      ) : (
        <SapRepositorySearch services={services} onOpen={(ws) => onOpen(ws)} compact fixedType="WAPA" />
      )}
    </div>
  );
}

/** Files of the open workspace, grouped by folder like an explorer tree. */
export function FileTree({
  workspace,
  selected,
  onSelect,
  onAdd,
}: {
  workspace: Workspace;
  selected: string;
  onSelect: (file: SourceFile) => void;
  onAdd: () => void;
}) {
  const files = [...workspace.files].sort((a, b) => a.path.localeCompare(b.path));
  const seen = new Set<string>();
  const rows: { key: string; depth: number; label: string; file?: SourceFile }[] = [];
  for (const file of files) {
    const parts = file.path.split("/");
    parts.slice(0, -1).forEach((part, depth) => {
      const key = parts.slice(0, depth + 1).join("/");
      if (!seen.has(key)) {
        seen.add(key);
        rows.push({ key: `d:${key}`, depth, label: part });
      }
    });
    rows.push({ key: file.path, depth: parts.length - 1, label: parts[parts.length - 1], file });
  }
  return (
    <section className="file-tree" aria-label="Dosyalar">
      <div className="tree-heading">
        <span>Dosyalar — {workspace.name}</span>
        <Button design="Transparent" icon="add-document" accessibleName="Dosya ekle" onClick={onAdd} />
      </div>
      {rows.map((row) =>
        row.file ? (
          <button
            key={row.key}
            className={`tree-row ${selected === row.file.path ? "selected" : ""}`}
            style={{ paddingLeft: 12 + row.depth * 14 }}
            onClick={() => onSelect(row.file!)}
            title={row.file.path}
          >
            <Icon name={fileIcon(row.file)} />
            <span>{row.label}</span>
          </button>
        ) : (
          <div key={row.key} className="tree-row folder" style={{ paddingLeft: 12 + row.depth * 14 }}>
            <Icon name="folder-blank" />
            <span>{row.label}</span>
          </div>
        ),
      )}
    </section>
  );
}

export function fileIcon(file: SourceFile) {
  return file.language === "markdown"
    ? "document-text"
    : file.language === "yaml" || file.language === "json"
      ? "settings"
      : file.language === "abap" || file.language === "python" || file.language === "javascript"
        ? "source-code"
        : "document";
}

const createTitle: Record<string, string> = {
  sap: "Yeni ABAP taslağı",
  capability: "Yeni SAP içi ajan",
  agent: "Yeni otonom ajan",
  project: "Yeni proje",
  fiori: "Yeni Fiori uygulaması",
};

export function CreateModuleDialog({
  mode,
  onClose,
  onCreate,
}: {
  mode: WorkspaceMode;
  onClose: () => void;
  onCreate: (ws: Workspace) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState<ModuleFields>({ ...empty });
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  function field(key: keyof ModuleFields, label: string, required = false, placeholder = "") {
    return (
      <label>
        {label}
        {required ? " *" : ""}
        <input
          required={required}
          value={fields[key]}
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
          placeholder={placeholder}
        />
      </label>
    );
  }
  return (
    <dialog className="monx-dialog" ref={ref} onClose={onClose} onCancel={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            onCreate(createModuleWorkspace(mode, fields));
            onClose();
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <div className="dialog-title">
          <h2>{createTitle[mode] || "Yeni çalışma alanı"}</h2>
          <Button design="Transparent" icon="decline" accessibleName="Kapat" onClick={onClose} />
        </div>
        <div className="dialog-body">
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {field(
            "name",
            mode === "sap"
              ? "Taslak adı"
              : mode === "fiori"
                ? "Uygulama adı"
                : mode === "project"
                  ? "Proje adı"
                  : "Ajan adı",
            true,
          )}
          {mode !== "sap" && (
            <label>
              {mode === "capability" ? "Açıklama (model okur)" : "Amaç / açıklama"}
              {mode === "capability" ? " *" : ""}
              <textarea
                rows={3}
                required={mode === "capability"}
                value={fields.description}
                onChange={(e) => setFields({ ...fields, description: e.target.value })}
              />
            </label>
          )}
          {mode === "agent" && (
            <>
              {field("owner", "Sahip")}
              <label>
                Tetikleyici
                <select
                  value={fields.trigger}
                  onChange={(e) => setFields({ ...fields, trigger: e.target.value })}
                >
                  <option value="manual">Manuel</option>
                  <option value="cron">Zamanlanmış (cron)</option>
                </select>
              </label>
              {fields.trigger === "cron" && field("schedule", "Cron ifadesi", true, "*/5 * * * *")}
            </>
          )}
          {mode === "project" && (
            <>
              <label>
                Fonksiyonel şartname (FS)
                <textarea
                  rows={3}
                  value={fields.fs}
                  onChange={(e) => setFields({ ...fields, fs: e.target.value })}
                />
              </label>
              <label>
                Teknik şartname (TS)
                <textarea
                  rows={3}
                  value={fields.ts}
                  onChange={(e) => setFields({ ...fields, ts: e.target.value })}
                />
              </label>
            </>
          )}
          {mode === "fiori" && (
            <>
              {field("appId", "Uygulama kimliği / namespace", true, "com.company.application")}
              {field("bsp", "Hedef BSP (isteğe bağlı)")}
            </>
          )}
          {mode === "capability" && (
            <>
              {field("target", "Ne zaman kullanılır? (model okur)", true)}
              {field("role", "PFCG rol kısıtı (virgülle)")}
              {field("provider", "ABAP aksiyon sınıfı (isteğe bağlı)")}
              {field("method", "ABAP metodu (isteğe bağlı)")}
            </>
          )}
        </div>
        <div className="dialog-footer">
          <Button design="Transparent" onClick={onClose}>
            İptal
          </Button>
          <Button design="Emphasized" type="Submit">
            Oluştur
          </Button>
        </div>
      </form>
    </dialog>
  );
}
