import { useEffect, useRef, useState } from "react";
import type { DevPlan, DeveloperServices } from "./contracts";
import { recentPackages } from "./PackagePicker";
import { usePlan } from "./PlanDialog";
import "./plan-card.css";

export type PlanCardState = "open" | "approved" | "rejected";

const TYPE_LABEL: Record<string, string> = {
  PROG: "Program", INCL: "Include", CLAS: "Sınıf", INTF: "Arayüz", FUGR: "Fonksiyon grubu", FUNC: "Fonksiyon modülü",
  DOMA: "Domain", DTEL: "Veri öğesi", STRU: "Yapı", TABL: "Tablo", TTYP: "Tablo tipi", VIEW: "Görünüm", SHLP: "Arama yardımı",
};
const label = (t: string) => TYPE_LABEL[t] || t;

/**
 * The object plan as a card in the chat (26 Nov 2026), drawn after VexHub's "Yeni Nesne" card: a coloured title with
 * the object, chips for type and package, one package choice, and Onayla · Reddet · Revize. Nothing is created in
 * SAP here; Onayla tells the model the final plan and it writes the code. An answered card shrinks to its title.
 */
export function PlanCard(props: {
  plan: DevPlan;
  services: DeveloperServices;
  state: PlanCardState;
  result?: string;
  initialPackage?: string;
  onApprove: (plan: DevPlan, extras: Record<string, Record<string, string>>, remember: boolean) => void;
  onReject: () => void;
  onRevise: (text: string) => void;
}) {
  if (props.state !== "open") return <ClosedPlan plan={props.plan} state={props.state} result={props.result} />;
  return <OpenPlan {...props} initialPackage={props.initialPackage || ""} />;
}

/** "Yeni nesne: ZMM_STOCK_LIST" or "Nesne planı: 3 nesne": the card's title. */
function Title({ plan, names }: { plan: DevPlan; names: string[] }) {
  const one = plan.objects.length === 1;
  const isNew = plan.objects.every((o) => !o.existing);
  return (
    <div className="mxc-title">
      <span className={`codicon ${isNew ? "codicon-new-file" : "codicon-edit"} mxc-title-icon ${isNew ? "new" : "change"}`} />
      <span className={`mxc-title-kind ${isNew ? "new" : "change"}`}>{one ? (isNew ? "Yeni nesne:" : "Değişiklik:") : "Nesne planı:"}</span>
      <span className="mxc-title-name">{one ? names[0] || plan.objects[0].hint : `${plan.objects.length} nesne`}</span>
    </div>
  );
}

function ClosedPlan({ plan, state, result }: { plan: DevPlan; state: PlanCardState; result?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`mxc mxc-closed ${state}`}>
      <div className="mxc-head">
        <Title plan={plan} names={plan.objects.map((o) => o.name)} />
        <span className={`mxc-badge ${state === "approved" ? "ok" : "off"}`}>
          <span className={`codicon ${state === "approved" ? "codicon-check" : "codicon-close"}`} />
          {state === "approved" ? "Onaylandı" : result === "Revize istendi" ? "Revize istendi" : "Reddedildi"}
        </span>
        <button className="mxc-ghost small" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="codicon codicon-list-unordered" /> {open ? "Gizle" : "Nesneler"}
        </button>
      </div>
      {state === "approved" && result && <div className="mxc-chips"><span className="mxc-chip pkg">{result.split(" · ")[0]}</span></div>}
      {open && (
        <div className="mxc-table">
          {plan.objects.map((o) => (
            <div className="mxc-tr" key={o.key}>
              <span className="mxc-chip type">{label(o.type)}</span>
              <code className="mxc-name">{o.name || o.hint}</code>
              <span className="mxc-desc">{o.description || o.role}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OpenPlan({ plan, services, initialPackage, onApprove, onReject, onRevise }: {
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
  const [editing, setEditing] = useState<string>("");
  const pkg = p.pkg.trim().toUpperCase();
  return (
    <div className="mxc" role="group" aria-label="Nesne planı">
      <div className="mxc-head">
        <Title plan={plan} names={p.rows.map((r) => r.name)} />
      </div>
      <div className="mxc-chips">
        {plan.objects.length === 1 ? <span className="mxc-chip type">{label(plan.objects[0].type)}</span>
          : <span className="mxc-chip type">{[...new Set(plan.objects.map((o) => label(o.type)))].join(" · ")}</span>}
        {pkg && <span className={`mxc-chip pkg ${pkg.startsWith("$") ? "local" : ""}`}>{pkg}</span>}
      </div>
      {plan.summary && <div className="mxc-summary">{plan.summary}</div>}

      {/* the objects: a quiet table; a click on a name or a description edits it */}
      <div className="mxc-table" role="table" aria-label="Nesneler">
        {p.rows.map((r) => {
          const st = p.status(r);
          const missing = r.existing ? [] : p.extraFields(r.type).filter((f) => f.required && !p.extraOf(r, f.name).trim());
          return (
            <div key={r.key} className={`mxc-row ${st.state}`} role="row">
              <div className="mxc-tr">
                <span className="mxc-chip type" title={label(r.type)}>{r.type}</span>
                {editing === `${r.key}:name` ? (
                  <input className="mxc-input mono" autoFocus value={r.name} maxLength={40} spellCheck={false}
                    aria-label={`${label(r.type)} adı`}
                    onChange={(e) => p.update(r.key, { name: e.target.value.toUpperCase(), edited: true })}
                    onBlur={() => setEditing("")} onKeyDown={(e) => e.key === "Enter" && setEditing("")} />
                ) : (
                  <button className="mxc-name editable" title="Adı değiştirmek için tıklayın" onClick={() => setEditing(`${r.key}:name`)}>
                    {r.name || <i>ad bekleniyor</i>}
                  </button>
                )}
                <span className={`mxc-state codicon ${st.state === "Positive" ? "codicon-pass-filled" : st.state === "Negative"
                  ? "codicon-error" : st.state === "Critical" ? "codicon-warning" : "codicon-loading codicon-modifier-spin"}`}
                  title={st.detail || st.text} aria-label={st.text} />
              </div>
              {editing === `${r.key}:desc` ? (
                <input className="mxc-input" autoFocus value={r.description} maxLength={70} aria-label="Kısa tanım"
                  onChange={(e) => p.update(r.key, { description: e.target.value })}
                  onBlur={() => setEditing("")} onKeyDown={(e) => e.key === "Enter" && setEditing("")} />
              ) : (
                <button className="mxc-desc editable" title="Tanımı değiştirmek için tıklayın" onClick={() => setEditing(`${r.key}:desc`)}>
                  {r.description || r.role || "Kısa tanım"}
                </button>
              )}
              {st.detail && <div className={`mxc-msg ${st.state}`}>{st.detail}</div>}
              {missing.map((f) => (
                <Extra key={f.name} label={f.label} options={f.options} value={p.extraOf(r, f.name)}
                  onChange={(v) => p.update(r.key, { extra: { ...r.extra, [f.name]: v } })} />
              ))}
            </div>
          );
        })}
      </div>

      {plan.questions.length > 0 && (
        <div className="mxc-info warn">
          <span className="codicon codicon-question" />
          <div>
            {plan.questions.map((q, i) => <div key={i}>{q}</div>)}
            <div className="mxc-muted">Cevabınızı Revize ile yazın.</div>
          </div>
        </div>
      )}

      <div className="mxc-field">
        <span className="mxc-label">Paket:</span>
        <PackageSelect value={pkg} module={p.module} services={services} onChange={(next) => { p.setPkg(next); p.suggested.current = null; }} />
        {pkg.startsWith("$") && <div className="mxc-info"><span className="codicon codicon-info" />Bu nesneler $TMP paketinde; transport gerekmez, başka sisteme taşınmaz.</div>}
      </div>
      <label className="mxc-check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Bu görev için hatırla
      </label>

      {(plan.steps.length > 0 || p.rows.some((r) => !r.existing && p.extraFields(r.type).length)) && (
        <>
          <button className="mxc-link" aria-expanded={details} onClick={() => setDetails(!details)}>
            <span className={`codicon codicon-chevron-${details ? "down" : "right"}`} />
            Ayrıntılar{plan.steps.length ? ` · ${plan.steps.length} adım` : ""}
          </button>
          {details && (
            <div className="mxc-details">
              {plan.steps.length > 0 && <ol>{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
              {p.rows.filter((r) => !r.existing && p.extraFields(r.type).length).map((r) => (
                <div key={r.key} className="mxc-extra-group">
                  <code>{r.name || r.key}</code>
                  {p.extraFields(r.type).map((f) => (
                    <Extra key={f.name} label={f.label} options={f.options} value={p.extraOf(r, f.name)}
                      onChange={(v) => p.update(r.key, { extra: { ...r.extra, [f.name]: v } })} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {p.error && <div className="mxc-msg Negative">{p.error}</div>}

      <div className="mxc-actions">
        <button className="mxc-btn approve" disabled={!p.ready} onClick={p.approve} title={p.ready ? "Planı onayla; kod yazılır" : p.why}>
          <span className="codicon codicon-check" /> Onayla
        </button>
        <button className="mxc-btn reject" onClick={onReject}>
          <span className="codicon codicon-close" /> Reddet
        </button>
        <button className="mxc-ghost" aria-expanded={reviseOpen} onClick={() => setReviseOpen(!reviseOpen)}>
          <span className="codicon codicon-edit" /> Revize <span className={`codicon codicon-chevron-${reviseOpen ? "up" : "down"}`} />
        </button>
      </div>
      {!p.ready && <div className="mxc-why"><span className="codicon codicon-info" />{p.busy ? `${p.busy}…` : p.why}</div>}
      {reviseOpen && (
        <div className="mxc-revise">
          <textarea rows={3} maxLength={500} value={p.revise} autoFocus
            placeholder="Ne değişmeli? (ör. 'iş mantığı global sınıfta olsun')" onChange={(e) => p.setRevise(e.target.value)} />
          <button className="mxc-btn" disabled={!p.revise.trim()} onClick={() => onRevise(p.revise.trim())}>
            <span className="codicon codicon-send" /> Revize talep et
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * One package choice, like VexHub's: the plan's / remembered package, the module's packages (Z<mod>*, Y<mod>*), the
 * last used ones, $TMP (Lokal), and "Paket ara…" that turns the list into a search box.
 */
function PackageSelect({ value, module, services, onChange }: {
  value: string; module: string; services: DeveloperServices; onChange: (pkg: string) => void;
}) {
  const [ofModule, setOfModule] = useState<{ name: string; description: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ name: string; description: string }[]>([]);
  useEffect(() => {
    const m = module.trim().toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(m) || !services.searchSapObjects) return;
    const controller = new AbortController();
    Promise.all([`Z${m}*`, `Y${m}*`].map((q) => services.searchSapObjects!(q, "DEVC", controller.signal)
      .then((a) => a.objects).catch(() => [])))
      .then((lists) => !controller.signal.aborted && setOfModule(lists.flat().slice(0, 12)
        .map((o) => ({ name: o.name, description: o.description || "" }))));
    return () => controller.abort();
  }, [module, services]);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const q = query.trim().toUpperCase();
    if (!searching || q.length < 2 || !services.searchSapObjects) return setFound([]);
    const controller = new AbortController();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      services.searchSapObjects!(q.includes("*") ? q : `${q}*`, "DEVC", controller.signal)
        .then((a) => setFound(a.objects.slice(0, 10).map((o) => ({ name: o.name, description: o.description || "" }))))
        .catch(() => undefined);
    }, 300);
    return () => controller.abort();
  }, [query, searching, services]);

  if (searching)
    return (
      <div className="mxc-search">
        <input className="mxc-input" autoFocus placeholder="Paket ara (ör. ZSD)" value={query}
          onChange={(e) => setQuery(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === "Escape") setSearching(false);
            if (e.key === "Enter" && /^\$?[A-Z0-9_/]{1,30}$/.test(query)) { onChange(query); setSearching(false); }
          }} />
        {found.length > 0 && (
          <div className="mxc-results" role="listbox">
            {found.map((f) => (
              <button key={f.name} role="option" onClick={() => { onChange(f.name); setSearching(false); setQuery(""); }}>
                <code>{f.name}</code><span>{f.description}</span>
              </button>
            ))}
          </div>
        )}
        <button className="mxc-link" onClick={() => setSearching(false)}>Vazgeç</button>
      </div>
    );
  const recent = recentPackages().filter((r) => r !== value && r !== "$TMP" && !ofModule.some((m) => m.name === r));
  return (
    <select className="mxc-select" value={value || ""} aria-label="Paket"
      onChange={(e) => (e.target.value === "__search__" ? setSearching(true) : onChange(e.target.value))}>
      {!value && <option value="">Paket seçin…</option>}
      {value && value !== "$TMP" && !ofModule.some((m) => m.name === value) && <option value={value}>{value}</option>}
      {ofModule.length > 0 && (
        <optgroup label={`${module.toUpperCase()} modülü`}>
          {ofModule.map((m) => <option key={m.name} value={m.name}>{m.name}{m.description ? ` — ${m.description}` : ""}</option>)}
        </optgroup>
      )}
      {recent.length > 0 && (
        <optgroup label="Son kullanılan">
          {recent.map((r) => <option key={r} value={r}>{r}</option>)}
        </optgroup>
      )}
      <option value="$TMP">$TMP (Lokal)</option>
      <option value="__search__">Paket ara…</option>
    </select>
  );
}

function Extra({ label: text, options, value, onChange }: {
  label: string; options?: string[]; value: string; onChange: (value: string) => void;
}) {
  return (
    <label className="mxc-extra">
      <span>{text}</span>
      {options?.length ? (
        <select className="mxc-select" value={value} onChange={(e) => onChange(e.target.value)}>
          {!value && <option value="">Seçin…</option>}
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input className="mxc-input mono" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      )}
    </label>
  );
}
