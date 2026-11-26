import { useEffect, useMemo, useRef, useState } from "react";
import { Bar } from "@ui5/webcomponents-react/Bar";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { Dialog } from "@ui5/webcomponents-react/Dialog";
import { Input } from "@ui5/webcomponents-react/Input";
import { Label } from "@ui5/webcomponents-react/Label";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import { ObjectStatus } from "@ui5/webcomponents-react/ObjectStatus";
import { Option } from "@ui5/webcomponents-react/Option";
import { Select } from "@ui5/webcomponents-react/Select";
import { Text } from "@ui5/webcomponents-react/Text";
import { TextArea } from "@ui5/webcomponents-react/TextArea";
import { Title } from "@ui5/webcomponents-react/Title";
import type { DevPlan, DeveloperServices, NameCheck, ObjectType } from "./contracts";
import { PackagePicker, recentPackages, rememberPackage } from "./PackagePicker";

const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");
const TYPE_TEXT: Record<string, string> = {
  PROG: "Program", INCL: "Include", CLAS: "Global sınıf", INTF: "Arayüz", FUGR: "Fonksiyon grubu",
  FUNC: "Fonksiyon modülü", DOMA: "Domain", DTEL: "Veri öğesi", STRU: "Yapı", TABL: "Tablo", VIEW: "Görünüm",
  SHLP: "Arama yardımı",
};
type Row = DevPlan["objects"][number] & { edited: boolean; extra: Record<string, string> };

/**
 * The object plan's state, shared by the plan window (PlanDialog) and the chat card (PlanCard, 26 Nov 2026): names
 * from the package's rule, SAP's checks as names are typed, the type's own fields, and why Onayla is off.
 */
export function usePlan(
  plan: DevPlan,
  services: DeveloperServices,
  onApprove: (plan: DevPlan, extras: Record<string, Record<string, string>>) => void,
  initialPackage = "",
) {
  // the package the user named in the request, else the one used last (hand-over: "Son kullanılan paket seçili gelir")
  const [pkg, setPkg] = useState(plan.package || initialPackage || recentPackages()[0] || "");
  const [rows, setRows] = useState<Row[]>(() => plan.objects.map((o) => ({ ...o, edited: !!o.name, extra: {} })));
  // the object types SAP registered: names, whether they are applied, the fields each type asks for
  const [types, setTypes] = useState<Record<string, ObjectType>>({});
  useEffect(() => {
    if (!services.objectTypes) return;
    const controller = new AbortController();
    services
      .objectTypes(controller.signal)
      .then((answer) => setTypes(Object.fromEntries(answer.types.map((t) => [t.type, t]))))
      .catch(() => undefined);
    return () => controller.abort();
  }, [services]);
  // a list field starts on its first value (e.g. program type "1 Yürütülebilir"), as SE38 proposes it
  useEffect(() => {
    setRows((current) =>
      current.map((r) => {
        const extra = { ...r.extra };
        for (const f of types[r.type]?.fields || []) {
          if (f.name !== "title" && f.options?.length && !extra[f.name]) extra[f.name] = f.options[0];
        }
        return { ...r, extra };
      }),
    );
  }, [types]);
  const typeText = (t: string) => types[t]?.text || TYPE_TEXT[t] || t;
  const extraFields = (t: string) => (types[t]?.fields || []).filter((f) => f.name !== "title");
  const inactive = rows.filter((r) => types[r.type] && !types[r.type].active);
  // an include's main program comes from the plan (26 Nov 2026): the program that uses it, else the plan's program;
  // it follows that program's name until the user types another one
  const mainProgramOf = (r: Row) => {
    if (r.type !== "INCL") return "";
    const programs = rows.filter((p) => p.type === "PROG");
    return (programs.find((p) => p.depends_on.includes(r.key)) || programs[0])?.name || "";
  };
  const extraOf = (r: Row, field: string) => r.extra[field] ?? (field === "main_program" ? mainProgramOf(r) : "");
  const missing = rows.flatMap((r) =>
    r.existing ? [] : extraFields(r.type).filter((f) => f.required && !extraOf(r, f.name).trim()).map((f) => `${r.name || typeText(r.type)}: ${f.label}`),
  );
  const missingExtra = missing.length > 0;
  const [checks, setChecks] = useState<Record<string, NameCheck>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [revise, setRevise] = useState("");
  const pkgOk = /^\$?[A-Z0-9_/]{1,30}$/.test(pkg.trim());
  // the module whose packages the package field offers: the plan's, else the one in the object names (ZMM_... -> MM)
  const module =
    (plan.module || "").toUpperCase() ||
    rows.map((r) => /^[ZY]([A-Z]{2})_/.exec(r.name)?.[1] || "").find(Boolean) ||
    "";
  const suggested = useRef<string | null>(null);

  // names from the package's rule for rows the user did not name (SAP builds them; the hint is the variable part)
  useEffect(() => {
    const p = pkg.trim().toUpperCase();
    // also with no package yet or a local one: without a rule SAP answers with the customer namespace (Z + hint)
    if ((p && !pkgOk) || !services.suggestNames || suggested.current === p) return;
    const todo = rows.filter((r) => !r.edited && !r.existing);
    if (!todo.length) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setBusy("Adlar SAP'de kuraldan üretiliyor");
      services
        .suggestNames!({ package: p, rows: todo.map((r) => ({ type: r.type === "INCL" ? "PROG" : r.type, hint: r.hint || r.key })) }, controller.signal)
        .then((answer) => {
          suggested.current = p;
          setRows((current) =>
            current.map((r) => {
              const i = todo.findIndex((t) => t.key === r.key);
              const name = i >= 0 ? answer.names[i]?.name : "";
              return i >= 0 && name ? { ...r, name } : r;
            }),
          );
        })
        .catch((e) => !controller.signal.aborted && setError(e instanceof Error ? e.message : String(e)))
        .finally(() => !controller.signal.aborted && setBusy(""));
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkg]);

  // SAP's five checks for every name, again after each change
  const signature = rows.map((r) => `${r.type}:${r.name}:${r.existing}`).join(",") + `|${pkg}`;
  useEffect(() => {
    if (!pkgOk || !services.validateNames) return;
    const named = rows.filter((r) => /^[A-Z0-9_/]{1,40}$/.test(r.name));
    if (!named.length) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      services
        .validateNames!(
          {
            package: pkg.trim().toUpperCase(),
            objects: named.map((r) => ({ type: r.type === "INCL" ? "PROG" : r.type, name: r.name, new: !r.existing })),
          },
          controller.signal,
        )
        .then((answer) => {
          const next: Record<string, NameCheck> = {};
          named.forEach((r, i) => answer.rows[i] && (next[r.key] = answer.rows[i]));
          setChecks(next);
          setError("");
        })
        .catch((e) => !controller.signal.aborted && setError(e instanceof Error ? e.message : String(e)));
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const ready = useMemo(
    () =>
      pkgOk &&
      !busy &&
      !missingExtra &&
      rows.every((r) => r.name && checks[r.key] && checks[r.key].name === r.name && checks[r.key].ok),
    [pkgOk, busy, rows, checks, missingExtra],
  );
  const why = ready
    ? ""
    : !pkgOk
      ? "Onaylamak için paket seçin."
      : rows.some((r) => !r.name)
        ? "Onaylamak için her nesneye ad verin."
        : missing.length
          ? `Zorunlu alan boş: ${missing.join(", ")}.`
          : rows.some((r) => checks[r.key]?.name === r.name && !checks[r.key].ok)
            ? "Hatalı adları düzeltin."
            : "Adlar SAP'de kontrol ediliyor…";
  const update = (key: string, change: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const approve = () => {
    rememberPackage(pkg.trim().toUpperCase());
    onApprove(
      { ...plan, package: pkg.trim().toUpperCase(), objects: rows.map(({ edited: _edited, extra: _extra, ...r }) => r) },
      Object.fromEntries(
        rows.map((r) => [r.key, { ...Object.fromEntries(extraFields(r.type).map((f) => [f.name, extraOf(r, f.name)])), ...r.extra }]),
      ),
    );
  };
  // Fiori object status of a row: the state and its short text; the long text goes under it
  const status = (r: Row): { state: "Positive" | "Negative" | "Critical" | "None"; text: string; detail?: string } => {
    const c = checks[r.key];
    if (!r.name) return { state: "None", text: "Ad yok" };
    if (!pkgOk) return { state: "None", text: "Paket bekleniyor" };
    if (!c || c.name !== r.name) return { state: "None", text: "Kontrol ediliyor" };
    if (!c.ok)
      return {
        state: "Negative",
        text: "Hata",
        detail:
          c.code === "naming_rule"
            ? `Kurala uymuyor. Kural: ${c.rule_text}${c.example ? ` Örnek: ${c.example}` : ""}`
            : c.code === "already_exists"
              ? "Bu nesne SAP'de var. Mevcut nesneyi değiştirin ya da başka ad verin."
              : c.message,
      };
    // "ZFURKAN paketi için PROG adlandırma kuralı tanımlı değil": the name is fine, only a note (27 Nov 2026)
    if (c.code && /kuralı tanımlı değil/.test(c.message || "")) return { state: "Positive", text: "Uygun", detail: c.message };
    if (c.code) return { state: "Critical", text: "Uyarı", detail: c.message };
    return { state: "Positive", text: "Uygun" };
  };

  return { pkg, setPkg, rows, types, typeText, extraFields, inactive, extraOf, checks, busy, error, revise, setRevise, pkgOk, module, suggested, ready, why, update, approve, status };
}

/** The chat message that tells the model the approved plan (same text as the plan window sends). */
export function planApprovalText(approved: DevPlan, extras: Record<string, Record<string, string>>): string {
  const detail = (key: string) =>
    Object.entries(extras[key] || {})
      .filter(([, v]) => String(v || "").trim())
      .map(([k, v]) => `${k}=${String(v).trim()}`)
      .join(", ");
  return (
    `Plan onaylandı. Paket: ${approved.package}. Nesneler (bu adlarla, değiştirmeden):\n` +
    approved.objects
      .map((o) => `- ${o.type} ${o.name} (${o.key}${o.existing ? ", mevcut" : ", yeni"}): ${o.description || o.role}` +
        (detail(o.key) ? ` [${detail(o.key)}]` : ""))
      .join("\n") +
    "\nŞimdi her nesnenin kodunu yaz ve sap_dev_workcopy ile çalışma kopyası olarak ver."
  );
}

/**
 * The object plan card (hand-over "Nesne planı kartı"): the package first, then every object with the name SAP
 * builds from the customer's naming rule, checked by SAP as it is typed (namespace, rule, length, existence,
 * authorization). Nothing is created here; "Onayla" sends the final plan to the chat, which writes the code.
 */
export function PlanDialog({
  plan,
  services,
  onApprove,
  onRevise,
  onClose,
}: {
  plan: DevPlan;
  services: DeveloperServices;
  /** extras: per object key the type's own fields (YMONX_OBJTYPE), e.g. main program, function group. */
  onApprove: (plan: DevPlan, extras: Record<string, Record<string, string>>) => void;
  onRevise: (text: string) => void;
  onClose: () => void;
}) {
  const { pkg, setPkg, rows, types, typeText, extraFields, inactive, extraOf, checks, busy, error, revise, setRevise, pkgOk, module, suggested, ready, why, update, approve, status } = usePlan(plan, services, onApprove);

  const STATE_TEXT = { Positive: "Uygun", Negative: "Hata", Critical: "Uyarı", None: "" } as const;

  return (
    <Dialog
      open
      className="transport-dialog plan-dialog"
      accessibleName="Nesne planı"
      onClose={onClose}
      header={
        <div className="plan-head">
          <div className="plan-head-title">
            <Title level="H4">Nesne planı</Title>
            {plan.summary && <Text className="plan-subtitle">{plan.summary}</Text>}
          </div>
          {/* Fiori dialog sub-header: the package stays in sight while the content scrolls */}
          <div className="plan-form-row plan-package">
            <Label for="plan-package" required showColon>
              Paket
            </Label>
            <PackagePicker
              id="plan-package"
              value={pkg}
              module={module}
              services={services}
              onChange={(next) => {
                setPkg(next);
                suggested.current = null;
              }}
            />
          </div>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          startContent={
            busy ? (
              <span className="plan-busy" role="status">
                <BusyIndicator active size="S" />
                <Text>{busy}…</Text>
              </span>
            ) : (
              <Text className="plan-footnote">{why || "Plan SAP'de nesne yaratmaz; SAP'ye yalnız Uygula yazar."}</Text>
            )
          }
          endContent={
            <>
              <Button design="Emphasized" disabled={!ready} onClick={approve}>
                Onayla ve kodu yaz
              </Button>
              <Button design="Transparent" onClick={onClose}>
                Kapat
              </Button>
            </>
          }
        />
      }
    >
      <div className="plan-body">
        {error && (
          <MessageStrip design="Negative" hideCloseButton>
            {error}
          </MessageStrip>
        )}

        {plan.steps.length > 0 && (
          <section className="plan-section">
            <Title level="H5" className="plan-section-title">Ne yapılacak</Title>
            <ol className="plan-steps">
              {plan.steps.map((s, i) => (
                <li key={i}>
                  <span className="plan-step-no">{i + 1}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {plan.questions.length > 0 && (
          <MessageStrip design="Critical" hideCloseButton>
            <strong>Netleşmesi gerekenler</strong>
            <ul className="plan-questions">
              {plan.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
            <span className="plan-questions-hint">Yanıtınızı aşağıdaki &quot;Planı değiştir&quot; alanına yazabilirsiniz.</span>
          </MessageStrip>
        )}
        {inactive.length > 0 && (
          <MessageStrip design="Critical" hideCloseButton>
            {inactive.map((r) => `${typeText(r.type)} ${r.name || r.key}`).join(", ")}: bu tür bu sürümde Uygula ile
            yazılmaz (YMONX_OBJTYPE&apos;de etkin değil); planda kalabilir, SAP&apos;de elle oluşturulur.
          </MessageStrip>
        )}

        <section className="plan-section">
          <Title level="H5" className="plan-section-title">Nesneler ({rows.length})</Title>
          {rows.map((r) => {
            const c = checks[r.key];
            const fresh = c && c.name === r.name;
            const st = status(r);
            return (
              <article key={r.key} className="plan-object" aria-label={`${typeText(r.type)} ${r.name}`}>
                <header className="plan-object-head">
                  <div className="plan-object-title">
                    <span className="plan-type">{typeText(r.type)}</span>
                    <span className="plan-meta">
                      {r.existing ? "Mevcut nesne değişecek" : "Yeni nesne"}
                      {types[r.type]?.transaction ? ` · ${types[r.type].transaction}` : ""}
                    </span>
                  </div>
                  <ObjectStatus state={st.state as any} showDefaultIcon={st.state !== "None"}>
                    {st.state === "None" ? st.text : STATE_TEXT[st.state]}
                  </ObjectStatus>
                </header>
                {r.role && <Text className="plan-role">{r.role}</Text>}
                <div className="plan-form">
                  <div className="plan-form-row">
                    <Label required showColon>
                      Ad
                    </Label>
                    <Input
                      value={r.name}
                      maxlength={40}
                      accessibleName={`${typeText(r.type)} adı`}
                      valueState={fresh && !c.ok ? "Negative" : fresh && c.severity === "W" && c.code ? "Critical" : "None"}
                      onInput={(e) => update(r.key, { name: value(e).toUpperCase(), edited: true })}
                    />
                  </div>
                  <div className="plan-form-row">
                    <Label showColon>Kısa tanım</Label>
                    <Input
                      value={r.description}
                      maxlength={70}
                      accessibleName="Kısa tanım"
                      onInput={(e) => update(r.key, { description: value(e) })}
                    />
                  </div>
                  {!r.existing &&
                    extraFields(r.type).map((f) => (
                      <div key={f.name} className="plan-form-row">
                        <Label required={!!f.required} showColon>
                          {f.label}
                        </Label>
                        {f.options?.length ? (
                          <Select
                            accessibleName={f.label}
                            onChange={(e) =>
                              update(r.key, {
                                extra: { ...r.extra, [f.name]: String((e.detail.selectedOption as any)?.value ?? "") },
                              })
                            }
                          >
                            {!f.required && (
                              <Option value="" selected={!r.extra[f.name]}>
                                —
                              </Option>
                            )}
                            {f.options.map((o) => (
                              <Option key={o} value={o} selected={r.extra[f.name] === o}>
                                {o}
                              </Option>
                            ))}
                          </Select>
                        ) : (
                          <Input
                            value={extraOf(r, f.name)}
                            accessibleName={f.label}
                            maxlength={f.max || 120}
                            onInput={(e) => update(r.key, { extra: { ...r.extra, [f.name]: value(e) } })}
                          />
                        )}
                      </div>
                    ))}
                  {r.depends_on.length > 0 && (
                    <div className="plan-form-row">
                      <Label showColon>Kullanır</Label>
                      <Text>{r.depends_on.join(", ")}</Text>
                    </div>
                  )}
                </div>
                {st.detail && (
                  <MessageStrip design={st.state === "Negative" ? "Negative" : st.state === "Positive" ? "Information" : "Critical"} hideCloseButton>
                    {st.detail}
                    {c?.code === "already_exists" && !c.ok && !r.existing && (
                      <Button design="Transparent" onClick={() => update(r.key, { existing: true })}>
                        Mevcut nesneyi değiştir
                      </Button>
                    )}
                  </MessageStrip>
                )}
              </article>
            );
          })}
        </section>

        <section className="plan-section">
          <Title level="H5" className="plan-section-title">Planı değiştir</Title>
          <div className="plan-revise">
            <TextArea
              id="plan-revise"
              accessibleName="Planda ne değişsin"
              value={revise}
              rows={2}
              growing
              growingMaxRows={5}
              maxlength={500}
              placeholder="Yapıda ne değişsin? ör. iş mantığı global sınıfta olsun, program include'lara bölünsün"
              onInput={(e) => setRevise(value(e))}
            />
            <Button design="Default" icon="edit" disabled={!revise.trim()} onClick={() => onRevise(revise.trim())}>
              Planı düzelt
            </Button>
          </div>
        </section>
      </div>
    </Dialog>
  );
}
