import { parse, stringify } from "yaml";
import { createWorkspace } from "./domain";
import type { Workspace, WorkspaceMode } from "./contracts";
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
