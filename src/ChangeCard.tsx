import { useEffect, useMemo, useState } from "react";
import type { ApplyResult, DevWorkcopy, DeveloperServices, SapApproval } from "./contracts";
import { NEW_REQUEST, rollbackHash, useApply, useRequestChoice, type RequestChoice } from "./apply-flow";
import { rememberRequest, requestLabel } from "./requests";
import { DDIC_TYPES, ddicRows, lineCount, workcopyApplyObjects } from "./workcopy";
import "./plan-card.css";

export type ChangeState = "open" | "applied" | "partial" | "rejected" | "revise" | "rolledback";
type Issue = { message: string; line?: number };

const TYPE_LABEL: Record<string, string> = {
  PROG: "Program", INCL: "Include", CLAS: "Sınıf", INTF: "Arayüz", FUGR: "Fonksiyon grubu", FUNC: "Fonksiyon modülü",
  DOMA: "Domain", DTEL: "Veri öğesi", STRU: "Yapı", TABL: "Tablo", TTYP: "Tablo tipi", VIEW: "Görünüm", SHLP: "Arama yardımı",
  DDIC: "Sözlük nesnesi",
};
const shortType = (t: string) => t.split("/")[0].toUpperCase();
const label = (t: string) => TYPE_LABEL[shortType(t)] || shortType(t);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The message "Modele düzelt" sends: SAP's errors as they came, so the model fixes the real message. */
export function fixRequestText(errors: { name: string; line?: number; message: string }[]): string {
  return (
    "Çalışma kopyasındaki SAP hatalarını düzelt:\n" +
    errors.map((e) => `- ${e.name}${e.line ? ` satır ${e.line}` : ""}: ${e.message}`).join("\n") +
    "\nDüzeltilmiş kodu sap_dev_workcopy ile çalışma kopyası olarak ver."
  );
}

/* ------------------------------------------------------------------ shared pieces */

function CardTitle({ isNew, name }: { isNew: boolean; name: string }) {
  return (
    <div className="mxc-title">
      <span className={`codicon ${isNew ? "codicon-new-file" : "codicon-edit"} mxc-title-icon ${isNew ? "new" : "change"}`} />
      <span className={`mxc-title-kind ${isNew ? "new" : "change"}`}>{isNew ? "Yeni nesne:" : "Değişiklik:"}</span>
      <span className="mxc-title-name">{name}</span>
    </div>
  );
}
function Chips({ types, pkg, extra }: { types: string[]; pkg: string; extra?: string }) {
  return (
    <div className="mxc-chips">
      {[...new Set(types.map(label))].map((t) => <span key={t} className="mxc-chip type">{t}</span>)}
      {pkg && <span className={`mxc-chip pkg ${pkg.startsWith("$") ? "local" : ""}`}>{pkg}</span>}
      {extra && <span className="mxc-chip">{extra}</span>}
    </div>
  );
}
/** FIELD / TYPE / LEN / DEC of a dictionary definition, as VexHub's structure card. */
export function DdicTable({ type, source }: { type: string; source: string }) {
  const parsed = useMemo(() => ddicRows(source), [source]);
  if (!parsed || !parsed.rows.length) return null;
  const fields = parsed.rows.some((r) => r.field);
  return (
    <div className="mxc-ddic">
      <div className="mxc-ddic-kind">{label(type).toLocaleUpperCase("tr")}</div>
      <table>
        <thead>
          <tr>{fields && <th>Alan</th>}<th>Tip</th><th>Uzunluk</th><th>Ondalık</th></tr>
        </thead>
        <tbody>
          {parsed.rows.map((r, i) => (
            <tr key={i}>
              {fields && <td className="f">{r.key && <span className="mxc-key" title="Anahtar alan">anahtar</span>}{r.field}</td>}
              <td className="t">{r.type}</td>
              <td>{r.length}</td>
              <td>{r.decimals}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {parsed.description && <div className="mxc-ddic-desc">{parsed.description}</div>}
    </div>
  );
}
function CodeBlock({ items }: { items: { name: string; source: string }[] }) {
  return (
    <div className="mxc-code-wrap">
      {items.map((o) => (
        <div key={o.name}>
          {items.length > 1 && <div className="mxc-code-name">{o.name}</div>}
          <pre className="mxc-code" tabIndex={0} aria-label={`${o.name} kodu`}>{o.source}</pre>
        </div>
      ))}
    </div>
  );
}
function ObjectLine({ type, name, isNew, lines, state, errors, onFix }: {
  type: string; name: string; isNew: boolean; lines: number; state?: "ok" | "err" | "";
  errors: Issue[]; onFix?: () => void;
}) {
  return (
    <div className={`mxc-row ${errors.length ? "Negative" : ""}`}>
      <div className="mxc-tr">
        <span className="mxc-chip type" title={label(type)}>{shortType(type)}</span>
        <code className="mxc-name static">{name}</code>
        <span className="mxc-desc static">{isNew ? "yeni" : "değişecek"} · {lines} satır</span>
        {state === "ok" && <span className="mxc-state codicon codicon-pass-filled" aria-label="SAP kontrolü tamam" />}
        {state === "err" && <span className="mxc-state codicon codicon-error" aria-label="Hata" />}
      </div>
      {errors.length > 0 && (
        <div className="mxc-errors">
          {errors.slice(0, 8).map((e, i) => (
            <div key={i} className="mxc-msg Negative">{e.line ? `Satır ${e.line}: ` : ""}{e.message}</div>
          ))}
          {errors.length > 8 && <div className="mxc-muted">+{errors.length - 8} hata daha</div>}
          {onFix && (
            <button className="mxc-ghost small fix" onClick={onFix} title="Hataları sohbete gönder; model düzeltsin">
              <span className="codicon codicon-sparkle" /> monX düzeltsin
            </button>
          )}
        </div>
      )}
    </div>
  );
}
/** The request of a write: hidden for $TMP (an orange band says so), a choice otherwise ("Yeni request…" too). */
function RequestField({ choice, local, what }: { choice: RequestChoice; local: boolean; what: string }) {
  if (local)
    return (
      <div className="mxc-info warn">
        <span className="codicon codicon-info" />
        Bu {what} $TMP paketinde, transport gerekmez.
      </div>
    );
  return (
    <>
      {choice.blocked.map((o) => (
        <div key={o.name} className="mxc-msg Negative">
          {choice.taken.includes(o)
            ? `${o.name} SAP'de zaten var (paket ${o.package || "?"}${o.lock?.owner ? `, ${o.lock.owner}` : ""}). Başka bir ad seçin ya da var olanı değiştirin.`
            : o.state === "C"
            ? `${o.name}, ${o.lock.owner} kullanıcısının ${o.lock.request} request'inde kilitli. Bu request'te görevin yok.`
            : `${o.name} şu an ${o.edited_by} tarafından düzenleniyor.`}
        </div>
      ))}
      {choice.options && !choice.taken.length && !choice.needsRequest && (
        <div className="mxc-info">
          <span className="codicon codicon-lock" />
          {choice.local
            ? "Yerel nesne; transport gerekmez."
            : `Nesne zaten ${choice.options.objects.find((o) => o.state === "B")?.lock.request || "kendi request'inde"} içinde kilitli; oraya yazılır.`}
        </div>
      )}
      {choice.options && !choice.taken.length && choice.needsRequest && (
        <div className="mxc-field">
          <span className="mxc-label">Request:</span>
          <select className="mxc-select" value={choice.request} aria-label="Request"
            onChange={(e) => choice.setRequest(e.target.value)}>
            {!choice.request && <option value="">Request seçin…</option>}
            {choice.options.requests.map((r) => <option key={r.request} value={r.request}>{requestLabel(r)}</option>)}
            {choice.options.new_request_allowed && <option value={NEW_REQUEST}>Yeni request…</option>}
          </select>
          {choice.request === NEW_REQUEST && (
            <input className="mxc-input" value={choice.newText} maxLength={60} placeholder="Yeni request açıklaması"
              aria-label="Yeni request açıklaması" onChange={(e) => choice.setNewText(e.target.value)} />
          )}
        </div>
      )}
    </>
  );
}
function Revise({ onSend }: { onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <div className="mxc-revise">
      <textarea rows={3} maxLength={500} value={text} autoFocus placeholder="Ne değişmeli?…" onChange={(e) => setText(e.target.value)} />
      <button className="mxc-btn" disabled={!text.trim()} onClick={() => onSend(text.trim())}>
        <span className="codicon codicon-send" /> Revize talep et
      </button>
    </div>
  );
}
function Closed({ isNew, name, state, result, types, pkg, onCode, onRollback }: {
  isNew: boolean; name: string; state: ChangeState; result: string; types: string[]; pkg: string; onCode: () => void;
  /** A written card (27 Nov 2026): SAP takes the write back (created objects deleted, changed ones restored). */
  onRollback?: () => Promise<string>;
}) {
  const ok = state === "applied";
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function rollback() {
    if (!onRollback || !window.confirm("Bu yazmada yaratılan nesneler SAP'den silinsin, değişenler eski haline dönsün mü?"))
      return;
    setBusy(true);
    try {
      setNote(await onRollback());
    } catch (e) {
      setNote(`Geri alınamadı: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={`mxc mxc-closed ${ok ? "approved" : "rejected"}`}>
      <div className="mxc-head">
        <CardTitle isNew={isNew} name={name} />
        <span className={`mxc-badge ${ok ? "ok" : "off"}`}>
          <span className={`codicon ${ok ? "codicon-check" : state === "rolledback" ? "codicon-discard" : "codicon-close"}`} />
          {ok ? "Uygulandı" : state === "revise" ? "Revize istendi" : state === "rolledback" ? "Geri alındı" : "Reddedildi"}
        </span>
        {ok && onRollback && (
          <button className="mxc-ghost small" disabled={busy} onClick={() => void rollback()}
            title="SAP'deki bu yazmayı geri al: yaratılanlar silinir, değişenler eski haline döner">
            <span className={`codicon ${busy ? "codicon-loading codicon-modifier-spin" : "codicon-discard"}`} /> Geri al
          </button>
        )}
        <button className="mxc-ghost small" onClick={onCode} title="Kodu editörde aç">
          <span className="codicon codicon-go-to-file" /> Editörde aç
        </button>
      </div>
      <Chips types={types} pkg={pkg} extra={ok ? result : undefined} />
      {note && <div className="mxc-muted">{note}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ working copy */

/**
 * A working copy as a card in the chat answer (26 Nov 2026), after VexHub's "Yeni Nesne" / "Değişiklik" cards: SAP
 * checks it as soon as the card opens, Onayla writes and activates it through Uygula's path (YCL_MONX_APPLY), and
 * the card closes to "Uygulandı". The tab stays open for manual edits; the card writes what the tab shows.
 */
export function WorkcopyCard(props: {
  copy: DevWorkcopy;
  /** The working copy as the editor shows it now (the user may have edited the tab). */
  live: () => DevWorkcopy;
  services: DeveloperServices;
  state: ChangeState;
  result: string;
  applyResult?: ApplyResult;
  initialRequest: string;
  onState: (state: ChangeState, result: string, applyResult?: ApplyResult) => void;
  /** Every answer of SAP to a write (also a refused pre-check), for the editor's tab. */
  onApplied: (result: ApplyResult) => void;
  send: (text: string) => void;
  onDiff: () => void;
  onShow: () => void;
}) {
  const { copy } = props;
  const isNew = copy.objects.every((o) => !o.existing);
  const name = copy.objects.length === 1 ? copy.objects[0].name : `${copy.objects.length} nesne`;
  const types = copy.objects.map((o) => o.type);
  const applyId = props.applyResult?.applied ? props.applyResult.apply_id : "";
  const rollback = applyId && props.services.rollbackApply
    ? async () => {
      const answer = await props.services.rollbackApply!({ apply_id: applyId, sha256: await rollbackHash(applyId) },
        AbortSignal.timeout(180000));
      const failed = answer.objects.filter((o) => !o.ok);
      if (!failed.length) props.onState("rolledback", "");
      return failed.length
        ? `Geri alınamayanlar: ${failed.map((o) => `${o.name} (${o.message})`).join(", ")}`
        : `Geri alındı: ${answer.objects.map((o) => `${o.name} ${o.action === "CREATED" ? "silindi" : "eski haline döndü"}`).join(", ")}.`;
    }
    : undefined;
  if (props.state !== "open" && props.state !== "partial")
    return <Closed isNew={isNew} name={name} state={props.state} result={props.result} types={types} pkg={copy.package}
      onCode={props.onShow} onRollback={rollback} />;
  return <OpenWorkcopy {...props} isNew={isNew} name={name} types={types} />;
}

function OpenWorkcopy({ copy, live, services, state, applyResult, initialRequest, onState, onApplied, send, onDiff, onShow, isNew, name, types }:
  Parameters<typeof WorkcopyCard>[0] & { isNew: boolean; name: string; types: string[] }) {
  const objects = useMemo(() => workcopyApplyObjects(copy), [copy]);
  const a = useApply({
    objects, services, summary: copy.summary, initialRequest, confirmRollback: true,
    // every answer of SAP goes to the editor (Sorunlar; written objects exist from now on)
    onIssues: onApplied,
    onApplied: (result) => {
      if (result.status === "DONE")
        onState("applied", [result.request || "yerel", result.activated === false ? "inaktif" : "aktif"].join(" · "), result);
      else onState("partial", "Yarıda kaldı", result);
    },
  });
  const result = a.result || applyResult || null;
  const [showCode, setShowCode] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  // SAP's pre-check when the card opens (Uygula's checks, syntax included; nothing is written)
  const [check, setCheck] = useState<{ busy: boolean; error: string; errors: Record<string, Issue[]>; done: boolean }>(
    { busy: false, error: "", errors: {}, done: false });
  function runCheck() {
    if (!services.checkWorkcopy) return;
    const controller = new AbortController();
    setCheck({ busy: true, error: "", errors: {}, done: false });
    services
      .checkWorkcopy({ objects: workcopyApplyObjects(live()) }, controller.signal)
      .then((answer) =>
        setCheck({ busy: false, error: "", done: true,
          errors: Object.fromEntries(answer.objects.map((o) => [o.name, o.errors.map((e) => ({ message: e.message, line: e.line }))])) }))
      .catch((e) => !controller.signal.aborted && setCheck({ busy: false, error: errorText(e), errors: {}, done: false }));
    return controller;
  }
  useEffect(() => {
    if (state !== "open") return;
    const controller = runCheck();
    return () => controller?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  const errorsOf = (n: string): Issue[] => {
    const out = result?.objects?.find((x) => same(x.name, n));
    const pre = result?.precheck?.find((x) => same(x.name, n));
    const fromApply = (out?.errors?.length ? out.errors : pre?.errors) || [];
    return fromApply.length ? fromApply : check.errors[n] || [];
  };
  const total = copy.objects.reduce((n, o) => n + errorsOf(o.name).length, 0);
  const fix = (only?: string) =>
    send(fixRequestText(copy.objects.filter((o) => !only || o.name === only)
      .flatMap((o) => errorsOf(o.name).map((e) => ({ name: o.name, ...e })))));
  const partial = state === "partial" || result?.status === "PARTIAL";
  const current = showCode ? live() : copy;
  return (
    <div className="mxc" role="group" aria-label={`${isNew ? "Yeni nesne" : "Değişiklik"}: ${name}`}>
      <div className="mxc-head">
        <CardTitle isNew={isNew} name={name} />
        {check.busy ? (
          <span className="mxc-pill busy"><span className="codicon codicon-loading codicon-modifier-spin" />SAP kontrol ediyor</span>
        ) : total ? (
          <span className="mxc-pill err"><span className="codicon codicon-error" />{total} hata</span>
        ) : check.done ? (
          <span className="mxc-pill ok"><span className="codicon codicon-pass-filled" />SAP kontrolü tamam</span>
        ) : null}
      </div>
      <Chips types={types} pkg={copy.package} />
      {copy.summary && copy.objects.length > 1 && <div className="mxc-summary">{copy.summary}</div>}

      <div className="mxc-table">
        {copy.objects.map((o) => {
          const errors = errorsOf(o.name);
          const out = result?.objects?.find((x) => x.name === o.name);
          return (
            <div key={`${o.type}:${o.name}`} className="mxc-obj">
              <ObjectLine type={o.type} name={o.name} isNew={!o.existing} lines={lineCount(o.source)}
                state={out ? (out.ok ? "ok" : "err") : errors.length ? "err" : check.done ? "ok" : ""}
                errors={errors} onFix={errors.length && !partial ? () => fix(o.name) : undefined} />
              {(DDIC_TYPES.has(shortType(o.type)) || o.content === "json") && <DdicTable type={o.type} source={o.source} />}
            </div>
          );
        })}
      </div>
      {check.error && <div className="mxc-msg Critical">SAP kontrolü yapılamadı: {check.error}</div>}

      {!result?.applied && (
        <>
          <RequestField choice={a.choice} local={a.local} what={copy.objects.length > 1 ? "nesneler" : "nesne"} />
          <label className="mxc-check">
            <input type="checkbox" checked={a.activate || a.hasFunction} disabled={a.hasFunction}
              onChange={(e) => a.setActivate(e.target.checked)} />
            Aktive et
            {!a.activate && !a.hasFunction && <span className="mxc-muted">etkin olmayan version yazılır</span>}
          </label>
        </>
      )}
      {partial && (
        <div className="mxc-info warn">
          <span className="codicon codicon-warning" />
          <div>
            Yazma yarıda kaldı: yazılanlar request&apos;te duruyor. Hatayı düzeltip tekrar uygulayın ya da geri alın.
            {a.rolledBack && <div className="mxc-muted">{a.rolledBack}</div>}
          </div>
        </div>
      )}
      {result && !result.applied && (
        <div className="mxc-msg Negative">
          Ön kontrolde hata var; SAP&apos;ye hiçbir şey yazılmadı.
          {/* 27 Nov 2026: SAP's reasons that belong to no row of the card (another object, no message) were not shown */}
          {[...(result.precheck || []), ...(result.objects || [])]
            .filter((x) => !x.ok && !copy.objects.some((o) => same(o.name, x.name) && errorsOf(o.name).length))
            .map((x, i) => (
              <div key={i} className="mxc-muted">
                {x.type} {x.name}: {x.errors.length ? x.errors.map((e) => e.message).join(" · ")
                  : `SAP nedeni bildirmedi${result.correlationId ? ` (Kimlik: ${result.correlationId})` : ""}.`}
              </div>
            ))}
        </div>
      )}
      {a.error && <div className="mxc-msg Negative">{a.error}</div>}
      {showCode && <CodeBlock items={current.objects.map((o) => ({ name: o.name, source: o.source }))} />}

      <div className="mxc-actions">
        {!partial && (
          <button className="mxc-btn approve" disabled={!a.ready} title="SAP'ye yaz ve aktive et"
            onClick={() => void a.apply(workcopyApplyObjects(live()))}>
            <span className={`codicon ${a.busy ? "codicon-loading codicon-modifier-spin" : "codicon-check"}`} /> Onayla
          </button>
        )}
        {partial && !a.rolledBack && (
          <button className="mxc-btn reject" disabled={!!a.busy} onClick={() => void a.rollback()}>
            <span className="codicon codicon-discard" /> Geri al
          </button>
        )}
        {a.choice.taken.length > 0 && (
          <button className="mxc-ghost" onClick={() => {
            onState("revise", "");
            send(`${a.choice.taken.map((o) => `${o.name} (paket ${o.package || "?"})`).join(", ")} SAP'de zaten var. ` +
              "Aynı nesneyi kullanılmayan başka bir adla yeniden hazırla.");
          }}>
            <span className="codicon codicon-sparkle" /> monX başka ad versin
          </button>
        )}
        {partial && total > 0 && (
          <button className="mxc-ghost" onClick={() => fix()}><span className="codicon codicon-sparkle" /> monX düzeltsin</button>
        )}
        {!partial && (
          <button className="mxc-btn reject" disabled={!!a.busy} onClick={() => {
            onState("rejected", "");
            send("Değişikliği reddediyorum; SAP'ye yazılmadı.");
          }}>
            <span className="codicon codicon-close" /> Reddet
          </button>
        )}
        <button className="mxc-ghost" aria-expanded={reviseOpen} onClick={() => setReviseOpen(!reviseOpen)}>
          <span className="codicon codicon-edit" /> Revize <span className={`codicon codicon-chevron-${reviseOpen ? "up" : "down"}`} />
        </button>
        {copy.objects.some((o) => o.existing) && (
          <button className="mxc-ghost" onClick={onDiff} title="SAP'deki version ile karşılaştır">
            <span className="codicon codicon-diff" /> Karşılaştır
          </button>
        )}
        <button className="mxc-ghost" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>
          <span className="codicon codicon-code" /> {showCode ? "Kodu Gizle" : "Kodu Göster"}
        </button>
        <button className="mxc-ghost" onClick={onShow} title="Çalışma kopyasını editörde aç (elle düzenlemek için)">
          <span className="codicon codicon-go-to-file" /> Editörde aç
        </button>
      </div>
      {a.busy && <div className="mxc-why"><span className="codicon codicon-loading codicon-modifier-spin" />{a.busy}…</div>}
      {reviseOpen && (
        <Revise onSend={(text) => {
          onState("revise", "");
          send(`Değişikliği düzelt: ${text}`);
        }} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ program / change draft */

/**
 * A monX brain program or change draft as a card (26 Nov 2026): Onayla writes it with the draft's own approval
 * (token and hash, /v1/dev/approve) as Kaydet does; Diff Göster opens it in Değişiklikler.
 */
export function DraftCard({ approval, source, type, ddic, services, state, result, initialRequest, onState, onWritten,
  send, onDiff, onShow }: {
  approval: SapApproval;
  source: string;
  type: string;
  ddic: boolean;
  services: DeveloperServices;
  state: ChangeState;
  result: string;
  initialRequest: string;
  onState: (state: ChangeState, result: string) => void;
  onWritten: (request: string) => void;
  send: (text: string) => void;
  onDiff: () => void;
  onShow: () => void;
}) {
  const isNew = approval.kind === "program";
  const short = ddic && !/^[A-Z]{4}$/.test(shortType(type)) ? "DDIC" : shortType(type);
  if (state !== "open")
    return <Closed isNew={isNew} name={approval.name} state={state} result={result} types={[short]} pkg={approval.package} onCode={onShow} />;
  return <OpenDraft {...{ approval, source, short, ddic, services, initialRequest, onState, onWritten, send, onDiff, isNew }} />;
}

function OpenDraft({ approval, source, short, ddic, services, initialRequest, onState, onWritten, send, onDiff, isNew }: {
  approval: SapApproval; source: string; short: string; ddic: boolean; services: DeveloperServices; initialRequest: string;
  onState: (state: ChangeState, result: string) => void; onWritten: (request: string) => void; send: (text: string) => void;
  onDiff: () => void; isNew: boolean;
}) {
  const choice = useRequestChoice({
    objects: [{ type: short, name: approval.name, new: isNew }],
    pkg: approval.package,
    services,
    summary: approval.title,
    initialRequest: initialRequest || approval.transportHint || "",
  });
  const local = choice.local;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const ready = !busy && !choice.loading && !choice.error && !choice.blocked.length && (local || choice.requestReady) &&
    !!services.approveSapProposal;
  async function approve() {
    setBusy("SAP'ye yazılıyor");
    setError("");
    try {
      const signal = AbortSignal.timeout(180000);
      const target = await choice.resolve(signal);
      const written = await services.approveSapProposal!({ token: approval.token, sha256: approval.sha256, transport: target }, signal);
      if (target) rememberRequest(target);
      onWritten(target);
      onState("applied", [target || "yerel", isNew ? "aktif" : (written.answer || "yazıldı").slice(0, 60)].join(" · "));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="mxc" role="group" aria-label={`${isNew ? "Yeni nesne" : "Değişiklik"}: ${approval.name}`}>
      <div className="mxc-head"><CardTitle isNew={isNew} name={approval.name} /></div>
      <Chips types={[short]} pkg={approval.package} />
      <ObjectLine type={short} name={approval.name} isNew={isNew} lines={lineCount(source)} errors={[]} />
      {ddic && <DdicTable type={short} source={source} />}
      {choice.loading && <div className="mxc-why"><span className="codicon codicon-loading codicon-modifier-spin" />SAP request ve kilitleri kontrol ediyor…</div>}
      {choice.error ? (
        <div className="mxc-msg Critical">
          Request bilgisi alınamadı: {choice.error}. Karşılaştır ile Değişiklikler alanında Kaydet&apos;le devam edebilirsiniz.
        </div>
      ) : (
        <RequestField choice={choice} local={local} what="nesne" />
      )}
      {error && <div className="mxc-msg Negative">{error}</div>}
      {showCode && <CodeBlock items={[{ name: approval.name, source }]} />}
      <div className="mxc-actions">
        <button className="mxc-btn approve" disabled={!ready} onClick={() => void approve()} title="SAP'ye yaz">
          <span className={`codicon ${busy ? "codicon-loading codicon-modifier-spin" : "codicon-check"}`} /> Onayla
        </button>
        <button className="mxc-btn reject" disabled={!!busy} onClick={() => {
          onState("rejected", "");
          send("Değişikliği reddediyorum; SAP'ye yazılmadı.");
        }}>
          <span className="codicon codicon-close" /> Reddet
        </button>
        <button className="mxc-ghost" aria-expanded={reviseOpen} onClick={() => setReviseOpen(!reviseOpen)}>
          <span className="codicon codicon-edit" /> Revize <span className={`codicon codicon-chevron-${reviseOpen ? "up" : "down"}`} />
        </button>
        <button className="mxc-ghost" onClick={onDiff} title="Değişiklikler alanında karşılaştır">
          <span className="codicon codicon-diff" /> Karşılaştır
        </button>
        <button className="mxc-ghost" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>
          <span className="codicon codicon-code" /> {showCode ? "Kodu Gizle" : "Kodu Göster"}
        </button>
      </div>
      {busy && <div className="mxc-why"><span className="codicon codicon-loading codicon-modifier-spin" />{busy}…</div>}
      {reviseOpen && (
        <Revise onSend={(text) => {
          onState("revise", "");
          send(`Değişikliği düzelt: ${text}`);
        }} />
      )}
    </div>
  );
}
