import { useEffect, useState } from "react";
import { Button } from "@ui5/webcomponents-react/Button";
import { Icon } from "@ui5/webcomponents-react/Icon";
import type { DeveloperServices, Workspace } from "./contracts";

type Api = NonNullable<DeveloperServices["agentApi"]>;
type Engine = DeveloperServices["engine"];
export type OpsTab = "runs" | "secrets" | "diff";

const STATUS: Record<string, string> = { passed: "geçti", failed: "başarısız", timeout: "süre doldu" };

/** "test #12 ✓" chip text of a run summary. */
export function runChip(r: { n: number; mode: string; status: string } | undefined): string {
  if (!r) return "";
  return `${r.mode === "test" ? "test" : "koşu"} #${r.n} ${r.status === "passed" ? "✓" : "✕"}`;
}

/** A line diff for the Fark tab: unchanged, removed (-) and added (+) lines (LCS, small files). */
export function lineDiff(before: string, after: string): { kind: " " | "-" | "+"; text: string }[] {
  const a = before.split("\n"), b = after.split("\n");
  if (a.length * b.length > 4_000_000) return [...a.map((t) => ({ kind: "-" as const, text: t })), ...b.map((t) => ({ kind: "+" as const, text: t }))];
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { kind: " " | "-" | "+"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: " ", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: "-", text: a[i++] });
    else out.push({ kind: "+", text: b[j++] });
  }
  while (i < a.length) out.push({ kind: "-", text: a[i++] });
  while (j < b.length) out.push({ kind: "+", text: b[j++] });
  return out;
}

export function AgentOpsDialog({ api, engine, workspace, tab: first, onClose }: {
  api: Api; engine: Engine; workspace: Workspace; tab: OpsTab; onClose: () => void;
}) {
  const [tab, setTab] = useState<OpsTab>(first);
  const [runs, setRuns] = useState<any[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [secrets, setSecrets] = useState<{ name: string; set: boolean }[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [diff, setDiff] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [approved, setApproved] = useState<Record<string, any>>({});
  const id = workspace.id;
  async function load(which = tab) {
    setMsg("");
    try {
      if (which === "runs") setRuns((await api("GET", `/agents/${id}/runs`)).runs);
      if (which === "secrets") setSecrets((await api("GET", `/agents/${id}/secrets`)).secrets);
      if (which === "diff") setDiff(await api("GET", `/agents/${id}/diff`));
    } catch (e: any) {
      setMsg(e.message);
    }
  }
  useEffect(() => void load(tab), [tab]);
  async function start() {
    setBusy("start");
    setMsg("");
    try {
      const { run } = await api("POST", `/agents/${id}/start`, {});
      setTab("runs");
      await load("runs");
      setOpen(run.n);
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy("");
    }
  }
  async function saveSecret(name: string) {
    setBusy(name);
    try {
      await api("PUT", `/agents/${id}/secrets`, { name, value: values[name] ?? "" });
      setValues({ ...values, [name]: "" });
      await load("secrets");
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy("");
    }
  }
  async function approve(card: any) {
    if (!engine) return;
    setBusy(card.sha256);
    try {
      const out = await engine("POST", "/actions/approve", { proposalToken: card.proposalToken, sha256: card.sha256 });
      setApproved({ ...approved, [card.sha256]: out.status < 300 ? out.body
        : { error: out.body?.code === "proposal_expired" ? "Kartın süresi doldu (15 dk); ajanı yeniden çalıştırın." : out.body?.code === "proposal_used" ? "Bu kart zaten çalıştırıldı." : out.body?.message || out.body?.code } });
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="action-card-overlay agent-ops-overlay" role="dialog" aria-modal="true" aria-label={`${workspace.name} ajan işlemleri`}>
      <div className="agent-ops">
        <header className="agent-ops-head">
          <strong>{workspace.name}</strong>
          <span className="ad-actions">
            <Button design="Emphasized" icon="play" disabled={!!busy || !workspace.serverRevision} onClick={() => void start()}
              tooltip={workspace.serverRevision ? "Kaydedilmiş kodu şimdi çalıştırır" : "Önce kaydedin"}>
              {busy === "start" ? "Çalışıyor…" : "Başla"}</Button>
            <Button design="Transparent" icon="decline" accessibleName="Kapat" onClick={onClose} />
          </span>
        </header>
        <nav className="agent-ops-tabs">
          {(["runs", "secrets", "diff"] as OpsTab[]).map((t) => (
            <button key={t} className={tab === t ? "selected" : ""} onClick={() => setTab(t)}>
              {t === "runs" ? "Koşular" : t === "secrets" ? "Secrets" : "Fark"}</button>
          ))}
        </nav>
        {msg && <p className="form-error" role="alert">{msg}</p>}
        <div className="agent-ops-body">
          {tab === "runs" && (runs === null ? <p>Yükleniyor…</p> : runs.length === 0 ? (
            <p className="ad-meta">Henüz koşu yok. Editörde <b>Test et</b> ya da burada <b>Başla</b>.</p>
          ) : runs.map((r) => (
            <article key={r.n} className={`agent-run ${r.status}`}>
              <button className="agent-run-head" onClick={() => setOpen(open === r.n ? null : r.n)}>
                <Icon name={open === r.n ? "slim-arrow-down" : "slim-arrow-right"} />
                <strong>{r.mode === "test" ? "Test" : "Koşu"} #{r.n}</strong>
                <span>{STATUS[r.status] || r.status}</span>
                <span className="ad-meta">{new Date(r.startedAt).toLocaleString("tr-TR")} · {(r.durationMs / 1000).toFixed(1)} sn · {r.startedBy}</span>
                {r.cards?.length ? <span className="chip">{r.cards.length} onay bekliyor</span> : null}
              </button>
              {open === r.n && (
                <div className="agent-run-body">
                  {r.error && <pre className="ad-issue">{r.error}</pre>}
                  {r.result != null && (<><h5>Sonuç</h5><pre>{JSON.stringify(r.result, null, 1)}</pre></>)}
                  {(r.cards || []).map((c: any) => (
                    <div key={c.sha256} className="ad-card">
                      <strong>{c.card?.title}</strong>
                      <table><tbody>{(c.card?.params || []).map((p: any) => (
                        <tr key={p.name}><th>{p.label}{p.fixed ? " (sabit)" : ""}</th><td>{p.value}</td></tr>))}</tbody></table>
                      {approved[c.sha256] ? (approved[c.sha256].error
                        ? <p className="ad-issue">{approved[c.sha256].error}</p>
                        : <p className="ad-ok">SAP'de çalıştı: {JSON.stringify(approved[c.sha256].outputs || {})}</p>) : (
                        <Button design="Emphasized" icon="accept" disabled={!!busy || !engine} onClick={() => void approve(c)}>
                          {busy === c.sha256 ? "Çalışıyor…" : "Onayla"}</Button>
                      )}
                    </div>
                  ))}
                  <h5>monX çağrıları</h5>
                  <ul className="agent-run-calls">{(r.calls || []).filter((c: any) => c.op !== "log").map((c: any, i: number) => (
                    <li key={i} className={c.ok ? "" : "bad"}>{c.op} · {c.ms} ms{c.detail ? ` · ${c.detail}` : ""}</li>))}</ul>
                  <h5>Günlük</h5>
                  <pre className="agent-run-log">{(r.logs || []).join("\n") || "-"}</pre>
                </div>
              )}
            </article>
          )))}
          {tab === "secrets" && (secrets === null ? <p>Yükleniyor…</p> : secrets.length === 0 ? (
            <p className="ad-meta">monx.agent.yaml içinde <code>secrets:</code> listesi boş. Örnek: <code>secrets: [SMTP_PASSWORD]</code></p>
          ) : (
            <>
              <p className="ad-meta">Değerler yalnız bu sunucuda, sizin kullanıcınız için saklanır; ekrana geri gelmez. Kodda <code>monx.secret("AD")</code>.</p>
              {secrets.map((s) => (
                <div key={s.name} className="agent-secret">
                  <strong>{s.name}</strong> <span className="chip">{s.set ? "girildi" : "boş"}</span>
                  <input type="password" autoComplete="new-password" placeholder={s.set ? "Yeni değer (boş: sil)" : "Değer"}
                    value={values[s.name] ?? ""} onChange={(e) => setValues({ ...values, [s.name]: e.target.value })} />
                  <Button disabled={!!busy} onClick={() => void saveSecret(s.name)}>{s.set && !values[s.name] ? "Sil" : "Kaydet"}</Button>
                </div>
              ))}
            </>
          ))}
          {tab === "diff" && (!diff ? <p>Yükleniyor…</p> : !diff.version ? (
            <p className="ad-meta">Henüz yayımlanmış sürüm yok; fark yayından sonra görünür.</p>
          ) : diff.files.length === 0 ? (
            <p className="ad-ok">Kaydedilen kod yayımlanan sürümle ({diff.version}) aynı.</p>
          ) : diff.files.map((f: any) => (
            <div key={f.path} className="agent-diff">
              <h5>{f.path}{f.before === null ? " (yeni)" : f.after === null ? " (silindi)" : ""}</h5>
              <pre>{lineDiff(f.before ?? "", f.after ?? "").map((l, i) => (
                <span key={i} className={l.kind === "+" ? "add" : l.kind === "-" ? "del" : ""}>{l.kind} {l.text}{"\n"}</span>))}</pre>
            </div>
          )))}
        </div>
      </div>
    </div>
  );
}
