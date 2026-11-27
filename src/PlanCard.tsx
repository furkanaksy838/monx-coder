import React, { useEffect, useRef, useState } from "react";
import type { DevPlan, DeveloperServices } from "./contracts";
import { recentPackages } from "./PackagePicker";
import { usePlan } from "./plan";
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
          // a new object's required fields stay in its row while typed (27 Nov 2026: the box vanished at the first letter)
          const missing = r.existing ? [] : p.extraFields(r.type).filter((f) => f.required);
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
              {st.detail && (st.state === "Positive"
                ? <div className="mxc-note"><span className="codicon codicon-info" />{st.detail}</div>
                : <div className={`mxc-msg ${st.state}`}>{st.detail}</div>)}
              {missing.map((f) => (
                <Extra key={f.name} label={f.label} options={f.options} value={p.extraOf(r, f.name)}
                  onChange={(v) => p.update(r.key, { extra: { ...r.extra, [f.name]: v } })} />
              ))}
            </div>
          );
        })}
      </div>

      {plan.questions.length > 0 && (
        <details className="mxc-questions">
          <summary>
            <span className="codicon codicon-question" />
            {plan.questions.length} açık soru · cevaplamazsanız varsayılanlar kullanılır
          </summary>
          <ul>{plan.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
          <div className="mxc-muted">Cevabınızı Revize ile yazın.</div>
        </details>
      )}

      <div className="mxc-field">
        <span className="mxc-label">Paket</span>
        <PackageSelect value={pkg} module={p.module} services={services} onChange={(next) => { p.setPkg(next); p.suggested.current = null; }} />
        {pkg.startsWith("$") && <div className="mxc-info"><span className="codicon codicon-info" />Bu nesneler $TMP paketinde; transport gerekmez, başka sisteme taşınmaz.</div>}
      </div>
      <label className="mxc-check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Bu görev için hatırla
      </label>

      {(plan.steps.length > 0 || p.rows.some((r) => !r.existing && p.extraFields(r.type).some((f) => !f.required))) && (
        <>
          <button className="mxc-link" aria-expanded={details} onClick={() => setDetails(!details)}>
            <span className={`codicon codicon-chevron-${details ? "down" : "right"}`} />
            Ayrıntılar{plan.steps.length ? ` · ${plan.steps.length} adım` : ""}
          </button>
          {details && (
            <div className="mxc-details">
              {plan.steps.length > 0 && <ol>{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
              {p.rows.filter((r) => !r.existing && p.extraFields(r.type).some((f) => !f.required)).map((r) => (
                <div key={r.key} className="mxc-extra-group">
                  <code>{r.name || r.key}</code>
                  {p.extraFields(r.type).filter((f) => !f.required).map((f) => (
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

type Pkg = { name: string; description: string };
type Group = { title: string; items: Pkg[] };

/**
 * The package choice (27 Nov 2026): a field that shows the chosen package with its description; a click opens a list
 * with a search box on top and the groups Önerilen (the plan's / remembered package), the module's packages
 * (Z<mod>*, Y<mod>*), Son kullanılan and Yerel ($TMP). Typing searches SAP; arrows, Enter and Esc work.
 */
export function PackageSelect({ value, module, services, onChange }: {
  value: string; module: string; services: DeveloperServices; onChange: (pkg: string) => void;
}) {
  const [ofModule, setOfModule] = useState<Pkg[]>([]);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Pkg[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const known = useRef<Record<string, string>>({});
  useEffect(() => {
    const m = module.trim().toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(m) || !services.searchSapObjects) return;
    const controller = new AbortController();
    Promise.all([`Z${m}*`, `Y${m}*`].map((q) => services.searchSapObjects!(q, "DEVC", controller.signal)
      .then((r) => r.objects).catch(() => [])))
      .then((lists) => {
        if (controller.signal.aborted) return;
        const found = lists.flat().slice(0, 12).map((o) => ({ name: o.name, description: o.description || "" }));
        setOfModule(found);
        if (!valueRef.current && found.length === 1) onChange(found[0].name);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, services]);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const q = query.trim().toUpperCase();
    if (!open || q.length < 2 || !services.searchSapObjects) { setFound([]); setSearching(false); return; }
    const controller = new AbortController();
    window.clearTimeout(timer.current);
    setSearching(true);
    timer.current = window.setTimeout(() => {
      services.searchSapObjects!(q.includes("*") ? q : `${q}*`, "DEVC", controller.signal)
        .then((r) => setFound(r.objects.slice(0, 12).map((o) => ({ name: o.name, description: o.description || "" }))))
        .catch(() => undefined)
        .finally(() => !controller.signal.aborted && setSearching(false));
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer.current); };
  }, [query, open, services]);
  // a click outside closes the list
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  for (const p of [...ofModule, ...found]) if (p.description) known.current[p.name] = p.description;

  const q = query.trim().toUpperCase();
  const match = (p: Pkg) => !q || p.name.includes(q.replace(/\*/g, "")) || p.description.toUpperCase().includes(q);
  const local: Pkg = { name: "$TMP", description: "Yerel: transport yok, başka sisteme taşınmaz" };
  const recent = recentPackages().filter((r) => r !== "$TMP" && !ofModule.some((m) => m.name === r))
    .map((r) => ({ name: r, description: known.current[r] || "" }));
  const suggested = value && value !== "$TMP" && !ofModule.some((m) => m.name === value) && !recent.some((r) => r.name === value)
    ? [{ name: value, description: known.current[value] || "" }] : [];
  const groups: Group[] = (q.length >= 2
    ? [{ title: "SAP'de bulunan", items: found }, { title: "Yerel", items: [local].filter(match) }]
    : [
      { title: "Önerilen", items: suggested },
      { title: `${module.toUpperCase() || "Modül"} modülü`, items: ofModule },
      { title: "Son kullanılan", items: recent.slice(0, 5) },
      { title: "Yerel", items: [local] },
    ]).filter((g) => g.items.length);
  const flat = groups.flatMap((g) => g.items);
  const typed = /^\$?[A-Z][A-Z0-9_/]{0,29}$/.test(q) && !flat.some((p) => p.name === q) ? q : "";

  const pick = (name: string) => { onChange(name); setOpen(false); setQuery(""); setActive(0); };
  const show = () => { setOpen(true); setActive(Math.max(0, flat.findIndex((p) => p.name === value))); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) show(); else setActive((i) => Math.min(i + 1, flat.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (typed && (!flat.length || active < 0)) pick(typed);
      else if (flat[active]) pick(flat[active].name);
      else if (typed) pick(typed);
    } else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setQuery(""); }
  };
  const current = value ? { name: value, description: value === "$TMP" ? local.description : known.current[value] || "" } : null;
  let index = -1;
  return (
    <div className={`mxc-pkg ${open ? "open" : ""}`} ref={box} onKeyDown={onKey}>
      {!open ? (
        <button type="button" className="mxc-pkg-field" aria-haspopup="listbox" aria-expanded={false} onClick={show}>
          <span className={`codicon ${value === "$TMP" ? "codicon-home" : "codicon-package"} mxc-pkg-icon`} />
          {current ? (
            <span className="mxc-pkg-text">
              <b>{current.name}</b>
              {current.description && <small>{current.description}</small>}
            </span>
          ) : <span className="mxc-pkg-text placeholder">Paket seçin</span>}
          <span className="codicon codicon-chevron-down mxc-pkg-caret" />
        </button>
      ) : (
        <div className="mxc-pkg-search">
          <span className="codicon codicon-search" />
          <input autoFocus value={query} spellCheck={false} placeholder="Paket ara ya da adını yazın (ör. ZSD)"
            role="combobox" aria-expanded aria-controls="mxc-pkg-list" aria-label="Paket"
            onChange={(e) => { setQuery(e.target.value.toUpperCase()); setActive(0); }} />
          {searching && <span className="codicon codicon-loading codicon-modifier-spin" />}
          <button type="button" className="mxc-pkg-close" aria-label="Kapat" onClick={() => { setOpen(false); setQuery(""); }}>
            <span className="codicon codicon-close" />
          </button>
        </div>
      )}
      {open && (
        <div className="mxc-pkg-list" id="mxc-pkg-list" role="listbox">
          {groups.map((g) => (
            <div key={g.title} className="mxc-pkg-group" role="group" aria-label={g.title}>
              <div className="mxc-pkg-group-title">{g.title}</div>
              {g.items.map((p) => {
                index += 1;
                const i = index;
                return (
                  <button type="button" key={p.name} role="option" aria-selected={p.name === value}
                    className={`mxc-pkg-option ${i === active ? "active" : ""} ${p.name === value ? "selected" : ""}`}
                    onMouseEnter={() => setActive(i)} onClick={() => pick(p.name)}>
                    <span className={`codicon ${p.name === "$TMP" ? "codicon-home" : "codicon-package"}`} />
                    <span className="mxc-pkg-text"><b>{p.name}</b>{p.description && <small>{p.description}</small>}</span>
                    {p.name === value && <span className="codicon codicon-check mxc-pkg-check" />}
                  </button>
                );
              })}
            </div>
          ))}
          {!flat.length && !searching && (
            <div className="mxc-pkg-empty">{q.length >= 2 ? "SAP'de bu adla paket bulunamadı." : "Aramak için en az 2 harf yazın."}</div>
          )}
          {typed && (
            <button type="button" className="mxc-pkg-option typed" onClick={() => pick(typed)}>
              <span className="codicon codicon-arrow-right" />
              <span className="mxc-pkg-text"><b>{typed}</b><small>Bu adı kullan (Enter)</small></span>
            </button>
          )}
        </div>
      )}
    </div>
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

/**
 * The package card (27 Nov 2026, VexHub's flow): before the first new object of a chat the user picks the package
 * (or local $TMP); the chat remembers it and every object then comes as its own change card.
 */
export function PackageCard({ summary, module, services, state, result, initialPackage, onChoose, onCancel }: {
  summary: string;
  module: string;
  services: DeveloperServices;
  state: "open" | "chosen" | "cancelled";
  result?: string;
  initialPackage: string;
  onChoose: (pkg: string) => void;
  onCancel: () => void;
}) {
  const [pkg, setPkg] = useState(initialPackage || recentPackages()[0] || "");
  if (state !== "open")
    return (
      <div className={`mxc mxc-closed ${state === "chosen" ? "approved" : "rejected"}`}>
        <div className="mxc-head">
          <div className="mxc-title">
            <span className="codicon codicon-package mxc-title-icon new" />
            <span className="mxc-title-kind new">Paket:</span>
            <span className="mxc-title-name">{result || "—"}</span>
          </div>
          <span className={`mxc-badge ${state === "chosen" ? "ok" : "off"}`}>
            <span className={`codicon ${state === "chosen" ? "codicon-check" : "codicon-close"}`} />
            {state === "chosen" ? "Seçildi" : "Vazgeçildi"}
          </span>
        </div>
      </div>
    );
  const value = pkg.trim().toUpperCase();
  return (
    <div className="mxc" role="group" aria-label="Paket seçimi">
      <div className="mxc-head">
        <div className="mxc-title">
          <span className="codicon codicon-package mxc-title-icon new" />
          <span className="mxc-title-kind new">Paket seçin</span>
        </div>
      </div>
      {summary && <div className="mxc-summary">{summary}</div>}
      <div className="mxc-field">
        <span className="mxc-label">Paket</span>
        <PackageSelect value={value} module={module} services={services} onChange={setPkg} />
        {value.startsWith("$") && (
          <div className="mxc-info"><span className="codicon codicon-info" />$TMP: transport gerekmez, başka sisteme taşınmaz.</div>
        )}
      </div>
      <div className="mxc-actions">
        <button className="mxc-btn approve" disabled={!value} onClick={() => onChoose(value)}
          title={value ? "Bu paketle devam et; nesneler tek tek hazırlanır" : "Önce bir paket seçin"}>
          <span className="codicon codicon-arrow-right" /> Devam et
        </button>
        <button className="mxc-ghost" onClick={onCancel}>
          <span className="codicon codicon-close" /> Vazgeç
        </button>
      </div>
      <div className="mxc-why"><span className="codicon codicon-info" />Seçtiğiniz paket bu sohbette hatırlanır.</div>
    </div>
  );
}
