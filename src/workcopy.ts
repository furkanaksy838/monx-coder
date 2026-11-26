import type { ApplyObject, DevWorkcopy, Workspace } from "./contracts";
import { parseWorkspace } from "./domain";

/** What Uygula needs of a working copy tab (objects, package, SAP's base hashes). */
export const WORKCOPY_FILE = "monx-workcopy.json";
/** The tab title of a working copy; the editor shows it without the prefix (short tab titles, 26 Nov 2026). */
export const WORKCOPY_PREFIX = "Çalışma kopyası: ";

export interface WorkcopyMeta {
  summary: string;
  package: string;
  objects: { type: string; name: string; title: string; existing: boolean; path: string; base?: string; content?: string }[];
}

const fileOf = (o: { name: string; content?: string }) =>
  `${o.name.replace(/[^A-Za-z0-9_]/g, "_")}.${o.content === "json" ? "json" : "abap"}`;

/** The chat's working copy as the tab it opens in; the tab's id is the working copy's id (the chat card finds it). */
export function workcopyWorkspace(copy: DevWorkcopy): Workspace {
  const meta: WorkcopyMeta = {
    summary: copy.summary,
    package: copy.package,
    objects: copy.objects.map((o) => ({
      type: o.type, name: o.name, title: o.title, existing: o.existing, base: o.base || "",
      content: o.content === "json" ? "json" : "abap", path: fileOf(o),
    })),
  };
  return parseWorkspace({
    schemaVersion: 1,
    id: copy.id,
    name: `${WORKCOPY_PREFIX}${copy.summary}`.slice(0, 80),
    mode: "sap",
    files: [
      ...copy.objects.map((o, i) => ({
        path: meta.objects[i].path,
        content: o.source,
        language: (o.content === "json" ? "json" : "abap") as "json" | "abap",
      })),
      { path: WORKCOPY_FILE, content: JSON.stringify(meta, null, 2), language: "json" as const },
    ],
  });
}

export function workcopyMeta(ws: Workspace | undefined): WorkcopyMeta | null {
  const file = ws?.files.find((f) => f.path === WORKCOPY_FILE);
  if (!file) return null;
  try {
    const meta = JSON.parse(file.content);
    return meta && Array.isArray(meta.objects) ? (meta as WorkcopyMeta) : null;
  } catch {
    return null;
  }
}

/** A working copy tab back as the chat's working copy (the user may have edited it): "uygula" in the chat. */
export function workcopyFromWorkspace(ws: Workspace | undefined): DevWorkcopy | null {
  const meta = workcopyMeta(ws);
  if (!ws || !meta) return null;
  return {
    id: ws.id,
    summary: meta.summary || "",
    package: meta.package || "",
    objects: meta.objects.map((o) => ({
      type: o.type, name: o.name, title: o.title || "", existing: !!o.existing, base: o.base || "",
      content: o.content === "json" || o.path.endsWith(".json") ? "json" : "abap",
      source: ws.files.find((f) => f.path === o.path)?.content || "",
    })),
  };
}

/** The objects Uygula writes: SAP gets the source with LF line ends; an existing object carries its base hash. */
export function workcopyApplyObjects(copy: DevWorkcopy): ApplyObject[] {
  return copy.objects.map((o) => ({
    type: o.type,
    name: o.name,
    package: copy.package,
    title: o.title || "",
    kind: o.existing ? "E" : "N",
    source: o.source.replace(/\r\n/g, "\n"),
    ...(o.base && o.existing ? { base: o.base } : {}),
  }));
}

export const DDIC_TYPES = new Set(["DOMA", "DTEL", "TABL", "STRU", "TTYP"]);

export interface DdicRow {
  field: string;
  type: string;
  length: string;
  decimals: string;
  key: boolean;
}
/**
 * The FIELD / TYPE / LEN / DEC rows of a dictionary definition (the JSON of sap_dev_propose_ddic): a table's or
 * structure's fields, a domain's or data element's own type, a table type's row type. null: not a definition.
 */
export function ddicRows(source: string): { rows: DdicRow[]; description: string } | null {
  let def: any;
  try {
    def = JSON.parse(source);
  } catch {
    return null;
  }
  if (!def || typeof def !== "object" || Array.isArray(def)) return null;
  const num = (v: unknown) => (v === undefined || v === null || v === "" || Number(v) === 0 ? "" : String(Number(v) || v));
  const up = (v: unknown) => String(v ?? "").trim().toUpperCase();
  const description = String(def.description || "");
  if (Array.isArray(def.fields))
    return {
      description,
      rows: def.fields
        .filter((f: any) => f && typeof f.name === "string")
        .map((f: any) => {
          const de = up(f.data_element);
          return {
            field: String(f.name).toLowerCase(),
            type: de || up(f.type),
            // a data element brings its own length; only a built-in type has one here
            length: de ? "" : num(f.length),
            decimals: de ? "" : num(f.decimals),
            key: !!f.key,
          };
        }),
    };
  if (def.domain || def.datatype)
    return {
      description,
      rows: [{ field: "", type: up(def.domain) || up(def.datatype), length: def.domain ? "" : num(def.length),
        decimals: def.domain ? "" : num(def.decimals), key: false }],
    };
  if (def.row_type) return { description, rows: [{ field: "", type: up(def.row_type), length: "", decimals: "", key: false }] };
  return null;
}

/** "uygula", "sap'ye yaz", "SAP'ye uygula", "onayla" (Turkish İ/ı, ’ or ' or none, a closing ./!): the open working copy goes to SAP. */
export function isApplyIntent(text: string): boolean {
  const t = text
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr")
    .replace(/[’`´]/g, "'")
    .replace(/[.!\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return /^(uygula|onayla|sap ?'?ye (yaz|uygula))$/.test(t);
}

/** Lines of a source, for "yeni · 42 satır". */
export function lineCount(source: string): number {
  return source ? source.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n").length : 0;
}

/**
 * A tab's short title (26 Nov 2026): a working copy shows its object (one object) or its task without the
 * "Çalışma kopyası: " prefix and a repeated "çalışma kopyası" at the end; the full name stays the tooltip.
 */
export function shortTabTitle(ws: Workspace): string {
  const meta = workcopyMeta(ws);
  if (meta?.objects.length === 1 && meta.objects[0].name) return meta.objects[0].name;
  const name = ws.name.startsWith(WORKCOPY_PREFIX) ? ws.name.slice(WORKCOPY_PREFIX.length) : ws.name;
  const short = name.replace(/\s*[(\-–·:]?\s*çalışma kopyası\)?\s*$/i, "").trim();
  return short || name;
}
