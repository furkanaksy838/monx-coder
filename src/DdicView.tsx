import { useState } from "react";

/** The plain definition server/sap-repository.ts builds from ADT's data element or domain XML. */
export interface DdicDefinition {
  kind: "DTEL" | "DOMA";
  name: string;
  type: string;
  description: string;
  package: string;
  packageDescription: string;
  version: string;
  responsible: string;
  createdBy: string;
  changedBy: string;
  changedAt: string;
  masterLanguage: string;
  dataElement?: {
    typeKind: string;
    typeName: string;
    dataType: string;
    length: number;
    decimals: number;
    labels: Record<LabelKey, { text: string; length: number; maxLength: number }>;
    searchHelp: string;
    searchHelpParameter: string;
    parameterId: string;
    defaultComponentName: string;
    changeDocument: boolean;
  };
  domain?: {
    dataType: string;
    length: number;
    decimals: number;
    outputLength: number;
    conversionExit: string;
    signed: boolean;
    lowercase: boolean;
    valueTable: string;
    fixedValues: { low: string; high: string; text: string }[];
  };
}
type LabelKey = "short" | "medium" | "long" | "heading";
const LABELS: [string, LabelKey][] = [
  ["Short", "short"],
  ["Medium", "medium"],
  ["Long", "long"],
  ["Heading", "heading"],
];

/** Short texts SE11 shows next to a built-in ABAP Dictionary type. */
const TYPE_TEXT: Record<string, string> = {
  ACCP: "Posting period YYYYMM",
  CHAR: "Character String",
  CLNT: "Client",
  CUKY: "Currency Key, Referenced by CURR Fields",
  CURR: "Currency Field, Stored as DEC",
  DATS: "Date field (YYYYMMDD) stored as char(8)",
  DEC: "Counter or amount field with comma and sign",
  D16D: "Decimal Floating Point, 16 Digits, DEC on Database",
  D34D: "Decimal Floating Point, 34 Digits, DEC on Database",
  FLTP: "Floating point number, accurate to 8 bytes",
  INT1: "1-byte integer, integer number <= 255",
  INT2: "2-byte integer, only for length field before LCHR or LRAW",
  INT4: "4-byte integer, integer number with sign",
  INT8: "8-byte integer, integer number with sign",
  LANG: "Language Key",
  NUMC: "Character string with only digits",
  QUAN: "Quantity field, points to a unit field with format UNIT",
  RAW: "Uninterpreted sequence of bytes",
  RSTR: "Byte String of Variable Length",
  SSTR: "Short Character String of Variable Length",
  STRG: "Character String of Variable Length",
  TIMS: "Time field (hhmmss), stored as char(6)",
  UNIT: "Unit key for QUAN fields",
};
/** Types whose length the user enters in SE11 (the others have a fixed length). */
const MAX_LENGTH: Record<string, number> = { CHAR: 30000, NUMC: 255, DEC: 31, CURR: 31, QUAN: 31, RAW: 32000, SSTR: 1333 };

/**
 * What YCL_MONX_DEV writes for a DDIC object (CREATE_DDIC / MODIFY_DDIC). On an existing object it
 * keeps the domain and type and only lets the length grow, so this screen allows exactly that.
 */
export interface DdicDraft {
  description: string;
  /** Data element only: typed by a domain, a built-in type, or a reference (not editable here). */
  typeMode: "domain" | "builtin" | "refType" | "refBuiltin";
  domain: string;
  /** Referenced Type: class, interface, structure, table type or data element (TYPE REF TO name). */
  refName: string;
  /** DD04L-REFTYPE of the referenced object once read from SAP: C, I, S, L or E. */
  refKind: string;
  dataType: string;
  length: number;
  decimals: number;
  labels: Record<LabelKey, string>;
  fixedValues: { value: string; description: string }[];
}
/** What SE11 shows of a domain once it is entered on a data element. */
export interface DomainInfo {
  name: string;
  description: string;
  dataType: string;
  length: number;
  decimals: number;
}
/** SAP lookups the screen needs; MonxDeveloper backs them with the SAP search and read services. */
/** An object a reference type may point to, as SE11 checks it on Enter. */
export interface RefInfo {
  name: string;
  /** DD04L-REFTYPE: C class, I interface, S structure, L table type, E data element */
  kind: "C" | "I" | "S" | "L" | "E";
  type: string;
  description: string;
}
export const REF_KIND_TEXT: Record<string, string> = {
  C: "Class",
  I: "Interface",
  S: "Structure",
  L: "Table Type",
  E: "Data Element",
};
/**
 * monX's write service (YCL_MONX_DEV) cannot write reference-typed data elements yet; see
 * docs/ycl_monx_dev_reference_types.abap. Turn this on once that patch is active in SAP.
 */
export const REFERENCE_WRITE_SUPPORTED = false;
/** ADT names built-in reference targets the ABAP way; DD04L keeps the dictionary type. */
const ADT_BUILTIN: Record<string, string> = { STRING: "STRG", XSTRING: "RSTR" };
export interface DdicServices {
  findRefTypes: (query: string) => Promise<RefInfo[]>;
  readRefType: (name: string) => Promise<RefInfo | null>;
  whereUsed: (kind: "DTEL" | "DOMA", name: string) => Promise<{ name: string; type: string }[]>;
  findDomains: (query: string) => Promise<{ name: string; description: string }[]>;
  readDomain: (name: string) => Promise<DomainInfo | null>;
  openObject: (name: string, type: string) => void;
}
/** SE11's Create: an empty data element (typed by a domain by default) or domain. */
export function newDdicDefinition(kind: "DTEL" | "DOMA", name: string): DdicDefinition {
  const label = (maxLength: number) => ({ text: "", length: 0, maxLength });
  return {
    kind,
    name: name.toUpperCase(),
    type: kind === "DTEL" ? "DTEL/DE" : "DOMA/DD",
    description: "",
    package: "",
    packageDescription: "",
    version: "new",
    responsible: "",
    createdBy: "",
    changedBy: "",
    changedAt: "",
    masterLanguage: "",
    dataElement:
      kind === "DTEL"
        ? {
            typeKind: "domain",
            typeName: "",
            dataType: "",
            length: 0,
            decimals: 0,
            labels: { short: label(10), medium: label(20), long: label(40), heading: label(55) },
            searchHelp: "",
            searchHelpParameter: "",
            parameterId: "",
            defaultComponentName: "",
            changeDocument: false,
          }
        : undefined,
    domain:
      kind === "DOMA"
        ? { dataType: "CHAR", length: 1, decimals: 0, outputLength: 0, conversionExit: "", signed: false, lowercase: false, valueTable: "", fixedValues: [] }
        : undefined,
  };
}
const TRANSPORT = /^[A-Z0-9]{3}K\d{6}$/;
const PACKAGE = /^(?:\$[A-Z0-9_]{1,29}|(?:\/[A-Z0-9_]{1,10}\/)?[ZY][A-Z0-9_]{0,29})$/;
/** Types with a fixed length in SE11 (the user does not enter one). */
const FIXED_LENGTH: Record<string, number> = {
  ACCP: 6, CLNT: 3, CUKY: 5, DATS: 8, D16D: 16, D34D: 34, FLTP: 16, INT1: 3, INT2: 5, INT4: 10,
  INT8: 19, LANG: 1, TIMS: 6, UNIT: 3, STRG: 0, RSTR: 0,
};
const WITH_DECIMALS = ["DEC", "CURR", "QUAN"];
function initialDraft(definition: DdicDefinition): DdicDraft {
  const d = definition.dataElement;
  const m = definition.domain;
  return {
    description: definition.description,
    typeMode: !d
      ? "builtin"
      : d.typeKind === "domain"
        ? "domain"
        : d.typeKind === "predefinedAbapType"
          ? "builtin"
          : d.typeKind === "refToPredefinedAbapType"
            ? "refBuiltin"
            : "refType",
    domain: d?.typeKind === "domain" ? d.typeName : "",
    refName: d && /^refTo(?:Clif|Dictionary)Type$/.test(d.typeKind) ? d.typeName : "",
    refKind: "",
    dataType: d ? (d.typeKind === "refToPredefinedAbapType" ? ADT_BUILTIN[d.dataType] ?? d.dataType : d.dataType) : m!.dataType,
    length: d ? d.length : m!.length,
    decimals: d ? d.decimals : m!.decimals,
    labels: {
      short: d?.labels.short.text ?? "",
      medium: d?.labels.medium.text ?? "",
      long: d?.labels.long.text ?? "",
      heading: d?.labels.heading.text ?? "",
    },
    fixedValues: (m?.fixedValues ?? []).map((v) => ({ value: v.low, description: v.text })),
  };
}
/** The JSON YCL_MONX_DEV expects, in the same key order server/sap-repository.ts writes it. */
export function ddicJson(definition: DdicDefinition, draft: DdicDraft): string {
  if (definition.kind === "DTEL") {
    return JSON.stringify(
      {
        description: draft.description,
        ...(draft.typeMode === "domain"
          ? { domain: draft.domain.trim().toUpperCase() }
          : draft.typeMode === "refType"
            ? { reference: { ...(draft.refKind ? { type: draft.refKind } : {}), name: draft.refName.trim().toUpperCase() } }
            : draft.typeMode === "refBuiltin"
              ? { reference: { type: "B", datatype: draft.dataType, length: draft.length, decimals: draft.decimals } }
              : { datatype: draft.dataType, length: draft.length, decimals: draft.decimals }),
        labels: draft.labels,
      },
      null,
      2,
    );
  }
  const d = definition.domain!;
  return JSON.stringify(
    {
      description: draft.description,
      datatype: draft.dataType,
      length: draft.length,
      decimals: draft.decimals,
      fixed_values: draft.fixedValues,
    },
    null,
    2,
  );
}
/**
 * The same checks SE11 (Ctrl+F2) and YCL_MONX_DEV make before anything is written. `domainInfo` is
 * the entered domain as read from SAP: undefined while not looked up, null when it does not exist.
 */
export function checkDraft(
  definition: DdicDefinition,
  draft: DdicDraft,
  domainInfo?: DomainInfo | null,
  refInfo?: RefInfo | null,
): string[] {
  const errors: string[] = [];
  const creating = definition.version === "new";
  if (creating && !/^(?:\/[A-Z0-9_]{1,10}\/|[ZY])[A-Z0-9_]{1,29}$/.test(definition.name))
    errors.push("Ad Z ya da Y ile (veya müşteri ad alanıyla) başlamalı ve en fazla 30 karakter olmalı.");
  if (!draft.description.trim()) errors.push("Kısa tanım boş olamaz.");
  if (draft.description.length > 60) errors.push("Kısa tanım en fazla 60 karakter olabilir.");
  const d = definition.dataElement;
  const m = definition.domain;
  const original = initialDraft(definition);
  if (d && draft.typeMode === "domain") {
    const name = draft.domain.trim().toUpperCase();
    if (!name) errors.push("Domain adı girin.");
    else if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/.test(name)) errors.push(`Geçersiz domain adı: ${name}.`);
    else if (domainInfo === null) errors.push(`Domain ${name} SAP'de yok veya aktif değil.`);
    else if (domainInfo === undefined && name !== original.domain)
      errors.push(`Domain ${name} henüz doğrulanmadı; alanda Enter'a basın.`);
  }
  if (d && draft.typeMode === "refType") {
    const name = draft.refName.trim().toUpperCase();
    if (!name) errors.push("Referans verilen tipin adını girin (sınıf, arayüz, yapı, tablo tipi ya da data element).");
    else if (refInfo === null) errors.push(`${name} SAP'de sınıf, arayüz, yapı, tablo tipi ya da data element olarak bulunamadı.`);
    else if (refInfo === undefined && name !== original.refName)
      errors.push(`${name} henüz doğrulanmadı; alanda Enter'a basın.`);
  }
  if (d && draft.typeMode === "refBuiltin" && !(draft.dataType in TYPE_TEXT))
    errors.push(`Geçersiz veri tipi: ${draft.dataType || "boş"}.`);
  if (d && draft.typeMode.startsWith("ref") && !REFERENCE_WRITE_SUPPORTED)
    errors.push(
      "Referans tipli (TYPE REF TO) data element'i monX yazma servisi (YCL_MONX_DEV) henüz yazamıyor; docs/ycl_monx_dev_reference_types.abap yaması SAP'de etkinleşince kaydedilebilir.",
    );
  if (d && draft.typeMode === "builtin") {
    if (!(draft.dataType in TYPE_TEXT)) errors.push(`Geçersiz veri tipi: ${draft.dataType || "boş"}.`);
    else if (!(draft.dataType in FIXED_LENGTH)) {
      if (!Number.isInteger(draft.length) || draft.length < 1) errors.push("Uzunluk pozitif bir tam sayı olmalı.");
      else if (draft.length > (MAX_LENGTH[draft.dataType] ?? 30000))
        errors.push(`${draft.dataType} için en fazla uzunluk ${MAX_LENGTH[draft.dataType]}.`);
      if (WITH_DECIMALS.includes(draft.dataType) && (draft.decimals < 0 || draft.decimals > 14 || draft.decimals >= draft.length))
        errors.push("Ondalık basamak sayısı 0-14 arasında ve uzunluktan küçük olmalı.");
    }
  }
  // As in SE11, a data element may switch between a built-in type and a domain (or to another domain)
  // as long as its technical type stays: same type and decimals, length not shorter. Then the tables
  // that use it need no conversion (SE14). YCL_MONX_DEV's compare_ddic applies the same rule.
  if (d) {
    const newDomain = draft.domain.trim().toUpperCase();
    const switched =
      draft.typeMode !== original.typeMode || (draft.typeMode === "domain" && newDomain !== original.domain);
    // ADT reports the effective type of a domain-typed data element too, so `d` is the old technical type.
    // Every reference is technically a REF field, whatever it points to.
    const reference = { dataType: "REF", length: 0, decimals: 0 };
    const before = original.typeMode.startsWith("ref")
      ? reference
      : { dataType: d.dataType, length: d.length, decimals: d.decimals };
    const after = draft.typeMode.startsWith("ref")
      ? reference
      : draft.typeMode === "domain"
        ? newDomain === original.domain
          ? before
          : domainInfo
            ? { dataType: domainInfo.dataType, length: domainInfo.length, decimals: domainInfo.decimals }
            : undefined
        : draft.typeMode === "builtin"
          ? { dataType: draft.dataType, length: draft.length, decimals: draft.decimals }
          : before;
    if (!creating && after && (switched || draft.typeMode === "builtin") && !(original.typeMode.startsWith("ref") && draft.typeMode.startsWith("ref"))) {
      if (after.dataType !== before.dataType || after.decimals !== before.decimals)
        errors.push(
          `Teknik tip değişir (${before.dataType} ${before.length}${before.decimals ? `,${before.decimals}` : ""} → ${after.dataType} ${after.length}${after.decimals ? `,${after.decimals}` : ""}); bu data element'i kullanan tablolar dönüştürülmeli. Bu değişiklik SE11'den yapılmalı.`,
        );
      else if (after.length < before.length)
        errors.push(`Uzunluk yalnız artırılabilir (${before.length} → ${after.length}); tablolarda veri kaybı olur.`);
    }
    for (const [label, key] of LABELS) {
      const max = d.labels[key].maxLength;
      if (draft.labels[key].length > max) errors.push(`${label} alan etiketi en fazla ${max} karakter olabilir.`);
    }
  }
  if (m && creating) {
    if (!(draft.dataType in TYPE_TEXT)) errors.push(`Geçersiz veri tipi: ${draft.dataType || "boş"}.`);
    else if (!(draft.dataType in FIXED_LENGTH) && (!Number.isInteger(draft.length) || draft.length < 1 || draft.length > (MAX_LENGTH[draft.dataType] ?? 30000)))
      errors.push(`${draft.dataType} için uzunluk 1-${MAX_LENGTH[draft.dataType] ?? 30000} olmalı.`);
  }
  if (m) {
    if (!creating && m.dataType in MAX_LENGTH) {
      if (!Number.isInteger(draft.length) || draft.length < 1) errors.push("Uzunluk pozitif bir tam sayı olmalı.");
      else if (draft.length < m.length)
        errors.push(`Uzunluk yalnız artırılabilir (${m.length} → ${draft.length}); tablolarda veri kaybı olur.`);
      else if (draft.length > MAX_LENGTH[m.dataType]) errors.push(`${m.dataType} için en fazla uzunluk ${MAX_LENGTH[m.dataType]}.`);
    }
    const seen = new Set<string>();
    draft.fixedValues.forEach((v, i) => {
      if (!v.value.trim()) errors.push(`${i + 1}. sabit değer boş.`);
      else if (v.value.length > draft.length) errors.push(`Sabit değer "${v.value}" domain uzunluğundan (${draft.length}) uzun.`);
      else if (seen.has(v.value)) errors.push(`Sabit değer "${v.value}" iki kez girilmiş.`);
      seen.add(v.value);
    });
  }
  return errors;
}

type Width = "xs" | "sm" | "md" | "lg" | "xl";
function Value({ value, width = "md", align }: { value: string | number; width?: Width; align?: "right" }) {
  return <output className={`gui-input ${width} ${align === "right" ? "right" : ""}`}>{value}</output>;
}
function Input({
  value,
  onChange,
  width = "md",
  align,
  maxLength,
  numeric = false,
  label,
}: {
  value: string | number;
  onChange: (value: string) => void;
  width?: Width;
  align?: "right";
  maxLength?: number;
  numeric?: boolean;
  label: string;
}) {
  return (
    <input
      aria-label={label}
      className={`gui-input editable ${width} ${align === "right" ? "right" : ""}`}
      value={value}
      maxLength={maxLength}
      inputMode={numeric ? "numeric" : undefined}
      onChange={(e) => onChange(numeric ? e.target.value.replace(/\D/g, "") : e.target.value)}
    />
  );
}
function Radio({
  label,
  checked,
  indent = false,
  onSelect,
}: {
  label: string;
  checked: boolean;
  indent?: boolean;
  onSelect?: () => void;
}) {
  const className = `gui-radio ${indent ? "indent" : ""} ${checked ? "on" : ""} ${onSelect ? "active" : ""}`;
  return onSelect ? (
    <button type="button" role="radio" aria-checked={checked} className={className} onClick={onSelect}>
      <span className="dot" aria-hidden="true" />
      {label}
    </button>
  ) : (
    <span className={className}>
      <span className="dot" aria-hidden="true" />
      {label}
    </span>
  );
}
function Check({ label, checked }: { label: string; checked: boolean }) {
  return (
    <span className={`gui-check ${checked ? "on" : ""}`}>
      <span className="box" aria-hidden="true">
        {checked ? "✓" : ""}
      </span>
      {label}
    </span>
  );
}
function Row({ label, children, indent = false }: { label: string; children: React.ReactNode; indent?: boolean }) {
  return (
    <div className={`gui-row ${indent ? "indent" : ""}`}>
      <span className="gui-label">{label}</span>
      {children}
    </div>
  );
}
const date = (value: string) => (value ? new Date(value).toLocaleDateString("tr-TR") : "");
const status = (version: string) => (version === "active" ? "Active" : version === "inactive" ? "Inactive" : version);

function Attributes({ definition }: { definition: DdicDefinition }) {
  return (
    <div className="gui-block">
      <Row label="Last Changed">
        <Value value={definition.changedBy} />
        <Value value={date(definition.changedAt)} width="sm" />
      </Row>
      <Row label="Original Language">
        <Value value={definition.masterLanguage} width="xs" />
      </Row>
      <Row label="Package">
        <Value value={definition.package} />
        <span className="gui-text">{definition.packageDescription}</span>
      </Row>
      <Row label="Responsible">
        <Value value={definition.responsible} />
      </Row>
      <Row label="Created By">
        <Value value={definition.createdBy} />
      </Row>
    </div>
  );
}

type EditProps = {
  definition: DdicDefinition;
  draft: DdicDraft;
  edit: boolean;
  setDraft: (d: DdicDraft) => void;
  services?: DdicServices;
  domainInfo?: DomainInfo | null;
  lookupDomain: (name: string) => void;
  say: (message: Message) => void;
  navigate: (name: string, type: string) => void;
  refInfo?: RefInfo | null;
  lookupRef: (name: string) => void;
};

function DataElementTabs({ definition, draft, edit, setDraft, services, domainInfo, lookupDomain, say, navigate, refInfo, lookupRef }: EditProps) {
  const d = definition.dataElement!;
  const [tab, setTab] = useState("Data Type");
  const [f4, setF4] = useState<{ name: string; description: string }[] | null>(null);
  const [refF4, setRefF4] = useState<RefInfo[] | null>(null);
  // ADT type kinds: domain, predefinedAbapType, refToPredefinedAbapType, refToDictionaryType, refToClifType
  const stored = initialDraft(definition);
  const mode = edit ? draft.typeMode : stored.typeMode;
  const refName = edit ? draft.refName : stored.refName;
  const refBuiltinType = edit ? draft.dataType : stored.dataType;
  const refBuiltinLength = edit ? draft.length : stored.length;
  async function searchRefTypes() {
    if (!services) return;
    const query = draft.refName.trim().toUpperCase();
    if (query.replace(/\*/g, "").length < 2) return say({ kind: "info", text: "F4 için adın başını yazın (ör. ZCL_*)." });
    say({ kind: "info", text: "Tipler aranıyor…" });
    try {
      const rows = await services.findRefTypes(query.includes("*") ? query : `${query}*`);
      setRefF4(rows);
      say({ kind: "info", text: rows.length ? `${rows.length} tip bulundu; birini seçin.` : "Eşleşen sınıf, arayüz, yapı, tablo tipi ya da data element yok." });
    } catch (e) {
      say({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }
  const domainName = edit ? draft.domain : d.typeName;
  // The type the data element gets: from the looked-up domain, the built-in entry, or as stored.
  const shown =
    mode === "domain"
      ? edit && draft.domain.trim().toUpperCase() !== (d.typeKind === "domain" ? d.typeName : "")
        ? domainInfo
          ? { dataType: domainInfo.dataType, length: domainInfo.length, decimals: domainInfo.decimals }
          : { dataType: "", length: "", decimals: "" }
        : { dataType: d.dataType, length: d.length, decimals: d.decimals }
      : mode === "builtin"
        ? edit
          ? { dataType: draft.dataType, length: draft.length, decimals: draft.decimals }
          : { dataType: d.dataType, length: d.length, decimals: d.decimals }
        : { dataType: "", length: "", decimals: "" };
  const choose = (typeMode: DdicDraft["typeMode"]) => {
    setF4(null);
    setRefF4(null);
    // A reference to a built-in type starts from STRING, as SE11 suggests it.
    if (typeMode === "refBuiltin" && draft.typeMode !== "refBuiltin")
      return setDraft({ ...draft, typeMode, dataType: "STRG", length: 0, decimals: 0 });
    if (typeMode === "builtin" && draft.typeMode !== "builtin" && !(draft.dataType in TYPE_TEXT && draft.dataType !== "STRG"))
      return setDraft({ ...draft, typeMode, dataType: "CHAR", length: draft.length || 10, decimals: 0 });
    setDraft({ ...draft, typeMode });
  };
  async function searchDomains() {
    if (!services) return;
    const query = draft.domain.trim().toUpperCase();
    if (query.replace(/\*/g, "").length < 1) return say({ kind: "info", text: "F4 için domain adının başını yazın (ör. Z*)." });
    say({ kind: "info", text: "Domain'ler aranıyor…" });
    try {
      const rows = await services.findDomains(query.includes("*") ? query : `${query}*`);
      setF4(rows);
      say({ kind: "info", text: rows.length ? `${rows.length} domain bulundu; birini seçin.` : "Eşleşen domain yok." });
    } catch (e) {
      say({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }
  const builtinEditable = edit && mode === "builtin";
  const fixed = FIXED_LENGTH[draft.dataType];
  return (
    <>
      <Tabs value={tab} onChange={setTab} options={["Attributes", "Data Type", "Further Characteristics", "Field Label"]} />
      <div className="gui-tab-body">
        {tab === "Attributes" && <Attributes definition={definition} />}
        {tab === "Data Type" && (
          <div className="gui-block">
            <Radio
              label="Elementary Type"
              checked={mode === "domain" || mode === "builtin"}
              onSelect={edit ? () => mode.startsWith("ref") && choose("domain") : undefined}
            />
            <Row label="" indent>
              <Radio
                label="Domain"
                checked={mode === "domain"}
                indent
                onSelect={edit ? () => choose("domain") : undefined}
              />
              {edit && mode === "domain" ? (
                <span className="gui-f4">
                  <input
                    aria-label="Domain"
                    className="gui-input editable lg"
                    value={draft.domain}
                    maxLength={30}
                    onChange={(e) => {
                      setF4(null);
                      setDraft({ ...draft, domain: e.target.value.toUpperCase() });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        lookupDomain(draft.domain);
                      }
                      if (e.key === "F4") {
                        e.preventDefault();
                        void searchDomains();
                      }
                    }}
                    onBlur={() => draft.domain.trim() && lookupDomain(draft.domain)}
                    onDoubleClick={() => draft.domain.trim() && navigate(draft.domain.trim(), "DOMA/DD")}
                    title="Enter: oku · F4: olası girişler · çift tıklama: domain'i aç"
                  />
                  <button type="button" className="gui-button small" title="Olası girişler (F4)" onClick={() => void searchDomains()}>
                    F4
                  </button>
                  {f4 && (
                    <ul className="gui-f4-list" role="listbox">
                      {f4.map((row) => (
                        <li key={row.name}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setF4(null);
                              setDraft({ ...draft, domain: row.name });
                              lookupDomain(row.name);
                            }}
                          >
                            <strong>{row.name}</strong>
                            <span>{row.description}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </span>
              ) : mode === "domain" && domainName && services ? (
                <button
                  type="button"
                  className="gui-input lg gui-link"
                  title={`${domainName} domain'ini aç (çift tıklayın)`}
                  onDoubleClick={() => navigate(domainName, "DOMA/DD")}
                >
                  {domainName}
                </button>
              ) : (
                <Value value={mode === "domain" ? domainName : ""} width="lg" />
              )}
              {mode === "domain" && edit && domainInfo && (
                <span className="gui-text">{domainInfo.description}</span>
              )}
            </Row>
            <div className="gui-gap" />
            <div className="gui-split">
              <Radio
                label="Built-in type"
                checked={mode === "builtin"}
                indent
                onSelect={edit ? () => choose("builtin") : undefined}
              />
              <div className="gui-stack">
                <Row label="Data Type">
                  {builtinEditable ? (
                    <select
                      aria-label="Data Type"
                      className="gui-input editable sm"
                      value={draft.dataType}
                      onChange={(e) => {
                        const dataType = e.target.value;
                        setDraft({
                          ...draft,
                          dataType,
                          length: FIXED_LENGTH[dataType] ?? draft.length,
                          decimals: WITH_DECIMALS.includes(dataType) ? draft.decimals : 0,
                        });
                      }}
                    >
                      {Object.keys(TYPE_TEXT).map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Value value={shown.dataType} width="sm" />
                  )}
                  <span className="gui-text">{TYPE_TEXT[String(shown.dataType)] || ""}</span>
                </Row>
                <Row label="Length">
                  {builtinEditable && fixed === undefined ? (
                    <Input
                      label="Length"
                      value={draft.length}
                      onChange={(v) => setDraft({ ...draft, length: Number(v || 0) })}
                      width="xs"
                      align="right"
                      numeric
                    />
                  ) : (
                    <Value value={shown.length} width="xs" align="right" />
                  )}
                </Row>
                {(WITH_DECIMALS.includes(String(shown.dataType)) || Number(shown.decimals) > 0) && (
                  <Row label="Decimal Places">
                    {builtinEditable && WITH_DECIMALS.includes(draft.dataType) ? (
                      <Input
                        label="Decimal Places"
                        value={draft.decimals}
                        onChange={(v) => setDraft({ ...draft, decimals: Number(v || 0) })}
                        width="xs"
                        align="right"
                        numeric
                      />
                    ) : (
                      <Value value={shown.decimals} width="xs" align="right" />
                    )}
                  </Row>
                )}
              </div>
            </div>
            <div className="gui-gap" />
            <Radio
              label="Reference Type"
              checked={mode.startsWith("ref")}
              onSelect={edit ? () => !mode.startsWith("ref") && choose("refType") : undefined}
            />
            <Row label="" indent>
              <Radio
                label="Referenced Type"
                checked={mode === "refType"}
                indent
                onSelect={edit ? () => choose("refType") : undefined}
              />
              {edit && mode === "refType" ? (
                <span className="gui-f4">
                  <input
                    aria-label="Referenced Type"
                    className="gui-input editable lg"
                    value={draft.refName}
                    maxLength={30}
                    onChange={(e) => {
                      setRefF4(null);
                      setDraft({ ...draft, refName: e.target.value.toUpperCase(), refKind: "" });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        lookupRef(draft.refName);
                      }
                      if (e.key === "F4") {
                        e.preventDefault();
                        void searchRefTypes();
                      }
                    }}
                    onBlur={() => draft.refName.trim() && lookupRef(draft.refName)}
                    onDoubleClick={() => draft.refName.trim() && navigate(draft.refName.trim(), "")}
                    title="Enter: oku · F4: olası girişler · çift tıklama: nesneyi aç"
                  />
                  <button type="button" className="gui-button small" title="Olası girişler (F4)" onClick={() => void searchRefTypes()}>
                    F4
                  </button>
                  {refF4 && (
                    <ul className="gui-f4-list" role="listbox">
                      {refF4.map((row) => (
                        <li key={`${row.type}:${row.name}`}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setRefF4(null);
                              setDraft({ ...draft, refName: row.name, refKind: row.kind });
                              lookupRef(row.name);
                            }}
                          >
                            <strong>{row.name}</strong>
                            <span>
                              {REF_KIND_TEXT[row.kind]} · {row.description}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </span>
              ) : mode === "refType" && refName && services ? (
                <button
                  type="button"
                  className="gui-input lg gui-link"
                  title={`${refName} nesnesini aç (çift tıklayın)`}
                  onDoubleClick={() => navigate(refName, "")}
                >
                  {refName}
                </button>
              ) : (
                <Value value={mode === "refType" ? refName : ""} width="lg" />
              )}
              {mode === "refType" && edit && refInfo && (
                <span className="gui-text">
                  {REF_KIND_TEXT[refInfo.kind]} · {refInfo.description}
                </span>
              )}
            </Row>
            <div className="gui-gap" />
            <div className="gui-split">
              <Radio
                label="Reference to built-in type"
                checked={mode === "refBuiltin"}
                indent
                onSelect={edit ? () => choose("refBuiltin") : undefined}
              />
              <div className="gui-stack">
                <Row label="Veri tipi">
                  {edit && mode === "refBuiltin" ? (
                    <select
                      aria-label="Reference data type"
                      className="gui-input editable sm"
                      value={draft.dataType}
                      onChange={(e) => {
                        const dataType = e.target.value;
                        setDraft({ ...draft, dataType, length: FIXED_LENGTH[dataType] ?? (draft.length || 10), decimals: 0 });
                      }}
                    >
                      {Object.keys(TYPE_TEXT).map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Value value={mode === "refBuiltin" ? refBuiltinType : ""} width="sm" />
                  )}
                  <span className="gui-text">{mode === "refBuiltin" ? TYPE_TEXT[refBuiltinType] || "" : ""}</span>
                </Row>
                <Row label="Length">
                  {edit && mode === "refBuiltin" && !(draft.dataType in FIXED_LENGTH) ? (
                    <Input
                      label="Reference length"
                      value={draft.length}
                      onChange={(v) => setDraft({ ...draft, length: Number(v || 0) })}
                      width="xs"
                      align="right"
                      numeric
                    />
                  ) : (
                    <Value value={mode === "refBuiltin" ? refBuiltinLength : 0} width="xs" />
                  )}
                </Row>
              </div>
            </div>
            {edit && (
              <p className="gui-note">
                Domain alanında Enter domain'i SAP'den okur, F4 olası girişleri listeler. Domain değişikliği SE11'deki
                gibi teknik tip (veri tipi, ondalık) aynı kalıp uzunluk kısalmıyorsa kaydedilir; aksi hâlde Check uyarır.
              </p>
            )}
            {!edit && (mode === "domain" || mode === "refType") && services && (
              <p className="gui-note">Ada çift tıklayınca nesne açılır.</p>
            )}
          </div>
        )}
        {tab === "Further Characteristics" && (
          <div className="gui-block">
            <fieldset className="gui-frame">
              <legend>Search Help</legend>
              <Row label="Name">
                <Value value={d.searchHelp} width="lg" />
              </Row>
              <Row label="Parameter">
                <Value value={d.searchHelpParameter} width="lg" />
              </Row>
            </fieldset>
            <Row label="Parameter ID">
              <Value value={d.parameterId} width="md" />
            </Row>
            <Row label="Default Component name">
              <Value value={d.defaultComponentName} width="lg" />
            </Row>
            <Check label="Change document" checked={d.changeDocument} />
            {edit && <p className="gui-note">Bu sekmedeki alanlar monX yazma servisinde henüz desteklenmiyor.</p>}
          </div>
        )}
        {tab === "Field Label" && (
          <table className="gui-table">
            <thead>
              <tr>
                <th />
                <th>Length</th>
                <th>Max. Length</th>
                <th>Field Label</th>
              </tr>
            </thead>
            <tbody>
              {LABELS.map(([label, key]) => (
                <tr key={key}>
                  <th>{label}</th>
                  <td className="right">{edit ? draft.labels[key].length : d.labels[key].length}</td>
                  <td className="right">{d.labels[key].maxLength}</td>
                  <td>
                    {edit ? (
                      <Input
                        label={`${label} field label`}
                        value={draft.labels[key]}
                        maxLength={d.labels[key].maxLength}
                        onChange={(v) => setDraft({ ...draft, labels: { ...draft.labels, [key]: v } })}
                        width="lg"
                      />
                    ) : (
                      d.labels[key].text
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function DomainTabs({ definition, draft, edit, setDraft }: EditProps) {
  const d = definition.domain!;
  const [tab, setTab] = useState("Definition");
  const creating = definition.version === "new";
  const lengthEditable = edit && (creating ? !(draft.dataType in FIXED_LENGTH) : d.dataType in MAX_LENGTH);
  const setValue = (index: number, patch: Partial<DdicDraft["fixedValues"][number]>) =>
    setDraft({ ...draft, fixedValues: draft.fixedValues.map((v, i) => (i === index ? { ...v, ...patch } : v)) });
  return (
    <>
      <Tabs value={tab} onChange={setTab} options={["Properties", "Definition", "Value Range"]} />
      <div className="gui-tab-body">
        {tab === "Properties" && <Attributes definition={definition} />}
        {tab === "Definition" && (
          <div className="gui-block">
            <fieldset className="gui-frame">
              <legend>Format</legend>
              <Row label="Data Type">
                {edit && creating ? (
                  <select
                    aria-label="Data Type"
                    className="gui-input editable sm"
                    value={draft.dataType}
                    onChange={(e) => {
                      const dataType = e.target.value;
                      setDraft({
                        ...draft,
                        dataType,
                        length: FIXED_LENGTH[dataType] ?? draft.length,
                        decimals: WITH_DECIMALS.includes(dataType) ? draft.decimals : 0,
                      });
                    }}
                  >
                    {Object.keys(TYPE_TEXT).map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Value value={d.dataType} width="sm" />
                )}
                <span className="gui-text">{TYPE_TEXT[edit ? draft.dataType : d.dataType] || ""}</span>
              </Row>
              <Row label="No. Characters">
                {lengthEditable ? (
                  <Input
                    label="No. Characters"
                    value={draft.length}
                    onChange={(v) => setDraft({ ...draft, length: Number(v || 0) })}
                    width="xs"
                    align="right"
                    numeric
                  />
                ) : (
                  <Value value={d.length} width="xs" align="right" />
                )}
              </Row>
              <Row label="Decimal Places">
                {edit && creating && WITH_DECIMALS.includes(draft.dataType) ? (
                  <Input
                    label="Decimal Places"
                    value={draft.decimals}
                    onChange={(v) => setDraft({ ...draft, decimals: Number(v || 0) })}
                    width="xs"
                    align="right"
                    numeric
                  />
                ) : (
                  <Value value={edit ? draft.decimals : d.decimals} width="xs" align="right" />
                )}
              </Row>
            </fieldset>
            <fieldset className="gui-frame">
              <legend>Output Characteristics</legend>
              <Row label="Output Length">
                <Value value={d.outputLength} width="xs" align="right" />
              </Row>
              <Row label="Convers. Routine">
                <Value value={d.conversionExit} width="sm" />
              </Row>
              <Check label="Sign" checked={d.signed} />
              <Check label="Lower Case" checked={d.lowercase} />
            </fieldset>
            {edit && (
              <p className="gui-note">
                Mevcut bir domain'in veri tipi ve ondalık basamakları değiştirilmez; uzunluk yalnız artırılabilir.
              </p>
            )}
          </div>
        )}
        {tab === "Value Range" && (
          <div className="gui-block">
            <fieldset className="gui-frame">
              <legend>Single Vals</legend>
              <table className="gui-table">
                <thead>
                  <tr>
                    <th>Fix. Val.</th>
                    <th>Short Descript.</th>
                    {edit && <th />}
                  </tr>
                </thead>
                <tbody>
                  {(edit ? draft.fixedValues : d.fixedValues.map((v) => ({ value: v.low, description: v.text }))).map(
                    (value, index) => (
                      <tr key={index}>
                        <td>
                          {edit ? (
                            <Input
                              label={`Fixed value ${index + 1}`}
                              value={value.value}
                              maxLength={draft.length}
                              onChange={(v) => setValue(index, { value: v })}
                              width="sm"
                            />
                          ) : (
                            value.value
                          )}
                        </td>
                        <td>
                          {edit ? (
                            <Input
                              label={`Fixed value ${index + 1} description`}
                              value={value.description}
                              maxLength={60}
                              onChange={(v) => setValue(index, { description: v })}
                              width="lg"
                            />
                          ) : (
                            value.description
                          )}
                        </td>
                        {edit && (
                          <td>
                            <button
                              className="gui-button small"
                              onClick={() =>
                                setDraft({ ...draft, fixedValues: draft.fixedValues.filter((_, i) => i !== index) })
                              }
                              title="Satırı sil"
                            >
                              Sil
                            </button>
                          </td>
                        )}
                      </tr>
                    ),
                  )}
                  {!edit && !d.fixedValues.length && (
                    <tr>
                      <td colSpan={2}>&nbsp;</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {edit && (
                <button
                  className="gui-button"
                  onClick={() =>
                    setDraft({ ...draft, fixedValues: [...draft.fixedValues, { value: "", description: "" }] })
                  }
                >
                  Satır ekle
                </button>
              )}
            </fieldset>
            <Row label="Value Table">
              <Value value={d.valueTable} width="lg" />
            </Row>
          </div>
        )}
      </div>
    </>
  );
}

function Tabs({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <div className="gui-tabs" role="tablist">
      {options.map((name) => (
        <button key={name} role="tab" aria-selected={value === name} className={value === name ? "selected" : ""} onClick={() => onChange(name)}>
          {name}
        </button>
      ))}
    </div>
  );
}

type Message = { kind: "success" | "error" | "info"; text: string };

/**
 * SE11 screen for a data element or domain. Display is the default; Change edits only what the monX
 * write service may change, Check runs SE11's consistency rules, and Save hands the new definition
 * to the approval flow (it never writes to SAP by itself).
 */
export function DdicView({
  definition,
  canChange,
  onSave,
  onCreate,
  onRecreate,
  services,
}: {
  definition: DdicDefinition;
  /** Why changing is not possible, or true when it is. */
  canChange: true | string;
  onSave?: (json: string, changes: string) => void;
  /** Create (new object): definition, package and transport the user chose. */
  onCreate?: (json: string, packageName: string, transport: string) => void;
  /** Delete the unused object and create it again with the new type (two approvals). */
  onRecreate?: (json: string, packageName: string, transport: string) => void;
  services?: DdicServices;
}) {
  const dtel = definition.kind === "DTEL";
  const creating = definition.version === "new";
  const [edit, setEdit] = useState(creating);
  const [packageName, setPackageName] = useState(definition.package);
  const [transport, setTransport] = useState("");
  const [draft, setDraft] = useState<DdicDraft>(() => initialDraft(definition));
  const [message, setMessage] = useState<Message | null>(null);
  const [domainInfo, setDomainInfo] = useState<DomainInfo | null | undefined>(undefined);
  const [refInfo, setRefInfo] = useState<RefInfo | null | undefined>(undefined);
  /** Reads the referenced type from SAP on Enter, as SE11 checks it. */
  async function lookupRef(name: string) {
    const ref = name.trim().toUpperCase();
    if (!ref || !services) return;
    if (refInfo?.name === ref) return;
    setMessage({ kind: "info", text: `${ref} okunuyor…` });
    try {
      const info = await services.readRefType(ref);
      setRefInfo(info);
      if (info) setDraft((current) => ({ ...current, refKind: info.kind }));
      setMessage(
        info
          ? { kind: "success", text: `${ref}: ${REF_KIND_TEXT[info.kind]}${info.description ? ` · ${info.description}` : ""}` }
          : { kind: "error", text: `${ref} SAP'de sınıf, arayüz, yapı, tablo tipi ya da data element olarak yok.` },
      );
    } catch (e) {
      setRefInfo(undefined);
      setMessage({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }
  /** Reads the entered domain from SAP, as SE11 does on Enter. */
  async function lookupDomain(name: string) {
    const domain = name.trim().toUpperCase();
    if (!domain || !services) return;
    if (domainInfo?.name === domain) return;
    setMessage({ kind: "info", text: `Domain ${domain} okunuyor…` });
    try {
      const info = await services.readDomain(domain);
      setDomainInfo(info);
      setMessage(
        info
          ? { kind: "success", text: `Domain ${domain}: ${info.dataType} ${info.length}${info.decimals ? `,${info.decimals}` : ""} · ${info.description}` }
          : { kind: "error", text: `Domain ${domain} SAP'de yok veya aktif değil.` },
      );
    } catch (e) {
      setDomainInfo(undefined);
      setMessage({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }
  const original = initialDraft(definition);
  const changed = creating || JSON.stringify({ ...draft, refKind: "" }) !== JSON.stringify(original);
  // The write service keeps the type of an existing data element; such a change needs Delete + Recreate.
  const switched =
    !creating &&
    dtel &&
    edit &&
    (draft.typeMode !== original.typeMode ||
      (draft.typeMode === "domain" && draft.domain.trim().toUpperCase() !== original.domain) ||
      (draft.typeMode === "builtin" && (draft.dataType !== original.dataType || draft.decimals !== original.decimals)) ||
      (draft.typeMode === "refType" && draft.refName.trim().toUpperCase() !== original.refName) ||
      (draft.typeMode === "refBuiltin" && (draft.dataType !== original.dataType || draft.length !== original.length)));
  function target(): string[] {
    const errors: string[] = [];
    if (!PACKAGE.test(packageName.trim().toUpperCase())) errors.push("Geçerli bir Z/Y paketi girin.");
    if (packageName.trim().startsWith("$")) errors.push("Yerel paket ($TMP) desteklenmez; transportlu bir paket seçin.");
    if (!TRANSPORT.test(transport.trim().toUpperCase())) errors.push("Değiştirilebilir bir transport girin (ör. MBPK900675).");
    return errors;
  }
  async function recreate() {
    const errors = [...checkDraft({ ...definition, version: "new" }, draft, domainInfo, refInfo), ...target()];
    if (errors.length) return setMessage({ kind: "error", text: errors.join(" ") });
    if (!services || !onRecreate) return;
    setMessage({ kind: "info", text: `${definition.name} nerede kullanılıyor, SAP'den okunuyor…` });
    try {
      const used = await services.whereUsed(definition.kind, definition.name);
      if (used.length)
        return setMessage({
          kind: "error",
          text: `${definition.name} kullanılıyor (${used.slice(0, 5).map((u) => `${u.type.split("/")[0]} ${u.name}`).join(", ")}${used.length > 5 ? ` +${used.length - 5}` : ""}); silinirse bu nesneler bozulur. Bu değişiklik SE11'den yapılmalı.`,
        });
      if (
        !window.confirm(
          `${definition.name} hiçbir yerde kullanılmıyor. Önce silinip sonra yeni tipiyle yeniden oluşturulacak; iki adım da ayrı onay ister. Devam edilsin mi?`,
        )
      )
        return setMessage({ kind: "info", text: "Vazgeçildi." });
      onRecreate(ddicJson(definition, draft), packageName.trim().toUpperCase(), transport.trim().toUpperCase());
      setMessage({
        kind: "success",
        text: "Silme taslağı monX beyinden istendi. Önce silmeyi onaylayın; ardından oluşturma taslağı kendiliğinden istenir.",
      });
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }
  function toggle() {
    if (!edit) {
      if (canChange !== true) return setMessage({ kind: "error", text: canChange });
      setEdit(true);
      setMessage({ kind: "info", text: "Değiştirme modu: değiştirilebilen alanlar beyaz." });
      return;
    }
    if (changed) return setMessage({ kind: "error", text: "Kaydedilmemiş değişiklik var; önce Kaydet ya da Vazgeç." });
    setEdit(false);
    setMessage(null);
  }
  function check(): boolean {
    const errors = checkDraft(definition, draft, domainInfo, refInfo);
    setMessage(
      errors.length
        ? { kind: "error", text: errors.join(" ") }
        : { kind: "success", text: `${dtel ? "Data element" : "Domain"} ${definition.name} tutarlı.` },
    );
    return !errors.length;
  }
  function save() {
    if (creating) {
      const errors = [...checkDraft(definition, draft, domainInfo, refInfo), ...target()];
      if (errors.length) return setMessage({ kind: "error", text: errors.join(" ") });
      onCreate?.(ddicJson(definition, draft), packageName.trim().toUpperCase(), transport.trim().toUpperCase());
      return setMessage({
        kind: "success",
        text: "Oluşturma taslağı monX beyinden istendi. Taslak Değişiklikler'e gelince inceleyip Kaydet ile SAP'ye yazın.",
      });
    }
    if (!changed) return setMessage({ kind: "info", text: "Değişiklik yok." });
    if (switched)
      return setMessage({
        kind: "error",
        text: "Tip değişikliği yerinde kaydedilemiyor (YCL_MONX_DEV). Nesne kullanılmıyorsa Delete + Recreate ile yapın.",
      });
    if (!check()) return;
    const summary = [
      draft.description !== original.description && `kısa tanım "${draft.description}"`,
      draft.length !== original.length && `uzunluk ${original.length} → ${draft.length}`,
      draft.typeMode !== original.typeMode && (draft.typeMode === "domain" ? `domain ${draft.domain}` : `yerleşik tip ${draft.dataType}`),
      dtel && JSON.stringify(draft.labels) !== JSON.stringify(original.labels) && "alan etiketleri",
      !dtel && JSON.stringify(draft.fixedValues) !== JSON.stringify(original.fixedValues) && "sabit değerler",
    ]
      .filter(Boolean)
      .join(", ");
    onSave?.(ddicJson(definition, draft), summary);
    setMessage({
      kind: "success",
      text: "Değişiklik monX beyne gönderildi. Taslak Değişiklikler'e gelince inceleyip Kaydet ile SAP'ye yazın.",
    });
  }
  function cancel() {
    setDraft(initialDraft(definition));
    setDomainInfo(undefined);
    setRefInfo(undefined);
    setEdit(creating);
    setMessage({ kind: "info", text: "Değişiklikler geri alındı." });
  }
  const props: EditProps = {
    definition,
    draft,
    edit,
    setDraft: (next) => {
      if (next.domain !== draft.domain) setDomainInfo(undefined);
      if (next.refName !== draft.refName) setRefInfo(undefined);
      setDraft(next);
    },
    refInfo,
    lookupRef: (name) => void lookupRef(name),
    services,
    domainInfo,
    lookupDomain: (name) => void lookupDomain(name),
    say: setMessage,
    // SE11 asks before leaving a changed object; here the change must be saved or cancelled first.
    navigate: (name, type) => {
      if (changed) return setMessage({ kind: "error", text: "Kaydedilmemiş değişiklik var; önce Save ya da Cancel." });
      if (!services) return;
      setMessage({ kind: "info", text: `${name} açılıyor…` });
      services.openObject(name.toUpperCase(), type);
    },
  };
  return (
    <section className={`gui-screen ${edit ? "editing" : ""}`} aria-label={`${definition.name} sözlük görünümü`}>
      <h1 className="gui-title">
        Dictionary: {creating ? "Create" : edit ? "Change" : "Display"} {dtel ? "Data Element" : "Domain"}
      </h1>
      <div className="gui-toolbar" role="toolbar">
        {!creating && (
          <button className="gui-button" onClick={toggle} title="Görüntüle ↔ Değiştir (Ctrl+F1)">
            {edit ? "Display" : "Change"}
          </button>
        )}
        <button className="gui-button" onClick={check} title="Kontrol et (Ctrl+F2)">
          Check
        </button>
        {edit && (
          <>
            <button className="gui-button primary" onClick={save} disabled={!changed} title="Kaydet (Ctrl+S)">
              Save
            </button>
            <button className="gui-button" onClick={cancel}>
              Cancel
            </button>
            {switched && onRecreate && (
              <button
                className="gui-button"
                onClick={() => void recreate()}
                title="Kullanılmayan nesneyi silip yeni tipiyle yeniden oluşturur (iki onay)"
              >
                Delete + Recreate
              </button>
            )}
          </>
        )}
      </div>
      <div className="gui-header">
        <Row label={dtel ? "Veri öğesi" : "Domain"}>
          <Value value={definition.name} width="lg" />
          <span className="gui-text">{creating ? "New" : edit && changed ? "Revised" : status(definition.version)}</span>
        </Row>
        <Row label="Kısa tanım">
          {edit ? (
            <Input
              label="Kısa tanım"
              value={draft.description}
              maxLength={60}
              onChange={(v) => setDraft({ ...draft, description: v })}
              width="xl"
            />
          ) : (
            <Value value={definition.description} width="xl" />
          )}
        </Row>
        {(creating || switched) && (
          <>
            <Row label="Package">
              <Input
                label="Package"
                value={packageName}
                maxLength={30}
                onChange={(v) => setPackageName(v.toUpperCase())}
                width="md"
              />
              <span className="gui-text">Transportlu Z/Y paketi</span>
            </Row>
            <Row label="Transport">
              <Input
                label="Transport"
                value={transport}
                maxLength={20}
                onChange={(v) => setTransport(v.toUpperCase())}
                width="md"
              />
              <span className="gui-text">Değiştirilebilir Workbench request (ör. MBPK900675)</span>
            </Row>
          </>
        )}
      </div>
      {dtel ? <DataElementTabs {...props} /> : <DomainTabs {...props} />}
      <footer className={`gui-status ${message?.kind || ""}`} role="status">
        {message ? message.text : " "}
      </footer>
    </section>
  );
}

/** A search help as the server reads it (DD30L/DD30T/DD32S/DD31S). */
export interface SearchHelpDefinition {
  kind: "SHLP";
  name: string;
  description: string;
  package: string;
  collective: boolean;
  selectionMethod: string;
  textTable: string;
  dialogType: string;
  hotkey: string;
  fields: {
    name: string;
    position: number;
    import: boolean;
    export: boolean;
    listPosition: number;
    selectionPosition: number;
    dataElement: string;
    defaultValue: string;
  }[];
  included: { name: string; position: number }[];
}

/**
 * SE11's display of a search help: Definition (selection method, dialog type, parameters) and
 * Attributes. Display only; a double-click opens the selection method, text table or a data element.
 */
export function ShlpView({ definition, openObject }: { definition: SearchHelpDefinition; openObject: (name: string, type: string) => void }) {
  const [tab, setTab] = useState("Definition");
  const d = definition;
  const link = (name: string, type: string) =>
    name ? (
      <span
        className="gui-input lg gui-link"
        role="link"
        tabIndex={0}
        title="Çift tıklayınca açılır"
        onDoubleClick={() => openObject(name, type)}
        onKeyDown={(e) => e.key === "Enter" && openObject(name, type)}
      >
        {name}
      </span>
    ) : (
      <Value value="" width="lg" />
    );
  return (
    <section className="gui-screen" aria-label={`${d.name} arama yardımı`}>
      <h1 className="gui-title">Dictionary: Display {d.collective ? "Collective" : "Elementary"} Search Help</h1>
      <div className="gui-block">
        <Row label={d.collective ? "Collective srch hlp" : "Elementary srch hlp"}>
          <Value value={d.name} width="lg" />
          <span className="gui-text">Active</span>
        </Row>
        <Row label="Short description">
          <Value value={d.description} width="lg" />
        </Row>
      </div>
      <Tabs value={tab} options={["Attributes", "Definition"]} onChange={setTab} />
      <div className="gui-tab-body">
        {tab === "Attributes" && (
          <div className="gui-block">
            <Row label="Package">
              <Value value={d.package} />
            </Row>
          </div>
        )}
        {tab === "Definition" && !d.collective && (
          <>
            <div className="gui-block">
              <Row label="Selection method">{link(d.selectionMethod, "")}</Row>
              <Row label="Text table">{link(d.textTable, "")}</Row>
              <Row label="Dialog type">
                <Value value={d.dialogType} width="lg" />
              </Row>
              <Row label="Hot key">
                <Value value={d.hotkey} width="xs" />
              </Row>
            </div>
            <table className="gui-table">
              <thead>
                <tr>
                  <th>Search help parameter</th>
                  <th>IMP</th>
                  <th>EXP</th>
                  <th>LPos</th>
                  <th>SPos</th>
                  <th>Data element</th>
                  <th>Default value</th>
                </tr>
              </thead>
              <tbody>
                {d.fields.map((f) => (
                  <tr key={f.name}>
                    <td>{f.name}</td>
                    <td className="center">{f.import ? "✓" : ""}</td>
                    <td className="center">{f.export ? "✓" : ""}</td>
                    <td className="right">{f.listPosition || ""}</td>
                    <td className="right">{f.selectionPosition || ""}</td>
                    <td>
                      <span className="gui-link" role="link" tabIndex={0} onDoubleClick={() => openObject(f.dataElement, "DTEL/DE")}>
                        {f.dataElement}
                      </span>
                    </td>
                    <td>{f.defaultValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {tab === "Definition" && d.collective && (
          <table className="gui-table">
            <thead>
              <tr>
                <th>Included search help</th>
              </tr>
            </thead>
            <tbody>
              {d.included.map((i) => (
                <tr key={i.name}>
                  <td>
                    <span className="gui-link" role="link" tabIndex={0} onDoubleClick={() => openObject(i.name, "SHLP/DH")}>
                      {i.name}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <footer className="gui-status" role="status">
        Görüntüleme · arama yardımları monX Coder'da değiştirilemez
      </footer>
    </section>
  );
}

/** A read-only display the server builds for views, table types, message classes, transactions, … */
export interface InfoDefinition {
  kind: "INFO";
  type: string;
  title: string;
  name: string;
  description: string;
  package: string;
  rows: { label: string; value: string; link?: { name: string; type: string } }[];
  tables: { title: string; columns: string[]; rows: { cells: string[]; links?: ({ name: string; type: string } | null)[] }[] }[];
}

/** SE11/SE91/SE93/SE80-like display: header fields, then one tab per table. Double-click opens a name. */
export function InfoView({ definition, openObject }: { definition: InfoDefinition; openObject: (name: string, type: string) => void }) {
  const d = definition;
  const tabs = d.tables.map((t) => t.title);
  const [tab, setTab] = useState(tabs[0] || "");
  const table = d.tables.find((t) => t.title === tab);
  const link = (target: { name: string; type: string } | null | undefined, text: string) =>
    target?.name ? (
      <span
        className="gui-link"
        role="link"
        tabIndex={0}
        title="Çift tıklayınca açılır"
        onDoubleClick={() => openObject(target.name, target.type)}
        onKeyDown={(e) => e.key === "Enter" && openObject(target.name, target.type)}
      >
        {text}
      </span>
    ) : (
      text
    );
  return (
    <section className="gui-screen" aria-label={`${d.name} görünümü`}>
      <h1 className="gui-title">{d.title}</h1>
      <div className="gui-block">
        <Row label="Name">
          <Value value={d.name} width="lg" />
          <span className="gui-text">Active</span>
        </Row>
        <Row label="Short description">
          <Value value={d.description} width="lg" />
        </Row>
        {d.rows
          .filter((r) => r.label !== "Name")
          .map((r) => (
            <Row key={r.label} label={r.label}>
              {r.link?.name ? <span className="gui-input lg">{link(r.link, r.value)}</span> : <Value value={r.value} width="lg" />}
            </Row>
          ))}
        {d.package && (
          <Row label="Package">
            <Value value={d.package} />
          </Row>
        )}
      </div>
      {tabs.length > 0 && <Tabs value={tab} options={tabs} onChange={setTab} />}
      {table && (
        <div className="gui-tab-body">
          <table className="gui-table">
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => (
                <tr key={i}>
                  {row.cells.map((cell, j) => (
                    <td key={j}>{link(row.links?.[j], cell)}</td>
                  ))}
                </tr>
              ))}
              {!table.rows.length && (
                <tr>
                  <td colSpan={table.columns.length} className="muted">
                    Kayıt yok
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <footer className="gui-status" role="status">
        Görüntüleme · bu nesne türü monX Coder'da değiştirilemez
      </footer>
    </section>
  );
}
