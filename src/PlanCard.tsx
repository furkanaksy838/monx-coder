import { useState } from "react";
import type { DevPlan, DeveloperServices } from "./contracts";
import { PackagePicker } from "./PackagePicker";
import { usePlan } from "./PlanDialog";
import "./plan-card.css";

export type PlanCardState = "open" | "approved" | "rejected";

/**
 * The object plan as a card in the chat (26 Nov 2026, like VexHub's "Yeni nesne" card): the package already chosen
 * (the plan's, the conversation's remembered one, else the last used), every object with its name checked by SAP,
 * and one click: Onayla. Reddet and Revize stay in the same card; an answered card shrinks to one line.
 * Nothing is created in SAP here; Onayla tells the model the final plan and it writes the code.
 */
export function PlanCard({
  plan,
  services,
  state,
  result,
  initialPackage = "",
  onApprove,
  onReject,
  onRevise,
}: {
  plan: DevPlan;
  services: DeveloperServices;
  state: PlanCardState;
  /** The one-line answer of a closed card (e.g. "ZMM · 2 nesne"). */
  result?: string;
  initialPackage?: string;
  onApprove: (plan: DevPlan, extras: Record<string, Record<string, string>>, remember: boolean) => void;
  onReject: () => void;
  onRevise: (text: string) => void;
}) {
  if (state !== "open") return <ClosedPlan plan={plan} state={state} result={result} />;
  return <OpenPlan {...{ plan, services, initialPackage, onApprove, onReject, onRevise }} />;
}

function ClosedPlan({ plan, state, result }: { plan: DevPlan; state: PlanCardState; result?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`mx-card mx-card-closed ${state}`}>
      <button className="mx-card-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`codicon ${state === "approved" ? "codicon-pass-filled" : "codicon-circle-slash"}`} />
        <span className="mx-card-kind">Nesne planı</span>
        <span className="mx-card-meta">{result || `${plan.objects.length} nesne`}</span>
        <span className={`mx-pill ${state === "approved" ? "ok" : "off"}`}>{state === "approved" ? "Onaylandı" : "Reddedildi"}</span>
        <span className={`codicon codicon-chevron-${open ? "up" : "down"} mx-card-toggle`} />
      </button>
      {open && (
        <ul className="mx-objects mx-objects-read">
          {plan.objects.map((o) => (
            <li key={o.key}>
              <span className="mx-type">{o.type}</span>
              <code>{o.name || o.hint || o.key}</code>
              <span className="mx-desc-text">{o.description || o.role}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OpenPlan({
  plan,
  services,
  initialPackage,
  onApprove,
  onReject,
  onRevise,
}: {
  plan: DevPlan;
  services: DeveloperServices;
  initialPackage: string;
  onApprove: (plan: DevPlan, extras: Record<string, Record<string, string>>, remember: boolean) => void;
  onReject: () => void;
  onRevise: (text: string) => void;
}) {
  const [remember, setRemember] = useState(!!initialPackage);
  const p = usePlan(plan, services, (approved, extras) => onApprove(approved, extras, remember), initialPackage);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const checking = !p.ready && /kontrol ediliyor|üretiliyor/i.test(p.busy || p.why);
  return (
    <div className="mx-card" role="group" aria-label="Nesne planı">
      <div className="mx-card-head">
        <span className="codicon codicon-symbol-structure" />
        <span className="mx-card-kind">Nesne planı</span>
        <span className="mx-card-meta">{plan.objects.length} nesne</span>
        <span className={`mx-pill ${p.ready ? "ok" : checking ? "wait" : "bad"}`}>
          {p.ready ? "Kontrol tamam" : checking ? "Kontrol ediliyor" : "Eksik var"}
        </span>
      </div>
      {plan.summary && <div className="mx-card-sub">{plan.summary}</div>}

      <div className="mx-field">
        <span className="mx-label">Paket</span>
        <div className="mx-field-control">
          <PackagePicker
            value={p.pkg}
            module={p.module}
            services={services}
            onChange={(next) => {
              p.setPkg(next);
              p.suggested.current = null;
            }}
          />
        </div>
      </div>
      <label className="mx-check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Bu görev için hatırla
      </label>

      <ul className="mx-objects">
        {p.rows.map((r) => {
          const st = p.status(r);
          const missing = r.existing
            ? []
            : p.extraFields(r.type).filter((f) => f.required && !p.extraOf(r, f.name).trim());
          return (
            <li key={r.key} className={`mx-object ${st.state}`}>
              <div className="mx-object-line">
                <span className="mx-type" title={p.typeText(r.type)}>{r.type}</span>
                <input
                  className="mx-name"
                  aria-label={`${p.typeText(r.type)} adı`}
                  value={r.name}
                  maxLength={40}
                  spellCheck={false}
                  onChange={(e) => p.update(r.key, { name: e.target.value.toUpperCase(), edited: true })}
                />
                <span
                  className={`mx-state codicon ${
                    st.state === "Positive" ? "codicon-pass" : st.state === "Negative" ? "codicon-error"
                      : st.state === "Critical" ? "codicon-warning" : "codicon-loading codicon-modifier-spin"
                  }`}
                  title={st.detail || st.text}
                  aria-label={st.text}
                />
              </div>
              <input
                className="mx-desc"
                aria-label="Kısa tanım"
                value={r.description}
                maxLength={70}
                placeholder="Kısa tanım"
                onChange={(e) => p.update(r.key, { description: e.target.value })}
              />
              {st.detail && <div className={`mx-note ${st.state}`}>{st.detail}</div>}
              {missing.map((f) => (
                <ExtraField key={f.name} label={f.label} options={f.options} value={p.extraOf(r, f.name)}
                  onChange={(v) => p.update(r.key, { extra: { ...r.extra, [f.name]: v } })} />
              ))}
            </li>
          );
        })}
      </ul>

      {plan.questions.length > 0 && (
        <div className="mx-questions">
          <span className="codicon codicon-question" />
          <div>
            <b>Netleşmesi gerekenler</b>
            <ul>{plan.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
            <span className="mx-hint">Cevabınızı Revize'ye yazın.</span>
          </div>
        </div>
      )}

      {(plan.steps.length > 0 || p.rows.some((r) => !r.existing && p.extraFields(r.type).length)) && (
        <button className="mx-link" aria-expanded={details} onClick={() => setDetails(!details)}>
          <span className={`codicon codicon-chevron-${details ? "down" : "right"}`} />
          Ayrıntılar{plan.steps.length ? ` · ${plan.steps.length} adım` : ""}
        </button>
      )}
      {details && (
        <div className="mx-details">
          {plan.steps.length > 0 && <ol className="mx-steps">{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
          {p.rows.filter((r) => !r.existing && p.extraFields(r.type).length).map((r) => (
            <div key={r.key} className="mx-extra-group">
              <code>{r.name || r.key}</code>
              {p.extraFields(r.type).map((f) => (
                <ExtraField key={f.name} label={f.label} options={f.options} value={p.extraOf(r, f.name)}
                  onChange={(v) => p.update(r.key, { extra: { ...r.extra, [f.name]: v } })} />
              ))}
            </div>
          ))}
        </div>
      )}

      {p.error && <div className="mx-note Negative">{p.error}</div>}

      <div className="mx-actions">
        <button className="mx-btn primary" disabled={!p.ready} onClick={p.approve}>
          <span className="codicon codicon-check" /> Onayla
        </button>
        <button className="mx-btn" onClick={onReject}>
          <span className="codicon codicon-close" /> Reddet
        </button>
        <button className="mx-btn" aria-expanded={reviseOpen} onClick={() => setReviseOpen(!reviseOpen)}>
          <span className="codicon codicon-edit" /> Revize
        </button>
      </div>
      {!p.ready && <div className="mx-why">{p.busy ? `${p.busy}…` : p.why}</div>}
      {reviseOpen && (
        <div className="mx-revise">
          <textarea
            rows={2}
            maxLength={500}
            value={p.revise}
            autoFocus
            placeholder="Ne değişsin? Örn. iş mantığı global sınıfta olsun"
            onChange={(e) => p.setRevise(e.target.value)}
          />
          <button className="mx-btn" disabled={!p.revise.trim()} onClick={() => onRevise(p.revise.trim())}>
            <span className="codicon codicon-send" /> Revize talep et
          </button>
        </div>
      )}
    </div>
  );
}

function ExtraField({ label, options, value, onChange }: {
  label: string; options?: string[]; value: string; onChange: (value: string) => void;
}) {
  return (
    <label className="mx-extra">
      <span>{label}</span>
      {options?.length ? (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {!value && <option value="">Seçin…</option>}
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      )}
    </label>
  );
}
