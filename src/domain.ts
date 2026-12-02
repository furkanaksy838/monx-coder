import { parse, stringify } from "yaml";
import type {
  CodeProposal,
  Diagnostic,
  Language,
  Workspace,
  WorkspaceMode,
  WorkflowDefinition,
} from "./contracts";

/** Largest file of a working copy (large ABAP programs and includes go beyond 1 MB). */
export const MAX_FILE_CHARS = 5_000_000;

export function safePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 200 &&
    !/^[/.]|[\\:\u0000-\u001f]/.test(path) &&
    path.split("/").every((part) => !!part && part !== "." && part !== "..")
  );
}
export function languageFor(path: string): Language {
  const ext = path.split(".").pop()?.toLowerCase();
  return (
    (
      {
        py: "python",
        yaml: "yaml",
        yml: "yaml",
        json: "json",
        md: "markdown",
        js: "javascript",
        ts: "typescript",
        xml: "xml",
        abap: "abap",
      } as Record<string, Language>
    )[ext || ""] || "plaintext"
  );
}
const pythonSkeleton = `"""monX otonom ajan. Kod ayrı, ağı kapalı bir kapsayıcıda çalışır; SAP'ye, yapay zekâya ve SAP içi
ajanlara yalnız monx kütüphanesiyle ulaşır. İzinler monx.agent.yaml > permissions altında:
  sap_read: [EKKO, EKPO]        okunabilecek tablolar
  sap_actions: [olur-talebi]    çağrılabilecek SAP içi ajanlar (onay isteyenler kart olarak bekler)
"""
import monx


def main():
    """Ajan giriş noktası. Döndürdüğü değer Test ekranında sonuç olarak görünür."""
    # rows = monx.sap.read("EKKO", ["EBELN", "LIFNR", "BEDAT"], [("BSART", "=", "NB")], max_rows=20)
    # ozet = monx.ai.ask("Satıcı bazında kısaca özetle", {"rows": rows}, {"type": "object",
    #     "properties": {"ozet": {"type": "string"}}, "required": ["ozet"]})
    # cevap = monx.agents.call("olur-talebi", IV_TEXT="...")   # onay isterse {"status": "approval", ...}
    raise NotImplementedError("Ajan iş mantığı henüz tanımlanmadı.")
`;

export function createWorkspace(
  name = "Yeni çalışma alanı",
  mode: WorkspaceMode = "agent",
): Workspace {
  const files =
    mode === "fiori"
      ? [
          {
            path: "webapp/manifest.json",
            content: JSON.stringify(
              { _version: "1.0.0", "sap.app": { id: "", type: "application" } },
              null,
              2,
            ),
            language: "json" as const,
          },
          {
            path: "webapp/Component.js",
            content: "/* UI5 bileşen kodunu burada oluşturun. */\n",
            language: "javascript" as const,
          },
        ]
      : mode === "sap"
        ? [
            {
              path: "untitled.abap",
              content:
                "* SAP nesnesini backend üzerinden açın veya taslak kodunuzu yazın.\n",
              language: "abap" as const,
            },
          ]
        : [
            {
              path: "agent.py",
              content: pythonSkeleton,
              language: "python" as const,
            },
            {
              path: "monx.agent.yaml",
              content: stringify({
                name: "",
                owner: "",
                system_roles: ["dev", "sandbox"],
                trigger: { type: "manual" },
                budget: { tokens_per_run: 100000, timeout_s: 240, parallel: 1 },
                permissions: { sap_read: [], sap_actions: [], egress: [] },
                secrets: [],
                config: [],
              }),
              language: "yaml" as const,
            },
            {
              path: "README.md",
              content: `# ${name}\n\n## Amaç\n\n## Nasıl çalışır\n\n## Sahibi\n\n## Kararlar\n\n## Sınırlar\n`,
              language: "markdown" as const,
            },
            {
              path: "tests/README.md",
              content:
                "# Test senaryoları\n\nDeneme testi girdilerini ve beklenen sonuçları burada tanımlayın.\n",
              language: "markdown" as const,
            },
          ];
  return { schemaVersion: 1, id: crypto.randomUUID(), name, mode, files };
}

export function parseWorkflow(input: unknown): WorkflowDefinition {
  if (!input || typeof input !== "object")
    throw new Error("Akış tanımı bir JSON nesnesi olmalı.");
  const v = input as Record<string, unknown>;
  if (
    v.schemaVersion !== 1 ||
    typeof v.id !== "string" ||
    !v.id.trim() ||
    typeof v.name !== "string" ||
    !v.name.trim()
  )
    throw new Error("schemaVersion: 1, id ve name alanları zorunlu.");
  if (
    !Array.isArray(v.nodes) ||
    !Array.isArray(v.edges) ||
    v.nodes.length > 200 ||
    v.edges.length > 1000
  )
    throw new Error(
      "nodes ve edges dizileri zorunlu; en fazla 200 blok, 1000 bağlantı.",
    );
  const types = new Set([
    "start",
    "sap-read",
    "agent",
    "decision",
    "approval",
    "report",
    "notification",
    "end",
  ]);
  const ids = new Set<string>();
  for (const node of v.nodes) {
    if (
      !node ||
      typeof node.id !== "string" ||
      !node.id.trim() ||
      ids.has(node.id) ||
      !types.has(node.type) ||
      typeof node.label !== "string" ||
      !node.label.trim()
    )
      throw new Error("Her blok benzersiz id, geçerli type ve label taşımalı.");
    if (
      node.config !== undefined &&
      (!node.config ||
        typeof node.config !== "object" ||
        Array.isArray(node.config))
    )
      throw new Error("Blok config alanı bir nesne olmalı.");
    ids.add(node.id);
  }
  if (
    v.nodes.filter((n) => n.type === "start").length !== 1 ||
    !v.nodes.some((n) => n.type === "end")
  )
    throw new Error("Akışta bir başlangıç ve en az bir bitiş bloğu olmalı.");
  for (const edge of v.edges) {
    if (
      !edge ||
      !ids.has(edge.source) ||
      !ids.has(edge.target) ||
      edge.source === edge.target ||
      (edge.label !== undefined && typeof edge.label !== "string")
    )
      throw new Error("Bağlantılar var olan iki farklı bloğa işaret etmeli.");
  }
  return structuredClone(input) as WorkflowDefinition;
}
export function workspaceFromWorkflow(input: unknown): Workspace {
  const workflow = parseWorkflow(input);
  const ws = createWorkspace(workflow.name);
  ws.workflow = workflow;
  ws.files.push({
    path: "workflow.json",
    content: JSON.stringify(workflow, null, 2),
    language: "json",
  });
  ws.files.push({
    path: "resources/flow-template.md",
    language: "markdown",
    content: `# ${workflow.name}\n\n${workflow.description || ""}\n\n## Bloklar\n${workflow.nodes.map((n) => `- ${n.id}: ${n.label} (${n.type})`).join("\n")}\n\n## Bağlantılar\n${workflow.edges.map((e) => `- ${e.source} → ${e.target}${e.label ? ` (${e.label})` : ""}`).join("\n")}\n`,
  });
  return ws;
}

export function parseWorkspace(input: unknown): Workspace {
  if (!input || typeof input !== "object")
    throw new Error("Çalışma alanı okunamadı.");
  const ws = input as Workspace;
  if (
    ws.schemaVersion !== 1 ||
    typeof ws.id !== "string" ||
    !ws.id ||
    typeof ws.name !== "string" ||
    !ws.name.trim() ||
    !["agent", "capability", "project", "fiori", "sap"].includes(ws.mode) ||
    !Array.isArray(ws.files) ||
    !ws.files.length ||
    ws.files.length > 100
  )
    throw new Error("Geçersiz çalışma alanı.");
  const paths = new Set<string>();
  for (const file of ws.files) {
    if (
      !file ||
      typeof file.path !== "string" ||
      !safePath(file.path) ||
      paths.has(file.path) ||
      typeof file.content !== "string" ||
      file.content.length > MAX_FILE_CHARS
    )
      throw new Error("Geçersiz veya tekrarlanan dosya yolu/içeriği.");
    file.language = languageFor(file.path);
    paths.add(file.path);
  }
  if (ws.workflow) ws.workflow = parseWorkflow(ws.workflow);
  if (
    ws.system &&
    (!["DEV", "SANDBOX", "QAS", "PRD"].includes(ws.system.role) ||
      !["id", "label", "client"].every(
        (k) => typeof ws.system?.[k as "id"] === "string",
      ))
  )
    throw new Error("Geçersiz sistem bağlamı.");
  if (ws.serverRevision !== undefined && typeof ws.serverRevision !== "string")
    throw new Error("Geçersiz sunucu revizyonu.");
  return structuredClone(ws);
}

export function applyProposal(
  workspace: Workspace,
  proposal: CodeProposal,
): Workspace {
  if (
    !proposal ||
    typeof proposal.id !== "string" ||
    typeof proposal.summary !== "string" ||
    !Array.isArray(proposal.changes) ||
    !proposal.changes.length ||
    proposal.changes.length > 100
  )
    throw new Error("Geçersiz kod önerisi.");
  const changes = new Set<string>();
  for (const change of proposal.changes) {
    if (
      !change ||
      typeof change.path !== "string" ||
      !safePath(change.path) ||
      changes.has(change.path) ||
      typeof change.after !== "string" ||
      change.after.length > MAX_FILE_CHARS
    )
      throw new Error("Öneride geçersiz veya tekrarlanan dosya var.");
    const current = workspace.files.find((f) => f.path === change.path);
    // SAP sends CRLF and padded lines; the model echoes LF. Only real edits count.
    const before = change.before === null ? null : String(change.before);
    if (
      current === undefined
        ? before !== null
        : before === null ||
          normalizeSource(current.content) !== normalizeSource(before)
    )
      throw new Error(
        `${change.path} değişmiş. Güncel çalışma kopyasıyla yeniden öneri isteyin.`,
      );
    changes.add(change.path);
  }
  const next = structuredClone(workspace);
  for (const change of proposal.changes) {
    const file = next.files.find((f) => f.path === change.path);
    if (file) file.content = change.after;
    else
      next.files.push({
        path: change.path,
        content: change.after,
        language: languageFor(change.path),
      });
  }
  return parseWorkspace(next);
}

export function validateLocal(workspace: Workspace): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const add = (
    severity: Diagnostic["severity"],
    message: string,
    path?: string,
  ) => diagnostics.push({ severity, message, path, source: "Yerel kontrol" });
  try {
    parseWorkspace(workspace);
  } catch (e) {
    add("error", (e as Error).message);
  }
  for (const file of workspace.files) {
    if (!file.content.trim()) add("warning", "Dosya boş.", file.path);
    if (file.language === "json") {
      try {
        const value = JSON.parse(file.content);
        if (file.path === "capability.json") {
          if (
            !value ||
            typeof value.name !== "string" ||
            !value.name.trim() ||
            typeof value.description !== "string" ||
            !value.description.trim() ||
            typeof value.trigger !== "string" ||
            !value.trigger.trim()
          )
            add(
              "error",
              "Yetenek adı, AI açıklaması ve tetikleyici zorunlu.",
              file.path,
            );
          if (
            value?.sap_action &&
            (!Array.isArray(value.pfcg_roles) ||
              !value.pfcg_roles.length ||
              value.pfcg_roles.some(
                (role: unknown) => typeof role !== "string" || !role.trim(),
              ) ||
              value.sap_action.approval_required !== true)
          )
            add(
              "error",
              "SAP yazma aksiyonunda PFCG rol kısıtı ve açık kullanıcı onayı zorunlu.",
              file.path,
            );
        }
        if (
          file.path === "webapp/manifest.json" &&
          (!value?.["sap.app"] ||
            typeof value["sap.app"].id !== "string" ||
            !/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(value["sap.app"].id))
        )
          add(
            "error",
            "Fiori manifestinde geçerli sap.app.id namespace alanı zorunlu.",
            file.path,
          );
      } catch (e) {
        add("error", `JSON: ${(e as Error).message}`, file.path);
      }
    }
    if (file.language === "yaml") {
      try {
        const value = parse(file.content);
        if (file.path === "monx.agent.yaml") {
          if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error("Manifest bir nesne olmalı.");
          if (
            typeof value.name !== "string" ||
            !/^[a-z0-9][a-z0-9-]{1,62}$/.test(value.name)
          )
            add(
              "error",
              "Manifest adı: 2–63 karakter, küçük harf/rakam/tire.",
              file.path,
            );
          if (typeof value.owner !== "string" || !value.owner.trim())
            add("error", "Manifest sahibi zorunlu.", file.path);
          if (
            !Array.isArray(value.system_roles) ||
            !value.system_roles.length ||
            value.system_roles.some(
              (r: unknown) =>
                !["dev", "sandbox", "qas", "prd"].includes(String(r)),
            )
          )
            add("error", "Geçerli system_roles listesi zorunlu.", file.path);
          // mail (30 Nov 2026: e-postayla başlayan ajan, adres zorunlu) and schedule (cron's name in the brain)
          if (
            !value.trigger ||
            !["manual", "cron", "schedule", "event", "mail"].includes(value.trigger.type) ||
            (["cron", "schedule"].includes(value.trigger.type) &&
              (typeof value.trigger.schedule !== "string" ||
                !value.trigger.schedule.trim())) ||
            (value.trigger.type === "mail" &&
              (typeof value.trigger.address !== "string" ||
                !value.trigger.address.trim()))
          )
            add("error", "Geçerli tetikleyici tanımı zorunlu.", file.path);
          if (
            !value.budget ||
            !["tokens_per_run", "timeout_s", "parallel"].every(
              (k) => Number.isInteger(value.budget[k]) && value.budget[k] > 0,
            )
          )
            add(
              "error",
              "Pozitif tam sayı bütçe, süre ve paralellik değerleri zorunlu.",
              file.path,
            );
          if (
            !value.permissions ||
            !["sap_read", "sap_actions", "egress"].every(
              (k) =>
                Array.isArray(value.permissions[k]) &&
                value.permissions[k].every(
                  (entry: unknown) => typeof entry === "string",
                ),
            )
          )
            add(
              "error",
              "Okuma, aksiyon ve egress izin listeleri zorunlu.",
              file.path,
            );
          if (value.view)
            add(
              "warning",
              "view şemasının tam doğrulaması sunucuya aittir.",
              file.path,
            );
        }
      } catch (e) {
        add("error", `YAML: ${(e as Error).message}`, file.path);
      }
    }
    if (
      file.language === "python" &&
      file.content.includes("raise NotImplementedError")
    )
      add("warning", "İş mantığı henüz tamamlanmamış.", file.path);
  }
  // An ABAP/SAP tab is checked by SAP itself (syntax, Doğrula, Uygula); the generic notes only add noise there
  if (workspace.mode === "sap") return diagnostics;
  if (
    workspace.files.some(
      (f) => f.language === "python" || f.language === "abap",
    )
  )
    add(
      "info",
      "Python/ABAP sözdizimi, ATC ve birim testler için backend kontrolü gerekir.",
    );
  if (!diagnostics.some((d) => d.severity === "error"))
    add(
      "info",
      "Yerel dosya ve manifest kontrolleri tamamlandı; bu bir çalışma zamanı testi değildir.",
    );
  return diagnostics;
}

/** SAP stores source as fixed-width lines, so trailing blanks and CRLF are not content. */
export function normalizeSource(source: string): string {
  return source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}
export async function sourceHash(source: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalizeSource(source)),
  );
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
export interface EnhancementInfo {
  name: string;
  packageName: string;
  hostProgram: string;
  /** baselineHash: active source in SAP; savedHash: last inactive save, if any. */
  hooks: {
    path: string;
    fullName: string;
    baselineHash: string;
    savedHash?: string;
  }[];
}
/** An enhancement opened from SAP keeps its write target in sap-object.json. */
export function enhancementInfo(workspace: Workspace): EnhancementInfo | null {
  const file = workspace.files.find((f) => f.path === "sap-object.json");
  if (workspace.mode !== "sap" || !file) return null;
  try {
    const meta = JSON.parse(file.content);
    if (meta?.kind !== "ENHO" || typeof meta.name !== "string") return null;
    const hooks = (Array.isArray(meta.hooks) ? meta.hooks : []).filter(
      (hook: any) =>
        typeof hook?.path === "string" &&
        typeof hook.fullName === "string" &&
        typeof hook.baselineHash === "string" &&
        workspace.files.some((f) => f.path === hook.path),
    );
    if (!hooks.length) return null;
    return {
      name: meta.name,
      packageName: typeof meta.packageName === "string" ? meta.packageName : "",
      hostProgram: typeof meta.hostProgram === "string" ? meta.hostProgram : "",
      hooks,
    };
  } catch {
    return null;
  }
}
/** Records a successful SAP save (inactive) or activation for one hook. */
export function withEnhancementWrite(
  workspace: Workspace,
  path: string,
  hash: string,
  activated: boolean,
): Workspace {
  return {
    ...workspace,
    files: workspace.files.map((file) => {
      if (file.path !== "sap-object.json") return file;
      const meta = JSON.parse(file.content);
      meta.hooks = meta.hooks.map((hook: any) => {
        if (hook.path !== path) return hook;
        const { savedHash: _previous, ...rest } = hook;
        return activated
          ? { ...rest, baselineHash: hash }
          : { ...rest, savedHash: hash };
      });
      return { ...file, content: JSON.stringify(meta, null, 2) };
    }),
  };
}

/** Same digest the monX brain and SAP (YCL_MONX_DEV) compute for an approved program draft. */
export async function minraProgramHash(
  name: string,
  packageName: string,
  title: string,
  source: string,
): Promise<string> {
  const text = [name, packageName, title, source.replace(/\r\n/g, "\n")].join(
    "\n",
  );
  const bytes = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * SE80-style forward navigation: which repository object a double-clicked (or Ctrl+clicked) word in
 * ABAP source names. Returns undefined for words that are not object names (keywords, variables).
 */
export function navigationTarget(word: string, line: string): { name: string; type: string } | undefined {
  const name = word.trim().toUpperCase();
  if (!/^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z][A-Z0-9_]{1,39}$/.test(name)) return undefined;
  const text = line.toUpperCase();
  const escaped = name.replace(/[/]/g, "\\/");
  if (new RegExp(`^\\s*INCLUDE\\s+${escaped}\\b`).test(text)) return { name, type: "PROG/I" };
  if (new RegExp(`CALL\\s+FUNCTION\\s+'${escaped}'`).test(text)) return { name, type: "FUGR/FF" };
  if (new RegExp(`SUBMIT\\s+${escaped}\\b`).test(text)) return { name, type: "PROG/P" };
  // Other names: only customer objects, so keywords and local variables are not looked up in SAP.
  if (!/^(?:Z|Y|\/)/.test(name)) return undefined;
  if (/^[ZY]C[LX]_/.test(name)) return { name, type: "CLAS/OC" };
  if (/^[ZY]IF_/.test(name)) return { name, type: "INTF/OI" };
  return { name, type: "" };
}
