import { describe, it, expect } from "vitest";
import { createModuleWorkspace, empty } from "./module-domain";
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
    source_id: "demo-17",
    status: "new" as const,
    sent_by: "DANISMAN1",
    sent_at: "2026-11-17T08:00:00Z",
    taken_by: null,
    taken_at: null,
    returned_note: null,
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
    expect(manifest.template.id).toBe(template.id);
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
});
