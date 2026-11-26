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
  // the package the user named in the request, else the one used last (hand-over: "Son kullanılan paket seçili gelir")
  const [pkg, setPkg] = useState(plan.package || recentPackages()[0] || "");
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
  const missingExtra = rows.some(
    (r) => !r.existing && extraFields(r.type).some((f) => f.required && !(r.extra[f.name] || "").trim()),
  );
  const [checks, setChecks] = useState<Record<string, NameCheck>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [revise, setRevise] = useState("");
  const pkgOk = /^\$?[A-Z0-9_/]{1,30}$/.test(pkg.trim());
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
  const update = (key: string, change: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const approve = () => {
    rememberPackage(pkg.trim().toUpperCase());
    onApprove(
      { ...plan, package: pkg.trim().toUpperCase(), objects: rows.map(({ edited: _edited, extra: _extra, ...r }) => r) },
      Object.fromEntries(rows.map((r) => [r.key, r.extra])),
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
    if (c.code) return { state: "Critical", text: "Uyarı", detail: c.message };
    return { state: "Positive", text: "Uygun" };
  };

  return (
    <Dialog
      open
      className="transport-dialog plan-dialog"
      accessibleName="Nesne planı"
      onClose={onClose}
      header={
        <div className="transport-dialog-head plan-head">
          <Title level="H4">Nesne planı</Title>
          {plan.summary && <Text className="plan-subtitle">{plan.summary}</Text>}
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
            ) : undefined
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
        <MessageStrip design="Information" hideCloseButton>
          Bu plan SAP&apos;de nesne yaratmaz. Onaylayınca kod yazılır ve çalışma kopyası açılır; SAP&apos;ye yalnız
          Uygula yazar.
        </MessageStrip>
        {error && (
          <MessageStrip design="Negative" hideCloseButton>
            {error}
          </MessageStrip>
        )}

        <section className="plan-section">
          <Title level="H5" className="plan-section-title">Paket</Title>
          <div className="plan-field">
            <Label for="plan-package" required showColon>
              Geliştirme paketi
            </Label>
            <PackagePicker
              id="plan-package"
              value={pkg}
              services={services}
              onChange={(next) => {
                setPkg(next);
                suggested.current = null;
              }}
            />
          </div>
        </section>

        {plan.steps.length > 0 && (
          <section className="plan-section">
            <Title level="H5" className="plan-section-title">Ne yapılacak</Title>
            <ol className="plan-steps">
              {plan.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </section>
        )}

        {(plan.questions.length > 0 || inactive.length > 0) && (
          <section className="plan-section">
            {plan.questions.length > 0 && (
              <MessageStrip design="Critical" hideCloseButton>
                <strong>Açık sorular</strong>
                <ul className="plan-questions">
                  {plan.questions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </MessageStrip>
            )}
            {inactive.length > 0 && (
              <MessageStrip design="Critical" hideCloseButton>
                {inactive.map((r) => `${typeText(r.type)} ${r.name || r.key}`).join(", ")}: bu tür bu sürümde Uygula ile
                yazılmaz (YMONX_OBJTYPE&apos;de etkin değil); planda kalabilir, SAP&apos;de elle oluşturulur.
              </MessageStrip>
            )}
          </section>
        )}

        <section className="plan-section">
          <Title level="H5" className="plan-section-title">Nesneler ({rows.length})</Title>
          <div className="plan-table-wrap">
            <table className="plan-table">
              <thead>
                <tr>
                  <th>Nesne</th>
                  <th>Ad</th>
                  <th>Kısa tanım</th>
                  <th>Görevi</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const c = checks[r.key];
                  const fresh = c && c.name === r.name;
                  const st = status(r);
                  return (
                    <tr key={r.key}>
                      <td>
                        <span className="plan-type">{typeText(r.type)}</span>
                        <span className="plan-meta">
                          {r.existing ? "Değişecek" : "Yeni"}
                          {types[r.type]?.transaction ? ` · ${types[r.type].transaction}` : ""}
                        </span>
                      </td>
                      <td>
                        <Input
                          value={r.name}
                          maxlength={40}
                          accessibleName={`${typeText(r.type)} adı`}
                          valueState={fresh && !c.ok ? "Negative" : fresh && c.severity === "W" && c.code ? "Critical" : "None"}
                          onInput={(e) => update(r.key, { name: value(e).toUpperCase(), edited: true })}
                        />
                      </td>
                      <td>
                        <Input
                          value={r.description}
                          maxlength={70}
                          accessibleName="Kısa tanım"
                          onInput={(e) => update(r.key, { description: value(e) })}
                        />
                      </td>
                      <td>
                        <Text className="plan-role">{r.role}</Text>
                        {r.depends_on.length > 0 && <span className="plan-meta">Kullanır: {r.depends_on.join(", ")}</span>}
                        {!r.existing &&
                          extraFields(r.type).map((f) => (
                            <div key={f.name} className="plan-field plan-extra">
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
                                  value={r.extra[f.name] || ""}
                                  accessibleName={f.label}
                                  maxlength={f.max || 120}
                                  onInput={(e) => update(r.key, { extra: { ...r.extra, [f.name]: value(e) } })}
                                />
                              )}
                            </div>
                          ))}
                      </td>
                      <td>
                        <ObjectStatus state={st.state as any} showDefaultIcon={st.state !== "None"} inverted={false}>
                          {st.text}
                        </ObjectStatus>
                        {st.detail && <span className="plan-status-detail">{st.detail}</span>}
                        {c?.code === "already_exists" && !c.ok && !r.existing && (
                          <Button design="Transparent" onClick={() => update(r.key, { existing: true })}>
                            Mevcut nesneyi değiştir
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="plan-section">
          <Title level="H5" className="plan-section-title">Planı değiştir</Title>
          <div className="plan-field">
            <Label for="plan-revise" showColon>
              Yapıda ne değişsin? (tek cümle)
            </Label>
            <TextArea
              id="plan-revise"
              value={revise}
              rows={2}
              maxlength={500}
              placeholder="ör. iş mantığı global sınıfta olsun, program include'lara bölünsün"
              onInput={(e) => setRevise(value(e))}
            />
            <div className="plan-actions">
              <Button design="Default" icon="edit" disabled={!revise.trim()} onClick={() => onRevise(revise.trim())}>
                Planı düzelt
              </Button>
            </div>
          </div>
        </section>
      </div>
    </Dialog>
  );
}
