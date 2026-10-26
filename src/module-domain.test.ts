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
