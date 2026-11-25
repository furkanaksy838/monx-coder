import { useEffect, useMemo, useRef, useState } from "react";
import { Bar } from "@ui5/webcomponents-react/Bar";
import { BusyIndicator } from "@ui5/webcomponents-react/BusyIndicator";
import { Button } from "@ui5/webcomponents-react/Button";
import { Dialog } from "@ui5/webcomponents-react/Dialog";
import { Input } from "@ui5/webcomponents-react/Input";
import { Label } from "@ui5/webcomponents-react/Label";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import { Tag } from "@ui5/webcomponents-react/Tag";
import { Text } from "@ui5/webcomponents-react/Text";
import { TextArea } from "@ui5/webcomponents-react/TextArea";
import { Title } from "@ui5/webcomponents-react/Title";
import type { DevPlan, DeveloperServices, NameCheck } from "./contracts";
import { PackagePicker, recentPackages, rememberPackage } from "./PackagePicker";

const value = (e: unknown) => ((e as { target: { value?: string } }).target.value || "");
const TYPE_TEXT: Record<string, string> = {
  PROG: "Program", INCL: "Include", CLAS: "Global sınıf", INTF: "Arayüz", FUGR: "Fonksiyon grubu",
  FUNC: "Fonksiyon modülü", DOMA: "Domain", DTEL: "Veri öğesi", STRU: "Yapı", TABL: "Tablo", VIEW: "Görünüm",
  SHLP: "Arama yardımı",
};
type Row = DevPlan["objects"][number] & { edited: boolean };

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
  onApprove: (plan: DevPlan) => void;
  onRevise: (text: string) => void;
  onClose: () => void;
}) {
  // the package the user named in the request, else the one used last (hand-over: "Son kullanılan paket seçili gelir")
  const [pkg, setPkg] = useState(plan.package || recentPackages()[0] || "");
  const [rows, setRows] = useState<Row[]>(() => plan.objects.map((o) => ({ ...o, edited: !!o.name })));
  const [checks, setChecks] = useState<Record<string, NameCheck>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [revise, setRevise] = useState("");
  const pkgOk = /^\$?[A-Z0-9_/]{1,30}$/.test(pkg.trim());
  const suggested = useRef("");

  // names from the package's rule for rows the user did not name (SAP builds them; the hint is the variable part)
  useEffect(() => {
    const p = pkg.trim().toUpperCase();
    if (!pkgOk || p.startsWith("$") || !services.suggestNames || suggested.current === p) return;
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
      rows.every((r) => r.name && checks[r.key] && checks[r.key].name === r.name && checks[r.key].ok),
    [pkgOk, busy, rows, checks],
  );
  const update = (key: string, change: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...change } : r)));

  return (
    <Dialog
      open
      className="transport-dialog plan-dialog"
      accessibleName="Nesne planı"
      onClose={onClose}
      header={
        <div className="transport-dialog-head">
          <Title level="H4">Nesne planı</Title>
          <Text className="transport-dialog-hint">{plan.summary}</Text>
        </div>
      }
      footer={
        <Bar
          design="Footer"
          endContent={
            <>
              <Button
                design="Emphasized"
                disabled={!ready}
                onClick={() => {
                  rememberPackage(pkg.trim().toUpperCase());
                  onApprove({
                    ...plan,
                    package: pkg.trim().toUpperCase(),
                    objects: rows.map(({ edited: _edited, ...r }) => r),
                  });
                }}
              >
                Onayla, kodu yaz
              </Button>
              <Button design="Transparent" onClick={onClose}>
                Kapat
              </Button>
            </>
          }
        />
      }
    >
      <div className="transport-dialog-body">
        <MessageStrip design="Information" hideCloseButton>
          Plan SAP&apos;de hiçbir nesne yaratmaz. Onaylayınca kod yazılır ve çalışma kopyası açılır; SAP&apos;ye yalnız
          Uygula yazar.
        </MessageStrip>
        {busy && (
          <div className="transport-dialog-busy" role="status">
            <BusyIndicator active size="S" />
            <Text>{busy}…</Text>
          </div>
        )}
        {error && (
          <MessageStrip design="Negative" hideCloseButton>
            {error}
          </MessageStrip>
        )}
        <div className="transport-dialog-form">
          <Label for="plan-package" required showColon>
            Hangi pakette geliştirilsin
          </Label>
          <PackagePicker
            id="plan-package"
            value={pkg}
            services={services}
            onChange={(next) => {
              setPkg(next);
              suggested.current = "";
            }}
          />
        </div>
        {plan.steps.length > 0 && (
          <div className="plan-steps">
            <Label showColon>Adımlar</Label>
            <ol>
              {plan.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </div>
        )}
        {plan.questions.length > 0 && (
          <MessageStrip design="Critical" hideCloseButton>
            {plan.questions.join(" ")}
          </MessageStrip>
        )}
        <table className="plan-table">
          <thead>
            <tr>
              <th>Tür</th>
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
              return (
                <tr key={r.key}>
                  <td>
                    {TYPE_TEXT[r.type] || r.type}
                    <br />
                    <small className="muted">{r.existing ? "değişecek" : "yaratılacak"}</small>
                  </td>
                  <td>
                    <Input
                      value={r.name}
                      maxlength={40}
                      accessibleName={`${TYPE_TEXT[r.type] || r.type} adı`}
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
                    <small>{r.role}</small>
                    {r.depends_on.length > 0 && <small className="muted"> · kullanır: {r.depends_on.join(", ")}</small>}
                  </td>
                  <td>
                    {!r.name ? (
                      <Tag design="Neutral" hideStateIcon>Ad yok</Tag>
                    ) : !fresh ? (
                      <Tag design="Neutral" hideStateIcon>Kontrol ediliyor</Tag>
                    ) : !c.ok ? (
                      <span className="plan-check">
                        <Tag design="Negative">Hata</Tag>
                        <small>
                          {c.code === "naming_rule"
                            ? `Kurala uymuyor. Kural: ${c.rule_text}${c.example ? ` Örnek: ${c.example}` : ""}`
                            : c.code === "already_exists"
                              ? "Bu nesne var. Mevcut nesne mi değiştirilsin? Türün altındaki seçimi değiştirin ya da başka ad verin."
                              : c.message}
                        </small>
                        {c.code === "already_exists" && !r.existing && (
                          <Button design="Transparent" onClick={() => update(r.key, { existing: true })}>
                            Mevcut nesneyi değiştir
                          </Button>
                        )}
                      </span>
                    ) : c.code ? (
                      <span className="plan-check">
                        <Tag design="Critical">Uyarı</Tag>
                        <small>{c.message}</small>
                      </span>
                    ) : (
                      <Tag design="Positive">Uygun</Tag>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="transport-dialog-form">
          <Label for="plan-revise" showColon>
            Düzelt (yapıyı değiştirmek için tek cümle)
          </Label>
          <TextArea
            id="plan-revise"
            value={revise}
            rows={2}
            maxlength={500}
            placeholder="ör. iş mantığı global sınıfta olsun, program include'lara bölünsün"
            onInput={(e) => setRevise(value(e))}
          />
          <Button design="Default" disabled={!revise.trim()} onClick={() => onRevise(revise.trim())}>
            Planı düzelt
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
