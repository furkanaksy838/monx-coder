import { useEffect, useMemo, useRef, useState } from "react";
import type { DevPlan, DeveloperServices, NameCheck, ObjectType } from "./contracts";
import { PackagePicker, recentPackages, rememberPackage } from "./PackagePicker";

const TYPE_TEXT: Record<string, string> = {
  PROG: "Program", INCL: "Include", CLAS: "Global sınıf", INTF: "Arayüz", FUGR: "Fonksiyon grubu",
  FUNC: "Fonksiyon modülü", DOMA: "Domain", DTEL: "Veri öğesi", STRU: "Yapı", TABL: "Tablo", VIEW: "Görünüm",
  SHLP: "Arama yardımı", TTYP: "Tablo tipi",
};
type Row = DevPlan["objects"][number] & { edited: boolean; extra: Record<string, string> };

/**
 * The object plan's state for the chat's plan card (PlanCard; the plan window went on 27 Nov 2026): names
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
