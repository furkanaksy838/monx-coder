import { parse, stringify } from "yaml";
import { createWorkspace } from "./domain";
import type { AgentTemplate, CodeProposal, Workspace, WorkspaceMode } from "./contracts";
export type ModuleFields = {
  name: string;
  description: string;
  owner: string;
  trigger: string;
  schedule: string;
  appId: string;
  bsp: string;
  fs: string;
  ts: string;
  role: string;
  target: string;
  provider: string;
  method: string;
};
export const empty: ModuleFields = {
  name: "",
  description: "",
  owner: "",
  trigger: "manual",
  schedule: "",
  appId: "",
  bsp: "",
  fs: "",
  ts: "",
  role: "",
  target: "",
  provider: "",
  method: "",
};
/**
 * An agent workspace from a design sent from the Fiori agent screen: the manifest takes its name, owner and
 * trigger; design.json keeps the designer's JSON as sent (the developer builds agent.py from it); README.md
 * carries the purpose and the consultant's note.
 */
/** The request blocks of a sent design: steps the business user described in words ({type: "request"}), in
 * monx.agent/1 as {name, props: {text}}. */
export function requestSteps(spec: Record<string, unknown> | undefined): { name: string; text: string }[] {
  const nodes = Array.isArray(spec?.nodes) ? (spec!.nodes as Record<string, unknown>[]) : [];
  return nodes
    .filter((n) => n && n.type === "request")
    .map((n) => {
      const props = (n.props && typeof n.props === "object" ? n.props : {}) as Record<string, unknown>;
      const text = typeof props.text === "string" ? props.text : typeof n.text === "string" ? n.text : "";
      return { name: String(n.name || n.id || "İstek"), text: text.trim() };
    })
    .filter((s) => s.text);
}

/** What a drawn agent does in one line, from its blocks (26 Nov 2026: a design sent without a description left
 * Ajan Takip > Tanım empty): "Her iş günü 08:30 → VBAK'tan oku → Özetle → Excel raporu → Teams'ten gönder". */
export function flowSummary(spec: Record<string, unknown> | undefined): string {
  const nodes = Array.isArray(spec?.nodes) ? (spec!.nodes as Record<string, unknown>[]) : [];
  const names = nodes
    .filter((n) => n && n.type !== "end" && n.type !== "note")
    .map((n) => String(n.name || "").trim())
    .filter(Boolean);
  return names.join(" → ").slice(0, 400);
}

export function createAgentFromTemplate(t: AgentTemplate): Workspace {
  const cron = t.trigger === "cron" && t.schedule.trim();
  const ws = createModuleWorkspace("agent", {
    ...empty,
    name: t.title,
    description: t.description?.trim() || t.request?.trim() || flowSummary(t.spec),
    owner: t.sentBy,
    trigger: cron ? "cron" : "manual",
    schedule: cron ? t.schedule : "",
  });
  const manifest = ws.files.find((file) => file.path === "monx.agent.yaml")!;
  const data = parse(manifest.content);
  if (t.trigger === "event" && t.event.trim()) data.trigger = { type: "event", event: t.event.trim() };
  data.handoff = {
    id: t.id,
    sentBy: t.sentBy,
    sentAt: t.sentAt,
    ...(t.sourceId ? { fioriId: t.sourceId } : {}),
    ...(t.templateId ? { templateId: t.templateId } : {}),
  };
  manifest.content = stringify(data);
  const steps = requestSteps(t.spec);
  const readme = ws.files.find((file) => file.path === "README.md")!;
  readme.content =
    `# ${t.title}\n\n## Amaç\n${t.description || "-"}\n\n` +
    (t.request ? `## İstek\n${t.request}\n\n` : "") +
    `## Tasarım\nmonX Fiori ajan ekranında ${t.sentBy} tarafından tasarlandı (${t.sentAt.slice(0, 10)}); ` +
    `ayrıntılar design.json dosyasında.\n\n` +
    (steps.length
      ? `## Sözle tarif edilen adımlar\nBu adımlar İstek bloğuyla tarif edildi; gerçek bloklara dönüştürülmeden ajan ` +
        `denenemez ve yayımlanamaz.\n\n${steps.map((s) => `- **${s.name}**: ${s.text}`).join("\n")}\n\n`
      : "") +
    (t.note ? `## Danışmanın notu\n${t.note}\n\n` : "") +
    `## Sahibi\n${t.sentBy}\n\n## Sınırlar\n`;
  ws.files.push({
    path: "design.json",
    language: "json",
    content: JSON.stringify(
      {
        handoff: t.id,
        title: t.title,
        request: t.request || undefined,
        templateId: t.templateId || undefined,
        specFormat: t.specFormat || undefined,
        trigger: { type: t.trigger, schedule: t.schedule || undefined, event: t.event || undefined },
        spec: t.spec ?? {},
      },
      null,
      2,
    ),
  });
  return ws;
}

export function createModuleWorkspace(
  mode: WorkspaceMode,
  f: ModuleFields,
): Workspace {
  if (!f.name.trim()) throw new Error("Ad zorunlu.");
  const ws = createWorkspace(f.name.trim(), mode);
  if (mode === "agent") {
    if (f.trigger === "cron" && !f.schedule.trim())
      throw new Error("Zamanlanmış ajan için cron ifadesi gerekli.");
    const manifest = ws.files.find((file) => file.path === "monx.agent.yaml")!;
    const data = parse(manifest.content);
    data.name = f.name
      .toLocaleLowerCase("tr")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/ı/g, "i")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 63);
    data.owner = f.owner.trim();
    data.trigger =
      f.trigger === "cron"
        ? { type: "cron", schedule: f.schedule.trim() }
        : { type: "manual" };
    manifest.content = stringify(data);
    ws.files.find((file) => file.path === "README.md")!.content =
      `# ${f.name}\n\n## Amaç\n${f.description}\n\n## Sahibi\n${f.owner}\n\n## Sınırlar\n`;
  }
  if (mode === "project")
    ws.files = [
      {
        path: "functional-spec.md",
        content: `# Fonksiyonel şartname\n\n${f.fs || f.description}\n`,
        language: "markdown",
      },
      {
        path: "technical-spec.md",
        content: `# Teknik şartname\n\n${f.ts}\n`,
        language: "markdown",
      },
      {
        path: "README.md",
        content: `# ${f.name}\n\n${f.description}\n`,
        language: "markdown",
      },
    ];
  if (mode === "capability") {
    if (!f.description.trim() || !f.target.trim())
      throw new Error("AI açıklaması ve hedef ekran zorunlu.");
    if (
      (f.provider || f.method) &&
      (!f.provider || !f.method || !f.role.trim())
    )
      throw new Error(
        "Yazma aksiyonunda sağlayıcı, metot ve PFCG rol kısıtı zorunlu.",
      );
    ws.files = [
      {
        path: "capability.json",
        language: "json",
        content: JSON.stringify(
          {
            name: f.name,
            description: f.description,
            trigger: f.target,
            pfcg_roles: f.role
              .split(",")
              .map((v) => v.trim())
              .filter(Boolean),
            target_screens: [],
            sap_action: f.provider
              ? {
                  provider: f.provider,
                  method: f.method,
                  approval_required: true,
                }
              : null,
            parameters: [],
            enabled: false,
          },
          null,
          2,
        ),
      },
      {
        path: "README.md",
        language: "markdown",
        content: `# ${f.name}\n\n${f.description}\n`,
      },
    ];
  }
  if (mode === "fiori") {
    if (!/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(f.appId))
      throw new Error("Uygulama kimliği noktalı bir namespace olmalı.");
    const xml = f.name
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;");
    ws.files = [
      {
        path: "webapp/manifest.json",
        language: "json",
        content: JSON.stringify(
          {
            _version: "1.0.0",
            "sap.app": {
              id: f.appId,
              type: "application",
              title: f.name,
              description: f.description,
            },
            "sap.ui5": {
              rootView: {
                viewName: `${f.appId}.view.App`,
                type: "XML",
                async: true,
              },
              dependencies: { libs: { "sap.m": {}, "sap.ui.core": {} } },
            },
            "monx.deployment": { bsp: f.bsp || null, status: "draft" },
          },
          null,
          2,
        ),
      },
      {
        path: "webapp/Component.js",
        language: "javascript",
        content: `sap.ui.define(["sap/ui/core/UIComponent"], function (UIComponent) {\n  "use strict";\n  return UIComponent.extend(${JSON.stringify(f.appId + ".Component")}, {\n    metadata: { manifest: "json" }\n  });\n});\n`,
      },
      {
        path: "webapp/view/App.view.xml",
        language: "xml",
        content: `<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">\n  <App><Page title="${xml}"><content /></Page></App>\n</mvc:View>\n`,
      },
      {
        path: "README.md",
        language: "markdown",
        content: `# ${f.name}\n\n${f.description}\n`,
      },
    ];
  }
  return ws;
}

/** The brain's translation of a flow design (POST /v1/agents/codegen): agent.py that runs what was drawn, the
 * permissions it needs and the steps the developer still has to write (README > Yapılacaklar). */
export interface AgentCodegen {
  files: { "agent.py": string };
  permissions: { sap_read: string[]; sap_actions: string[] };
  trigger: { type: string; schedule?: string; address?: string };
  todo: string[];
}

export function applyCodegen(ws: Workspace, gen: AgentCodegen): Workspace {
  const code = ws.files.find((f) => f.path === "agent.py");
  if (code && gen.files?.["agent.py"]) code.content = gen.files["agent.py"];
  const manifest = ws.files.find((f) => f.path === "monx.agent.yaml");
  if (manifest) {
    const data = parse(manifest.content) || {};
    data.permissions = {
      ...(data.permissions || {}),
      sap_read: gen.permissions?.sap_read || [],
      sap_actions: gen.permissions?.sap_actions || [],
    };
    // the template's own trigger (sent with the design) wins; the design's schedule only when it had none
    // a mail trigger (30 Nov 2026) too: the brain starts the published agent when a mail comes to that address
    if ((!data.trigger || data.trigger.type === "manual") && (gen.trigger?.type === "cron" || gen.trigger?.type === "mail"))
      data.trigger = gen.trigger;
    manifest.content = stringify(data);
  }
  const readme = ws.files.find((f) => f.path === "README.md");
  if (readme && gen.todo?.length)
    readme.content = readme.content.replace(
      "## Sahibi",
      "## Yapılacaklar\nagent.py tasarımdan üretildi; şunlar elle tamamlanmalı:\n\n" +
        gen.todo.map((x) => `- ${x}`).join("\n") +
        "\n\n## Sahibi",
    );
  return ws;
}

/**
 * A new version of a request the developer already writes as code: the files that change, as a proposal over the
 * existing code agent (the editor shows it under Değişiklikler; the developer edits agent.py there and accepts).
 * agent.py is the brain's translation of the new design; the developer merges it with their own code.
 */
export function updateFromTemplate(ws: Workspace, t: AgentTemplate, gen: AgentCodegen | null): CodeProposal {
  const next = structuredClone(ws);
  if (gen) applyCodegen(next, gen);
  const manifest = next.files.find((f) => f.path === "monx.agent.yaml");
  if (manifest) {
    const data = parse(manifest.content) || {};
    data.handoff = { ...(data.handoff || {}), id: t.id, sentBy: t.sentBy, sentAt: t.sentAt,
      ...(t.sourceId ? { fioriId: t.sourceId } : {}), ...(t.version ? { version: t.version } : {}) };
    manifest.content = stringify(data);
  }
  const design = next.files.find((f) => f.path === "design.json");
  const designJson = JSON.stringify({ handoff: t.id, title: t.title, version: t.version || 1,
    request: t.request || undefined, specFormat: t.specFormat || undefined, spec: t.spec ?? {} }, null, 2);
  if (design) design.content = designJson;
  else next.files.push({ path: "design.json", language: "json", content: designJson });
  const readme = next.files.find((f) => f.path === "README.md");
  if (readme) {
    const lines = (t.changes && t.changes.length ? t.changes : ["Tasarım yeniden gönderildi."]).map((c) => `- ${c}`);
    const note = t.note ? `\nNot (${t.sentBy}): ${t.note}\n` : "";
    readme.content = readme.content.replace(/\n*$/, "") +
      `\n\n## Version ${t.version || "?"} (${t.sentAt.slice(0, 10)}, ${t.sentBy})\n${lines.join("\n")}\n${t.request ? `\nİstek: ${t.request}\n` : ""}${note}`;
  }
  const changes = next.files
    .map((f) => {
      const before = ws.files.find((x) => x.path === f.path);
      return before && before.content === f.content ? null
        : { path: f.path, before: before ? before.content : null, after: f.content, language: f.language };
    })
    .filter((c): c is NonNullable<typeof c> => !!c) as CodeProposal["changes"];
  return {
    id: `template-${t.id}`,
    summary: `${t.title}: version ${t.version || "?"} değişiklikleri (${t.sentBy}). agent.py yeni tasarımdan üretildi; kendi kodunuzla birleştirip kabul edin.`,
    changes,
    workspace: ws,
  };
}

/** The design the brain turns into agent.py: a flow (monx.agent/1) or a business user's sketch (monx.sketch/1). */
export function codegenSpec(t: AgentTemplate): Record<string, unknown> | null {
  const spec = t.spec as Record<string, unknown> | undefined;
  if (!spec || !Array.isArray(spec.nodes)) return null;
  if (t.specFormat === "monx.sketch/1" || spec.schema === "monx.sketch/1") return { ...spec, schema: "monx.sketch/1" };
  return t.specFormat === "monx.agent/1" ? spec : null;
}

/** Ajan modu's codegen (POST /v1/agents/{id}/codegen, 10 Dec 2026): agent.py with the developer's settings, and the
 * drawn agent as monx.agent/1 so a later version of the request updates it the old way (Kod ajanını güncelle). */
export interface AgentModeCodegen extends AgentCodegen {
  agentId: string;
  name: string;
  owner?: string;
  spec: Record<string, unknown>;
  notReady?: { block: string; name: string }[];
}

/** The code agent of a drawn agent (monx.agent.yaml handoff.fioriId), when the developer already has one. */
export function codeAgentOf(catalog: Workspace[], agentId: string): Workspace | undefined {
  return catalog.find((ws) => {
    if (ws.mode !== "agent") return false;
    const manifest = ws.files.find((f) => f.path === "monx.agent.yaml");
    try {
      return !!manifest && parse(manifest.content)?.handoff?.fioriId === agentId;
    } catch {
      return false;
    }
  });
}

/**
 * Ajan modu's last step: the code agent the old way goes on from (Test, Yayımla; the published agent runs agent.py).
 * t: the request the developer took (null when the agent was opened without one, e.g. Fiori's "Coder'da aç").
 */
export function codeAgentFromMode(t: AgentTemplate | null, gen: AgentModeCodegen): AgentTemplate & { ws: Workspace } {
  const owner = gen.owner || "";
  const template: AgentTemplate = {
    ...(t || {
      id: "", description: "", note: "", status: "taken", sentBy: owner || "", sentAt: new Date().toISOString(),
      takenBy: null, takenAt: null, returnedNote: null,
    }),
    title: t?.title || gen.name,
    sourceId: gen.agentId,
    trigger: gen.trigger?.type === "cron" ? "cron" : "manual",
    schedule: gen.trigger?.type === "cron" ? gen.trigger.schedule || "" : "",
    event: "",
    specFormat: "monx.agent/1",
    spec: gen.spec,
  } as AgentTemplate;
  const ws = applyCodegen(createAgentFromTemplate(template), gen);
  if (!t) {
    // no request: keep the link to the drawn agent, without a handoff id the brain would not know
    const manifest = ws.files.find((f) => f.path === "monx.agent.yaml")!;
    const data = parse(manifest.content);
    data.handoff = { fioriId: gen.agentId, sentBy: template.sentBy };
    manifest.content = stringify(data);
  }
  return { ...template, ws };
}
