import { XMLParser } from "fast-xml-parser";
import { randomUUID } from "node:crypto";
import type { SapObject, Workspace } from "../src/contracts.ts";
import { sapResponse } from "./sap-transport.ts";
import { currentSession } from "./sap-session.ts";

/** Source objects monX Coder writes through ADT, as Eclipse does: programs, includes, classes, interfaces,
 *  function modules and function group includes (object address; the source is <object>/source/main). */
export const WRITABLE_SOURCE =
  /^\/sap\/bc\/adt\/(?:programs\/(?:programs|includes)\/[a-z0-9_%]+|oo\/(?:classes|interfaces)\/[a-z0-9_%]+|functions\/groups\/[a-z0-9_%]+\/(?:fmodules|includes)\/[a-z0-9_%]+)$/i;

/** ADT's own refusal text (exception XML), for the user. */
export function adtMessage(text: string): string {
  const m = text.match(/<(?:[a-z]+:)?message[^>]*>([^<]{1,500})</i) || text.match(/<txt>([^<]{1,500})<\/txt>/i);
  return m ? m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim() : "";
}

/** The objects "Uygula" writes through ADT (26 Nov 2026); the other types still go through YCL_MONX_APPLY. */
export interface AdtApplyObject {
  seq: number;
  /** FUNC only new (its source is the monX definition JSON); an existing function module keeps YCL_MONX_APPLY.
   *  Dictionary types carry monX's definition JSON too; an existing table / structure / table type keeps it as well. */
  type: "PROG" | "INCL" | "CLAS" | "FUNC" | DdicType;
  name: string;
  kind: "N" | "E";
  package: string;
  title: string;
  source: string;
  /** The request SAP chose in its prepare (the lock's own one for a locked object); "" for a local object. */
  request: string;
}
export interface AdtApplyOutcome {
  /** action CREATED_FG: a new function module that opened its group (the take-back deletes the group too). */
  results: { seq: number; ok: boolean; action?: "CREATED_FG"; errors: { code: string; message: string; line?: number }[] }[];
  activated: boolean;
  /** An activation that failed without a message about one object. */
  activationErrors: string[];
}
const xmlAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const adtDoc = (root: string, ns: string, type: string, o: { name: string; title: string }, inner: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><${root} xmlns:${root.split(":")[0]}="${ns}" ` +
  `xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="${xmlAttr(o.title.slice(0, 70))}" ` +
  `adtcore:name="${xmlAttr(o.name.toUpperCase())}" adtcore:type="${type}">${inner}</${root}>`;
const packageRef = (pkg: string) => `<adtcore:packageRef adtcore:name="${xmlAttr(pkg.toUpperCase())}"/>`;
/** monX's definition of a new function module (sap_dev_propose_function), the workcopy's FUNC text. */
interface FunctionDefinition {
  group: string;
  group_text?: string;
  description?: string;
  importing?: { name: string; type: string; optional?: boolean; default?: string; by_value?: boolean }[];
  exporting?: { name: string; type: string; by_value?: boolean }[];
  changing?: { name: string; type: string; optional?: boolean; default?: string; by_value?: boolean }[];
  exceptions?: string[];
  body?: string;
}
/** A function module as ADT keeps its source: the interface in the FUNCTION statement (Eclipse's form). */
export function functionSource(name: string, def: FunctionDefinition): string {
  const param = (p: { name: string; type: string; optional?: boolean; default?: string; by_value?: boolean }, optional = true) =>
    `    ${p.by_value ? `VALUE(${p.name.toLowerCase()})` : p.name.toLowerCase()} TYPE ${p.type.toLowerCase()}` +
    `${optional && p.default ? ` DEFAULT ${p.default}` : optional && p.optional ? " OPTIONAL" : ""}`;
  const parts: string[] = [];
  if (def.importing?.length) parts.push("  IMPORTING", ...def.importing.map((p) => param(p)));
  if (def.exporting?.length) parts.push("  EXPORTING", ...def.exporting.map((p) => param(p, false)));
  if (def.changing?.length) parts.push("  CHANGING", ...def.changing.map((p) => param(p)));
  if (def.exceptions?.length) parts.push("  EXCEPTIONS", ...def.exceptions.map((e) => `    ${e.toLowerCase()}`));
  const body = String(def.body || "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  return [`FUNCTION ${name.toLowerCase()}${parts.length ? "" : "."}`, ...(parts.length ? [...parts.slice(0, -1), `${parts[parts.length - 1]}.`] : []),
    "", body, "ENDFUNCTION."].join("\n");
}
/**
 * How Eclipse creates and writes each type: the object's URI, its ADT collection, content type and new-object
 * document, and the source ADT keeps (a function module's from monX's definition).
 */
export function adtTarget(o: AdtApplyObject): { uri: string; collection: string; contentType: string; xml: string; source: string;
  group?: { name: string; uri: string; xml: string }; ddic?: { type: DdicType; def: DdicDefinition } } {
  const name = encodeURIComponent(o.name.toLowerCase());
  if (o.type in DDIC_ADT) {
    const type = o.type as DdicType;
    const def = JSON.parse(o.source) as DdicDefinition;
    const k = DDIC_ADT[type];
    return { uri: `${k.collection}/${name}`, collection: k.collection, contentType: k.contentType,
      xml: ddicCreateXml(type, o.name, String(def.description || o.title), o.package), source: "", ddic: { type, def } };
  }
  if (o.type === "FUNC") {
    const def = JSON.parse(o.source) as FunctionDefinition;
    const group = String(def.group || "").toUpperCase();
    if (!/^[A-Z0-9_/]{1,26}$/.test(group)) throw new Error(`${o.name}: fonksiyon grubu tanımda yok.`);
    const groupUri = `/sap/bc/adt/functions/groups/${encodeURIComponent(group.toLowerCase())}`;
    return {
      uri: `${groupUri}/fmodules/${name}`,
      collection: `${groupUri}/fmodules`,
      contentType: "application/vnd.sap.adt.functions.fmodules.v3+xml",
      xml: adtDoc("fmodule:abapFunctionModule", "http://www.sap.com/adt/functions/fmodules", "FUGR/FF",
        { name: o.name, title: def.description || o.title },
        `<adtcore:containerRef adtcore:name="${xmlAttr(group)}" adtcore:type="FUGR/F" adtcore:uri="${groupUri}"/>`),
      source: functionSource(o.name, def),
      group: {
        name: group,
        uri: groupUri,
        xml: adtDoc("group:abapFunctionGroup", "http://www.sap.com/adt/functions/groups", "FUGR/F",
          { name: group, title: def.group_text || def.description || o.title }, packageRef(o.package)),
      },
    };
  }
  const kind = {
    PROG: { collection: "/sap/bc/adt/programs/programs", contentType: "application/vnd.sap.adt.programs.programs.v2+xml",
      xml: adtDoc("program:abapProgram", "http://www.sap.com/adt/programs/programs", "PROG/P", o, packageRef(o.package)) },
    INCL: { collection: "/sap/bc/adt/programs/includes", contentType: "application/vnd.sap.adt.programs.includes.v2+xml",
      xml: adtDoc("include:abapInclude", "http://www.sap.com/adt/programs/includes", "PROG/I", o, packageRef(o.package)) },
    CLAS: { collection: "/sap/bc/adt/oo/classes", contentType: "application/vnd.sap.adt.oo.classes.v4+xml",
      xml: adtDoc("class:abapClass", "http://www.sap.com/adt/oo/classes", "CLAS/OC", o,
        `${packageRef(o.package)}<class:superClassRef/>`).replace("<class:abapClass ", '<class:abapClass class:final="true" class:visibility="public" ') },
  }[o.type as "PROG" | "INCL" | "CLAS"];
  return { uri: `${kind.collection}/${name}`, ...kind, source: o.source.replace(/\r\n/g, "\n") };
}
/**
 * An existing function module's change through ADT. ADT keeps the interface in the FUNCTION statement; a source in
 * SE37's form ("FUNCTION name." and the interface as *" comments, which SAP regenerates) gets SAP's current FUNCTION
 * statement with the new body, so the parameters stay (YCL_MONX_DEV's include write kept them the same way). A source
 * that already has its interface in the FUNCTION statement is written as it is.
 */
export function functionKeepingInterface(current: string, incoming: string): string {
  const statement = (lines: string[]) => {
    const start = lines.findIndex((l) => /^\s*function\s+/i.test(l));
    if (start < 0) return null;
    let end = start;
    while (end < lines.length && !/\.\s*(".*)?$/.test(lines[end].replace(/'[^']*'/g, "''"))) end++;
    return { start, end: Math.min(end, lines.length - 1) };
  };
  const mine = incoming.replace(/\r\n/g, "\n").split("\n");
  const own = statement(mine);
  if (!own) throw new Error("Fonksiyon modülü kaynağında FUNCTION satırı yok.");
  const header = mine.slice(own.start, own.end + 1).join(" ");
  if (/\b(IMPORTING|EXPORTING|CHANGING|TABLES|EXCEPTIONS|RAISING)\b/i.test(header)) return mine.join("\n");
  const sap = current.replace(/\r\n/g, "\n").split("\n");
  const theirs = statement(sap);
  if (!theirs) throw new Error("SAP'deki fonksiyon modülü kaynağı okunamadı.");
  let body = own.end + 1;
  while (body < mine.length && /^\*"/.test(mine[body])) body++;
  return [...sap.slice(0, theirs.end + 1), ...mine.slice(body)].join("\n");
}
/** An object's content exactly as SAP keeps it, where it is read and written (the take-back of an ADT apply). */
export interface RawContent {
  uri: string;
  path: string;
  contentType: string;
  body: string;
}
/** A take-back through ADT: what an apply created is deleted, what it changed gets its source / definition back. */
export interface AdtTakeBackObject {
  seq: number;
  type: "PROG" | "INCL" | "CLAS" | DdicType;
  name: string;
  action: "CREATED" | "CHANGED";
  /** The request the apply wrote to ("" for a local object). */
  request: string;
  /** CHANGED: the source (or a dictionary object's definition JSON) before the apply. */
  old: string;
}
const SOURCE_COLLECTION: Record<string, string> = {
  PROG: "/sap/bc/adt/programs/programs", INCL: "/sap/bc/adt/programs/includes", CLAS: "/sap/bc/adt/oo/classes",
};
/** Which take-backs ADT does: deleting what the apply created, restoring a changed source object, domain or data element. */
export function takeBackThroughAdt(o: { type: string; action: string }): boolean {
  return o.action === "CREATED" ? o.type in SOURCE_COLLECTION || o.type in DDIC_ADT
    : o.action === "CHANGED" && (o.type in SOURCE_COLLECTION || o.type === "DOMA" || o.type === "DTEL");
}

/** Errors of an ADT activation answer with the object and line they name (#start=line,col in their link). */
/** One ATC finding: where (source address and line when SAP gives one) and what (check and message). */
export interface AtcFinding {
  priority: number;
  checkTitle: string;
  messageTitle: string;
  uri: string;
  line?: number;
  column?: number;
}
/** The findings of an ATC worklist (atcworklist:worklist), most important first. */
export function atcFindings(xml: string): AtcFinding[] {
  const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...xml.matchAll(/<atcfinding:finding\b[^>]*>/g)]
    .map((m) => {
      const attr = (name: string) => unescape(m[0].match(new RegExp(`atcfinding:${name}="([^"]*)"`))?.[1] || "");
      const location = attr("location");
      const at = location.match(/#start=(\d+),(\d+)/);
      return {
        priority: Number(attr("priority")) || 3,
        checkTitle: attr("checkTitle"),
        messageTitle: attr("messageTitle"),
        uri: location.replace(/#.*$/, ""),
        ...(at ? { line: Number(at[1]), column: Number(at[2]) + 1 } : {}),
      };
    })
    .sort((a, b) => a.priority - b.priority || (a.line ?? 0) - (b.line ?? 0))
    .slice(0, 500);
}
/** One entry of a source's version history. */
export interface SourceVersion {
  id: string;
  author: string;
  date: string;
  request: string;
  title: string;
  contentUri: string;
}
/** A version list (atom feed), as SAP orders it (newest first). */
export function versionList(xml: string): SourceVersion[] {
  const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...xml.matchAll(/<atom:entry>([\s\S]*?)<\/atom:entry>/g)]
    .map((m) => ({
      id: m[1].match(/<atom:id>([^<]*)<\/atom:id>/)?.[1] || "",
      author: unescape(m[1].match(/<atom:author>\s*<atom:name>([^<]*)<\/atom:name>/)?.[1] || ""),
      date: m[1].match(/<atom:updated>([^<]*)<\/atom:updated>/)?.[1] || "",
      request: m[1].match(/<atom:link adtcore:name="([^"]*)"/)?.[1] || "",
      title: unescape(m[1].match(/<atom:title>([^<]*)<\/atom:title>/)?.[1] || ""),
      contentUri: unescape(m[1].match(/<atom:content\b[^>]*src="([^"]*)"/)?.[1] || ""),
    }))
    .filter((v) => v.contentUri)
    .slice(0, 200);
}
/** One ABAP Unit alert: a failed assertion, an exception, a warning, with where SAP stopped (first stack entry). */
export interface UnitAlert {
  kind: string;
  severity: string;
  title: string;
  details: string[];
  uri?: string;
  line?: number;
}
export interface UnitResult {
  methods: { testClass: string; method: string; seconds: number; alerts: UnitAlert[] }[];
  /** Alerts not tied to one test method (a class that could not run, no tests found...). */
  alerts: UnitAlert[];
}
/** The result of an ABAP Unit run (aunit:runResult). */
export function unitResult(xml: string): UnitResult {
  const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const alertsOf = (part: string): UnitAlert[] =>
    [...part.matchAll(/<alert\b([^>]*)>([\s\S]*?)<\/alert>/g)].map((a) => {
      const stack = a[2].match(/<stackEntry\b[^>]*adtcore:uri="([^"]*)"/)?.[1] || "";
      const at = stack.match(/#start=(\d+)/);
      return {
        kind: a[1].match(/kind="([^"]*)"/)?.[1] || "",
        severity: a[1].match(/severity="([^"]*)"/)?.[1] || "",
        title: unescape(a[2].match(/<title>([\s\S]*?)<\/title>/)?.[1] || ""),
        details: [...a[2].matchAll(/<detail text="([^"]*)"/g)].map((d) => unescape(d[1])).slice(0, 20),
        ...(stack ? { uri: unescape(stack.replace(/#.*$/, "")) } : {}),
        ...(at ? { line: Number(at[1]) } : {}),
      };
    });
  const methods: UnitResult["methods"] = [];
  let rest = xml;
  for (const c of xml.matchAll(/<testClass\b[^>]*adtcore:name="([^"]*)"[^>]*>([\s\S]*?)<\/testClass>/g)) {
    for (const m of c[2].matchAll(/<testMethod\b([^>]*?)(\/>|>([\s\S]*?)<\/testMethod>)/g)) {
      methods.push({
        testClass: unescape(c[1]),
        method: unescape(m[1].match(/adtcore:name="([^"]*)"/)?.[1] || ""),
        seconds: Number(m[1].match(/executionTime="([^"]*)"/)?.[1]) || 0,
        alerts: alertsOf(m[3] || ""),
      });
      rest = rest.replace(m[0], "");
    }
  }
  return { methods: methods.slice(0, 1000), alerts: alertsOf(rest) };
}
export function activationMessages(xml: string): { text: string; uri: string; line?: number }[] {
  return [...xml.matchAll(/<msg\b([^>]*)>[\s\S]*?<shortText>[\s\S]*?<txt>([^<]*)<\/txt>/g)]
    .filter((m) => /\btype="[EA]"/.test(m[1]))
    .map((m) => {
      const href = (m[1].match(/\bhref="([^"]*)"/)?.[1] || "").replace(/&amp;/g, "&");
      const line = Number(href.match(/#start=(\d+)/)?.[1] || m[1].match(/\bline="(\d+)"/)?.[1] || 0);
      return {
        text: m[2].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim(),
        uri: href.split("#")[0],
        ...(line ? { line } : {}),
      };
    });
}

/** Errors of an ADT activation answer (messages of type E or A); warnings do not stop it. */
export function activationErrors(xml: string): string[] {
  return [...xml.matchAll(/<msg\b[^>]*\btype="([EA])"[^>]*>[\s\S]*?<shortText>[\s\S]*?<txt>([^<]*)<\/txt>/g)].map(
    (m) => m[2].replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim(),
  );
}
import { DDIC_ADT, ddicCreateXml, ddicSource, mergeDdicDocument, mergeDdlSource, type DdicDefinition, type DdicType } from "./adt-ddic.ts";
import { createODataClient } from "./odata-client.ts";

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  attributeNamePrefix: "@_",
  processEntities: false,
});
const asList = (value: any): any[] =>
  value == null ? [] : Array.isArray(value) ? value : [value];
/** Data elements and domains have no source text; they are shown as an SE11-like form. */
const DDIC_FORM = /^\/sap\/bc\/adt\/ddic\/(dataelements|domains)\/[^/?#]+$/;
/** Tables, structures and CDS views are defined by a DDL source text (source/main). */
const DDIC_SOURCE = /^\/sap\/bc\/adt\/ddic\/(?:tables|structures|ddl\/sources)\/[^/?#]+$/;
/** Search helps have no ADT document; their definition is read from DD30L/DD32S (SE11 display only). */
const SHLP_OBJECT = /^\/sap\/bc\/adt\/vit\/wb\/object_type\/shlpdh\/object_name\/[^/?#]+$/;
/** Objects without source, shown as a read-only display built from their DDIC/repository tables. */
const INFO_TYPES = new Set(["VIEW/DV", "TTYP/DA", "MSAG/N", "TRAN/T", "ENQU/DL", "FUGR/F", "DEVC/K"]);
const openable = (uri: string, type: string) => supportsSource(uri) || INFO_TYPES.has(type);
/** Type groups (TYPE-POOL) are ABAP source at source/main. */
const TYPE_GROUP = /^\/sap\/bc\/adt\/ddic\/typegroups\/[^/?#]+$/;
const supportsSource = (path: string) =>
  SHLP_OBJECT.test(path) ||
  TYPE_GROUP.test(path) ||
  DDIC_FORM.test(path) ||
  DDIC_SOURCE.test(path) ||
  /^\/sap\/bc\/adt\/(?:programs\/(?:programs|includes)|oo\/(?:classes|interfaces)|functions\/groups\/[^/?#]+\/fmodules)\/[^/?#]+$/.test(
    path,
  );
const text = (value: any) =>
  value == null || typeof value === "object" ? "" : String(value).trim();
const number = (value: any) => Number(text(value) || 0);
const flag = (value: any) => text(value) === "true";
/**
 * The definition in the JSON form YCL_MONX_DEV reads and writes (CREATE_DDIC / MODIFY_DDIC),
 * so an approved change is diffed and hashed in the same shape SAP will write.
 */
export function ddicWriteForm(definition: ReturnType<typeof parseDdicDefinition>) {
  if (definition.kind === "DTEL") {
    const d = definition.dataElement!;
    const domain = d.typeKind === "domain" ? d.typeName : "";
    const builtin: Record<string, string> = { STRING: "STRG", XSTRING: "RSTR" };
    return {
      description: definition.description,
      ...(domain
        ? { domain }
        : /^refTo(?:Clif|Dictionary)Type$/.test(d.typeKind)
          ? { reference: { name: d.typeName } }
          : d.typeKind === "refToPredefinedAbapType"
            ? { reference: { type: "B", datatype: builtin[d.dataType] ?? d.dataType, length: d.length, decimals: d.decimals } }
            : { datatype: d.dataType, length: d.length, decimals: d.decimals }),
      labels: {
        short: d.labels.short.text,
        medium: d.labels.medium.text,
        long: d.labels.long.text,
        heading: d.labels.heading.text,
      },
    };
  }
  const d = definition.domain!;
  return {
    description: definition.description,
    datatype: d.dataType,
    length: d.length,
    decimals: d.decimals,
    fixed_values: d.fixedValues.map((v) => ({ value: v.low, description: v.text })),
  };
}
const XML_ENTITIES: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&apos;": "'", "&#39;": "'" };
/**
 * Messages of an ADT check run (what SE38's Ctrl+F2 shows): severity, text and the line and column
 * in the checked source. A message in another include keeps its own uri.
 */
export function parseCheckMessages(xml: string) {
  return (xml.match(/<chkrun:checkMessage\b[^>]*>/g) || []).map((tag) => {
    const attr = (name: string) =>
      (tag.match(new RegExp(`chkrun:${name}="([^"]*)"`))?.[1] || "").replace(/&(?:quot|amp|lt|gt|apos|#39);/g, (e) => XML_ENTITIES[e]);
    const uri = attr("uri");
    const position = uri.match(/#start=(\d+),(\d+)/);
    const type = attr("type");
    return {
      severity: (type === "E" || type === "A" || type === "X" ? "error" : type === "W" ? "warning" : "info") as
        | "error"
        | "warning"
        | "info",
      message: attr("shortText"),
      line: position ? Number(position[1]) : undefined,
      column: position ? Number(position[2]) + 1 : undefined,
      // An include is reported as ".../source/main?context=<main program>#start=..."
      uri: uri.replace(/[?#].*$/, ""),
    };
  });
}
/**
 * ADT's navigation answer (Eclipse F3 / SE38 double-click): where a name in a source is defined or
 * implemented, as the object's source address and the line and column in it.
 */
export function parseNavigationTarget(xml: string) {
  const tag = xml.match(/<adtcore:objectReference\b[^>]*>/)?.[0];
  if (!tag) return undefined;
  const attr = (name: string) =>
    (tag.match(new RegExp(`adtcore:${name}="([^"]*)"`))?.[1] || "").replace(/&(?:quot|amp|lt|gt|apos|#39);/g, (e) => XML_ENTITIES[e]);
  const uri = attr("uri");
  if (!uri.startsWith("/sap/bc/adt/")) return undefined;
  const position = uri.match(/#start=(\d+)(?:,(\d+))?/);
  const path = uri.replace(/[?#].*$/, "");
  return {
    uri: path.replace(/\/source\/main$/, ""),
    sourceUri: path,
    type: attr("type"),
    name: (attr("name") || path.replace(/\/source\/main$/, "").split("/").pop() || "").toUpperCase(),
    line: position ? Number(position[1]) : undefined,
    column: position?.[2] !== undefined ? Number(position[2]) + 1 : undefined,
  };
}
/** Repository objects in an ADT usage-reference answer; packages and table fields are folded away. */
/** Rows of an ADT data preview result (column-wise XML) as objects keyed by column name. */
/** Where a name stands, as SAP's rename evaluation lists it: per object, each place (1-based line, columns). */
export interface RenamePlaces {
  oldName: string;
  objects: { uri: string; name: string; type: string; places: { line: number; start: number; end: number }[] }[];
}
export function renamePlaces(xml: string): RenamePlaces {
  const objects = [...xml.matchAll(/<generic:affectedObject\b([^>]*)>([\s\S]*?)<\/generic:affectedObject>/g)].map((m) => ({
    uri: m[1].match(/adtcore:uri="([^"]*)"/)?.[1] || "",
    name: m[1].match(/adtcore:name="([^"]*)"/)?.[1] || "",
    type: m[1].match(/adtcore:type="([^"]*)"/)?.[1] || "",
    places: [...m[2].matchAll(/<generic:rangeFragment>#start=(\d+),(\d+);end=(\d+),(\d+)<\/generic:rangeFragment>/g)]
      .filter((r) => r[1] === r[3])
      .map((r) => ({ line: Number(r[1]), start: Number(r[2]) + 1, end: Number(r[4]) + 1 })),
  }));
  return { oldName: xml.match(/<rename:oldName>([^<]*)<\/rename:oldName>/)?.[1] || "", objects };
}
/** Eclipse's Data Preview of a table, view or CDS entity: the columns (with SAP's labels) and the first rows. */
export interface DataPreview {
  name: string;
  columns: { name: string; description: string; type: string; length: number; key: boolean }[];
  rows: string[][];
  seconds: number;
}
export function parseDataPreview(xml: string): DataPreview {
  const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const columns: DataPreview["columns"] = [];
  const data: string[][] = [];
  for (const c of xml.matchAll(/<dataPreview:columns>([\s\S]*?)<\/dataPreview:columns>/g)) {
    const meta = c[1].match(/<dataPreview:metadata\b[^>]*>/)?.[0] || "";
    const attr = (n: string) => unescape(meta.match(new RegExp(`dataPreview:${n}="([^"]*)"`))?.[1] || "");
    columns.push({ name: attr("name"), description: attr("description"), type: attr("type"), length: Number(attr("length")) || 0,
      key: attr("keyAttribute") === "true" });
    data.push([...c[1].matchAll(/<dataPreview:data(?:\s*\/>|>([\s\S]*?)<\/dataPreview:data>)/g)].map((d) => unescape(d[1] || "")));
  }
  const count = Math.max(0, ...data.map((d) => d.length));
  return {
    name: unescape(xml.match(/<dataPreview:name>([^<]*)<\/dataPreview:name>/)?.[1] || ""),
    columns,
    rows: Array.from({ length: count }, (_, i) => data.map((d) => d[i] ?? "")),
    seconds: Number(xml.match(/<dataPreview:queryExecutionTime>([^<]*)</)?.[1]) || 0,
  };
}
export function parsePreviewRows(xml: string): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  for (const column of xml.matchAll(/<dataPreview:columns>([\s\S]*?)<\/dataPreview:columns>/g)) {
    const name = column[1].match(/dataPreview:name="([^"]+)"/)?.[1];
    if (!name) continue;
    [...column[1].matchAll(/<dataPreview:data(?:\s*\/>|>([\s\S]*?)<\/dataPreview:data>)/g)].forEach((cell, i) => {
      (rows[i] ??= {})[name] = (cell[1] ?? "")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&")
        .trim();
    });
  }
  return rows;
}
const SHLP_DIALOG: Record<string, string> = {
  D: "Değerleri hemen göster",
  C: "Önce kısıtlama iletişim kutusu",
  A: "Değer sayısına göre",
};
export type SearchHelpDefinition = {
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
};
export function searchHelpDefinition(
  name: string,
  header: Record<string, string> | undefined,
  texts: Record<string, string>[],
  fields: Record<string, string>[],
  included: Record<string, string>[],
  packageName: string,
): SearchHelpDefinition {
  const text = texts.find((t) => t.DDLANGUAGE === "T") || texts.find((t) => t.DDLANGUAGE === "E") || texts[0];
  return {
    kind: "SHLP",
    name,
    description: text?.DDTEXT || "",
    package: packageName,
    collective: header?.ISSIMPLE !== "X",
    selectionMethod: header?.SELMETHOD || "",
    textTable: header?.TEXTTAB || "",
    dialogType: SHLP_DIALOG[header?.DIALOGTYPE || ""] || header?.DIALOGTYPE || "",
    hotkey: header?.HOTKEY || "",
    fields: fields
      .map((f) => ({
        name: f.FIELDNAME,
        position: Number(f.FLPOSITION) || 0,
        import: f.SHLPINPUT === "X",
        export: f.SHLPOUTPUT === "X",
        listPosition: Number(f.SHLPLISPOS) || 0,
        selectionPosition: Number(f.SHLPSELPOS) || 0,
        dataElement: f.ROLLNAME || "",
        defaultValue: f.DEFAULTVAL || "",
      }))
      .sort((a, b) => a.position - b.position),
    // Only a collective search help includes others.
    included: (header?.ISSIMPLE === "X" ? [] : included)
      .filter((i) => i.SUBSHLP && i.SUBSHLP !== name)
      .map((i) => ({ name: i.SUBSHLP, position: Number(i.SHPOSITION) || 0 }))
      .sort((a, b) => a.position - b.position),
  };
}
/** A read-only object display: header rows and tables; names in links open that object. */
export type InfoLink = { name: string; type: string };
export type InfoDefinition = {
  kind: "INFO";
  type: string;
  title: string;
  name: string;
  description: string;
  package: string;
  rows: { label: string; value: string; link?: InfoLink }[];
  tables: { title: string; columns: string[]; rows: { cells: string[]; links?: (InfoLink | null)[] }[] }[];
};
const pick = (texts: Record<string, string>[], language: string, field: string) =>
  (texts.find((t) => t[language] === "T") || texts.find((t) => t[language] === "E") || texts[0])?.[field] || "";
const VIEW_CLASS: Record<string, string> = {
  D: "Database view",
  P: "Projection view",
  C: "Maintenance view",
  H: "Help view",
  E: "Lock object",
};
const ACCESS: Record<string, string> = { T: "Standard table", S: "Sorted table", H: "Hashed table", I: "Index table", A: "Not specified" };
const KEY_DEF: Record<string, string> = { D: "Standard key", T: "Row type", K: "Key components", N: "No key" };
const KEY_KIND: Record<string, string> = { U: "Unique", N: "Non-unique", G: "Not specified" };
const ROW_KIND: Record<string, string> = { S: "Structure / table", E: "Data element", L: "Table type", R: "Reference", "": "Built-in type" };
/** TADIR object type → the search type that opens it. */
const TADIR_TYPE: Record<string, string> = {
  PROG: "", CLAS: "CLAS/OC", INTF: "INTF/OI", FUGR: "FUGR", TABL: "", DTEL: "DTEL/DE", DOMA: "DOMA/DD",
  TTYP: "TTYP/DA", VIEW: "VIEW/DV", SHLP: "SHLP/DH", MSAG: "MSAG/N", TRAN: "TRAN/T", ENQU: "ENQU/DL",
  DDLS: "DDLS/DF", DEVC: "DEVC", ENHO: "ENHO/XHH", XSLT: "XSLT/VT",
};
const TABLE_CLASS: Record<string, string> = {
  TRANSP: "Transparent table",
  INTTAB: "Structure",
  CLUSTER: "Cluster table",
  POOL: "Pooled table",
  APPEND: "Append structure",
  VIEW: "General view structure",
};
const DELIVERY: Record<string, string> = {
  A: "Application table (master and transaction data)",
  C: "Customizing table, maintenance only by customer",
  L: "Table for storing temporary data",
  G: "Customizing table, protected against SAP Upd.",
  E: "Control table, SAP and customer have separate key areas",
  S: "System table, maint. only by SAP",
  W: "System table, contents transportable via separate TR objects",
};
const MAINTENANCE: Record<string, string> = { X: "Display/Maintenance Allowed", "": "Display/Maintenance Allowed with Restrictions", N: "Display/Maintenance Not Allowed" };
const BUFFERING: Record<string, string> = { N: "Buffering not allowed", A: "Buffering allowed but switched off", X: "Buffering switched on" };
const sortBy = <T>(rows: T[], key: (row: T) => string | number) =>
  [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
export type TransportInfo = {
  /** Package of the object; a local package ($TMP ...) records nothing. */
  package: string;
  local: boolean;
  /** The open request the object is already locked in: changes go there without asking (SE38 / ADT). */
  locked?: { request: string; text: string; owner: string; tasks: { task: string; owner: string }[] };
  /** The user's modifiable requests to choose from when the object is not locked yet. */
  requests: { request: string; text: string; owner: string }[];
  messages: string[];
};

/** ADT's transport check (what Eclipse asks before saving): package, recording, lock and the user's requests. */
export function parseTransportCheck(xml: string): TransportInfo {
  const parsed = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false }).parse(xml);
  const data = parsed?.abap?.values?.DATA ?? {};
  const list = (v: any): any[] => (v === undefined || v === "" ? [] : Array.isArray(v) ? v : [v]);
  const text = (v: any) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
  const headers = (node: any): any[] => {
    // REQ_HEADER nodes anywhere below node (the REQUESTS layout differs slightly between releases)
    const out: any[] = [];
    const walk = (n: any) => {
      if (!n || typeof n !== "object") return;
      for (const [k, v] of Object.entries(n)) {
        if (k === "REQ_HEADER") out.push(...list(v));
        else list(v).forEach(walk);
      }
    };
    walk(node);
    return out;
  };
  const pkg = text(data.DEVCLASS || data.TADIRDEVC);
  const lock = list(data.LOCKS?.CTS_OBJECT_LOCK)[0];
  const holder = lock?.LOCK_HOLDER;
  const head = holder?.REQ_HEADER;
  const seen = new Set<string>();
  return {
    package: pkg,
    local: text(data.KORRFLAG) !== "X" || pkg.startsWith("$"),
    ...(head?.TRKORR
      ? {
          locked: {
            request: text(head.TRKORR),
            text: text(head.AS4TEXT),
            owner: text(head.AS4USER),
            tasks: list(holder?.TASK_HEADERS?.CTS_TASK_HEADER).map((t: any) => ({
              task: text(t.TRKORR),
              owner: text(t.AS4USER),
            })),
          },
        }
      : {}),
    requests: headers(data.REQUESTS)
      .map((h: any) => ({ request: text(h.TRKORR), text: text(h.AS4TEXT), owner: text(h.AS4USER) }))
      .filter((r) => /^[A-Z0-9]{3}K\d{6}$/.test(r.request) && !seen.has(r.request) && seen.add(r.request)),
    messages: list(data.MESSAGES?.CTS_MESSAGE ?? data.MESSAGES?.item)
      .map((m: any) => text(m.TEXT || m.text))
      .filter(Boolean),
  };
}

export function parseUsageReferences(xml: string): { name: string; type: string }[] {
  const seen = new Set<string>();
  const rows: { name: string; type: string }[] = [];
  for (const tag of xml.match(/<[^>]*adtcore:name="[^"]*"[^>]*>/g) || []) {
    const name = tag.match(/adtcore:name="([^"]*)"/)?.[1] || "";
    const type = tag.match(/adtcore:type="([^"]*)"/)?.[1] || "";
    if (!name || !type || type.startsWith("DEVC") || type === "TABL/DTF") continue;
    const key = `${type}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ name, type });
  }
  return rows;
}
/** ADT's data element or domain XML as the plain definition the screen shows. */
export function parseDdicDefinition(xml: string) {
  const doc = parser.parse(xml);
  const root = doc.wbobj ?? doc.domain;
  if (!root) throw new Error("SAP sözlük nesnesi tanımı okunamadı.");
  const head = {
    name: text(root["@_name"]),
    type: text(root["@_type"]),
    description: text(root["@_description"]),
    package: text(root.packageRef?.["@_name"]),
    packageDescription: text(root.packageRef?.["@_description"]),
    version: text(root["@_version"]),
    responsible: text(root["@_responsible"]),
    createdBy: text(root["@_createdBy"]),
    changedBy: text(root["@_changedBy"]),
    changedAt: text(root["@_changedAt"]),
    masterLanguage: text(root["@_masterLanguage"]),
  };
  if (root.dataElement) {
    const d = root.dataElement;
    const label = (kind: string) => ({
      text: text(d[`${kind}FieldLabel`]),
      length: number(d[`${kind}FieldLength`]),
      maxLength: number(d[`${kind}FieldMaxLength`]),
    });
    return {
      ...head,
      kind: "DTEL" as const,
      dataElement: {
        typeKind: text(d.typeKind),
        typeName: text(d.typeName),
        dataType: text(d.dataType),
        length: number(d.dataTypeLength),
        decimals: number(d.dataTypeDecimals),
        labels: {
          short: label("short"),
          medium: label("medium"),
          long: label("long"),
          heading: label("heading"),
        },
        searchHelp: text(d.searchHelp),
        searchHelpParameter: text(d.searchHelpParameter),
        parameterId: text(d.setGetParameter),
        defaultComponentName: text(d.defaultComponentName),
        changeDocument: flag(d.changeDocument),
      },
    };
  }
  const c = root.content || {};
  return {
    ...head,
    kind: "DOMA" as const,
    domain: {
      dataType: text(c.typeInformation?.datatype),
      length: number(c.typeInformation?.length),
      decimals: number(c.typeInformation?.decimals),
      outputLength: number(c.outputInformation?.length),
      conversionExit: text(c.outputInformation?.conversionExit),
      signed: flag(c.outputInformation?.signExists),
      lowercase: flag(c.outputInformation?.lowercase),
      valueTable: text(c.valueInformation?.valueTableRef?.["@_name"]),
      fixedValues: asList(c.valueInformation?.fixValues?.fixValue).map((v: any) => ({
        low: text(v.low),
        high: text(v.high),
        text: text(v.text),
      })),
    },
  };
}
/**
 * SE80 repository browser categories. Arrays are ADT quickSearch object types;
 * the others are read from their own SAP sources.
 */
const SEARCH_TYPES: Record<string, string[] | "local" | "inactive" | "appl"> = {
  "": [""],
  APPL: "appl",
  DEVC: ["DEVC"],
  "PROG/P": ["PROG/P"],
  "PROG/I": ["PROG/I"],
  FUGR: ["FUGR"],
  "FUGR/FF": ["FUGR/FF"],
  "CLAS|INTF": ["CLAS/OC", "INTF/OI"],
  "CLAS/OC": ["CLAS/OC"],
  "INTF/OI": ["INTF/OI"],
  IASP: ["IASP"],
  WDYN: ["WDYN"],
  WAPA: ["WAPA"],
  WTAG: ["WTAG"],
  // ABAP Dictionary and other repository objects (SE11, SE91, SE93, …)
  "TABL/DT": ["TABL/DT"],
  "TABL/DS": ["TABL/DS"],
  "DTEL/DE": ["DTEL/DE"],
  "DOMA/DD": ["DOMA/DD"],
  "TTYP/DA": ["TTYP/DA"],
  "TYPE/DG": ["TYPE/DG"],
  "VIEW/DV": ["VIEW/DV"],
  "DDLS/DF": ["DDLS/DF"],
  "SHLP/DH": ["SHLP/DH"],
  "ENQU/DL": ["ENQU/DL"],
  "MSAG/N": ["MSAG/N"],
  "XSLT/VT": ["XSLT/VT"],
  "TRAN/T": ["TRAN/T"],
  "ENHO/XHH": ["ENHO/XHH"],
  SXCI: ["SXCI"],
  INACTIVE: "inactive",
  LOCAL: "local",
};
const LIMIT = 40;
function nameMatcher(query: string) {
  const text = query.trim().toUpperCase();
  const body = text.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(text.includes("*") ? `^${body}$` : `^${body}`);
}
/** Objects in the user's inactive worklist; transport requests are not objects. */
export function parseInactiveObjects(xml: string): SapObject[] {
  const seen = new Set<string>();
  return [...xml.matchAll(/<[^>]*\badtcore:uri="([^"]+)"[^>]*>/g)]
    .map((match) => {
      const tag = match[0];
      const attr = (name: string) =>
        tag.match(new RegExp(`\\badtcore:${name}="([^"]*)"`))?.[1] || "";
      const uri = attr("uri");
      return {
        name: attr("name"),
        type: attr("type"),
        uri,
        description: attr("description"),
        packageName: attr("packageName"),
        sourceAvailable: openable(uri, attr("type")),
      };
    })
    .filter((item) => {
      if (!item.name || !item.type || item.type.startsWith("/") || seen.has(item.uri))
        return false;
      seen.add(item.uri);
      return true;
    });
}
export function parseSapObjects(xml: string): SapObject[] {
  const parsed = parser.parse(xml);
  // No hits come back as an empty <objectReferences/>, which is a valid answer.
  if (!parsed || !("objectReferences" in parsed))
    throw new Error("SAP geçerli nesne arama sonucu döndürmedi.");
  const root = parsed.objectReferences || {};
  return asList(root.objectReference)
    .map((item) => {
      const name = String(item["@_name"] || ""),
        type = String(item["@_type"] || ""),
        packageName = String(item["@_packageName"] || "");
      // Hook enhancements are read and written through the OData handler.
      const enhancement = type === "ENHO/XHH" && !!name;
      return {
        name,
        type,
        uri: enhancement
          ? `enho:${name}?${new URLSearchParams({ package: packageName })}`
          : String(item["@_uri"] || ""),
        description: String(item["@_description"] || ""),
        packageName,
        sourceAvailable:
          enhancement || openable(String(item["@_uri"] || ""), type),
      };
    })
    .filter((item) => item.name && item.uri);
}
export function sourceLink(xml: string): string {
  const root = Object.entries(parser.parse(xml)).find(
    ([key, value]) =>
      !key.startsWith("?") && value && typeof value === "object",
  )?.[1] as any;
  const sourceRoot =
    root?.["@_sourceUri"] ||
    asList(root?.link).some(
      (item) => item["@_rel"] === "http://www.sap.com/adt/relations/source",
    )
      ? root
      : asList(root?.include).find(
          (item) => item["@_includeType"] === "main",
        ) || root;
  const link = asList(sourceRoot?.link).find(
    (item) =>
      item["@_rel"] === "http://www.sap.com/adt/relations/source" &&
      item["@_type"] === "text/plain",
  );
  const href = link?.["@_href"] || sourceRoot?.["@_sourceUri"];
  if (typeof href !== "string" || !href)
    throw new Error("Bu nesnenin okunabilir ana kaynak bağlantısı bulunamadı.");
  return href;
}
export function sameSapTarget(
  reference: string,
  base: URL,
  prefix = "/sap/bc/adt/",
) {
  const target = new URL(reference, base);
  if (
    target.origin !== base.origin ||
    target.username ||
    target.password ||
    target.hash ||
    !target.pathname.startsWith(prefix)
  )
    throw new Error(
      "SAP dışına veya izin verilmeyen kaynağa bağlantı reddedildi.",
    );
  return target;
}
export function createSapRepository(env: Record<string, string | undefined>) {
  // Objects a user found in a search (or SAP pointed him to), per user: opening is allowed only for those.
  // One table for the process: the HTTP API and Theia's SAP service each build a repository, and each
  // esbuild bundle has its own copy of this module; a definition found through one opens through the other.
  const issued: Map<string, SapObject> = ((globalThis as any)[Symbol.for("monx.sap-issued")] ??= new Map());
  const issuedKey = (uri: string) => `${currentSession()?.user ?? ""} ${uri}`;
  const odata = createODataClient(env);
  let searchPath: string | undefined;
  async function read(
    target: URL,
    signal: AbortSignal,
    accept = "application/*",
  ) {
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const checked = sameSapTarget(target.href, configured);
    checked.searchParams.set(
      "sap-client",
      configured.searchParams.get("sap-client") || "100",
    );
    const headers: Record<string, string> = { Accept: accept };
    if (env.SAP_USER && env.SAP_PASSWORD)
      headers.Authorization = `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}`;
    const response = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: checked.href },
      headers,
      signal,
    );
    if (response.status < 200 || response.status >= 300)
      throw new Error(`SAP ADT isteği başarısız (HTTP ${response.status}).`);
    return response.text;
  }
  async function quickSearchPath(signal: AbortSignal) {
    if (searchPath) return searchPath;
    const xml = await read(
      new URL("/sap/bc/adt/discovery", new URL(env.SAP_ODATA_METADATA_URL!)),
      signal,
    );
    const discovery = parser.parse(xml);
    const collections = asList(discovery.service?.workspace).flatMap(
      (workspace) => asList(workspace.collection),
    );
    searchPath = collections.find(
      (item) =>
        item["@_href"] === "/sap/bc/adt/repository/informationsystem/search",
    )?.["@_href"];
    if (!searchPath)
      throw new Error("SAP ADT nesne arama servisi keşifte bulunamadı.");
    return searchPath;
  }
  /** SE80 application hierarchy: SAP application components (DF14L/DF14T). */
  async function applicationComponents(query: string, signal: AbortSignal) {
    const text = query.trim().toUpperCase();
    if (!/^[A-Z0-9_*-]{1,30}$/.test(text))
      throw new Error("Uygulama bileşeni için harf, rakam, - ve * kullanın (ör. FI-GL*).");
    const pattern = text.includes("*") ? text.replace(/\*/g, "%") : `${text}%`;
    const { result } = await odata(
      "select",
      {
        name: "DF14L",
        fields: [{ name: "FCTR_ID" }, { name: "PS_POSID" }],
        where_clause: `PS_POSID LIKE '${pattern}' AND AS4LOCAL = 'A'`,
        maxrows: LIMIT,
      },
      signal,
    );
    const rows = (Array.isArray(result) ? result : []).filter(
      (row: any) => /^[A-Z0-9]{1,20}$/.test(String(row?.fctr_id || "")),
    );
    const names = new Map<string, string>();
    if (rows.length) {
      const ids = rows.map((row: any) => `'${row.fctr_id}'`).join(",");
      const texts = await odata(
        "select",
        {
          name: "DF14T",
          fields: [{ name: "FCTR_ID" }, { name: "NAME" }],
          where_clause: `FCTR_ID IN (${ids}) AND LANGU = 'T' AND AS4LOCAL = 'A'`,
          maxrows: LIMIT,
        },
        signal,
      ).catch(() => ({ result: [] }));
      for (const row of Array.isArray(texts.result) ? texts.result : [])
        names.set(String(row.fctr_id), String(row.name || ""));
    }
    return rows.map((row: any) => ({
      name: String(row.ps_posid),
      type: "Uygulama bileşeni",
      uri: `appl:${row.fctr_id}`,
      description: names.get(String(row.fctr_id)) || "",
      packageName: "",
      sourceAvailable: false,
    }));
  }
  /** Objects that use a data element or domain (SE11 where-used), from ADT's usage references. */
  async function whereUsed(kind: string, name: string, signal: AbortSignal) {
    const object = name.trim().toUpperCase();
    if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/.test(object)) throw new Error("Geçersiz nesne adı.");
    const collection = kind === "DTEL" ? "dataelements" : kind === "DOMA" ? "domains" : "";
    if (!collection) throw new Error("Where-used yalnız data element ve domain için.");
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const client = configured.searchParams.get("sap-client") || "100";
    const auth: Record<string, string> =
      env.SAP_USER && env.SAP_PASSWORD
        ? { Authorization: `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}` }
        : {};
    const discovery = sameSapTarget("/sap/bc/adt/discovery", configured);
    discovery.searchParams.set("sap-client", client);
    const head = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: discovery.href },
      { Accept: "application/atomsvc+xml", "X-CSRF-Token": "Fetch", ...auth },
      signal,
    );
    const token = head.headers["x-csrf-token"];
    if (head.status !== 200 || !token) throw new Error("SAP ADT oturumu açılamadı.");
    const target = sameSapTarget("/sap/bc/adt/repository/informationsystem/usageReferences", configured);
    target.searchParams.set("sap-client", client);
    target.searchParams.set("uri", `/sap/bc/adt/ddic/${collection}/${object.toLowerCase()}`);
    const response = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: target.href },
      {
        Accept: "application/vnd.sap.adt.repository.usagereferences.result.v1+xml",
        "Content-Type": "application/vnd.sap.adt.repository.usagereferences.request.v1+xml",
        "X-CSRF-Token": token,
        Cookie: head.cookies.map((c: string) => c.split(";")[0]).join("; "),
        ...auth,
      },
      signal,
      {
        method: "POST",
        body: '<?xml version="1.0" encoding="UTF-8"?><usagereferences:usageReferenceRequest xmlns:usagereferences="http://www.sap.com/adt/ris/usageReferences"><usagereferences:affectedObjects/></usagereferences:usageReferenceRequest>',
      },
    );
    if (response.status !== 200) throw new Error(`SAP kullanım listesi okunamadı (HTTP ${response.status}).`);
    return parseUsageReferences(response.text);
  }
  /**
   * ADT data preview (Eclipse's Data Preview): a read-only SELECT. Only statements built here from a
   * validated object name are sent; nothing from the user is passed through as SQL.
   */
  async function preview(sql: string, signal: AbortSignal, rows = 200) {
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const client = configured.searchParams.get("sap-client") || "100";
    const auth: Record<string, string> =
      env.SAP_USER && env.SAP_PASSWORD
        ? { Authorization: `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}` }
        : {};
    const discovery = sameSapTarget("/sap/bc/adt/discovery", configured);
    discovery.searchParams.set("sap-client", client);
    const head = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: discovery.href },
      { Accept: "application/atomsvc+xml", "X-CSRF-Token": "Fetch", ...auth },
      signal,
    );
    const token = head.headers["x-csrf-token"];
    if (head.status !== 200 || !token) throw new Error("SAP ADT oturumu açılamadı.");
    const target = sameSapTarget("/sap/bc/adt/datapreview/freestyle", configured);
    target.searchParams.set("sap-client", client);
    target.searchParams.set("rowNumber", String(rows));
    const response = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: target.href },
      {
        Accept: "application/xml, application/vnd.sap.adt.datapreview.table.v1+xml",
        "Content-Type": "text/plain",
        "X-CSRF-Token": token,
        Cookie: head.cookies.map((c: string) => c.split(";")[0]).join("; "),
        ...auth,
      },
      signal,
      { method: "POST", body: sql },
    );
    if (response.status !== 200) throw new Error(`SAP tanımı okunamadı (HTTP ${response.status}).`);
    return parsePreviewRows(response.text);
  }
  /** SE11's display of a search help: header, texts, parameters, included search helps. */
  async function readSearchHelp(name: string, signal: AbortSignal) {
    const object = name.trim().toUpperCase();
    if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/.test(object)) throw new Error("Geçersiz arama yardımı adı.");
    const where = `shlpname = '${object}' AND as4local = 'A'`;
    const [header, texts, fields, included, tadir] = await Promise.all([
      preview(`SELECT shlpname, issimple, selmethod, texttab, dialogtype, hotkey FROM dd30l WHERE ${where}`, signal),
      preview(`SELECT ddlanguage, ddtext FROM dd30t WHERE ${where}`, signal),
      preview(
        `SELECT fieldname, flposition, shlpinput, shlpoutput, shlplispos, shlpselpos, rollname, defaultval FROM dd32s WHERE ${where}`,
        signal,
      ),
      preview(`SELECT subshlp, shposition FROM dd31s WHERE ${where}`, signal),
      preview(`SELECT devclass FROM tadir WHERE pgmid = 'R3TR' AND object = 'SHLP' AND obj_name = '${object}'`, signal),
    ]);
    if (!header.length) throw new Error(`${object} arama yardımı SAP'de bulunamadı.`);
    return searchHelpDefinition(object, header[0], texts, fields, included, tadir[0]?.DEVCLASS || "");
  }
  /**
   * Display of a view, table type, message class, transaction, lock object, function group or package,
   * read from the tables SE11/SE91/SE93/SE80 show. Only statements built here from a validated name.
   */
  async function readInfo(object: { name: string; type: string }, signal: AbortSignal): Promise<InfoDefinition> {
    const name = object.name.trim().toUpperCase();
    if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/.test(name)) throw new Error("Geçersiz nesne adı.");
    const q = (sql: string, rows?: number) => preview(sql, signal, rows);
    const tadir = async (kind: string) =>
      (await q(`SELECT devclass FROM tadir WHERE pgmid = 'R3TR' AND object = '${kind}' AND obj_name = '${name}'`))[0]?.DEVCLASS || "";
    const base = { kind: "INFO" as const, type: object.type, name };
    switch (object.type) {
      case "VIEW/DV":
      case "ENQU/DL": {
        const lock = object.type === "ENQU/DL";
        const where = `viewname = '${name}' AND as4local = 'A'`;
        const [header, texts, tables, fields, conditions, pkg] = await Promise.all([
          q(`SELECT viewclass, roottab FROM dd25l WHERE ${where}`),
          q(`SELECT ddlanguage, ddtext FROM dd25t WHERE ${where}`),
          q(`SELECT tabname, tabpos FROM dd26s WHERE ${where}`),
          q(`SELECT viewfield, tabname, fieldname, keyflag, rollname, objpos FROM dd27s WHERE ${where}`, 500),
          lock ? Promise.resolve([]) : q(`SELECT tabname, fieldname, operator, constants, and_or, position FROM dd28s WHERE condname = '${name}' AND as4local = 'A'`),
          tadir(lock ? "ENQU" : "VIEW"),
        ]);
        if (!header.length) throw new Error(`${name} SAP'de bulunamadı.`);
        return {
          ...base,
          title: lock ? "Dictionary: Display Lock Object" : `Dictionary: Display View`,
          description: pick(texts, "DDLANGUAGE", "DDTEXT"),
          package: pkg,
          rows: [
            { label: lock ? "Lock object" : "View type", value: lock ? name : VIEW_CLASS[header[0].VIEWCLASS] || header[0].VIEWCLASS },
            { label: lock ? "Primary table" : "Root table", value: header[0].ROOTTAB, link: { name: header[0].ROOTTAB, type: "" } },
          ],
          tables: [
            {
              title: "Tables",
              columns: ["Table"],
              rows: sortBy(tables, (t) => t.TABPOS).map((t) => ({ cells: [t.TABNAME], links: [{ name: t.TABNAME, type: "" }] })),
            },
            {
              title: lock ? "Lock Parameter" : "View Fields",
              columns: lock ? ["Parameter", "Table", "Field"] : ["View field", "Table", "Field", "Key", "Data element"],
              rows: sortBy(fields, (f) => f.OBJPOS).map((f) =>
                lock
                  ? { cells: [f.VIEWFIELD, f.TABNAME, f.FIELDNAME] }
                  : {
                      cells: [f.VIEWFIELD, f.TABNAME, f.FIELDNAME, f.KEYFLAG === "X" ? "✓" : "", f.ROLLNAME],
                      links: [null, { name: f.TABNAME, type: "" }, null, null, f.ROLLNAME ? { name: f.ROLLNAME, type: "DTEL/DE" } : null],
                    },
              ),
            },
            ...(conditions.length
              ? [
                  {
                    title: "Join / Selection Conditions",
                    columns: ["Table", "Field", "Operator", "Comparison value", "AND/OR"],
                    rows: sortBy(conditions, (c) => c.POSITION).map((c) => ({
                      cells: [c.TABNAME, c.FIELDNAME, c.OPERATOR, c.CONSTANTS, c.AND_OR],
                    })),
                  },
                ]
              : []),
          ],
        };
      }
      case "TTYP/DA": {
        const where = `typename = '${name}' AND as4local = 'A'`;
        const [header, texts, keys, pkg] = await Promise.all([
          q(`SELECT rowtype, rowkind, datatype, leng, decimals, accessmode, keydef, keykind FROM dd40l WHERE ${where}`),
          q(`SELECT ddlanguage, ddtext FROM dd40t WHERE ${where}`),
          q(`SELECT keyfield, keyfdpos FROM dd42s WHERE ${where}`),
          tadir("TTYP"),
        ]);
        if (!header.length) throw new Error(`${name} SAP'de bulunamadı.`);
        const h = header[0];
        const builtIn = !h.ROWKIND;
        return {
          ...base,
          title: "Dictionary: Display Table Type",
          description: pick(texts, "DDLANGUAGE", "DDTEXT"),
          package: pkg,
          rows: [
            { label: "Row type", value: builtIn ? "" : h.ROWTYPE, link: builtIn ? undefined : { name: h.ROWTYPE, type: h.ROWKIND === "E" ? "DTEL/DE" : "" } },
            { label: "Row type category", value: ROW_KIND[h.ROWKIND] || h.ROWKIND },
            { label: "Data type", value: `${h.DATATYPE} ${Number(h.LENG) || ""}${Number(h.DECIMALS) ? `,${Number(h.DECIMALS)}` : ""}`.trim() },
            { label: "Access", value: ACCESS[h.ACCESSMODE] || h.ACCESSMODE },
            { label: "Key definition", value: KEY_DEF[h.KEYDEF] || h.KEYDEF },
            { label: "Key category", value: KEY_KIND[h.KEYKIND] || h.KEYKIND },
          ],
          tables: keys.length
            ? [{ title: "Key Components", columns: ["Component"], rows: sortBy(keys, (k) => k.KEYFDPOS).map((k) => ({ cells: [k.KEYFIELD] })) }]
            : [],
        };
      }
      case "MSAG/N": {
        const [messages, texts, pkg] = await Promise.all([
          q(`SELECT sprsl, msgnr, text FROM t100 WHERE arbgb = '${name}'`, 3000),
          q(`SELECT sprsl, stext FROM t100t WHERE arbgb = '${name}'`),
          tadir("MSAG"),
        ]);
        // One language: Turkish, else English, else whatever the class has.
        const language = ["T", "E"].find((l) => messages.some((m) => m.SPRSL === l)) || messages[0]?.SPRSL;
        return {
          ...base,
          title: "Message Maintenance: Display",
          description: pick(texts, "SPRSL", "STEXT"),
          package: pkg,
          rows: [{ label: "Message class", value: name }, { label: "Language", value: language || "" }],
          tables: [
            {
              title: "Messages",
              columns: ["Message", "Message short text"],
              rows: sortBy(messages.filter((m) => m.SPRSL === language), (m) => m.MSGNR).map((m) => ({ cells: [m.MSGNR, m.TEXT] })),
            },
          ],
        };
      }
      case "TRAN/T": {
        const [header, texts, params, pkg] = await Promise.all([
          q(`SELECT pgmna, dypno FROM tstc WHERE tcode = '${name}'`),
          q(`SELECT sprsl, ttext FROM tstct WHERE tcode = '${name}'`),
          q(`SELECT param FROM tstcp WHERE tcode = '${name}'`),
          tadir("TRAN"),
        ]);
        if (!header.length) throw new Error(`${name} SAP'de bulunamadı.`);
        const program = header[0].PGMNA;
        return {
          ...base,
          title: "Display Transaction",
          description: pick(texts, "SPRSL", "TTEXT"),
          package: pkg,
          rows: [
            { label: "Transaction code", value: name },
            { label: "Program", value: program, link: program ? { name: program, type: "" } : undefined },
            { label: "Screen number", value: header[0].DYPNO === "0000" ? "" : header[0].DYPNO },
            ...(params[0]?.PARAM ? [{ label: "Parameters", value: params[0].PARAM }] : []),
          ],
          tables: [],
        };
      }
      case "FUGR/F": {
        // The function group's main program: SAPL<group>, or /NS/SAPL<group> in a namespace.
        const main = name.replace(/^(\/[A-Z0-9_]+\/)?/, (ns) => `${ns}SAPL`);
        const [modules, includes, texts, pkg] = await Promise.all([
          q(`SELECT funcname FROM tfdir WHERE pname = '${main}'`, 1000),
          q(`SELECT include FROM d010inc WHERE master = '${main}'`, 1000),
          q(`SELECT spras, areat FROM tlibt WHERE area = '${name}'`),
          tadir("FUGR"),
        ]);
        const names = modules.map((m) => m.FUNCNAME).filter((n) => /^[A-Z0-9_/]+$/.test(n));
        const moduleTexts = names.length
          ? await q(`SELECT spras, funcname, stext FROM tftit WHERE funcname IN (${names.map((n) => `'${n}'`).join(",\n")})`, 3000)
          : [];
        const textOf = (fm: string) => pick(moduleTexts.filter((t) => t.FUNCNAME === fm), "SPRAS", "STEXT");
        return {
          ...base,
          title: "Function Group: Display",
          description: pick(texts, "SPRAS", "AREAT"),
          package: pkg,
          rows: [
            { label: "Function group", value: name },
            { label: "Main program", value: main },
          ],
          tables: [
            {
              title: "Function Modules",
              columns: ["Function module", "Short text"],
              rows: sortBy(names, (n) => n).map((n) => ({ cells: [n, textOf(n)], links: [{ name: n, type: "FUGR/FF" }, null] })),
            },
            {
              title: "Includes",
              columns: ["Include"],
              rows: sortBy(includes.filter((i) => i.INCLUDE && !i.INCLUDE.startsWith("<")), (i) => i.INCLUDE).map((i) => ({
                cells: [i.INCLUDE],
                links: [{ name: i.INCLUDE, type: "PROG/I" }],
              })),
            },
          ],
        };
      }
      case "DEVC/K": {
        const [objects, texts, header] = await Promise.all([
          q(`SELECT object, obj_name FROM tadir WHERE devclass = '${name}' AND pgmid = 'R3TR'`, 2000),
          q(`SELECT spras, ctext FROM tdevct WHERE devclass = '${name}'`),
          q(`SELECT parentcl FROM tdevc WHERE devclass = '${name}'`),
        ]);
        const parent = header[0]?.PARENTCL || "";
        return {
          ...base,
          title: "Package: Display",
          description: pick(texts, "SPRAS", "CTEXT"),
          package: parent,
          rows: [
            { label: "Package", value: name },
            { label: "Super package", value: parent, link: parent ? { name: parent, type: "DEVC" } : undefined },
            { label: "Objects", value: String(objects.length) },
          ],
          tables: [
            {
              title: "Objects",
              columns: ["Type", "Object name"],
              rows: sortBy(objects.filter((o) => !(o.OBJECT === "DEVC" && o.OBJ_NAME === name)), (o) => `${o.OBJECT} ${o.OBJ_NAME}`).map((o) => ({
                cells: [o.OBJECT, o.OBJ_NAME],
                links: [null, o.OBJECT in TADIR_TYPE ? { name: o.OBJ_NAME, type: TADIR_TYPE[o.OBJECT] } : null],
              })),
            },
          ],
        };
      }
    }
    throw new Error("Bu nesne türü görüntülenemiyor.");
  }
  /** SE11's field list of a table or structure (DD03L), with the data elements' short texts. */
  async function readTableInfo(name: string, type: string, signal: AbortSignal): Promise<InfoDefinition> {
    const table = name.trim().toUpperCase();
    if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/.test(table)) throw new Error("Geçersiz tablo adı.");
    const where = `tabname = '${table}' AND as4local = 'A'`;
    const [header, texts, fields, technical] = await Promise.all([
      preview(`SELECT tabclass, contflag, mainflag FROM dd02l WHERE ${where}`, signal),
      preview(`SELECT ddlanguage, ddtext FROM dd02t WHERE ${where}`, signal),
      preview(`SELECT fieldname, position, keyflag, rollname, datatype, leng, decimals, checktable, precfield FROM dd03l WHERE ${where}`, signal, 2000),
      preview(`SELECT tabart, tabkat, bufallow FROM dd09l WHERE ${where}`, signal),
    ]);
    if (!header.length) throw new Error(`${table} SAP'de bulunamadı.`);
    const roles = [...new Set(fields.map((f) => f.ROLLNAME).filter((r) => /^[A-Z0-9_/]+$/.test(r)))];
    const roleTexts: Record<string, string>[] = [];
    for (let i = 0; i < roles.length; i += 100) {
      // SAP turns the statement into ABAP source, whose lines may not exceed 255 characters.
      const list = roles.slice(i, i + 100).map((r) => `'${r}'`).join(",\n");
      roleTexts.push(...(await preview(`SELECT rollname, ddlanguage, ddtext FROM dd04t WHERE rollname IN (${list}) AND as4local = 'A'`, signal, 1000)));
    }
    const textOf = (role: string) => pick(roleTexts.filter((t) => t.ROLLNAME === role), "DDLANGUAGE", "DDTEXT");
    const h = header[0];
    const structure = h.TABCLASS === "INTTAB" || h.TABCLASS === "APPEND";
    const t = technical[0];
    return {
      kind: "INFO",
      type,
      name: table,
      title: structure ? "Dictionary: Display Structure" : "Dictionary: Display Table",
      description: pick(texts, "DDLANGUAGE", "DDTEXT"),
      package: "",
      rows: [
        { label: "Table category", value: TABLE_CLASS[h.TABCLASS] || h.TABCLASS },
        ...(structure
          ? []
          : [
              { label: "Delivery Class", value: h.CONTFLAG ? `${h.CONTFLAG} · ${DELIVERY[h.CONTFLAG] || ""}` : "" },
              { label: "Data Browser/Table View Editing", value: MAINTENANCE[h.MAINFLAG] ?? h.MAINFLAG },
              ...(t
                ? [
                    { label: "Data class", value: t.TABART },
                    { label: "Size category", value: t.TABKAT },
                    { label: "Buffering", value: BUFFERING[t.BUFALLOW] || t.BUFALLOW },
                  ]
                : []),
            ]),
      ],
      tables: [
        {
          title: "Fields",
          columns: ["Field", "Key", "Data element", "Data type", "Length", "Decimals", "Short description", "Check table"],
          rows: sortBy(fields, (f) => f.POSITION).map((f) => {
            const include = f.FIELDNAME.startsWith(".");
            const element = include ? f.PRECFIELD : f.ROLLNAME;
            return {
              cells: [
                f.FIELDNAME,
                f.KEYFLAG === "X" ? "✓" : "",
                element,
                include ? "" : f.DATATYPE,
                include ? "" : String(Number(f.LENG) || ""),
                include ? "" : String(Number(f.DECIMALS) || ""),
                include ? "" : textOf(f.ROLLNAME),
                f.CHECKTABLE,
              ],
              links: [
                null,
                null,
                element ? { name: element, type: include ? "" : "DTEL/DE" } : null,
                null,
                null,
                null,
                null,
                f.CHECKTABLE && f.CHECKTABLE !== "*" ? { name: f.CHECKTABLE, type: "" } : null,
              ],
            };
          }),
        },
      ],
    };
  }
  /** Main program of an include (ADT contextRef); SAP checks an include only within it. */
  const mainPrograms = new Map<string, string>();
  async function mainProgramOf(includeUri: string, signal: AbortSignal) {
    if (mainPrograms.has(includeUri)) return mainPrograms.get(includeUri)!;
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const xml = await read(
      sameSapTarget(includeUri, configured),
      signal,
      "application/vnd.sap.adt.programs.includes.v2+xml, application/xml",
    ).catch(() => "");
    const main = xml.match(/<include:contextRef\b[^>]*adtcore:uri="([^"]+)"/)?.[1] || "";
    if (main) {
      sameSapTarget(main, configured);
      mainPrograms.set(includeUri, main);
    }
    return main;
  }
  /**
   * SE38's syntax check (Ctrl+F2) on the sources as they are in the editor: ADT checks the content sent
   * with the request, so nothing is saved or written in SAP. Several changed programs and includes go
   * in one run, each with its own unsaved content; an include is checked within its main program.
   */
  async function syntaxCheck(
    input: { uri?: unknown; sourceUri?: unknown; source?: unknown; objects?: unknown },
    signal: AbortSignal,
  ) {
    const list = (Array.isArray(input.objects) ? input.objects : [input]) as {
      uri?: unknown;
      sourceUri?: unknown;
      source?: unknown;
    }[];
    if (!list.length || list.length > 20) throw new Error("Bir kontrolde 1-20 kaynak gönderilebilir.");
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const xmlAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    const objects: string[] = [];
    for (const item of list) {
      if (typeof item.source !== "string" || item.source.length > 5_000_000)
        throw new Error("Kontrol edilecek kaynak 5 MB sınırını aşamaz.");
      const objectUri = sameSapTarget(String(item.uri || ""), configured).pathname;
      const sourceUri = sameSapTarget(String(item.sourceUri || ""), configured).pathname;
      if (!sourceUri.startsWith(objectUri)) throw new Error("Kaynak, kontrol edilen nesneye ait değil.");
      // SE38 checks an include as part of its main program (the TOP include's definitions, etc.).
      const main = /^\/sap\/bc\/adt\/programs\/includes\//.test(objectUri) ? await mainProgramOf(objectUri, signal) : "";
      const checked = main ? `${objectUri}?context=${encodeURIComponent(main)}` : objectUri;
      const content = Buffer.from(item.source.replace(/\r\n/g, "\n"), "utf8").toString("base64");
      objects.push(
        `<chkrun:checkObject adtcore:uri="${xmlAttr(checked)}" chkrun:version="active"><chkrun:artifacts>` +
          `<chkrun:artifact chkrun:contentType="text/plain; charset=utf-8" chkrun:uri="${xmlAttr(sourceUri)}"><chkrun:content>${content}</chkrun:content></chkrun:artifact>` +
          "</chkrun:artifacts></chkrun:checkObject>",
      );
    }
    const client = configured.searchParams.get("sap-client") || "100";
    const auth: Record<string, string> =
      env.SAP_USER && env.SAP_PASSWORD
        ? { Authorization: `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}` }
        : {};
    const discovery = sameSapTarget("/sap/bc/adt/discovery", configured);
    discovery.searchParams.set("sap-client", client);
    const head = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: discovery.href },
      { Accept: "application/atomsvc+xml", "X-CSRF-Token": "Fetch", ...auth },
      signal,
    );
    const token = head.headers["x-csrf-token"];
    if (head.status !== 200 || !token) throw new Error("SAP ADT oturumu açılamadı.");
    const target = sameSapTarget("/sap/bc/adt/checkruns", configured);
    target.searchParams.set("sap-client", client);
    target.searchParams.set("reporters", "abapCheckRun");
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><chkrun:checkObjectList xmlns:chkrun="http://www.sap.com/adt/checkrun" xmlns:adtcore="http://www.sap.com/adt/core">' +
      objects.join("") +
      "</chkrun:checkObjectList>";
    const response = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: target.href },
      {
        Accept: "application/vnd.sap.adt.checkmessages+xml",
        "Content-Type": "application/vnd.sap.adt.checkobjects+xml",
        "X-CSRF-Token": token,
        Cookie: head.cookies.map((c: string) => c.split(";")[0]).join("; "),
        ...auth,
      },
      signal,
      { method: "POST", body },
    );
    if (response.status !== 200) throw new Error(`SAP sözdizimi kontrolü çalışmadı (HTTP ${response.status}).`);
    // The same message can come from two checked objects of one program; list it once.
    const seen = new Set<string>();
    return parseCheckMessages(response.text).filter((m) => {
      const key = `${m.uri}:${m.line}:${m.column}:${m.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      // an include SAP reports an error in may be opened from the Problems panel
      if (m.uri) issueFound(m.uri.replace(/\/source\/main$/, ""));
      return true;
    });
  }
  /**
   * An object SAP itself pointed this user to (a definition, an include with an error) may be opened
   * like one found in the search. Only source objects of the configured system; the type comes from the
   * ADT address.
   */
  function issueFound(uri: string, name?: string) {
    const path = sameSapTarget(uri, new URL(env.SAP_ODATA_METADATA_URL!)).pathname;
    if (!supportsSource(path) || TYPE_GROUP.test(path) || !/^\/sap\/bc\/adt\/(?:programs|oo|functions)\//.test(path)) return;
    const type = /\/programs\/programs\//.test(path)
      ? "PROG/P"
      : /\/programs\/includes\//.test(path)
        ? "PROG/I"
        : /\/oo\/classes\//.test(path)
          ? "CLAS/OC"
          : /\/oo\/interfaces\//.test(path)
            ? "INTF/OI"
            : "FUGR/FF";
    const key = issuedKey(path);
    if (issued.has(key)) return;
    if (issued.size >= 500) issued.delete(issued.keys().next().value!);
    issued.set(key, {
      name: (name || path.split("/").pop() || "").toUpperCase(),
      type,
      uri: path,
      description: "",
      packageName: "",
      sourceAvailable: true,
    });
  }
  /** POST to an ADT service in the request's SAP session (CSRF token first). */
  /**
   * Eclipse's code completion (Ctrl+Space) and element info (F2) on the editor's unsaved source, asked of SAP at a
   * position (1-based line and column); an include is resolved within its main program, as on F3.
   */
  async function sourceAt(input: { sourceUri?: unknown; source?: unknown; line?: unknown; column?: unknown }, signal: AbortSignal) {
    const source = programSource(input.sourceUri);
    if (typeof input.source !== "string" || input.source.length > 5_000_000) throw new Error("Kaynak 5 MB sınırını aşamaz.");
    const line = Number(input.line), column = Number(input.column);
    if (![line, column].every((n) => Number.isInteger(n) && n > 0 && n < 1_000_000)) throw new Error("Geçersiz konum.");
    const object = source.slice(0, -"/source/main".length);
    const main = /^\/sap\/bc\/adt\/programs\/includes\//.test(object) ? await mainProgramOf(object, signal) : "";
    return { uri: `${source}${main ? `?context=${encodeURIComponent(main)}` : ""}#start=${line},${column - 1}`,
      body: input.source.replace(/\r\n/g, "\n") };
  }
  async function codeCompletion(input: { sourceUri?: unknown; source?: unknown; line?: unknown; column?: unknown },
    signal: AbortSignal): Promise<{ text: string; kind: number; prefixLength: number }[]> {
    const at = await sourceAt(input, signal);
    const response = await adtPost("/sap/bc/adt/abapsource/codecompletion/proposal", { uri: at.uri, signalCompleteness: "true" },
      { "Content-Type": "text/plain; charset=utf-8", Accept: "application/*" }, at.body, signal);
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `SAP kod tamamlama çalışmadı (HTTP ${response.status}).`);
    return [...response.text.matchAll(/<SCC_COMPLETION>([\s\S]*?)<\/SCC_COMPLETION>/g)].map((m) => {
      const field = (name: string) => m[1].match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] || "";
      return { text: field("IDENTIFIER").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"),
        kind: Number(field("KIND")) || 0, prefixLength: Number(field("PREFIXLENGTH")) || 0 };
    }).filter((p) => p.text && !p.text.startsWith("@")).slice(0, 300);
  }
  async function elementInfo(input: { sourceUri?: unknown; source?: unknown; line?: unknown; column?: unknown },
    signal: AbortSignal): Promise<{ name: string; type: string; properties: { key: string; value: string }[] } | null> {
    const at = await sourceAt(input, signal);
    const response = await adtPost("/sap/bc/adt/abapsource/codecompletion/elementinfo", { uri: at.uri },
      { "Content-Type": "text/plain; charset=utf-8", Accept: "application/*" }, at.body, signal);
    if (response.status === 404 || !response.text.includes("elementInfo")) return null;
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `SAP öğe bilgisi okunamadı (HTTP ${response.status}).`);
    const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const head = response.text.match(/<abapsource:elementInfo\b[^>]*>/)?.[0] || "";
    return {
      name: unescape(head.match(/adtcore:name="([^"]*)"/)?.[1] || ""),
      type: unescape(head.match(/adtcore:type="([^"]*)"/)?.[1] || ""),
      properties: [...response.text.matchAll(/<abapsource:entry abapsource:key="([^"]*)">([^<]*)<\/abapsource:entry>/g)]
        .map((m) => ({ key: unescape(m[1]), value: unescape(m[2]) })),
    };
  }
  /**
   * Eclipse's ATC run (Ctrl+Shift+F2) on an object's saved (active) version with the system's check variant:
   * worklist -> run -> findings. Priority 1 is an error, 2 a warning, 3 a note.
   */
  async function atcCheck(input: { uri?: unknown }, signal: AbortSignal): Promise<AtcFinding[]> {
    const object = sameSapTarget(String(input.uri || ""), new URL(env.SAP_ODATA_METADATA_URL!)).pathname.replace(/\/source\/main$/, "");
    if (!/^\/sap\/bc\/adt\/(programs\/(programs|includes)|oo\/(classes|interfaces)|functions\/groups|ddic\/[a-z]+)\/[^/?#]+(\/fmodules\/[^/?#]+)?$/.test(object))
      throw new Error("ATC yalnız SAP'deki bir nesne için çalışır.");
    const { call, close } = adtSession(signal);
    try {
      await call("GET", "/sap/bc/adt/discovery", {}, { Accept: "application/atomsvc+xml" });
      const customizing = await call("GET", "/sap/bc/adt/atc/customizing", {}, { Accept: "application/xml" });
      const variant = customizing.text.match(/name="systemCheckVariant" value="([^"]*)"/)?.[1] || "DEFAULT";
      const worklist = await call("POST", "/sap/bc/adt/atc/worklists", { checkVariant: variant }, { Accept: "text/plain" });
      const id = worklist.text.trim();
      if (worklist.status >= 300 || !/^[0-9A-F]{32}$/i.test(id))
        throw new Error(adtMessage(worklist.text) || `ATC başlatılamadı (HTTP ${worklist.status}).`);
      const run = await call("POST", "/sap/bc/adt/atc/runs", { worklistId: id }, { Accept: "application/xml", "Content-Type": "application/xml" },
        `<?xml version="1.0" encoding="UTF-8"?><atc:run maximumVerdicts="500" xmlns:atc="http://www.sap.com/adt/atc"><objectSets xmlns:adtcore="http://www.sap.com/adt/core"><objectSet kind="inclusive"><adtcore:objectReferences><adtcore:objectReference adtcore:uri="${object}"/></adtcore:objectReferences></objectSet></objectSets></atc:run>`);
      if (run.status >= 300) throw new Error(adtMessage(run.text) || `ATC çalışmadı (HTTP ${run.status}).`);
      const result = await call("GET", `/sap/bc/adt/atc/worklists/${id}`, { includeExemptedFindings: "false" },
        { Accept: "application/atc.worklist.v1+xml" });
      if (result.status >= 300) throw new Error(adtMessage(result.text) || `ATC sonucu okunamadı (HTTP ${result.status}).`);
      return atcFindings(result.text);
    } finally {
      close();
    }
  }
  /** Where SAP keeps a source's version list (a class's is its main include's, as in Eclipse). */
  function versionsBase(sourceUri: unknown) {
    const source = programSource(sourceUri);
    const cls = source.match(/^(\/sap\/bc\/adt\/oo\/classes\/[^/]+)\/source\/main$/);
    return cls ? `${cls[1]}/includes/main/versions` : `${source}/versions`;
  }
  /** Eclipse's version history (Compare With > Revision History): who, when, with which request; newest first. */
  async function versions(input: { sourceUri?: unknown }, signal: AbortSignal): Promise<SourceVersion[]> {
    const base = versionsBase(input.sourceUri);
    const { call, close } = adtSession(signal);
    try {
      const response = await call("GET", base, {}, { Accept: "application/atom+xml;type=feed" });
      if (response.status === 404) return [];
      if (response.status !== 200) throw new Error(adtMessage(response.text) || `Version geçmişi okunamadı (HTTP ${response.status}).`);
      return versionList(response.text).filter((v) => v.contentUri.startsWith(`${base}/`));
    } finally {
      close();
    }
  }
  /** One version's source, by the content address the version list gave (nothing else is read). */
  async function versionSource(input: { sourceUri?: unknown; contentUri?: unknown }, signal: AbortSignal): Promise<string> {
    const base = versionsBase(input.sourceUri);
    const content = String(input.contentUri || "");
    if (!content.startsWith(`${base}/`) || !/^[\w/%.-]+\/content$/.test(content) || content.includes(".."))
      throw new Error("Geçersiz version adresi.");
    const { call, close } = adtSession(signal);
    try {
      const response = await call("GET", content, {}, { Accept: "text/plain" });
      if (response.status !== 200) throw new Error(adtMessage(response.text) || `Version okunamadı (HTTP ${response.status}).`);
      return response.text.replace(/\r\n/g, "\n");
    } finally {
      close();
    }
  }
  /**
   * Eclipse's rename (Alt+Shift+R), step "evaluate": SAP finds every place of the name at the position in the saved
   * source (and refuses what it cannot rename, a field used on a screen); nothing is written. The editor applies the
   * places of one object itself; a name used in other objects is only reported.
   */
  async function renameEvaluate(input: { sourceUri?: unknown; line?: unknown; column?: unknown; endColumn?: unknown },
    signal: AbortSignal): Promise<RenamePlaces> {
    const source = programSource(input.sourceUri);
    const line = Number(input.line), column = Number(input.column), end = Number(input.endColumn);
    if (![line, column, end].every((n) => Number.isInteger(n) && n > 0 && n < 1_000_000) || end <= column) throw new Error("Geçersiz konum.");
    const at = `${source}#start=${line},${column - 1};end=${line},${end - 1}`;
    const body = '<?xml version="1.0" encoding="ASCII"?><rename:renameRefactoring xmlns:adtcore="http://www.sap.com/adt/core" ' +
      'xmlns:generic="http://www.sap.com/adt/refactoring/genericrefactoring" xmlns:rename="http://www.sap.com/adt/refactoring/renamerefactoring">' +
      `<rename:oldName></rename:oldName><rename:newName></rename:newName><generic:genericRefactoring><generic:title>Rename</generic:title><generic:adtObjectUri>${xmlAttr(at)}</generic:adtObjectUri>` +
      "<generic:affectedObjects/><generic:userContent/></generic:genericRefactoring></rename:renameRefactoring>";
    const response = await adtPost("/sap/bc/adt/refactorings",
      { step: "evaluate", rel: "http://www.sap.com/adt/relations/refactoring/rename", uri: at },
      { "Content-Type": "application/*", Accept: "application/*" }, body, signal);
    if (response.status !== 200) {
      const why = adtMessage(response.text);
      throw new Error(/References in Screens found/i.test(why)
        ? "Bu ad bir ekranda (seçim ekranı ya da dynpro) kullanılıyor; SAP yeniden adlandırmaya izin vermiyor."
        : why || `SAP yeniden adlandırmayı değerlendiremedi (HTTP ${response.status}).`);
    }
    return renamePlaces(response.text);
  }
  /**
   * Eclipse's Data Preview (F8 on a table): the first rows of a table, view or CDS entity, read by SAP's ADT with the
   * user's own authorization (S_TABU_*); only the validated name and a row count go to SAP, no SQL from the user.
   */
  async function dataPreview(input: { name?: unknown; rows?: unknown }, signal: AbortSignal): Promise<DataPreview> {
    const name = String(input.name || "").trim().toUpperCase();
    if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/.test(name)) throw new Error("Geçersiz tablo adı.");
    const rows = Math.min(Math.max(Number(input.rows) || 100, 1), 1000);
    const response = await adtPost("/sap/bc/adt/datapreview/ddic", { rowNumber: String(rows), ddicEntityName: name },
      { Accept: "application/xml, application/vnd.sap.adt.datapreview.table.v1+xml", "Content-Type": "text/plain" }, "", signal);
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `SAP veri önizlemesi çalışmadı (HTTP ${response.status}).`);
    return parseDataPreview(response.text);
  }
  /** Eclipse's ABAP Unit run (Ctrl+Shift+F10) on an object's saved (active) version: all its local test classes. */
  async function unitRun(input: { uri?: unknown }, signal: AbortSignal): Promise<UnitResult> {
    const object = sameSapTarget(String(input.uri || ""), new URL(env.SAP_ODATA_METADATA_URL!)).pathname.replace(/\/source\/main$/, "");
    if (!/^\/sap\/bc\/adt\/(programs\/programs|oo\/classes|functions\/groups)\/[^/?#]+$/.test(object))
      throw new Error("ABAP Unit program, sınıf ya da fonksiyon grubu için çalışır.");
    const body = `<?xml version="1.0" encoding="UTF-8"?><aunit:runConfiguration xmlns:aunit="http://www.sap.com/adt/aunit"><external><coverage active="false"/></external><options><uriType value="semantic"/><testDeterminationStrategy sameProgram="true" assignedTests="false"/><testRiskLevels harmless="true" dangerous="true" critical="true"/><testDurations short="true" medium="true" long="true"/></options><adtcore:objectSets xmlns:adtcore="http://www.sap.com/adt/core"><objectSet kind="inclusive"><adtcore:objectReferences><adtcore:objectReference adtcore:uri="${object}"/></adtcore:objectReferences></objectSet></adtcore:objectSets></aunit:runConfiguration>`;
    const response = await adtPost("/sap/bc/adt/abapunit/testruns", {},
      { "Content-Type": "application/vnd.sap.adt.abapunit.testruns.config.v4+xml", Accept: "application/vnd.sap.adt.abapunit.testruns.result.v2+xml" },
      body, signal);
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `ABAP Unit çalışmadı (HTTP ${response.status}).`);
    return unitResult(response.text);
  }
  /** Eclipse's Pretty Printer (Shift+F1): SAP formats the source with the user's own settings; nothing is saved. */
  async function prettyPrint(source: unknown, signal: AbortSignal): Promise<string> {
    if (typeof source !== "string" || !source.trim()) throw new Error("Biçimlenecek kaynak boş.");
    if (source.length > 5_000_000) throw new Error("Kaynak 5 MB sınırını aşıyor.");
    const response = await adtPost("/sap/bc/adt/abapsource/prettyprinter", {},
      { "Content-Type": "text/plain; charset=utf-8", Accept: "text/plain" }, source.replace(/\r\n/g, "\n"), signal);
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `SAP Pretty Printer çalışmadı (HTTP ${response.status}).`);
    return response.text.replace(/\r\n/g, "\n");
  }
  async function adtPost(path: string, query: Record<string, string>, headers: Record<string, string>, body: string,
    signal: AbortSignal) {
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const client = configured.searchParams.get("sap-client") || "100";
    const auth: Record<string, string> =
      env.SAP_USER && env.SAP_PASSWORD
        ? { Authorization: `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}` }
        : {};
    const discovery = sameSapTarget("/sap/bc/adt/discovery", configured);
    discovery.searchParams.set("sap-client", client);
    const head = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: discovery.href },
      { Accept: "application/atomsvc+xml", "X-CSRF-Token": "Fetch", ...auth },
      signal,
    );
    const token = head.headers["x-csrf-token"];
    if (head.status !== 200 || !token) throw new Error("SAP ADT oturumu açılamadı.");
    const target = sameSapTarget(path, configured);
    target.searchParams.set("sap-client", client);
    for (const [k, v] of Object.entries(query)) target.searchParams.set(k, v);
    return sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: target.href },
      { ...headers, "X-CSRF-Token": token, Cookie: head.cookies.map((c: string) => c.split(";")[0]).join("; "), ...auth },
      signal,
      { method: "POST", body },
    );
  }
  /** Source address (ADT) of a writable object: what the transport services are asked about. */
  function programSource(uri: unknown) {
    const path = sameSapTarget(String(uri || ""), new URL(env.SAP_ODATA_METADATA_URL!)).pathname;
    if (!path.endsWith("/source/main") || !WRITABLE_SOURCE.test(path.slice(0, -"/source/main".length)))
      throw new Error("Request bilgisi yalnız kaynak kodlu nesneler için alınır.");
    return path;
  }
  /**
   * Writes a source the way Eclipse ADT does, in the user's own SAP session: lock the object, save the
   * source (inactive) with the request, unlock, and on request activate. SAP itself checks S_DEVELOP, the
   * client settings, the request and the lock. Returns the source as it was before (for the log).
   */
  async function writeSource(
    input: { uri?: unknown; sourceUri?: unknown; source?: unknown; transport?: unknown; activate?: boolean },
    signal: AbortSignal,
  ) {
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const object = sameSapTarget(String(input.uri || ""), configured).pathname;
    const sourcePath = sameSapTarget(String(input.sourceUri || ""), configured).pathname;
    if (!WRITABLE_SOURCE.test(object) || sourcePath !== `${object}/source/main`)
      throw new Error("Bu nesne SAP'ye yazılamaz (program, include, sınıf, interface, fonksiyon modülü).");
    if (typeof input.source !== "string" || !input.source.trim()) throw new Error("Kaynak boş olamaz.");
    if (input.source.length > 5_000_000) throw new Error("Kaynak 5 MB sınırını aşıyor.");
    const transport = typeof input.transport === "string" ? input.transport.trim().toUpperCase() : "";
    if (transport && !/^[A-Z0-9]{3}K\d{6}$/.test(transport)) throw new Error("Request numarası geçersiz.");
    const { call, close } = adtSession(signal);
    try {
      await call("GET", "/sap/bc/adt/discovery", {}, { Accept: "application/atomsvc+xml" });
      const before = await call("GET", sourcePath, {}, { Accept: "text/plain" });
      const previous = before.status === 200 ? before.text : "";
      // Deleted in SAP while the working copy stayed open (25 Nov 2026: Kaydet then still said "kaydedildi")
      if (before.status === 404)
        throw Object.assign(
          new Error(`${decodeURIComponent(object.split("/").pop() || "").toUpperCase()} SAP'de yok (silinmiş olabilir); hiçbir şey yazılmadı. ` +
            "Kod yalnız bu çalışma kopyasında duruyor; yeniden oluşturmak için sohbette yeni program isteyin."),
          { code: "not_found" },
        );
      const lock = await call("POST", object, { _action: "LOCK", accessMode: "MODIFY" }, {
        Accept: "application/*,application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result",
      });
      const handle = lock.text.match(/<LOCK_HANDLE>([^<]+)<\/LOCK_HANDLE>/)?.[1];
      if (lock.status >= 300 || !handle)
        throw new Error(adtMessage(lock.text) || `Nesne kilitlenemedi (HTTP ${lock.status}); başka biri düzenliyor olabilir.`);
      try {
        const put = await call("PUT", sourcePath, { lockHandle: handle, ...(transport ? { corrNr: transport } : {}) },
          { "Content-Type": "text/plain; charset=utf-8", Accept: "text/plain" },
          input.source.replace(/\r\n/g, "\n"));
        if (put.status >= 300) throw new Error(adtMessage(put.text) || `SAP kaynağı kaydetmedi (HTTP ${put.status}).`);
      } finally {
        await call("POST", object, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
      }
      if (input.activate) {
        const name = decodeURIComponent(object.split("/").pop() || "").toUpperCase();
        const activation = await call("POST", "/sap/bc/adt/activation", { method: "activate", preauditRequested: "true" },
          { Accept: "application/xml", "Content-Type": "application/xml" },
          `<?xml version="1.0" encoding="UTF-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="${object}" adtcore:name="${name}"/></adtcore:objectReferences>`);
        const errors = activationErrors(activation.text);
        if (activation.status >= 300 || errors.length)
          throw Object.assign(new Error(`Aktive edilmedi: ${errors.join(" · ") || adtMessage(activation.text) || `HTTP ${activation.status}`}`),
            { previous });
      }
      return { previous, lines: input.source.split("\n").length, transport };
    } finally {
      close();
    }
  }
  /**
   * One stateful ADT session, as Eclipse holds one: lock -> save -> unlock keeps the lock in it. close() ends it, so
   * the user's later requests stay stateless.
   */
  function adtSession(signal: AbortSignal) {
    const configured = new URL(env.SAP_ODATA_METADATA_URL!);
    const client = configured.searchParams.get("sap-client") || "100";
    const auth: Record<string, string> =
      env.SAP_USER && env.SAP_PASSWORD
        ? { Authorization: `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}` }
        : {};
    const jar = new Map<string, string>();
    let token = "";
    const call = async (method: "GET" | "POST" | "PUT" | "DELETE", path: string, query: Record<string, string>,
      headers: Record<string, string>, body?: string) => {
      const target = sameSapTarget(path, configured);
      target.searchParams.set("sap-client", client);
      for (const [k, v] of Object.entries(query)) target.searchParams.set(k, v);
      const response = await sapResponse(
        { ...env, SAP_ODATA_METADATA_URL: target.href },
        {
          ...auth,
          "X-sap-adt-sessiontype": "stateful",
          "X-CSRF-Token": token || "Fetch",
          ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
          ...headers,
        },
        signal,
        { method, ...(body !== undefined ? { body } : {}) },
      );
      for (const line of response.cookies) {
        const [pair] = line.split(";");
        const at = pair.indexOf("=");
        if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1));
      }
      if (!token && response.headers["x-csrf-token"]) token = response.headers["x-csrf-token"];
      return response;
    };
    const close = () => {
      const session = currentSession();
      for (const key of [...(session?.cookies.keys() ?? [])]) if (/^sap-contextid/i.test(key)) session!.cookies.delete(key);
    };
    return { call, close };
  }
  /**
   * "Uygulamayı geri al" through ADT (26 Nov 2026): newest first, each object locked and deleted (DELETE, as Eclipse
   * deletes) or its old source / definition written back; the restored ones activated together. A failing object does
   * not stop the others (as YCL_MONX_APPLY's own take-back).
   */
  async function takeBack(input: { objects: AdtTakeBackObject[] }, signal: AbortSignal) {
    const { call, close } = adtSession(signal);
    const results: { seq: number; ok: boolean; message: string }[] = [];
    const restored: { uri: string; name: string; seq: number }[] = [];
    const lockOf = async (uri: string, name: string) => {
      const lock = await call("POST", uri, { _action: "LOCK", accessMode: "MODIFY" }, {
        Accept: "application/*,application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result",
      });
      const handle = lock.text.match(/<LOCK_HANDLE>([^<]+)<\/LOCK_HANDLE>/)?.[1];
      if (lock.status >= 300 || !handle)
        throw new Error(adtMessage(lock.text) || `${name} kilitlenemedi (HTTP ${lock.status}); başka biri düzenliyor olabilir.`);
      return handle;
    };
    try {
      await call("GET", "/sap/bc/adt/discovery", {}, { Accept: "application/atomsvc+xml" });
      for (const o of input.objects) {
        const collection = SOURCE_COLLECTION[o.type] || DDIC_ADT[o.type as DdicType].collection;
        const uri = `${collection}/${encodeURIComponent(o.name.toLowerCase())}`;
        const corr: Record<string, string> = o.request ? { corrNr: o.request } : {};
        try {
          if (o.action === "CREATED") {
            const handle = await lockOf(uri, o.name);
            const deleted = await call("DELETE", uri, { lockHandle: handle, ...corr }, {});
            if (deleted.status >= 300) {
              await call("POST", uri, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
              throw new Error(adtMessage(deleted.text) || `${o.name} silinemedi (HTTP ${deleted.status}).`);
            }
          } else {
            let path = `${uri}/source/main`, contentType = "text/plain; charset=utf-8", body = o.old.replace(/\r\n/g, "\n");
            if (o.type === "DOMA" || o.type === "DTEL") {
              const type = DDIC_ADT[o.type].contentType;
              const current = await call("GET", uri, {}, { Accept: type });
              if (current.status >= 300) throw new Error(adtMessage(current.text) || `${o.name} okunamadı (HTTP ${current.status}).`);
              path = uri;
              contentType = type;
              body = mergeDdicDocument(o.type, current.text, JSON.parse(o.old) as DdicDefinition);
            }
            const handle = await lockOf(uri, o.name);
            try {
              const put = await call("PUT", path, { lockHandle: handle, ...corr }, { "Content-Type": contentType }, body);
              if (put.status >= 300) throw new Error(adtMessage(put.text) || `${o.name} eski haline yazılamadı (HTTP ${put.status}).`);
            } finally {
              await call("POST", uri, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
            }
            restored.push({ uri, name: o.name, seq: o.seq });
          }
          results.push({ seq: o.seq, ok: true, message: "" });
        } catch (e) {
          results.push({ seq: o.seq, ok: false, message: e instanceof Error ? e.message : String(e) });
        }
      }
      if (restored.length) {
        const activation = await call("POST", "/sap/bc/adt/activation", { method: "activate", preauditRequested: "true" },
          { Accept: "application/xml", "Content-Type": "application/xml" },
          '<?xml version="1.0" encoding="UTF-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
            restored.map((w) => `<adtcore:objectReference adtcore:uri="${w.uri}" adtcore:name="${w.name}"/>`).join("") +
            "</adtcore:objectReferences>");
        for (const m of activationMessages(activation.text)) {
          const owner = restored.find((w) => m.uri.startsWith(`${w.uri}/`) || m.uri === w.uri) || restored[0];
          const r = results.find((x) => x.seq === owner.seq)!;
          r.message = [r.message, `Eski hali yazıldı, aktive edilmedi: ${m.text}`].filter(Boolean).join(" · ");
        }
      }
      return results;
    } finally {
      close();
    }
  }
  /**
   * "Uygula" through ADT (26 Nov 2026, "geçelim ADT'ye"): the objects SAP prepared (checks, request, log rows in
   * YCL_MONX_APPLY) are created and written as Eclipse does, then activated together in one ADT activation (an
   * include with its main program). Stops at the first object SAP refuses; what was written is reported, so the
   * outcome goes to SAP's log and the take-back works as before.
   */
  async function applyObjects(input: { objects: AdtApplyObject[]; activate: boolean }, signal: AbortSignal):
    Promise<AdtApplyOutcome> {
    const { call, close } = adtSession(signal);
    const results: AdtApplyOutcome["results"] = [];
    const written: { seq: number; uri: string; name: string }[] = [];
    try {
      await call("GET", "/sap/bc/adt/discovery", {}, { Accept: "application/atomsvc+xml" });
      for (const o of input.objects) {
        const corr: Record<string, string> = o.request ? { corrNr: o.request } : {};
        let newGroup = false;
        try {
          // an existing function module: found in its group, its interface kept from SAP's source
          const target = o.type === "FUNC" && o.kind !== "N" ? await (async () => {
            const hit = await call("GET", "/sap/bc/adt/repository/informationsystem/search",
              { operation: "quickSearch", query: o.name.toUpperCase(), maxResults: "20", objectType: "FUGR/FF" }, { Accept: "application/xml" });
            const fm = [...hit.text.matchAll(/<adtcore:objectReference\b[^>]*>/g)].map((m) => m[0])
              .find((r) => r.match(/adtcore:name="([^"]*)"/)?.[1]?.toUpperCase() === o.name.toUpperCase());
            const fmUri = fm?.match(/adtcore:uri="([^"]*)"/)?.[1] || "";
            if (!/^\/sap\/bc\/adt\/functions\/groups\/[^/]+\/fmodules\/[^/]+$/.test(fmUri)) throw new Error(`${o.name} fonksiyon modülü SAP'de bulunamadı.`);
            const current = await call("GET", `${fmUri}/source/main`, {}, { Accept: "text/plain" });
            if (current.status !== 200) throw new Error(adtMessage(current.text) || `${o.name} okunamadı (HTTP ${current.status}).`);
            return { uri: fmUri, collection: "", contentType: "", xml: "",
              source: functionKeepingInterface(current.text, o.source) } as ReturnType<typeof adtTarget>;
          })() : adtTarget(o);
          const uri = target.uri;
          if (target.group) {
            // a new function module's group: created with it when it does not exist yet (SE37 does the same)
            const groupType = "application/vnd.sap.adt.functions.groups.v3+xml";
            const known = await call("GET", target.group.uri, {}, { Accept: `${groupType}, application/xml` });
            if (known.status === 404) {
              const made = await call("POST", "/sap/bc/adt/functions/groups", corr,
                { "Content-Type": groupType, Accept: `${groupType}, application/xml` }, target.group.xml);
              if (made.status >= 300)
                throw new Error(adtMessage(made.text) || `SAP ${target.group.name} fonksiyon grubunu oluşturmadı (HTTP ${made.status}).`);
              newGroup = true;
              written.push({ seq: o.seq, uri: target.group.uri, name: target.group.name });
            } else if (known.status >= 300) {
              throw new Error(adtMessage(known.text) || `${target.group.name} fonksiyon grubu okunamadı (HTTP ${known.status}).`);
            }
          }
          if (o.kind === "N") {
            const created = await call("POST", target.collection, corr,
              { "Content-Type": target.contentType, Accept: `${target.contentType}, application/xml` }, target.xml);
            if (created.status >= 300)
              throw new Error(adtMessage(created.text) || `SAP ${o.name} nesnesini oluşturmadı (HTTP ${created.status}).`);
          }
          // a dictionary object's content: its DDL source, or its XML document (a changed one merged into SAP's)
          let path = `${uri}/source/main`, contentType = "text/plain; charset=utf-8", body = target.source;
          if (target.ddic) {
            const { type, def } = target.ddic;
            if (type === "TABL" || type === "STRU") {
              body = await ddicSource(type, o.name, def, async (de) => {
                const r = await call("GET", `/sap/bc/adt/ddic/dataelements/${encodeURIComponent(de.toLowerCase())}`, {},
                  { Accept: "application/vnd.sap.adt.dataelements.v2+xml" });
                return r.text.match(/<dtel:dataType>([^<]*)<\/dtel:dataType>/)?.[1] || "";
              });
              if (o.kind !== "N") {
                // an existing one: SAP's DDL kept (includes, appends, annotations), the new fields added
                const current = await call("GET", path, {}, { Accept: "text/plain" });
                if (current.status !== 200) throw new Error(adtMessage(current.text) || `${o.name} okunamadı (HTTP ${current.status}).`);
                body = mergeDdlSource(current.text, body, def.description);
              }
            } else {
              // SAP's document (of the object just created, or the existing one) with monX's definition merged in
              path = uri;
              contentType = target.contentType;
              const current = await call("GET", uri, {}, { Accept: target.contentType });
              if (current.status >= 300) throw new Error(adtMessage(current.text) || `${o.name} okunamadı (HTTP ${current.status}).`);
              body = mergeDdicDocument(type as "DOMA" | "DTEL" | "TTYP", current.text, def);
            }
          }
          const lock = await call("POST", uri, { _action: "LOCK", accessMode: "MODIFY" }, {
            Accept: "application/*,application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result",
          });
          const handle = lock.text.match(/<LOCK_HANDLE>([^<]+)<\/LOCK_HANDLE>/)?.[1];
          if (lock.status >= 300 || !handle)
            throw new Error(adtMessage(lock.text) || `${o.name} kilitlenemedi (HTTP ${lock.status}); başka biri düzenliyor olabilir.`);
          try {
            const put = await call("PUT", path, { lockHandle: handle, ...corr },
              { "Content-Type": contentType, Accept: path === uri ? target.contentType : "text/plain" }, body);
            if (put.status >= 300) throw new Error(adtMessage(put.text) || `SAP ${o.name} kaynağını kaydetmedi (HTTP ${put.status}).`);
          } finally {
            await call("POST", uri, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
          }
          written.push({ seq: o.seq, uri, name: o.name });
          results.push({ seq: o.seq, ok: true, ...(newGroup ? { action: "CREATED_FG" as const } : {}), errors: [] });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          // a group this object created stays logged with it, so the take-back removes it
          results.push({ seq: o.seq, ok: false, ...(newGroup ? { action: "CREATED_FG" as const } : {}), errors: [{ code: "adt", message }] });
          break;
        }
      }
      if (!input.activate || !written.length) return { results, activated: false, activationErrors: [] };
      const activation = await call("POST", "/sap/bc/adt/activation", { method: "activate", preauditRequested: "true" },
        { Accept: "application/xml", "Content-Type": "application/xml" },
        '<?xml version="1.0" encoding="UTF-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
          written.map((w) => `<adtcore:objectReference adtcore:uri="${w.uri}" adtcore:name="${w.name}"/>`).join("") +
          "</adtcore:objectReferences>");
      const messages = activationMessages(activation.text);
      // each message goes to the object its link names (an include's error is the include's, with its line)
      for (const m of messages) {
        const owner = written.filter((w) => m.uri.startsWith(`${w.uri}/`) || m.uri === w.uri)
          .sort((a, b) => b.uri.length - a.uri.length)[0] || written[written.length - 1];
        results.find((r) => r.seq === owner.seq)!.errors.push({ code: "activation", message: m.text, ...(m.line ? { line: m.line } : {}) });
      }
      const failed = activation.status >= 300 || messages.length > 0;
      return {
        results,
        activated: !failed,
        activationErrors: failed && !messages.length
          ? [adtMessage(activation.text) || `Aktivasyon başarısız (HTTP ${activation.status}).`] : [],
      };
    } finally {
      close();
    }
  }
  const TRANSPORT_CHECK = "application/vnd.sap.as+xml; charset=UTF-8; dataname=com.sap.adt.transport.service.checkData";
  const xmlText = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  /** The request of a program as Eclipse ADT sees it: locked in one, local, or the user's requests to pick. */
  /**
   * Where the name at a position of the editor's (unsaved) source is defined, asked of SAP itself as
   * Eclipse ADT does on F3 and SE38 on a double-click: variables, methods, FORMs, function modules,
   * classes, DDIC types. An include is resolved within its main program.
   */
  async function navigationTarget(
    input: { sourceUri?: unknown; source?: unknown; line?: unknown; start?: unknown; end?: unknown; implementation?: unknown },
    signal: AbortSignal,
  ) {
    const source = programSource(input.sourceUri);
    if (typeof input.source !== "string" || input.source.length > 5_000_000) throw new Error("Kaynak 5 MB sınırını aşamaz.");
    const line = Number(input.line), start = Number(input.start), end = Number(input.end);
    if (![line, start, end].every((n) => Number.isInteger(n) && n > 0 && n < 1_000_000) || end < start)
      throw new Error("Geçersiz konum.");
    const object = source.slice(0, -"/source/main".length);
    const main = /^\/sap\/bc\/adt\/programs\/includes\//.test(object) ? await mainProgramOf(object, signal) : "";
    // ADT counts columns from 0; Monaco from 1.
    const at = `${source}${main ? `?context=${encodeURIComponent(main)}` : ""}#start=${line},${start - 1};end=${line},${end - 1}`;
    const response = await adtPost(
      "/sap/bc/adt/navigation/target",
      { uri: at, filter: input.implementation ? "implementation" : "definition" },
      { Accept: "application/xml", "Content-Type": "text/plain; charset=utf-8" },
      input.source.replace(/\r\n/g, "\n"),
      signal,
    );
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `SAP tanımı bulamadı (HTTP ${response.status}).`);
    const target = parseNavigationTarget(response.text);
    if (!target) return null;
    issueFound(target.uri, target.name);
    return target;
  }
  /**
   * A NEW program has no package of its own yet: Eclipse's "new object" wizard asks SAP with the package the
   * user typed (R3TR PROG <name> in <package>), and SAP answers whether it records changes and the user's
   * requests for it (25 Nov 2026: a new program's approval only had a free text field; a task number typed in
   * there failed with TK 886 "Unclassified Task").
   */
  function newObjectFields(source: string, pkg: unknown) {
    const devclass = typeof pkg === "string" ? pkg.trim().toUpperCase() : "";
    if (!devclass) return "<PGMID/><OBJECT/><OBJECTNAME/><DEVCLASS/>";
    if (!/^[A-Z0-9_$/]{1,30}$/.test(devclass)) throw new Error("Geçersiz paket adı.");
    const match = source.match(/^\/sap\/bc\/adt\/programs\/programs\/([^/]+)\/source\/main$/i);
    if (!match) throw new Error("Paketle request kontrolü yalnız yeni programlar için yapılır.");
    const name = decodeURIComponent(match[1]).toUpperCase();
    return `<PGMID>R3TR</PGMID><OBJECT>PROG</OBJECT><OBJECTNAME>${xmlText(name)}</OBJECTNAME><DEVCLASS>${xmlText(devclass)}</DEVCLASS>`;
  }
  async function transportInfo(uri: unknown, signal: AbortSignal, pkg?: unknown): Promise<TransportInfo> {
    const source = programSource(uri);
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA>' +
      `${newObjectFields(source, pkg)}<SUPER_PACKAGE/><OPERATION>I</OPERATION><URI>${xmlText(source)}</URI>` +
      "</DATA></asx:values></asx:abap>";
    const response = await adtPost("/sap/bc/adt/cts/transportchecks", {},
      { Accept: TRANSPORT_CHECK, "Content-Type": TRANSPORT_CHECK }, body, signal);
    if (response.status !== 200) throw new Error(`SAP request bilgisi okunamadı (HTTP ${response.status}).`);
    return parseTransportCheck(response.text);
  }
  /**
   * Uygula through ADT (27 Nov 2026, "hazırlığı ADT'ye taşı"): the request facts of any object of a working copy, as
   * Eclipse asks them before a save: a new object by type, name and package, an existing one by its address.
   */
  async function objectTransport(o: { type: string; name: string; package: string; kind: string; uri: string },
    signal: AbortSignal): Promise<TransportInfo> {
    const r3tr = ({ INCL: "PROG", STRU: "TABL", FUNC: "FUGR" } as Record<string, string>)[o.type] || o.type;
    const name = o.type === "FUNC" ? decodeURIComponent(o.uri.split("/functions/groups/")[1]?.split("/")[0] || "").toUpperCase()
      : o.name.toUpperCase();
    const fields = o.kind === "N"
      ? `<PGMID>R3TR</PGMID><OBJECT>${xmlText(r3tr)}</OBJECT><OBJECTNAME>${xmlText(name)}</OBJECTNAME><DEVCLASS>${xmlText(o.package.toUpperCase())}</DEVCLASS>`
      : "<PGMID/><OBJECT/><OBJECTNAME/><DEVCLASS/>";
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA>' +
      `${fields}<SUPER_PACKAGE/><OPERATION>I</OPERATION><URI>${xmlText(o.uri)}</URI></DATA></asx:values></asx:abap>`;
    const response = await adtPost("/sap/bc/adt/cts/transportchecks", {},
      { Accept: TRANSPORT_CHECK, "Content-Type": TRANSPORT_CHECK }, body, signal);
    if (response.status !== 200) throw new Error(adtMessage(response.text) || `${o.name}: SAP request bilgisi okunamadı (HTTP ${response.status}).`);
    return parseTransportCheck(response.text);
  }
  /** A new Workbench request for a package (ADT's "Create a new request"), referring to the object it is for. */
  async function newRequest(input: { package: string; text: string; ref: string }, signal: AbortSignal): Promise<string> {
    const text = input.text.trim();
    if (!text || text.length > 60) throw new Error("Request açıklaması 1-60 karakter olmalı.");
    const body =
      '<?xml version="1.0" encoding="ASCII"?><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA>' +
      `<OPERATION>I</OPERATION><DEVCLASS>${xmlText(input.package.toUpperCase())}</DEVCLASS><REQUEST_TEXT>${xmlText(text)}</REQUEST_TEXT>` +
      `<REF>${xmlText(input.ref)}</REF></DATA></asx:values></asx:abap>`;
    const response = await adtPost("/sap/bc/adt/cts/transports", {},
      { Accept: "text/plain", "Content-Type": "application/vnd.sap.as+xml; charset=UTF-8; dataname=com.sap.adt.CreateCorrectionRequest" },
      body, signal);
    const request = response.text.match(/([A-Z0-9]{3}K\d{6})/)?.[1];
    if (response.status >= 300 || !request) throw new Error(adtMessage(response.text) || `SAP yeni request oluşturmadı (HTTP ${response.status}).`);
    return request;
  }
  /**
   * Where an object of a working copy lives in ADT and, for an existing one, its content now exactly as SAP keeps it
   * (source, DDL or XML document): the take-back writes this back as it is.
   */
  async function objectState(o: AdtApplyObject, signal: AbortSignal): Promise<{ uri: string; old?: RawContent }> {
    const { call, close } = adtSession(signal);
    try {
      let uri: string;
      if (o.type === "FUNC") {
        if (o.kind === "N") uri = adtTarget(o).uri;
        else {
          const hit = await call("GET", "/sap/bc/adt/repository/informationsystem/search",
            { operation: "quickSearch", query: o.name.toUpperCase(), maxResults: "20", objectType: "FUGR/FF" }, { Accept: "application/xml" });
          const fm = [...hit.text.matchAll(/<adtcore:objectReference\b[^>]*>/g)].map((m) => m[0])
            .find((r) => r.match(/adtcore:name="([^"]*)"/)?.[1]?.toUpperCase() === o.name.toUpperCase());
          uri = fm?.match(/adtcore:uri="([^"]*)"/)?.[1] || "";
          if (!/^\/sap\/bc\/adt\/functions\/groups\/[^/]+\/fmodules\/[^/]+$/.test(uri)) throw new Error(`${o.name} fonksiyon modülü SAP'de bulunamadı.`);
        }
      } else if (o.type in DDIC_ADT) uri = `${DDIC_ADT[o.type as DdicType].collection}/${encodeURIComponent(o.name.toLowerCase())}`;
      else uri = adtTarget(o).uri;
      if (o.kind === "N") return { uri };
      const xml = o.type === "DOMA" || o.type === "DTEL" || o.type === "TTYP";
      const path = xml ? uri : `${uri}/source/main`;
      const contentType = xml ? DDIC_ADT[o.type as DdicType].contentType : "text/plain; charset=utf-8";
      const current = await call("GET", path, {}, { Accept: xml ? contentType : "text/plain" });
      if (current.status !== 200) throw new Error(adtMessage(current.text) || `${o.name} okunamadı (HTTP ${current.status}).`);
      return { uri, old: { uri, path, contentType, body: current.text } };
    } finally {
      close();
    }
  }
  /**
   * The take-back of an ADT apply (and the undo of one that did not activate): what it created is deleted, what it
   * changed gets the exact content it had; the restored objects are activated together.
   */
  async function restoreObjects(input: { objects: { seq: number; name: string; action: string; uri: string; request: string;
    old?: RawContent }[] }, signal: AbortSignal) {
    const { call, close } = adtSession(signal);
    const results: { seq: number; ok: boolean; message: string }[] = [];
    const restored: { uri: string; name: string; seq: number }[] = [];
    const lockOf = async (uri: string, name: string) => {
      const lock = await call("POST", uri, { _action: "LOCK", accessMode: "MODIFY" }, {
        Accept: "application/*,application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result",
      });
      const handle = lock.text.match(/<LOCK_HANDLE>([^<]+)<\/LOCK_HANDLE>/)?.[1];
      if (lock.status >= 300 || !handle) throw new Error(adtMessage(lock.text) || `${name} kilitlenemedi (HTTP ${lock.status}).`);
      return handle;
    };
    try {
      await call("GET", "/sap/bc/adt/discovery", {}, { Accept: "application/atomsvc+xml" });
      for (const o of input.objects) {
        const corr: Record<string, string> = o.request ? { corrNr: o.request } : {};
        try {
          if (!/^\/sap\/bc\/adt\//.test(o.uri)) throw new Error(`${o.name}: geçersiz adres.`);
          if (o.action !== "CHANGED") {
            const handle = await lockOf(o.uri, o.name);
            const deleted = await call("DELETE", o.uri, { lockHandle: handle, ...corr }, {});
            if (deleted.status >= 300) {
              await call("POST", o.uri, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
              throw new Error(adtMessage(deleted.text) || `${o.name} silinemedi (HTTP ${deleted.status}).`);
            }
            // a new function module that opened its group: the group goes too
            if (o.action === "CREATED_FG" && o.uri.includes("/fmodules/")) {
              const group = o.uri.split("/fmodules/")[0];
              const groupHandle = await lockOf(group, o.name);
              const gone = await call("DELETE", group, { lockHandle: groupHandle, ...corr }, {});
              if (gone.status >= 300) {
                await call("POST", group, { _action: "UNLOCK", lockHandle: groupHandle }, {}).catch(() => undefined);
                throw new Error(adtMessage(gone.text) || `${o.name}: fonksiyon grubu silinemedi (HTTP ${gone.status}).`);
              }
            }
          } else {
            if (!o.old || !o.old.path.startsWith(o.uri)) throw new Error(`${o.name}: eski hali kayıtlı değil.`);
            const handle = await lockOf(o.uri, o.name);
            try {
              const put = await call("PUT", o.old.path, { lockHandle: handle, ...corr }, { "Content-Type": o.old.contentType }, o.old.body);
              if (put.status >= 300) throw new Error(adtMessage(put.text) || `${o.name} eski haline yazılamadı (HTTP ${put.status}).`);
            } finally {
              await call("POST", o.uri, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
            }
            restored.push({ uri: o.uri, name: o.name, seq: o.seq });
          }
          results.push({ seq: o.seq, ok: true, message: "" });
        } catch (e) {
          results.push({ seq: o.seq, ok: false, message: e instanceof Error ? e.message : String(e) });
        }
      }
      if (restored.length) {
        const activation = await call("POST", "/sap/bc/adt/activation", { method: "activate", preauditRequested: "true" },
          { Accept: "application/xml", "Content-Type": "application/xml" },
          '<?xml version="1.0" encoding="UTF-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
            restored.map((w) => `<adtcore:objectReference adtcore:uri="${w.uri}" adtcore:name="${xmlAttr(w.name.toUpperCase())}"/>`).join("") +
            "</adtcore:objectReferences>");
        for (const m of activationMessages(activation.text)) {
          const owner = restored.find((w) => m.uri.startsWith(`${w.uri}/`) || m.uri === w.uri) || restored[0];
          const r = results.find((x) => x.seq === owner.seq)!;
          r.message = [r.message, `Eski hali yazıldı, aktive edilmedi: ${m.text}`].filter(Boolean).join(" · ");
        }
      }
      return results;
    } finally {
      close();
    }
  }
  /** A new Workbench request for the object's package (ADT's "Create a new request"); returns its number. */
  async function createTransport(input: { uri?: unknown; text?: unknown; package?: unknown }, signal: AbortSignal) {
    const source = programSource(input.uri);
    const text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text || text.length > 60) throw new Error("Request açıklaması 1-60 karakter olmalı.");
    const info = await transportInfo(source, signal, input.package);
    if (info.local) throw new Error("Bu program yerel bir pakette; request gerekmez.");
    if (info.locked) throw new Error(`Program zaten ${info.locked.request} request'inde kilitli.`);
    const body =
      '<?xml version="1.0" encoding="ASCII"?><asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0"><asx:values><DATA>' +
      `<OPERATION>I</OPERATION><DEVCLASS>${xmlText(info.package)}</DEVCLASS><REQUEST_TEXT>${xmlText(text)}</REQUEST_TEXT>` +
      `<REF>${xmlText(source)}</REF></DATA></asx:values></asx:abap>`;
    const response = await adtPost("/sap/bc/adt/cts/transports", {},
      { Accept: "text/plain", "Content-Type": "application/vnd.sap.as+xml; charset=UTF-8; dataname=com.sap.adt.CreateCorrectionRequest" },
      body, signal);
    const request = response.text.match(/([A-Z0-9]{3}K\d{6})/)?.[1];
    if (response.status >= 300 || !request)
      throw new Error(`SAP yeni request oluşturmadı (HTTP ${response.status}).`);
    return { request };
  }
  /** Geliştirici devri (GD-3/GD-6): a class as SAP has it, read only: exists, active, its package, its source (the
   *  inactive one when there is one). The plan's name check and its reconciliation read this. */
  async function classInfo(name: string, signal: AbortSignal) {
    const { call, close } = adtSession(signal);
    try {
      const uri = `/sap/bc/adt/oo/classes/${encodeURIComponent(name.toLowerCase())}`;
      const meta = await call("GET", uri, {}, { Accept: "application/vnd.sap.adt.oo.classes.v4+xml" });
      if (meta.status === 404) return { exists: false, active: false, package: "", source: "" };
      if (meta.status >= 300) throw new Error(adtMessage(meta.text) || `${name} okunamadı (HTTP ${meta.status}).`);
      const inactive = /adtcore:version="inactive"/.test(meta.text);
      const pkg = meta.text.match(/adtcore:packageRef\b[^>]*adtcore:name="([^"]*)"/)?.[1] || "";
      const src = await call("GET", `${uri}/source/main`, inactive ? { version: "inactive" } : {}, { Accept: "text/plain" });
      return { exists: true, active: !inactive, package: pkg, source: src.status === 200 ? src.text : "" };
    } finally {
      close();
    }
  }
  /** Geliştirici devri GD-3: a class's local test classes go to its testclasses include (never into the class pool:
   *  a test class in source/main was one of the causes of "source code incomplete", 11 Dec 2026). The include is
   *  created when the class has none; the class is activated with it. */
  async function writeTestClasses(input: { name: string; source: string; request: string }, signal: AbortSignal) {
    const { call, close } = adtSession(signal);
    const uri = `/sap/bc/adt/oo/classes/${encodeURIComponent(input.name.toLowerCase())}`;
    const inc = `${uri}/includes/testclasses`;
    const corr: Record<string, string> = input.request ? { corrNr: input.request } : {};
    try {
      await call("GET", "/sap/bc/adt/discovery", {}, { Accept: "application/atomsvc+xml" });
      const lock = await call("POST", uri, { _action: "LOCK", accessMode: "MODIFY" }, {
        Accept: "application/*,application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result",
      });
      const handle = lock.text.match(/<LOCK_HANDLE>([^<]+)<\/LOCK_HANDLE>/)?.[1];
      if (lock.status >= 300 || !handle) throw new Error(adtMessage(lock.text) || `${input.name} kilitlenemedi (HTTP ${lock.status}).`);
      try {
        const known = await call("GET", inc, {}, { Accept: "text/plain" });
        if (known.status === 404) {
          const made = await call("POST", `${uri}/includes`, { lockHandle: handle, ...corr },
            { "Content-Type": "application/vnd.sap.adt.oo.classincludes+xml", Accept: "application/xml" },
            '<?xml version="1.0" encoding="UTF-8"?><class:abapClassInclude xmlns:class="http://www.sap.com/adt/oo/classes" ' +
              'xmlns:adtcore="http://www.sap.com/adt/core" adtcore:name="dummy" class:includeType="testclasses"/>');
          if (made.status >= 300) throw new Error(adtMessage(made.text) || `Test sınıfı include'u açılamadı (HTTP ${made.status}).`);
        }
        const put = await call("PUT", inc, { lockHandle: handle, ...corr },
          { "Content-Type": "text/plain; charset=utf-8", Accept: "text/plain" }, input.source.replace(/\r\n/g, "\n"));
        if (put.status >= 300) throw new Error(adtMessage(put.text) || `Test sınıfı kaydedilmedi (HTTP ${put.status}).`);
      } finally {
        await call("POST", uri, { _action: "UNLOCK", lockHandle: handle }, {}).catch(() => undefined);
      }
      const activation = await call("POST", "/sap/bc/adt/activation", { method: "activate", preauditRequested: "true" },
        { Accept: "application/xml", "Content-Type": "application/xml" },
        '<?xml version="1.0" encoding="UTF-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
          `<adtcore:objectReference adtcore:uri="${uri}" adtcore:name="${input.name.toUpperCase()}"/></adtcore:objectReferences>`);
      const errors = activationMessages(activation.text).map((m) => m.text);
      return { ok: activation.status < 300 && !errors.length, errors };
    } finally {
      close();
    }
  }
  return {
    classInfo,
    writeTestClasses,
    whereUsed,
    syntaxCheck,
    transportInfo,
    navigationTarget,
    createTransport,
    objectTransport,
    newRequest,
    objectState,
    restoreObjects,
    writeSource,
    applyObjects,
    takeBack,
    prettyPrint,
    atcCheck,
    unitRun,
    dataPreview,
    renameEvaluate,
    versions,
    versionSource,
    codeCompletion,
    elementInfo,
    async search(query: string, type: string, signal: AbortSignal) {
      // "DEVC:<package>" lists a package's contents, as SE80 does on a package.
      const inPackage = type.startsWith("DEVC:") ? type.slice(5).toUpperCase() : "";
      if (inPackage && !/^[A-Z0-9_$/]{1,30}$/.test(inPackage))
        throw new Error("Geçersiz paket adı.");
      const mode = inPackage ? "local" : SEARCH_TYPES[type];
      if (mode === undefined) throw new Error("Desteklenmeyen nesne türü.");
      if (
        query.trim().length < (mode === "inactive" || mode === "local" ? 1 : 2) ||
        query.length > 100 ||
        /[\u0000-\u001f]/.test(query)
      )
        throw new Error("En az 2, en fazla 100 karakterlik nesne adı yazın.");
      const configured = new URL(env.SAP_ODATA_METADATA_URL!);
      let objects: SapObject[];
      if (mode === "appl") objects = await applicationComponents(query, signal);
      else if (mode === "inactive") {
        const match = nameMatcher(query);
        objects = parseInactiveObjects(
          await read(
            new URL("/sap/bc/adt/activation/inactiveobjects", configured),
            signal,
            "application/vnd.sap.adt.inactivectsobjects.v1+xml, application/xml",
          ),
        )
          .filter((object) => match.test(object.name.toUpperCase()))
          .slice(0, LIMIT);
      } else {
        const path = await quickSearchPath(signal);
        const pages = await Promise.all(
          (mode === "local" ? [""] : mode).map(async (objectType) => {
            const url = sameSapTarget(path, configured);
            url.searchParams.set("operation", "quickSearch");
            url.searchParams.set("query", query.trim());
            url.searchParams.set("maxResults", String(LIMIT));
            if (objectType) url.searchParams.set("objectType", objectType);
            if (mode === "local")
              url.searchParams.set("packageName", inPackage || "$TMP");
            return parseSapObjects(await read(url, signal));
          }),
        );
        objects = pages.flat().slice(0, LIMIT);
      }
      for (const object of objects) {
        if (object.sourceAvailable && !object.uri.startsWith("enho:")) {
          sameSapTarget(object.uri, configured);
          if (issued.size >= 500) issued.delete(issued.keys().next().value!);
          issued.set(issuedKey(object.uri), object);
        }
      }
      return { objects, limit: LIMIT };
    },
    async open(uri: string, signal: AbortSignal): Promise<Workspace> {
      const object = issued.get(issuedKey(uri));
      if (!object || !openable(uri, object.type))
        throw new Error("Nesneyi önce SAP aramasında bulup seçin.");
      const base = sameSapTarget(uri, new URL(env.SAP_ODATA_METADATA_URL!));
      const file = object.name.replace(/[^A-Za-z0-9_]/g, "_");
      if (INFO_TYPES.has(object.type)) {
        const definition = await readInfo(object, signal);
        return {
          schemaVersion: 1,
          id: randomUUID(),
          name: object.name,
          mode: "sap",
          files: [
            { path: `${file}.json`, language: "json", content: JSON.stringify(definition, null, 2) },
            {
              path: "sap-object.json",
              language: "json",
              content: JSON.stringify(
                {
                  ...object,
                  packageName: object.packageName || definition.package,
                  description: object.description || definition.description,
                  info: definition,
                  importedAt: new Date().toISOString(),
                  sourceAccess: "read-only",
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      if (SHLP_OBJECT.test(base.pathname)) {
        const definition = await readSearchHelp(object.name, signal);
        return {
          schemaVersion: 1,
          id: randomUUID(),
          name: object.name,
          mode: "sap",
          files: [
            { path: `${file}.json`, language: "json", content: JSON.stringify(definition, null, 2) },
            {
              path: "sap-object.json",
              language: "json",
              content: JSON.stringify(
                {
                  ...object,
                  packageName: object.packageName || definition.package,
                  description: object.description || definition.description,
                  shlp: definition,
                  importedAt: new Date().toISOString(),
                  sourceAccess: "read-only",
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      if (DDIC_FORM.test(base.pathname)) {
        const definition = parseDdicDefinition(
          await read(
            base,
            signal,
            base.pathname.includes("/dataelements/")
              ? "application/vnd.sap.adt.dataelements.v2+xml, application/xml"
              : "application/vnd.sap.adt.domains.v2+xml, application/xml",
          ),
        );
        return {
          schemaVersion: 1,
          id: randomUUID(),
          name: object.name,
          mode: "sap",
          files: [
            {
              path: `${file}.json`,
              language: "json",
              content: JSON.stringify(ddicWriteForm(definition), null, 2),
            },
            {
              path: "sap-object.json",
              language: "json",
              content: JSON.stringify(
                {
                  ...object,
                  packageName: object.packageName || definition.package,
                  description: object.description || definition.description,
                  ddic: definition,
                  importedAt: new Date().toISOString(),
                  sourceAccess: "read-only",
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      // Tables, structures, CDS views and type groups expose their text directly at source/main.
      const target = DDIC_SOURCE.test(base.pathname) || TYPE_GROUP.test(base.pathname)
        ? sameSapTarget(`${base.pathname}/source/main`, base, base.pathname + "/")
        : sameSapTarget(
            sourceLink(await read(base, signal)),
            new URL(base.href.replace(/\/$/, "") + "/"),
            base.pathname + "/",
          );
      if (!/\/source\/main$/.test(target.pathname))
        throw new Error("Yalnız nesnenin ana kaynak kodu okunabilir.");
      const content = await read(target, signal, "text/plain");
      if (content.length > 5_000_000)
        throw new Error(
          "SAP kaynak kodu çalışma kopyasının 5 MB dosya sınırını aşıyor.",
        );
      if (/^\s*<(?:!doctype\s+html|html|\?xml)/i.test(content))
        throw new Error("SAP kaynak kodu yerine farklı bir yanıt döndürdü.");
      // A table or structure also gets SE11's field list; the DDL text stays one click away.
      const fields = /^\/sap\/bc\/adt\/ddic\/(?:tables|structures)\//.test(base.pathname)
        ? await readTableInfo(object.name, object.type, signal)
            .then((info) => ({ ...info, package: object.packageName }))
            .catch(() => undefined)
        : undefined;
      return {
        schemaVersion: 1,
        id: randomUUID(),
        name: object.name,
        mode: "sap",
        files: [
          {
            path: DDIC_SOURCE.test(base.pathname) ? `${file}.ddl` : `${file}.abap`,
            language: DDIC_SOURCE.test(base.pathname) ? "plaintext" : "abap",
            content,
          },
          {
            path: "sap-object.json",
            language: "json",
            content: JSON.stringify(
              {
                ...object,
                sourceUri: target.pathname,
                ...(fields ? { info: fields } : {}),
                importedAt: new Date().toISOString(),
                sourceAccess: "read-only",
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  };
}
