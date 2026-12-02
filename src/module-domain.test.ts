import { describe, it, expect } from "vitest";
import { applyCodegen, codegenSpec, createModuleWorkspace, empty, updateFromTemplate } from "./module-domain";
import { parse } from "yaml";
describe("independent modules", () => {
  it("creates independent FS and TS files for projects, not an agent clone", () => {
    const ws = createModuleWorkspace("project", {
      ...empty,
      name: "Çalışma",
      fs: "Kullanıcı ihtiyacı",
      ts: "Teknik kapsam",
    });
    expect(ws.files.map((f) => f.path)).toEqual([
      "functional-spec.md",
      "technical-spec.md",
      "README.md",
    ]);
    expect(ws.files[0].content).toContain("Kullanıcı ihtiyacı");
    expect(ws.files[1].content).toContain("Teknik kapsam");
  });
  it("creates an actual UI5 namespace and XML source for a Fiori application", () => {
    const ws = createModuleWorkspace("fiori", {
      ...empty,
      name: "Uygulama",
      appId: "com.company.app",
      bsp: "ZMONX_APP",
    });
    const manifest = JSON.parse(
      ws.files.find((f) => f.path === "webapp/manifest.json")!.content,
    );
    expect(manifest["sap.app"].id).toBe("com.company.app");
    expect(manifest["monx.deployment"].bsp).toBe("ZMONX_APP");
    expect(ws.files.some((f) => f.path === "agent.py")).toBe(false);
  });
  it("requires PFCG restrictions for a capability with a write action", () => {
    expect(() =>
      createModuleWorkspace("capability", {
        ...empty,
        name: "Yetenek",
        description: "Kullanıcı tanımı",
        target: "Tetikleme",
        provider: "ZCL_MONX",
        method: "EXECUTE",
      }),
    ).toThrow(/PFCG/);
    const ws = createModuleWorkspace("capability", {
      ...empty,
      name: "Yetenek",
      description: "Kullanıcı tanımı",
      target: "Tetikleme",
      provider: "ZCL_MONX",
      method: "EXECUTE",
      role: "Z_MONX_USER",
    });
    const value = JSON.parse(ws.files[0].content);
    expect(value.sap_action.approval_required).toBe(true);
    expect(value.pfcg_roles).toEqual(["Z_MONX_USER"]);
  });
  it("stores agent trigger and owner in the manifest", () => {
    const ws = createModuleWorkspace("agent", {
      ...empty,
      name: "Yeni ajan",
      owner: "Geliştirici",
      trigger: "cron",
      schedule: "*/5 * * * *",
    });
    const manifest = parse(
      ws.files.find((f) => f.path === "monx.agent.yaml")!.content,
    );
    expect(manifest.trigger).toEqual({ type: "cron", schedule: "*/5 * * * *" });
    expect(manifest.permissions.sap_actions).toEqual([]);
  });
});

describe("agent from a Fiori template", () => {
  const template = {
    id: "a".repeat(32),
    title: "Mal girişi geciken siparişler",
    description: "Teslim tarihi geçmiş, mal girişi olmayan kalemler",
    trigger: "cron" as const,
    schedule: "0 8 * * 1-5",
    event: "",
    note: "Satınalma grubu bazında e-posta",
    sourceId: "demo-17",
    status: "new" as const,
    sentBy: "DANISMAN1",
    sentAt: "2026-11-17T08:00:00Z",
    takenBy: null,
    takenAt: null,
    returnedNote: null,
    spec: { blocks: [{ type: "query", source: "EKPO/EKET" }] },
  };
  it("takes the name, owner and schedule, and keeps the design as sent", async () => {
    const { createAgentFromTemplate } = await import("./module-domain");
    const ws = createAgentFromTemplate(template);
    expect(ws.mode).toBe("agent");
    const manifest = parse(ws.files.find((f) => f.path === "monx.agent.yaml")!.content);
    expect(manifest.name).toBe("mal-girisi-geciken-siparisler");
    expect(manifest.owner).toBe("DANISMAN1");
    expect(manifest.trigger).toEqual({ type: "cron", schedule: "0 8 * * 1-5" });
    expect(manifest.handoff.id).toBe(template.id);
    const design = JSON.parse(ws.files.find((f) => f.path === "design.json")!.content);
    expect(design.spec).toEqual(template.spec);
    expect(ws.files.find((f) => f.path === "README.md")!.content).toContain("Satınalma grubu bazında e-posta");
  });
  it("an event trigger goes to the manifest", async () => {
    const { createAgentFromTemplate } = await import("./module-domain");
    const ws = createAgentFromTemplate({ ...template, trigger: "event", schedule: "", event: "sap.po.late" });
    expect(parse(ws.files.find((f) => f.path === "monx.agent.yaml")!.content).trigger).toEqual({
      type: "event",
      event: "sap.po.late",
    });
  });
  it("a template sent from a Fiori user template keeps the request and the steps described in words", async () => {
    const { createAgentFromTemplate } = await import("./module-domain");
    const ws = createAgentFromTemplate({
      ...template,
      request: "Her sabah geciken kalemleri alıcıya e-postayla gönder.",
      templateId: "tpl_0123456789abcdef0123",
      specFormat: "monx.agent/1",
      spec: {
        schema: "monx.agent/1",
        nodes: [
          { id: "s", type: "start", props: {} },
          { id: "ask", type: "request", name: "Performans", props: { text: "Tedarikçinin teslim performansına bak" } },
          { id: "empty", type: "request", name: "Boş", props: { text: "  " } },
        ],
      },
    });
    const readme = ws.files.find((f) => f.path === "README.md")!.content;
    expect(readme).toContain("## İstek\nHer sabah geciken kalemleri alıcıya e-postayla gönder.");
    expect(readme).toContain("- **Performans**: Tedarikçinin teslim performansına bak");
    expect(readme).not.toContain("**Boş**");
    const manifest = parse(ws.files.find((f) => f.path === "monx.agent.yaml")!.content);
    expect(manifest.handoff.templateId).toBe("tpl_0123456789abcdef0123");
    const design = JSON.parse(ws.files.find((f) => f.path === "design.json")!.content);
    expect(design.request).toBe("Her sabah geciken kalemleri alıcıya e-postayla gönder.");
    expect(design.templateId).toBe("tpl_0123456789abcdef0123");
  });
  it("a design without request blocks has no such section", async () => {
    const { createAgentFromTemplate } = await import("./module-domain");
    const readme = createAgentFromTemplate(template).files.find((f) => f.path === "README.md")!.content;
    expect(readme).not.toContain("Sözle tarif edilen adımlar");
    expect(readme).not.toContain("## İstek");
  });
});

describe("applyCodegen", () => {
  it("puts the brain's agent.py, permissions and to-dos into the code agent", () => {
    const ws = createModuleWorkspace("agent", { ...empty, name: "Sipariş özeti", owner: "FA" });
    applyCodegen(ws, {
      files: { "agent.py": "def main():\n    return 1\n" },
      permissions: { sap_read: ["EKKO"], sap_actions: ["siparis-basligi"] },
      trigger: { type: "cron", schedule: "0 8 * * 1-5" },
      todo: ["Rapor: dosya henüz üretilmiyor"],
    });
    const file = (p: string) => ws.files.find((f) => f.path === p)!.content;
    expect(file("agent.py")).toContain("def main()");
    const data = parse(file("monx.agent.yaml"));
    expect(data.permissions.sap_read).toEqual(["EKKO"]);
    expect(data.permissions.sap_actions).toEqual(["siparis-basligi"]);
    expect(data.trigger).toEqual({ type: "cron", schedule: "0 8 * * 1-5" });
    expect(file("README.md")).toContain("## Yapılacaklar");
  });
});

describe("updateFromTemplate", () => {
  it("brings a new version into the code agent as a proposal, keeping the developer's code for review", () => {
    const ws = createModuleWorkspace("agent", { ...empty, name: "furkan test2", owner: "FA" });
    ws.files.find((f) => f.path === "agent.py")!.content = "def main():\n    return 'benim kodum'\n";
    const p = updateFromTemplate(ws, {
      id: "h2", title: "furkan test2", description: "", trigger: "cron", schedule: "46 * * * *", event: "", note: "",
      sourceId: "template:tpl_1", status: "taken", sentBy: "ISBIRIMI", sentAt: "2026-11-19T12:19:14Z", takenBy: "FA",
      takenAt: null, returnedNote: null, version: 2, changes: ["Takvim: yok → 46 * * * *"], spec: { nodes: [] },
    }, { files: { "agent.py": "def main():\n    return 'yeni'\n" }, permissions: { sap_read: ["EKKO"], sap_actions: [] },
      trigger: { type: "cron", schedule: "46 * * * *" }, todo: [] });
    const code = p.changes.find((c) => c.path === "agent.py")!;
    expect(code.before).toContain("benim kodum");            // shown as a diff, nothing overwritten yet
    expect(code.after).toContain("yeni");
    expect(p.changes.find((c) => c.path === "README.md")!.after).toContain("## Version 2");
    expect(p.workspace?.id).toBe(ws.id);
    expect(ws.files.find((f) => f.path === "agent.py")!.content).toContain("benim kodum");
  });
});

describe("codegenSpec", () => {
  const base = { id: "h", title: "t", description: "", trigger: "manual" as const, schedule: "", event: "", note: "",
    sourceId: "", status: "new" as const, sentBy: "X", sentAt: "2026-11-20T08:00:00Z", takenBy: null, takenAt: null,
    returnedNote: null };
  it("sends flows and sketches to the brain's code generator, nothing else", () => {
    expect(codegenSpec({ ...base, specFormat: "monx.agent/1", spec: { nodes: [] } })).toEqual({ nodes: [] });
    expect(codegenSpec({ ...base, specFormat: "monx.sketch/1", spec: { nodes: [] } }))
      .toEqual({ nodes: [], schema: "monx.sketch/1" });       // the brain tells a sketch by its schema
    expect(codegenSpec({ ...base, specFormat: "demo-flow/1", spec: { nodes: [] } })).toBeNull();
    expect(codegenSpec({ ...base, specFormat: "monx.sketch/1", spec: {} })).toBeNull();
  });
});

describe("flowSummary (26 Nov 2026)", () => {
  it("says what a drawn agent does when its request has no description", async () => {
    const { flowSummary } = await import("./module-domain");
    expect(flowSummary({ nodes: [
      { id: "start", type: "start", name: "Her iş günü 08:30" }, { id: "read", type: "sap_read", name: "VBAK'tan oku" },
      { id: "n1", type: "note", name: "Not" }, { id: "end", type: "end", name: "Bitti" },
    ] })).toBe("Her iş günü 08:30 → VBAK'tan oku");
  });
});

describe("mail trigger from the canvas", () => {
  it("applyCodegen writes the mail trigger into monx.agent.yaml", async () => {
    const { applyCodegen, createModuleWorkspace } = await import("./module-domain.ts");
    const { parse } = await import("yaml");
    const ws = createModuleWorkspace("agent", { name: "Sipariş ajanı", description: "d", owner: "FA-0021",
      trigger: "manual", schedule: "" } as any);
    applyCodegen(ws, { files: { "agent.py": "def main():\n    return 1\n" }, permissions: { sap_read: ["KNA1"], sap_actions: [] },
      trigger: { type: "mail", address: "+siparis" }, todo: [] });
    const yaml = parse(ws.files.find((f) => f.path === "monx.agent.yaml")!.content);
    expect(yaml.trigger).toEqual({ type: "mail", address: "+siparis" });
    expect(yaml.permissions.sap_read).toEqual(["KNA1"]);
  });
});
