import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import type { DeveloperServices } from "./contracts";
import { recentPackages, rememberPackage } from "./PackagePicker";

/**
 * Geliştirici devri GD-4 / U-1 (13 Dec 2026): the one plan card of "Ajanı uygula", in its own chat in MONX Coder.
 *
 * As ref/16 §10.3: on top the plan, written from the business user's drawing (what the agent does, block by block);
 * under it the steps in their groups (Hazırlık, SAP, Bitiş); Başla and Geri gönder at the bottom. After Başla the
 * steps run on Coder's server (GD-1 §7, server/plan-runner.ts), not here: the card shows the plan record and polls it.
 * The plan stops only at an approval card (every SAP write, under its own step), an error, a pause or its end. A closed
 * browser does not stop it; a new chat or Duraklat pauses it; Devam (or "devam" in this chat) reads SAP, then goes on.
 */
type Engine = NonNullable<DeveloperServices["engine"]>;
type PlanStep = NonNullable<DeveloperServices["planStep"]>;
type Step = { n: number; kind: string; label: string; state: string; symbol: string; block?: string;
  produced: Record<string, any>; checks?: { name: string; ok: boolean; detail?: string }[];
  errors: { message: string; signature: string }[]; attempts: { before: number; after: number };
  stopped?: string | null; options?: string[] };
type Plan = { planId: string; status: string; steps: Step[]; names: { class?: string; methods?: Record<string, string> };
  owner?: string | null; needsTask?: boolean; approvals: { step: number; by: string; at: string; what: string }[];
  job: { state: string; step: number } | null; rev: number };
type Decisions = { required: { key: string; question: string; met: boolean }[]; missing: string[] };

const STOP_TEXT: Record<string, string> = {
  limit: "onarım sınırı doldu", same_error: "aynı hata iki kez geldi", more_errors: "hata sayısı arttı",
  same_prohibition: "aynı yasak ikinci kez denendi", step_tokens: "adımın model bütçesi doldu", rollback_limit: "geri dönüş sınırı doldu",
};
const STATE_TEXT: Record<string, string> = {
  pending: "bekliyor", running: "çalışıyor", waiting_approval: "onay bekliyor", paused: "duraklatıldı", recheck: "yeniden kontrol",
  done: "bitti", error: "hata", interrupted: "yarıda kaldı", sap_half: "SAP'de yarım",
};
const DOT: Record<string, string> = { pending: "", running: "", waiting_approval: "⏸", paused: "⏸", interrupted: "⏸",
  recheck: "↺", done: "✓", error: "✗", sap_half: "✗" };
const PREP = ["names", "contracts", "settings", "agent_py"];
const SAP = ["skeleton", "method", "quality", "register"];
const ERRORS: Record<string, string> = {
  nothing_to_approve: "Onay bekleyen adım yok; kart yenilendi.", write_in_progress: "Bir SAP yazması sürüyor.",
  invalid_package: "Paket adı geçersiz.", invalid_request: "Request numarası geçersiz (ör. MBPK900123).",
  plan_owned_by_other: "Bu plan başka bir geliştiricide.", plan_not_open: "Plan zaten başlamış.",
};

// "Son 24 saat…" → "son 24 saat…", but an acronym stays as it is ("ABAP", "SAP")
const lowerFirst = (t: string) => !t || /^[A-ZÇĞİÖŞÜ]{2}/.test(t) ? t : t.charAt(0).toLocaleLowerCase("tr-TR") + t.slice(1);
const sentence = (t: string) => { const x = t.trim(); return !x ? "" : /[.!?…]$/.test(x) ? x : `${x}.`; };

/** The plan in words, from the drawing: the blocks in the order the flow runs them (start → … → end). */
function writtenPlan(business: { blocks?: any[]; edges?: any[] } | undefined) {
  const blocks = business?.blocks || [];
  const edges = business?.edges || [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const order: any[] = [];
  const seen = new Set<string>();
  const queue = blocks.filter((b) => b.type === "start").map((b) => b.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    order.push(byId.get(id));
    for (const e of edges.filter((x) => x.from === id)) queue.push(e.to);
  }
  for (const b of blocks) if (!seen.has(b.id)) order.push(b);        // a block off the flow still shows
  const lines: { type: string; text: string }[] = [];
  for (const b of order) {
    if (b.type === "end" || b.type === "note") continue;
    const rows = String(b.text || "").split("\n").map((r) => r.trim()).filter(Boolean);
    const kv: Record<string, string> = {};
    const prose: string[] = [];
    for (const r of rows) {
      const m = /^([A-ZÇĞİÖŞÜa-zçğıöşü ]{2,24}):\s*(.+)$/.exec(r);
      if (m) kv[m[1].trim().toLocaleLowerCase("tr-TR")] = m[2].trim(); else prose.push(r);
    }
    const name = String(b.name || b.id);
    let text = "";
    if (b.type === "start") text = sentence(prose[0] || name);
    else if (b.type === "sap_read") {
      text = `SAP'den okur: ${lowerFirst(kv["ne"] || name)}${kv["şart"] ? ` (${kv["şart"].split(";")[0].trim()})` : ""}.`;
      if (kv["kayıt yoksa"]) text += ` Kayıt yoksa ${lowerFirst(sentence(kv["kayıt yoksa"]))}`;
    } else if (b.type === "sap_action") text = `SAP'de yapar: ${lowerFirst(sentence(kv["ne"] || prose[0] || name))} Her yazma onayla.`;
    else if (b.type === "ai") text = `Yapay zekâ ${lowerFirst(sentence(prose[0] || name))}`;
    else if (b.type === "notify") text = `${sentence(prose[0] || name)}${kv["kime"] ? ` Alıcı: ${kv["kime"]}.` : ""}`;
    else if (b.type === "approval") text = `Onay ister: ${lowerFirst(sentence(prose[0] || name))}`;
    else if (b.type === "decision") text = `Karar verir: ${lowerFirst(sentence(prose[0] || name))}`;
    else text = sentence(prose[0] || name);
    if (prose.length > 1 && b.type !== "start") text += ` ${prose.slice(1).map(sentence).join(" ")}`;
    lines.push({ type: b.type, text });
  }
  return lines;
}
/** The last two messages of a step, a repeated one once (the same refusal twice says nothing new). */
const lastErrors = (s: { errors: { message: string }[] }) => [...new Set(s.errors.slice(-2).map((e) => e.message))];
const TYPE_MARK: Record<string, string> = { start: "▶", sap_read: "SAP", sap_action: "SAP", ai: "YZ", notify: "✉", approval: "✓",
  decision: "◇", wait: "◷", request: "?" };

type ReqRow = { request: string; text: string; owner: string };
type ReqInfo = { class: string; package: string; local: boolean; locked: ReqRow | null; requests: ReqRow[]; messages: string[] };
type PkgRow = { name: string; description: string; parent: string };
const PKG_OK = /^[A-Z0-9_$/]{1,30}$/;
const NEW_REQUEST_ERRORS: Record<string, string> = {
  local_package: "Yerel pakette request açılmaz.", invalid_request_text: "Açıklama 1-60 karakter olmalı.",
  request_fixed: "Request artık belli (sınıf yazıldı).", invalid_package: "Paket adı geçersiz.",
};
const errorText = (r: { status: number; body: any }, known: Record<string, string> = {}) =>
  known[r.body?.code] || (r.body?.code === "class_locked" ? `Sınıf ${r.body.request} request'inde kilitli (${r.body.owner}).` : "")
  || r.body?.error || r.body?.code || `HTTP ${r.status}`;

type F4Row = { key: string; main: string; text?: string; side?: string; group?: string };

/**
 * A field with a value help like SAP's F4 (13 Dec 2026), for the Paket and Request fields of the first approval card:
 * F4, the 🔍 button, ↓ or typing opens the list; arrows and Enter choose; Esc or a click outside closes it. The list sits
 * in the card's flow (the card clips what floats).
 */
function F4Field(props: { value: string; onType: (v: string) => void; onPick: (r: F4Row) => void; onOpen: () => void;
  rows: F4Row[]; open: boolean; setOpen: (o: boolean) => void; loading?: boolean; disabled?: boolean; fixed?: boolean;
  placeholder: string; label: string; empty: string; extra?: ReactNode; hint?: string }) {
  const { rows, open, setOpen } = props;
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setActive(0), [rows.length, open]);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open, setOpen]);
  const show = () => { if (!props.disabled && !props.fixed) { setOpen(true); props.onOpen(); } };
  const pick = (r: F4Row) => { props.onPick(r); setOpen(false); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "F4" || (e.key === "ArrowDown" && !open)) { e.preventDefault(); show(); return; }
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" && rows[active]) { e.preventDefault(); pick(rows[active]); }
  };
  const chosen = props.value.trim().toUpperCase();
  return (
    <div className="pc-req" ref={box}>
      <div className="pc-req-field">
        <input value={props.value} disabled={props.disabled || props.fixed} placeholder={props.placeholder}
          role="combobox" aria-expanded={open} aria-autocomplete="list" title={`F4: ${props.label}`}
          onChange={(e) => { props.onType(e.target.value.toUpperCase()); if (!open) show(); }} onKeyDown={onKey}
          // Tab to the next field closes the list (a click in the list keeps the focus here)
          onBlur={(e) => { if (open && !box.current?.contains(e.relatedTarget as Node)) setOpen(false); }} />
        <button type="button" className="pc-req-help" tabIndex={-1} disabled={props.disabled || props.fixed}
          title={`${props.label} (F4)`} aria-label={`${props.label} (F4)`} onClick={() => (open ? setOpen(false) : show())}>
          {props.loading ? <span className="plan-spinner" /> : "🔍"}</button>
      </div>
      {open && (
        <div className="pc-req-list" role="listbox">
          {!rows.length && <div className="pc-req-empty">{props.loading ? "SAP'den okunuyor…" : props.empty}</div>}
          {rows.map((r, i) => (
            <div key={r.key} role="presentation">
              {r.group && r.group !== rows[i - 1]?.group && <div className="pc-req-group">{r.group}</div>}
              <button type="button" role="option" tabIndex={-1} aria-selected={r.main === chosen}
                className={`pc-req-item${i === active ? " active" : ""}${r.main === chosen ? " chosen" : ""}`}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}>
                <span className="pc-req-no">{r.main}</span>
                <span className="pc-req-text">{r.text || "—"}</span>
                <span className="pc-req-owner">{r.side || ""}</span>
              </button>
            </div>
          ))}
          {props.extra}
        </div>
      )}
      {props.hint && <div className="pc-hint">{props.hint}</div>}
    </div>
  );
}

/** Paket: SAP's packages by name (SE80's package search), the ones used last in this browser first, and $TMP. */
function PackageF4(props: { agentId: string; planStep: PlanStep; value: string; onChange: (v: string) => void; disabled?: boolean;
  /** the list is open: the package is still being chosen (the Request field waits) */
  onPicking?: (picking: boolean) => void }) {
  const { agentId, planStep, value, onChange, onPicking } = props;
  const [open, setOpenState] = useState(false);
  const setOpen = useCallback((o: boolean) => { setOpenState(o); onPicking?.(o); }, [onPicking]);
  const [found, setFound] = useState<PkgRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const cache = useRef(new Map<string, PkgRow[]>());
  // what is searched: the typed text, or nothing (the Z*/Y* packages) when the field holds a chosen package
  useEffect(() => {
    if (!open) return;
    const q = query.trim().toUpperCase();
    const hit = cache.current.get(q);
    if (hit) { setFound(hit); setError(""); setLoading(false); return; }
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const r = await planStep(agentId, "packages", { query: q });
        if (r.status >= 300) throw new Error(errorText(r, { invalid_package: "Paket adı geçersiz." }));
        cache.current.set(q, r.body.packages || []);
        if (live) setFound(r.body.packages || []);
      } catch (e: any) {
        if (live) { setFound([]); setError(String(e?.message || e)); }
      } finally {
        if (live) setLoading(false);
      }
    }, q ? 350 : 0);
    return () => { live = false; clearTimeout(t); setLoading(false); };
  }, [open, query, agentId, planStep]);

  const q = query.trim().toUpperCase();
  const recent = q ? [] : recentPackages();
  const seen = new Set<string>(recent);
  const known = new Map(found.map((p) => [p.name, p]));
  const rows: F4Row[] = [
    ...recent.map((p) => ({ key: `r-${p}`, main: p, text: p.startsWith("$") ? "Yerel nesne" : known.get(p)?.description || "",
      side: known.get(p)?.parent ? `üst: ${known.get(p)!.parent}` : "", group: "Son kullanılan" })),
    ...found.filter((p) => !seen.has(p.name)).map((p) => ({ key: p.name, main: p.name, text: p.description,
      side: p.parent ? `üst: ${p.parent}` : "", group: recent.length ? "SAP'deki paketler" : undefined })),
    ...(!q || "$TMP".startsWith(q) ? [{ key: "$TMP", main: "$TMP", text: "Yerel nesne: request gerekmez, başka sisteme taşınmaz",
      group: recent.length || found.length ? "Yerel" : undefined }] : []),
  ].filter((r, i, all) => all.findIndex((x) => x.main === r.main) === i);
  return (
    <F4Field value={value} placeholder="Z… paket ya da $TMP" label="Paket ara" open={open} setOpen={setOpen} rows={rows}
      loading={loading} disabled={props.disabled}
      empty={error ? `Paketler okunamadı: ${error}. Adı elle yazabilirsiniz.` : "Bu adla başlayan paket yok."}
      onOpen={() => undefined}
      onType={(v) => { onChange(v); setQuery(v); }}
      onPick={(r) => { onChange(r.main); setQuery(""); }}
      hint={open ? "" : "F4 ya da 🔍 ile SAP'deki paketlerden seçin; $TMP yereldir."} />
  );
}

/**
 * Request: the requests SAP offers for this class in this package (ADT transport check, read only, as Eclipse asks
 * before a save), and "Yeni request aç" (a Workbench request made in SAP, only on the developer's click). A local package
 * needs no request; a class already locked in a request can only go there, so that one is filled in.
 */
function RequestPicker(props: { agentId: string; planStep: PlanStep; pkg: string; value: string; onChange: (v: string) => void;
  newText: string; disabled?: boolean }) {
  const { agentId, planStep, pkg, value, onChange } = props;
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<ReqInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [making, setMaking] = useState<null | { text: string; busy: boolean; error: string }>(null);
  const cache = useRef(new Map<string, ReqInfo>());
  const inflight = useRef(new Map<string, Promise<ReqInfo | null>>());
  const asked = useRef("");
  const valid = PKG_OK.test(pkg);

  const fetchFor = useCallback((p: string): Promise<ReqInfo | null> => {
    const hit = cache.current.get(p);
    if (hit) { setInfo(hit); setError(""); return Promise.resolve(hit); }
    asked.current = p;
    const running = inflight.current.get(p);
    setLoading(true);
    if (running) return running;                                   // typing does not ask SAP again
    setError("");
    const job = (async () => {
      try {
        const r = await planStep(agentId, "requests", { package: p });
        if (r.status >= 300) throw new Error(errorText(r, { invalid_package: "Paket adı geçersiz." }));
        cache.current.set(p, r.body);                              // only an answer is kept: an error is asked again
        if (asked.current === p) setInfo(r.body);                  // else the package changed meanwhile
        return r.body as ReqInfo;
      } catch (e: any) {
        if (asked.current === p) { setInfo(null); setError(String(e?.message || e)); }
        return null;
      } finally {
        inflight.current.delete(p);
        if (asked.current === p) setLoading(false);
      }
    })();
    inflight.current.set(p, job);
    return job;
  }, [agentId, planStep]);

  // the package is known: ask SAP once (debounced), so a local package or a locked class shows before F4
  useEffect(() => {
    setInfo(null);
    setError("");
    setLoading(false);
    setMaking(null);
    asked.current = pkg;                                           // an answer for the old package is dropped
    if (!valid) return;
    const t = setTimeout(() => { fetchFor(pkg).catch(() => undefined); }, cache.current.has(pkg) ? 0 : 600);
    return () => clearTimeout(t);
  }, [pkg, valid, fetchFor]);
  useEffect(() => {
    if (!info) return;
    if (info.local && value) onChange("");
    else if (info.locked?.request && value !== info.locked.request) onChange(info.locked.request);
  }, [info]);                                                      // eslint-disable-line react-hooks/exhaustive-deps

  const closeOrOpen = useCallback((o: boolean) => { setOpen(o); if (!o) setMaking(null); }, []);
  const make = async () => {
    if (!making) return;
    setMaking({ ...making, busy: true, error: "" });
    try {
      const r = await planStep(agentId, "new-request", { package: pkg, text: making.text.trim() });
      if (r.status >= 300) throw new Error(errorText(r, NEW_REQUEST_ERRORS));
      const row = { request: r.body.request, text: r.body.text, owner: r.body.owner || "" };
      const next = { ...(info || { class: "", package: pkg, local: false, locked: null, messages: [] }),
        requests: [row, ...(info?.requests || []).filter((x) => x.request !== row.request)] } as ReqInfo;
      cache.current.set(pkg, next);
      setInfo(next);
      onChange(row.request);
      setMaking(null);
      setOpen(false);
    } catch (e: any) {
      setMaking((m) => m && { ...m, busy: false, error: String(e?.message || e) });
    }
  };

  const q = value.trim().toUpperCase();
  const all = info?.locked ? [info.locked] : info?.requests || [];
  const exact = all.some((r) => r.request === q);
  const list = !q || exact ? all : all.filter((r) => `${r.request} ${r.text} ${r.owner}`.toUpperCase().includes(q));
  const fixed = !!info?.local || !!info?.locked;
  const canMake = valid && !!info && !fixed;

  const hint = !valid ? "Önce paketi girin; request listesi pakete göre gelir."
    : loading && !info ? "SAP'den request'ler okunuyor…"
    : error ? `Request listesi okunamadı: ${error}. Numarayı elle yazabilirsiniz.`
    : info?.local ? `${info.package || pkg} yerel paket: request gerekmez.`
    : info?.locked ? `${info.class} sınıfı ${info.locked.request} request'inde kilitli (${info.locked.owner}); o request kullanılır.`
    : open ? ""
    : info ? (info.requests.length ? "F4 ya da 🔍 ile request'lerinizden seçin ya da yenisini açın."
      : "Bu paket için açık request'iniz yok; F4 → Yeni request aç.")
    : "";

  const extra = (
    <>
      {!!info?.messages?.length && <div className="pc-req-msg">{info.messages.join(" · ")}</div>}
      {canMake && !making && (
        <button type="button" className="pc-req-new" onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMaking({ text: props.newText.slice(0, 60), busy: false, error: "" })}>+ Yeni request aç…</button>
      )}
      {canMake && making && (
        <div className="pc-req-make">
          <div className="pc-req-make-title">Yeni Workbench request'i · paket {info?.package || pkg}</div>
          <input value={making.text} maxLength={60} autoFocus placeholder="Request açıklaması" disabled={making.busy}
            onChange={(e) => setMaking({ ...making, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && making.text.trim()) { e.preventDefault(); make(); }
              else if (e.key === "Escape") { e.preventDefault(); setMaking(null); }
            }} />
          {making.error && <div className="pc-error-text">{making.error}</div>}
          <div className="pc-req-make-actions">
            <Button design="Emphasized" disabled={making.busy || !making.text.trim()} onClick={make}>
              {making.busy ? "SAP'de açılıyor…" : "SAP'de aç"}</Button>
            <Button design="Transparent" disabled={making.busy} onClick={() => setMaking(null)}>Vazgeç</Button>
            <span className="pc-hint">Request SAP'de hemen açılır; sınıf yine yalnız Onayla'da yazılır.</span>
          </div>
        </div>
      )}
    </>
  );

  return (
    <F4Field value={info?.local ? "" : value} placeholder={info?.local ? "yerel, gerekmez" : "MBPK900123"} label="Request ara"
      open={open} setOpen={closeOrOpen}
      rows={list.map((r) => ({ key: r.request, main: r.request, text: r.text, side: r.owner }))}
      loading={loading} disabled={props.disabled} fixed={fixed}
      empty={!valid ? "Önce paketi girin." : error || (all.length ? "Eşleşen request yok." : "Bu paket için açık request'iniz yok.")}
      onOpen={() => { if (valid) fetchFor(pkg).catch(() => undefined); }}
      onType={onChange} onPick={(r) => onChange(r.main)} extra={extra} hint={hint} />
  );
}

export function DevPlanCard(props: {
  agentId: string; engine: Engine; planStep: PlanStep; onClose?: () => void;
  /** U-1: in the chat stream (Ajanı uygula's chat). */
  inline?: boolean;
  returnHandoff?: (id: string, note: string) => Promise<unknown>;
  /** The plan is done: its agent.py opens as the code agent (Test et, then Yayımla). */
  onCode?: (gen: any) => void;
}) {
  const { agentId, engine, planStep } = props;
  const [plan, setPlan] = useState<Plan | null>(null);
  const [decisions, setDecisions] = useState<Decisions | null>(null);
  const [task, setTask] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pkg, setPkg] = useState("");
  const [request, setRequest] = useState("");
  const [returnNote, setReturnNote] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [prepOpen, setPrepOpen] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [taskInfo, setTaskInfo] = useState<{ request: string; owner: string } | null>(null);
  const [pkgPicking, setPkgPicking] = useState(false);
  const alive = useRef(true);
  const nudged = useRef(false);

  const load = useCallback(async () => {
    const r = await engine("GET", `/agents/${agentId}/plan`);
    if (r.status >= 300) throw new Error(r.body?.code || r.body?.error || `HTTP ${r.status}`);
    let p = r.body.plan;
    if (!p) {
      const o = await engine("POST", `/agents/${agentId}/plan`, {});
      if (o.status >= 300) throw new Error(o.body?.code || `HTTP ${o.status}`);
      p = o.body.plan;
    }
    if (!alive.current) return;
    setPlan(p);
    if (p.status === "open") {
      const d = await engine("GET", `/agents/${agentId}/plan/decisions`);
      if (d.status < 300 && alive.current) setDecisions(d.body);
    }
    const sk = p.steps.find((s: Step) => s.kind === "skeleton");
    if (sk?.produced?.package) setPkg(sk.produced.package);
    if (sk?.produced?.request) setRequest(sk.produced.request);
  }, [agentId, engine]);

  useEffect(() => {
    alive.current = true;
    load().catch((e) => setError(String(e?.message || e)));
    engine("GET", `/agents/${agentId}/handoff`).then((r) => r.status < 300 && alive.current && setTask(r.body)).catch(() => undefined);
    return () => { alive.current = false; };
  }, [agentId, engine, load]);

  // The steps run on the server: the card follows the plan record (quick while a step works, slow while it waits)
  const working = plan?.steps.some((s) => s.state === "running") || plan?.job?.state === "running";
  useEffect(() => {
    if (!plan || ["open", "published", "returned", "cancelled"].includes(plan.status)) return;
    const t = setTimeout(() => load().catch(() => undefined), working ? 2000 : 6000);
    return () => clearTimeout(t);
  }, [plan, working, load]);
  // Opened again (a new tab, after a Coder restart): the server picks the plan up where it is
  useEffect(() => {
    if (!plan || nudged.current || !["running", "waiting_approval"].includes(plan.status)) return;
    nudged.current = true;
    planStep(agentId, "run", {}).then(() => load()).catch(() => undefined);
  }, [plan, agentId, planStep, load]);

  const must = async (r: Promise<{ status: number; body: any }>) => {
    const out = await r;
    if (out.status >= 300) throw new Error(ERRORS[out.body?.code] || (out.body?.code ? `${out.body.code}${out.body.missing ? ": "
      + out.body.missing.join(", ") : ""}` : out.body?.error || `HTTP ${out.status}`));
    return out.body;
  };
  async function act(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(String(e?.message || e));
      await load().catch(() => undefined);
    } finally {
      setBusy("");
    }
  }

  if (!plan) {
    return <div className="monx-plan-card inline pc">{error ? <MessageStrip design="Negative">{error}</MessageStrip> : <BusyIndicator active />}</div>;
  }

  const h = task?.handoff || {};
  const business = h.business || task?.document?.business;
  const lines = writtenPlan(business);
  const reads = (task?.reads || h.reads || []) as any[];
  const blocks = (business?.blocks || []) as any[];
  const started = plan.status !== "open";
  const missing = decisions?.missing || [];
  // 15 Dec 2026: no "İşlem kaydı" step (Test et registers); an older plan's one is not shown
  const steps = plan.steps.filter((s) => s.kind !== "register");
  const total = steps.length;
  const doneCount = steps.filter((s) => s.state === "done").length;
  const current = steps.find((s) => s.state !== "done");
  const waiting = steps.find((s) => s.state === "waiting_approval" && s.produced?.draft);
  const prep = steps.filter((s) => PREP.includes(s.kind));
  const prepDone = prep.length > 0 && prep.every((s) => s.state === "done");
  const skel = steps.find((s) => s.kind === "skeleton");
  const usedPkg = skel?.produced?.package || "";
  const usedReq = skel?.produced?.request || "";
  const cls = plan.names?.class || "";
  // the server is on it: its step runs, or it is the next one of a running plan (no card, no error before it)
  const busyStep = (s: Step) => s.state === "running" || (plan.status === "running" && current?.n === s.n
    && ["pending", "recheck"].includes(s.state) && s.kind !== "finish");

  /** What a step will do (before) or did (after), in a short line (ref/16 §10.3, the column on the right). */
  const detail = (s: Step): string => {
    const o = s.produced || {};
    if (s.kind === "names") return cls ? [cls, ...Object.values(plan.names?.methods || {}).map((m) => String(m).toUpperCase())].join(" · ")
      : "sınıf ve metot adları, SAP'de çakışma kontrolü";
    if (s.kind === "contracts") {
      const fields = reads.reduce((n, r) => n + ((r.fields || []).length), 0);
      return s.state === "done" ? `${o.methods ?? reads.length} metot sözleşmesi${fields ? ` · çıktı: ${fields} alan` : ""}`
        : `girdiler ve çıktılar${fields ? ` · çıktı: ${fields} alan` : ""}`;
    }
    if (s.kind === "settings") {
      const parts = [blocks.find((b) => b.type === "start")?.name, blocks.some((b) => b.type === "ai") && "yapay zekâ talimatı",
        blocks.some((b) => b.type === "notify") && "e-posta metni"].filter(Boolean);
      return `${parts.join(" · ") || "ayarlar"}${s.state === "done" && Number(o.generated) > 0 ? ` · ${o.generated} alan üretildi` : ""}`;
    }
    if (s.kind === "agent_py") return s.state === "done" ? `${o.lines ? `${o.lines} satır · ` : ""}kuru çalıştırma geçti`
      : "SAP_METOTLAR tablosu dahil; örnek veriyle kuru çalıştırma";
    if (s.kind === "skeleton") return s.state === "done" ? [o.class || cls, o.package, o.request].filter(Boolean).join(" · ")
      : "bütün metot tanımları, gövdeler boş → onay → yaz → etkinleştir";
    if (s.kind === "method") {
      const op = String(plan.names?.methods?.[s.block || ""] || "").toUpperCase();
      return [op, s.state === "done" ? "yazıldı · etkin · imza ✓"
        : busyStep(s) ? (plan.job?.state === "running" && plan.job.step === s.n ? "monX gövdeyi yazıyor…" : "SAP'de kontrol ediliyor…")
        : "gövde → kontrol → onay → yaz → etkinleştir → imza kontrolü"].filter(Boolean).join(" · ");
    }
    if (s.kind === "quality") return s.state === "done" ? (s.checks || []).map((c) => c.detail || c.name).join(" · ") || "geçti"
      : "test sınıfı (onaylı) · ABAP Unit · ATC";
    if (s.kind === "register") return s.state === "done" ? `${(o.ops || []).length} işlem kayıtlı` : "sınıfın işlemleri bu ajana kaydedilir (onaylı)";
    if (s.kind === "finish") return "Test et ile deneyin (mail size gelir) · sonra Yayımla";
    return "";
  };
  const label = (s: Step) => s.kind === "finish" ? "Hazır" : s.kind === "method" ? s.label.replace(/^Metot:\s*/, "") : s.label;

  const dot = (s: Step) => {
    const spin = busyStep(s) || (busy && waiting?.n === s.n && busy.startsWith("SAP"));
    return spin ? <span className="pc-dot running"><span className="plan-spinner" /></span>
      : <span className={`pc-dot ${s.state}`} title={STATE_TEXT[s.state]}>{DOT[s.state] ?? ""}</span>;
  };

  /** The approval card of a SAP write, under its own step: what is written where; only Onayla writes. */
  const approval = (s: Step) => {
    const d = s.produced.draft || {};
    const first = s.kind === "skeleton";
    const what = s.kind === "skeleton" ? `${cls} sınıfı bütün metot tanımlarıyla SAP'ye yazılacak ve etkinleştirilecek.`
      : s.kind === "method" ? `${label(s)} metodunun gövdesi ${cls} sınıfına yazılacak ve etkinleştirilecek.`
      : s.kind === "quality" ? `Test sınıfı ${cls} sınıfına yazılacak, ABAP Unit çalışacak.`
      : `${cls} sınıfının işlemleri bu ajan için YMONX_ACTREG'e kaydedilecek.`;
    const code = d.source || (d.lines || []).join("\n");
    return (
      <div className="pc-approval">
        <div className="pc-approval-head">Onayınız gerekiyor</div>
        <div className="pc-approval-what">{what}</div>
        {code && <button type="button" className="pc-link" onClick={() => setShowCode(!showCode)}>
          {showCode ? "Kodu gizle" : s.kind === "register" ? "Kaydı göster" : "Kodu göster"}</button>}
        {code && showCode && <pre className="pc-source">{code}</pre>}
        {first ? (
          <div className="pc-transport">
            <div className="pc-transport-row"><span>Paket</span>
              <PackageF4 agentId={agentId} planStep={planStep} value={pkg} onChange={setPkg} disabled={!!busy}
                onPicking={setPkgPicking} /></div>
            <div className="pc-transport-row"><span>Request</span>
              <RequestPicker agentId={agentId} planStep={planStep} pkg={pkgPicking ? "" : pkg.trim()} value={request} onChange={setRequest}
                newText={`monX ajan: ${h.title || task?.name || cls}`} disabled={!!busy} /></div>
            <div className="pc-hint">Paket ve request bir kez sorulur; sonraki adımlar aynısını kullanır.</div>
          </div>
        ) : (usedPkg || usedReq) && <div className="pc-hint">Paket {usedPkg || "—"} · Request {usedReq || "yerel"}</div>}
        <div className="pc-approval-actions">
          <Button design="Emphasized" disabled={!!busy || (first && !pkg)}
            onClick={() => act("SAP'ye yazılıyor", async () => {
              const out = await must(planStep(agentId, "approve", first ? { package: pkg, request } : {}));
              if (out.ok === false) throw new Error(out.message || (out.errors || []).join(" · ") || "SAP yazmadı.");
              if (first && pkg.trim()) rememberPackage(pkg.trim().toUpperCase());
              setShowCode(false);
            })}>Onayla ve SAP'ye yaz</Button>
        </div>
      </div>
    );
  };

  /** A step stopped: what happened and what the developer can do (GD-5 options). */
  const stopped = (s: Step) => (
    <div className="pc-stop">
      {lastErrors(s).map((m, i) => <div key={i} className="pc-error-text">{m}</div>)}
      {s.stopped && <div className="pc-hint">Adım durdu: {STOP_TEXT[s.stopped] || s.stopped}</div>}
      <div className="pc-row-actions">
        {(s.options || []).includes("retry") && <Button disabled={!!busy} onClick={() => act("monX tekrar deniyor", async () => {
          await must(engine("POST", `/agents/${agentId}/plan/steps/${s.n}/retry`, {}));
          await must(planStep(agentId, "run", {}));
        })}>monX tekrar denesin</Button>}
        {!(s.options || []).length && s.state === "error" && <Button disabled={!!busy} onClick={() => act("Tekrar deneniyor", async () => {
          await must(planStep(agentId, "run", { again: s.n }));
        })}>Tekrar dene</Button>}
        {(s.options || []).includes("self_fix") && <Button design="Transparent" onClick={() => setNote(
          "Editörde Sorunlar panelinden ya da 'monX düzeltsin' ile düzeltin; sonra Tekrar dene.")}>Kendim düzelteyim</Button>}
        {(s.options || []).includes("rollback") && ["skeleton", "method"].includes(s.kind) &&
          <Button design="Transparent" disabled={!!busy} onClick={() => {
            if (window.confirm(`${label(s)}: bu adımın SAP'ye yazdıkları geri alınsın mı?`))
              act("Geri alınıyor", async () => {
                const out = await must(planStep(agentId, `undo/${s.n}`, { request: usedReq }));
                if (out.ok === false) throw new Error((out.errors || []).join(" · ") || "Geri alınamadı.");
                await must(planStep(agentId, "run", {}));
              });
          }}>Geri al</Button>}
      </div>
    </div>
  );

  const row = (s: Step) => {
    const isOpen = open === s.n;
    const stuck = s.state === "error" || s.state === "sap_half";
    return (
      <li key={s.n} className={`pc-step ${s.state}${current?.n === s.n && started ? " current" : ""}`}>
        {dot(s)}
        <div className="pc-step-main">
          <button type="button" className="pc-step-head" onClick={() => setOpen(isOpen ? null : s.n)}>
            <span className="pc-step-label">{label(s)}</span>
            {(s.state === "waiting_approval" || s.state === "interrupted" || s.state === "sap_half" || s.state === "paused") &&
              <span className={`pc-badge ${s.state}`}>{STATE_TEXT[s.state]}</span>}
          </button>
          <div className="pc-step-detail">{detail(s)}</div>
          {stuck && stopped(s)}
          {waiting?.n === s.n && approval(s)}
          {isOpen && (
            <div className="pc-step-more">
              {(s.checks || []).map((c, i) => <div key={i}>{c.ok ? "✓" : "✗"} {c.name}{c.detail ? ` · ${c.detail}` : ""}</div>)}
              {(s.attempts.before > 0 || s.attempts.after > 0) && <div>Onarım: yazmadan önce {s.attempts.before}/3 · sonra {s.attempts.after}/2</div>}
              {plan.approvals.filter((a) => a.step === s.n).map((a, i) => <div key={i}>Onay: {a.what} · {a.by} · {a.at.slice(0, 16).replace("T", " ")}</div>)}
              {!stuck && lastErrors(s).map((m, i) => <div key={i} className="pc-error-text">{m}</div>)}
              {!(s.checks || []).length && !s.attempts.before && !s.attempts.after && !s.errors.length &&
                <div>Durum: {STATE_TEXT[s.state] || s.state}</div>}
            </div>
          )}
        </div>
      </li>
    );
  };

  const group = (title: string, hint: string, list: Step[]) => list.length > 0 && (
    <section className="pc-group">
      <div className="pc-group-title">{title}<span>{hint}</span></div>
      <ol className="pc-steps">{list.map(row)}</ol>
    </section>
  );

  const pausedText = plan.status === "paused" ? "Duraklatıldı. Plan bu sohbette bekliyor; Devam'a basın ya da \"devam\" yazın."
    : plan.status === "interrupted" || steps.some((s) => s.state === "interrupted")
      ? "Bir adım yarıda kaldı (Coder yeniden başladı). Devam önce SAP'yi okur, sonra kaldığı yerden sürer." : "";
  const finished = started && current?.kind === "finish";

  return (
    <div className="monx-plan-card inline pc" data-plan={plan.planId}>
      <header className="pc-head">
        <div className="pc-kicker">Plan{started ? ` · ${doneCount}/${total}` : ""}</div>
        <div className="pc-title">{h.title || task?.name || agentId}</div>
        <div className="pc-meta">
          {[h.sentBy && `İş kullanıcısı ${h.sentBy}`, (h.businessRev || task?.businessRev) && `Akış sürümü ${h.businessRev || task?.businessRev}`,
            plan.owner && started && `Geliştirici ${plan.owner}`].filter(Boolean).join(" · ")}
        </div>
        {started && <div className="pc-progress"><span style={{ width: `${Math.round((doneCount / Math.max(total, 1)) * 100)}%` }} /></div>}
      </header>

      {lines.length > 0 && (
        <section className="pc-summary">
          <div className="pc-section-title">Ajan ne yapacak</div>
          <ol className="pc-flow">
            {lines.map((l, i) => (
              <li key={i}><span className={`pc-mark t-${l.type}`}>{TYPE_MARK[l.type] || "•"}</span><span>{l.text}</span></li>
            ))}
          </ol>
          {h.note && <div className="pc-note">Geliştiriciye not: {h.note}</div>}
        </section>
      )}

      {/* Decisions are the consultant's (14 Dec 2026): the developer does not answer them here; the work goes back. */}
      {!started && missing.length > 0 && (
        <section className="pc-decisions">
          <MessageStrip design="Critical" hideCloseButton>
            Danışman bu kararları vermemiş; plan bunlar olmadan başlamaz. Kararlar geliştiricide verilmez: işi danışmana geri gönderin.
          </MessageStrip>
          <ol className="pc-missing">
            {decisions!.required.filter((r) => !r.met).map((r) => <li key={r.key}>{r.question}</li>)}
          </ol>
          {props.returnHandoff && h.id ? (
            <div className="pc-return">
              <textarea value={returnNote} rows={2} placeholder="Danışmana ek not (isteğe bağlı)"
                onChange={(e) => setReturnNote(e.target.value)} />
              <Button design="Emphasized" disabled={!!busy} onClick={() => {
                const list = decisions!.required.filter((r) => !r.met).map((r) => `- ${r.question}`).join("\n");
                const why = `Eksik kararlar (akışta netleştirip yeniden gönderin):\n${list}${returnNote.trim() ? `\n\nNot: ${returnNote.trim()}` : ""}`;
                if (window.confirm("İş, bu eksik kararlarla danışmana geri gönderilsin mi?"))
                  act("Geri gönderiliyor", async () => { await props.returnHandoff!(h.id, why.slice(0, 2000)); setReturnNote(""); });
              }}>Danışmana geri gönder</Button>
            </div>
          ) : <div className="pc-hint">Bu iş buradan geri gönderilemiyor; danışmana bu kararları iletin.</div>}
        </section>
      )}

      <div className="pc-section-title pc-plan-title">Uygulama planı</div>
      {prepDone && !prepOpen ? (
        <section className="pc-group">
          <div className="pc-group-title">Hazırlık<span>otomatik, SAP'ye yazmaz</span></div>
          <ol className="pc-steps">
            <li className="pc-step done pc-folded">
              <span className="pc-dot done">✓</span>
              <div className="pc-step-main">
                <button type="button" className="pc-step-head" onClick={() => setPrepOpen(true)}>
                  <span className="pc-step-label">Hazırlık bitti</span><span className="pc-more">göster</span>
                </button>
                <div className="pc-step-detail">{prep.map(detail).filter(Boolean)[0]} · {prep.length} adım ✓</div>
              </div>
            </li>
          </ol>
        </section>
      ) : group("Hazırlık", "otomatik, SAP'ye yazmaz", prep)}
      {group("SAP", "her yazma onay kartıyla", steps.filter((s) => SAP.includes(s.kind)))}
      {group("Bitiş", "", steps.filter((s) => s.kind === "finish"))}

      {started && plan.needsTask && (
        <section className="pc-decisions">
          <MessageStrip design="Critical" hideCloseButton>
            {taskInfo?.request
              ? `Sınıf ${taskInfo.request} request'inde (sahibi ${taskInfo.owner}). SE09'da bu request'e kendinize görev ekleyin ya da sahibinden ekletin; sonra tekrar kontrol edin.`
              : "Plan devralındı: SAP'ye yeniden yazmadan önce request'te sizin göreviniz olmalı."}
          </MessageStrip>
          <Button disabled={!!busy} onClick={() => act("Request kontrol ediliyor", async () => {
            const r = await must(planStep(agentId, "task-check", {}));            // read only (ADT transport check)
            setTaskInfo(r.ok ? null : { request: r.request, owner: r.owner });
            if (r.ok) await must(planStep(agentId, "run", {}));
          })}>Request'i kontrol et</Button>
        </section>
      )}

      {error && <MessageStrip design="Negative" hideCloseButton>{error}</MessageStrip>}
      {note && <MessageStrip design="Information" onClose={() => setNote("")}>{note}</MessageStrip>}

      <footer className="pc-foot">
        {!started && (
          <>
            <span className="pc-foot-text">{missing.length > 0 ? "Başla, danışman eksik kararları verip işi yeniden gönderince açılır."
              : "Başla'dan sonra adımlar kendiliğinden ilerler; yalnız SAP'ye yazmadan önce onayınızı ister."}</span>
            <div className="pc-foot-actions">
              {props.returnHandoff && h.id && missing.length === 0 && (
                <Button design="Transparent" disabled={!!busy} onClick={() => {
                  const why = window.prompt("Geri gönderme nedeni (iş kullanıcısına gider):") || "";
                  if (why.trim()) act("Geri gönderiliyor", async () => { await props.returnHandoff!(h.id, why); });
                }}>Geri gönder</Button>
              )}
              <Button design="Emphasized" disabled={!!busy || missing.length > 0}
                onClick={() => act("Başlatılıyor", async () => {
                  nudged.current = true;
                  await must(planStep(agentId, "run", { start: true }));
                })}>Başla</Button>
            </div>
          </>
        )}
        {started && !finished && (
          <>
            <span className="pc-foot-text">
              {busy ? `${busy}…` : pausedText || [`Durum: ${doneCount}/${total}`, usedPkg && `paket ${usedPkg}`, usedReq && `request ${usedReq}`,
                waiting ? "onayınızı bekliyor" : working || (current && busyStep(current)) ? `çalışıyor: ${label(current!)}`
                  : STATE_TEXT[current?.state || ""]].filter(Boolean).join(" · ")}
            </span>
            <div className="pc-foot-actions">
              {plan.status !== "paused" && !pausedText &&
                <Button design="Transparent" disabled={!!busy} onClick={() => act("Duraklatılıyor", async () => {
                  await must(engine("POST", `/agents/${agentId}/plan/pause`, { reason: "button" }));
                })}>Duraklat</Button>}
              {pausedText && <Button design="Emphasized" disabled={!!busy} onClick={() => act("SAP ile karşılaştırılıyor", async () => {
                const r = await must(planStep(agentId, "resume", {}));               // read only, then the plan goes on
                const notes = [...(r.diffs || []).map((d: any) => `${d.name}: ${d.now === "missing" ? "SAP'de yok" : d.now === "locked" ? "kilitli" : "etkin değil"}`),
                  ...(r.flow?.changed ? [`Akış değişti: ${[...r.flow.changedBlocks, ...r.flow.added, ...r.flow.removed].join(", ")} ↺`] : []),
                  ...(r.requestClosed ? ["Request kapalı: yeni request seçin"] : [])];
                if (notes.length) setNote(notes.join(" · "));
              })}>Devam</Button>}
              {error.includes("başka bir geliştiricide") &&
                <Button design="Emphasized" disabled={!!busy} onClick={() => act("Devralınıyor", async () => {
                  await must(engine("POST", `/agents/${agentId}/plan/takeover`, {}));
                })}>Devral</Button>}
            </div>
          </>
        )}
        {finished && (
          <>
            <span className="pc-foot-text pc-ready">Hazır · Test et ile deneyin · sonra Yayımla</span>
            {props.onCode && <div className="pc-foot-actions">
              <Button design="Emphasized" disabled={!!busy} onClick={() => act("agent.py açılıyor", async () => {
                const gen = await must(engine("POST", `/agents/${agentId}/codegen`, {}));
                const py = await must(engine("POST", `/agents/${agentId}/plan/agent-py`, {}));
                if (py.problems?.length) throw new Error(py.problems.map((x: any) => x.message).join(" · "));
                props.onCode!({ ...gen, files: { ...(gen.files || {}), "agent.py": py.agentPy } });
              })}>Kod ajanı olarak aç</Button>
            </div>}
          </>
        )}
      </footer>
    </div>
  );
}
