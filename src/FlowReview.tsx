import { useEffect, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import { Icon } from "@ui5/webcomponents-react/Icon";
import type { AgentTemplate, DeveloperServices } from "./contracts";

/**
 * "İncele ve yayımla" (19 Nov 2026): the business user draws and sends; the developer puts the agent live here.
 * The sent version goes into its flow agent (the brain makes it on the first version), Dene runs it in the
 * developer's own SAP session, Yayımla seals the version and binds it to the agent user; the business user then
 * hears that version n is live. Business users never publish (the brain needs dev.build for it).
 */
type Engine = NonNullable<DeveloperServices["engine"]>;

const TYPE: Record<string, string> = {
  start: "Başlangıç", end: "Bitiş", sap_read: "SAP okuma", ai: "Ajan", decision: "Karar", approval: "İnsan onayı",
  sap_action: "SAP işlemi", report: "Rapor", notify: "Bildirim", request: "İstek",
};
const ERRORS: Record<string, string> = {
  test_required: "Önce bu taslakla Dene başarılı olmalı.",
  table_not_tested: "Tablo okumaları bu Dene'de çalışmadı; Dene'yi yeniden çalıştırın.",
  note_too_short: "Sürüm notu en az 15 karakter olmalı.",
  forbidden: "Yayımlamak için SAP'de YMONX AGENTPUB ve DEV gerekir.",
  spec_format: "Bu tasarım çalışan bir akış değil (taslak biçimi); kod ajanı olarak açın.",
  already_taken: "Bu sürümü başka bir geliştirici üstlendi.",
  agent_paused: "Ajan duraklatılmış.",
};

function problem(body: any, fallback: string) {
  const code = body?.code || body?.error;
  return ERRORS[code] || body?.detail?.message || body?.message || (typeof code === "string" ? code : fallback);
}

export function FlowReview({ template, services, onClose, onDone }: {
  template: AgentTemplate;
  services: DeveloperServices;
  onClose: () => void;
  onDone: () => void;
}) {
  const engine = services.engine as Engine;
  const [full, setFull] = useState<AgentTemplate | null>(null);
  const [agent, setAgent] = useState<{ agentId: string; canTest: boolean; issues: any[] } | null>(null);
  const [run, setRun] = useState<any>(null);
  const [systems, setSystems] = useState<{ id: string; name: string; role: string }[]>([]);
  /** Which agent this version goes into: the chain's own, a running one of the same name, or a new agent. */
  const [agents, setAgents] = useState<{ id: string; name: string; status: string }[]>([]);
  const [target, setTarget] = useState("");
  const [system, setSystem] = useState("");
  const [note, setNote] = useState("");
  const [agentUser, setAgentUser] = useState("YMONX_AGT01");
  const [mode, setMode] = useState<"shadow" | "live">("shadow");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const t = await services.agentTemplate!(template.id);
        setFull(t);
        const a = await engine("GET", "/agents");
        const list0 = a.status < 300 && Array.isArray(a.body) ? a.body : [];
        setAgents(list0);
        setTarget(t.agentId || list0.find((x: any) => x.name === t.title)?.id || "");
        const s = await engine("GET", "/agent-systems");
        const list = s.status < 300 && Array.isArray(s.body) ? s.body : [];
        setSystems(list);
        setSystem((list.find((x: any) => x.role === "sandbox" || x.role === "dev") || list[0])?.id || "");
      } catch (e: any) {
        setMsg(e.message);
      }
    })();
  }, [template.id]);

  const nodes: any[] = Array.isArray((full?.spec as any)?.nodes) ? (full!.spec as any).nodes : [];
  const version = full?.version || template.version || 1;

  async function step(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setMsg("");
    try {
      await fn();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy("");
    }
  }
  const apply = () => step("apply", async () => {
    const out = await services.applyAgentTemplate!(template.id, target || undefined);
    setAgent(out);
    setRun(null);
  });
  const test = () => step("test", async () => {
    const out = await engine("POST", `/agents/${agent!.agentId}/test-runs`, {});
    if (out.status >= 300) throw new Error(problem(out.body, "Dene çalışmadı."));
    setRun(out.body);
  });
  const publish = () => step("publish", async () => {
    const pub = await engine("POST", `/agents/${agent!.agentId}/publish`, { note: note.trim() });
    if (pub.status >= 300) throw new Error(problem(pub.body, "Yayımlanamadı."));
    const bind = await engine("PUT", `/agents/${agent!.agentId}/bindings/${system}`,
      { agentUser: agentUser.trim().toUpperCase(), mode });
    if (bind.status >= 300) throw new Error(`Sürüm ${pub.body.version} yayımlandı ama bağlanamadı: ${problem(bind.body, "bağlama")}`);
    const text = `Sürüm ${pub.body.version} yayında (${mode === "shadow" ? "gölge mod" : "canlı"}, ${system}). ${note.trim()}`;
    await services.readyAgentTemplate?.(template.id, text).catch(() => undefined);
    setDone(text);
    onDone();
  });

  const tested = run && run.status === "succeeded";
  const waiting = run && run.status !== "succeeded" && run.status !== "failed";
  return (
    <div className="action-card-overlay agent-ops-overlay" role="dialog" aria-modal="true" aria-label={`${template.title} inceleme`}>
      <div className="agent-ops">
        <header className="agent-ops-head">
          <strong>{template.title} · sürüm {version}</strong>
          <span className="ad-actions">
            <Button design="Transparent" icon="decline" accessibleName="Kapat" onClick={onClose} />
          </span>
        </header>
        {msg && <p className="form-error" role="alert">{msg}</p>}
        <div className="agent-ops-body">
          {full === null ? <p>Yükleniyor…</p> : (
            <>
              <p className="ad-meta">{full.sentBy} gönderdi · {new Date(full.sentAt).toLocaleString("tr-TR")}
                {full.note ? ` · Not: ${full.note}` : ""}</p>
              {full.request && <p className="card-text">İstek: {full.request}</p>}
              {full.changes && (
                <>
                  <h5>Sürüm {full.previousVersion} → {version} değişenler</h5>
                  {full.changes.length ? <ul>{full.changes.map((c) => <li key={c}>{c}</li>)}</ul>
                    : <p className="ad-meta">Davranışı değiştiren bir fark yok.</p>}
                </>
              )}
              <h5>Bloklar</h5>
              <ul>{nodes.filter((n) => n.type !== "note").map((n) => (
                <li key={n.id}>{TYPE[n.type] || n.type}{n.name ? `: ${n.name}` : ""}</li>))}</ul>

              <h5>1. Ajana uygula</h5>
              {agent ? (
                <>
                  <p className="ad-ok">Tasarım {agent.agentId} ajanına taslak olarak uygulandı.</p>
                  {agent.issues.filter((i) => i.severity === "error").map((i, k) => (
                    <p key={k} className="ad-issue">{i.message}</p>))}
                </>
              ) : (
                <div className="flow-publish">
                  <label>Hangi ajana uygulansın?
                    <select value={target} disabled={!!full.agentId} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">Yeni ajan oluştur</option>
                      {agents.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.status}</option>)}
                    </select></label>
                  <p className="ad-meta">{target
                    ? "Bu sürüm seçilen ajanın taslağına uygulanır; yayımlayınca o ajanın bir sonraki sürümü olur."
                    : "Yeni bir ajan oluşturulur."}</p>
                  <Button design="Emphasized" icon="add-document" disabled={!!busy} onClick={apply}>
                    {busy === "apply" ? "Uygulanıyor…" : "Ajana uygula"}</Button>
                </div>
              )}

              {agent && (
                <>
                  <h5>2. Dene</h5>
                  <p className="ad-meta">Ajan senin SAP oturumunla bir kez çalışır; hiçbir şey yayımlanmaz.</p>
                  <Button design="Transparent" icon="play" disabled={!!busy || !agent.canTest} onClick={test}
                    tooltip={agent.canTest ? "" : "Önce tasarımdaki hataları düzeltin (Fiori'de)"}>
                    {busy === "test" ? "Çalışıyor…" : "Dene"}</Button>
                  {run && (
                    <div className={`agent-run ${run.status}`}>
                      <p><strong>{run.status === "succeeded" ? "Başarılı" : run.status === "failed" ? "Başarısız" : "Bekliyor"}</strong>
                        {" · "}{run.outcome || ""} {run.reason ? `· ${run.reason}` : ""}</p>
                      {run.counters && <p className="ad-meta">SAP okuma {run.counters.sapReads} · satır {run.counters.rowsRead}
                        {" · "}model {run.counters.modelCalls} · token {run.counters.tokens} · dosya {run.counters.files}</p>}
                      <ul>{(run.steps || []).map((s: any) => (
                        <li key={s.seq}>{s.nodeId} → {s.port || s.status}</li>))}</ul>
                      {waiting && <p className="ad-issue">Dene bir onay ya da SAP adımında bekliyor; Fiori'deki Dene ile tamamlayın.</p>}
                    </div>
                  )}
                </>
              )}

              {agent && (
                <>
                  <h5>3. Yayımla</h5>
                  {done ? <p className="ad-ok">{done} Şablonu gönderen iş kullanıcısına bildirildi.</p> : (
                    <div className="flow-publish">
                      <label>Sürüm notu
                        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)}
                          placeholder="Ne değişti, kim için (en az 15 karakter)" /></label>
                      <label>Sistem
                        <select value={system} onChange={(e) => setSystem(e.target.value)}>
                          {systems.map((s) => <option key={s.id} value={s.id}>{s.id} · {s.role}</option>)}
                        </select></label>
                      <label>Ajan kullanıcısı (SAP)
                        <input value={agentUser} onChange={(e) => setAgentUser(e.target.value)} /></label>
                      <label>Mod
                        <select value={mode} onChange={(e) => setMode(e.target.value as "shadow" | "live")}>
                          <option value="shadow">Gölge (bildirimler yalnız sahibine)</option>
                          <option value="live">Canlı</option>
                        </select></label>
                      <Button design="Emphasized" icon="paper-plane" onClick={publish}
                        disabled={!!busy || !tested || note.trim().length < 15 || !system || !agentUser.trim()}
                        tooltip={!tested ? "Önce Dene başarılı olmalı" : ""}>
                        {busy === "publish" ? "Yayımlanıyor…" : `Sürüm olarak yayımla`}</Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
        <footer className="ad-meta"><Icon name="information" /> İş kullanıcısı yayımlamaz; her değişikliği yeni sürüm olarak gönderir.</footer>
      </div>
    </div>
  );
}
