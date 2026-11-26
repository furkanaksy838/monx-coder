/**
 * Dictionary objects through ADT (26 Nov 2026, "geçelim ADT'ye"): monX's definition (the JSON of
 * sap_dev_propose_ddic, the working copy's text) in the form Eclipse writes it. Domains, data elements and table
 * types are ADT XML documents; tables and structures their DDL source ("define table ... { key ... }"). The defaults
 * are YCL_MONX_DEV's: a table is not extensible, delivery class A; its technical settings SAP creates on activation
 * (APPL0, size 0, not buffered, as SE11 did for monX).
 */
export type DdicType = "DOMA" | "DTEL" | "TABL" | "STRU" | "TTYP";
export interface DdicDefinition {
  description?: string;
  datatype?: string;
  length?: number;
  decimals?: number;
  domain?: string;
  labels?: { short?: string; medium?: string; long?: string; heading?: string };
  fixed_values?: { value: string; description?: string }[];
  delivery_class?: string;
  fields?: { name: string; data_element?: string; type?: string; length?: number; decimals?: number; key?: boolean;
    not_null?: boolean; ref_table?: string; ref_field?: string }[];
  row_type?: string;
  access?: string;
  key_def?: string;
}

const esc = (value: unknown) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const upper = (value: unknown) => String(value ?? "").trim().toUpperCase();

export const DDIC_ADT: Record<DdicType, { collection: string; contentType: string; root: string; ns: string; adtType: string;
  /** true: the definition is the DDL source (source/main); false: the object's XML document itself. */
  source: boolean }> = {
  DOMA: { collection: "/sap/bc/adt/ddic/domains", contentType: "application/vnd.sap.adt.domains.v2+xml",
    root: "doma:domain", ns: "http://www.sap.com/dictionary/domain", adtType: "DOMA/DD", source: false },
  DTEL: { collection: "/sap/bc/adt/ddic/dataelements", contentType: "application/vnd.sap.adt.dataelements.v2+xml",
    root: "blue:wbobj", ns: "http://www.sap.com/wbobj/dictionary/dtel", adtType: "DTEL/DE", source: false },
  TABL: { collection: "/sap/bc/adt/ddic/tables", contentType: "application/vnd.sap.adt.tables.v2+xml",
    root: "blue:blueSource", ns: "http://www.sap.com/wbobj/blue", adtType: "TABL/DT", source: true },
  STRU: { collection: "/sap/bc/adt/ddic/structures", contentType: "application/vnd.sap.adt.structures.v2+xml",
    root: "blue:blueSource", ns: "http://www.sap.com/wbobj/blue", adtType: "TABL/DS", source: true },
  TTYP: { collection: "/sap/bc/adt/ddic/tabletypes", contentType: "application/vnd.sap.adt.tabletype.v1+xml",
    root: "ttyp:tableType", ns: "http://www.sap.com/dictionary/tabletype", adtType: "TTYP/DA", source: false },
};

/** The document of a new object (Eclipse's "new" wizard): name, description, package, nothing else. */
export function ddicCreateXml(type: DdicType, name: string, description: string, pkg: string, inner = ""): string {
  const k = DDIC_ADT[type];
  return `<?xml version="1.0" encoding="UTF-8"?><${k.root} xmlns:${k.root.split(":")[0]}="${k.ns}" ` +
    `xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${esc(description.slice(0, 60))}" ` +
    `adtcore:name="${esc(upper(name))}" adtcore:type="${k.adtType}"><adtcore:packageRef adtcore:name="${esc(upper(pkg))}"/>` +
    `${inner}</${k.root}>`;
}

const num = (value: unknown, width: number) => String(Math.max(0, Math.trunc(Number(value) || 0))).padStart(width, "0");

function dataElementContent(def: DdicDefinition): string {
  const domain = upper(def.domain);
  const l = def.labels || {};
  const label = (tag: string, text: unknown, max: number) =>
    `<dtel:${tag}FieldLabel>${esc(String(text ?? "").slice(0, max))}</dtel:${tag}FieldLabel>` +
    `<dtel:${tag}FieldLength>${max}</dtel:${tag}FieldLength><dtel:${tag}FieldMaxLength>${max}</dtel:${tag}FieldMaxLength>`;
  return '<dtel:dataElement xmlns:dtel="http://www.sap.com/adt/dictionary/dataelements">' +
    `<dtel:typeKind>${domain ? "domain" : "predefinedAbapType"}</dtel:typeKind>` +
    `<dtel:typeName>${esc(domain)}</dtel:typeName>` +
    `<dtel:dataType>${domain ? "" : esc(upper(def.datatype))}</dtel:dataType>` +
    `<dtel:dataTypeLength>${domain ? "000000" : num(def.length, 6)}</dtel:dataTypeLength>` +
    `<dtel:dataTypeDecimals>${domain ? "000000" : num(def.decimals, 6)}</dtel:dataTypeDecimals>` +
    label("short", l.short, 10) + label("medium", l.medium, 20) + label("long", l.long, 40) + label("heading", l.heading, 55) +
    "<dtel:searchHelp/><dtel:searchHelpParameter/><dtel:setGetParameter/><dtel:defaultComponentName/>" +
    "<dtel:deactivateInputHistory>false</dtel:deactivateInputHistory><dtel:changeDocument>false</dtel:changeDocument>" +
    "<dtel:leftToRightDirection>false</dtel:leftToRightDirection><dtel:deactivateBIDIFiltering>false</dtel:deactivateBIDIFiltering>" +
    "</dtel:dataElement>";
}

function fixValues(def: DdicDefinition): string {
  return "<doma:fixValues>" + (def.fixed_values || []).map((f, i) =>
    `<doma:fixValue><doma:position>${num(i + 1, 4)}</doma:position><doma:low>${esc(f.value)}</doma:low>` +
    `<doma:high/><doma:text>${esc(String(f.description ?? "").slice(0, 60))}</doma:text></doma:fixValue>`).join("") + "</doma:fixValues>";
}

function tableTypeContent(def: DdicDefinition): string {
  const access = { S: "sorted", H: "hashed" }[upper(def.access)] || "standard";
  const definition = { K: "rowType", N: "notSpecified" }[upper(def.key_def)] || "standard";
  const kind = definition === "notSpecified" ? "notSpecified" : access === "hashed" ? "unique" : "nonUnique";
  return "<ttyp:rowType><ttyp:typeKind>dictionaryType</ttyp:typeKind>" +
    `<ttyp:typeName>${esc(upper(def.row_type))}</ttyp:typeName>` +
    "<ttyp:builtInType><ttyp:dataType/><ttyp:length>000000</ttyp:length><ttyp:decimals>000000</ttyp:decimals></ttyp:builtInType>" +
    "<ttyp:rangeType/></ttyp:rowType><ttyp:initialRowCount>00000</ttyp:initialRowCount>" +
    `<ttyp:accessType>${access}</ttyp:accessType>` +
    `<ttyp:primaryKey><ttyp:definition>${definition}</ttyp:definition><ttyp:kind>${kind}</ttyp:kind>` +
    "<ttyp:components/><ttyp:alias/></ttyp:primaryKey><ttyp:secondaryKeys><ttyp:allowed>notSpecified</ttyp:allowed></ttyp:secondaryKeys>";
}

/**
 * A domain, data element or table type as ADT keeps it: SAP's current document (of the object just created, or the
 * existing one) with only what monX's definition holds replaced: description, type, labels, fixed values, row type
 * and key. Language, owner, search help, conversion exit, value table ... stay SAP's (26 Nov 2026: a document written
 * from scratch lost the domain's and table type's texts, which SAP keeps in the document's language).
 */
export function mergeDdicDocument(type: "DOMA" | "DTEL" | "TTYP", current: string, def: DdicDefinition): string {
  let xml = current.replace(/<atom:link\b[^>]*\/>/g, "");
  const description = `adtcore:description="${esc(String(def.description || "").slice(0, 60))}"`;
  // the root element's description (the package reference has its own, left alone)
  xml = xml.replace(/^(\s*(?:<\?xml[^>]*\?>)?\s*<[A-Za-z]+:[A-Za-z]+)([^>]*?)(\/?>)/, (_m, open: string, attrs: string, end: string) =>
    /\sadtcore:description="/.test(attrs)
      ? `${open}${attrs.replace(/\sadtcore:description="[^"]*"/, ` ${description}`)}${end}`
      : `${open} ${description}${attrs}${end}`);
  const set = (tag: string, value: string) => {
    const re = new RegExp(`<${tag}>[^<]*</${tag}>|<${tag}/>`);
    xml = re.test(xml) ? xml.replace(re, value ? `<${tag}>${value}</${tag}>` : `<${tag}/>`) : xml;
  };
  const take = (fresh: string, prefix: string, tags: string[]) => {
    for (const tag of tags) set(`${prefix}:${tag}`, fresh.match(new RegExp(`<${prefix}:${tag}>([^<]*)</${prefix}:${tag}>`))?.[1] ?? "");
  };
  if (type === "DTEL") {
    take(dataElementContent(def), "dtel", ["typeKind", "typeName", "dataType", "dataTypeLength", "dataTypeDecimals",
      "shortFieldLabel", "mediumFieldLabel", "longFieldLabel", "headingFieldLabel"]);
  } else if (type === "TTYP") {
    take(tableTypeContent(def), "ttyp", ["typeKind", "typeName", "accessType", "definition", "kind"]);
  } else {
    xml = xml.replace(/(<doma:typeInformation>[\s\S]*?<doma:datatype>)[^<]*(<\/doma:datatype>)|(<doma:typeInformation>[\s\S]*?)<doma:datatype\/>/,
      (_m, a?: string, b?: string, c?: string) => a ? `${a}${esc(upper(def.datatype))}${b}` : `${c}<doma:datatype>${esc(upper(def.datatype))}</doma:datatype>`)
      .replace(/(<doma:typeInformation>[\s\S]*?)<doma:length>[^<]*<\/doma:length>|(<doma:typeInformation>[\s\S]*?)<doma:length\/>/,
        (_m, a?: string, c?: string) => `${a ?? c}<doma:length>${num(def.length, 6)}</doma:length>`)
      .replace(/(<doma:typeInformation>[\s\S]*?)<doma:decimals>[^<]*<\/doma:decimals>|(<doma:typeInformation>[\s\S]*?)<doma:decimals\/>/,
        (_m, a?: string, c?: string) => `${a ?? c}<doma:decimals>${num(def.decimals, 6)}</doma:decimals>`)
      .replace(/<doma:fixValues>[\s\S]*?<\/doma:fixValues>|<doma:fixValues\/>/, fixValues(def));
  }
  return xml;
}

const BUILTIN: Record<string, (l: string, d: string) => string> = {
  CHAR: (l) => `abap.char(${l})`, NUMC: (l) => `abap.numc(${l})`, DATS: () => "abap.dats", TIMS: () => "abap.tims",
  DEC: (l, d) => `abap.dec(${l},${d})`, CURR: (l, d) => `abap.curr(${l},${d})`, QUAN: (l, d) => `abap.quan(${l},${d})`,
  CUKY: () => "abap.cuky(5)", UNIT: (l) => `abap.unit(${l || 3})`, LANG: () => "abap.lang", CLNT: () => "abap.clnt",
  INT1: () => "abap.int1", INT2: () => "abap.int2", INT4: () => "abap.int4", INT8: () => "abap.int8",
  FLTP: () => "abap.fltp", STRING: () => "abap.string(0)", RAWSTRING: () => "abap.rawstring(0)",
  SSTRING: (l) => `abap.sstring(${l})`, RAW: (l) => `abap.raw(${l})`, ACCP: () => "abap.accp", D16N: () => "abap.d16n",
  D34N: () => "abap.d34n",
};

/**
 * A new table or structure as its DDL source. An amount (CURR) or quantity (QUAN) field with a reference field
 * gets Eclipse's @Semantics annotation; typeOf answers a data element's built-in type (asked of SAP).
 */
export async function ddicSource(type: "TABL" | "STRU", name: string, def: DdicDefinition,
  typeOf: (dataElement: string) => Promise<string>): Promise<string> {
  const lines = [`@EndUserText.label : '${String(def.description || "").slice(0, 60).replace(/'/g, "''")}'`,
    "@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE"];
  if (type === "TABL")
    lines.push("@AbapCatalog.tableCategory : #TRANSPARENT",
      `@AbapCatalog.deliveryClass : #${upper(def.delivery_class) === "C" ? "C" : "A"}`,
      "@AbapCatalog.dataMaintenance : #RESTRICTED");
  lines.push(`define ${type === "TABL" ? "table" : "structure"} ${name.toLowerCase()} {`);
  const fields = def.fields || [];
  const width = Math.max(0, ...fields.map((f) => f.name.length + (f.key ? 4 : 0)));
  for (const f of fields) {
    const de = upper(f.data_element);
    const builtin = upper(f.type);
    const typeText = de ? de.toLowerCase()
      : (BUILTIN[builtin] || ((l: string) => `abap.${builtin.toLowerCase()}(${l})`))(String(f.length || 0), String(f.decimals || 0));
    if (f.ref_table && f.ref_field) {
      const kind = de ? upper(await typeOf(de)) : builtin;
      const ref = `'${f.ref_table.toLowerCase()}.${f.ref_field.toLowerCase()}'`;
      if (kind === "CURR") lines.push(`  @Semantics.amount.currencyCode : ${ref}`);
      if (kind === "QUAN") lines.push(`  @Semantics.quantity.unitOfMeasure : ${ref}`);
    }
    const head = `${f.key ? "key " : ""}${f.name.toLowerCase()}`;
    lines.push(`  ${head.padEnd(width)} : ${typeText}${type === "TABL" && (f.key || f.not_null) ? " not null" : ""};`);
  }
  lines.push("", "}");
  return lines.join("\n");
}

/**
 * An existing table's or structure's change through ADT: SAP's DDL source stays as it is (annotations, .INCLUDE /
 * .APPEND lines, every field it has) and only the fields of monX's definition it does not have yet are added, in
 * the form ddicSource writes them (a new key field after the last key). YCL_MONX_APPLY's check already refused a
 * removed or retyped field; a new description replaces the label.
 */
export function mergeDdlSource(current: string, generated: string, description?: string): string {
  const lines = current.replace(/\r\n/g, "\n").split("\n");
  const fieldName = (line: string) => line.match(/^\s*(?:key\s+)?([a-z0-9_/]+)\s*:/i)?.[1]?.toLowerCase();
  const open = lines.findIndex((l) => /^\s*define\s+(table|structure)\b.*\{\s*$/i.test(l));
  const close = lines.map((l) => l.trim()).lastIndexOf("}");
  if (open < 0 || close <= open) throw new Error("SAP'deki tablo kaynağı okunamadı (define … { … } yok).");
  const have = new Set(lines.slice(open + 1, close).map(fieldName).filter(Boolean));
  // the definition's fields as ddicSource writes them: each with the annotation lines above it
  const blocks: { name: string; key: boolean; lines: string[] }[] = [];
  let pending: string[] = [];
  const gen = generated.split("\n");
  const genOpen = gen.findIndex((l) => /^\s*define\s/i.test(l));
  for (const line of gen.slice(genOpen + 1)) {
    if (/^\s*@/.test(line)) pending.push(line);
    else if (fieldName(line)) {
      blocks.push({ name: fieldName(line)!, key: /^\s*key\s/i.test(line), lines: [...pending, line] });
      pending = [];
    }
  }
  const added = blocks.filter((b) => !have.has(b.name));
  if (!added.length && description === undefined) return lines.join("\n");
  const body = lines.slice(open + 1, close);
  const lastKey = body.map((l) => /^\s*key\s/i.test(l)).lastIndexOf(true);
  const keys = added.filter((b) => b.key).flatMap((b) => b.lines);
  const rest = added.filter((b) => !b.key).flatMap((b) => b.lines);
  // the rest after the last non-empty line (an include stays where it is)
  let end = body.length;
  while (end > 0 && !body[end - 1].trim()) end--;
  const merged = [...body.slice(0, lastKey + 1), ...keys, ...body.slice(lastKey + 1, end), ...rest, ...body.slice(end)];
  let head = lines.slice(0, open + 1);
  if (description !== undefined && description.trim()) {
    const label = `@EndUserText.label : '${description.trim().slice(0, 60).replace(/'/g, "''")}'`;
    head = head.some((l) => /^\s*@EndUserText\.label\s*:/.test(l))
      ? head.map((l) => (/^\s*@EndUserText\.label\s*:/.test(l) ? label : l)) : [label, ...head];
  }
  return [...head, ...merged, ...lines.slice(close)].join("\n");
}
