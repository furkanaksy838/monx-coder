import { describe, expect, it } from "vitest";
import {
  applyProposal,
  createWorkspace,
  parseWorkflow,
  parseWorkspace,
  safePath,
  validateLocal,
  workspaceFromWorkflow,
} from "./domain";
import type { CodeProposal, WorkflowDefinition } from "./contracts";

const workflow: WorkflowDefinition = {
  schemaVersion: 1,
  id: "flow-test",
  name: "Kullanıcı tanımı",
  nodes: [
    { id: "s", type: "start", label: "Başlangıç" },
    { id: "a", type: "agent", label: "Kullanıcı işlemi" },
    { id: "e", type: "end", label: "Bitiş" },
  ],
  edges: [
    { source: "s", target: "a" },
    { source: "a", target: "e" },
  ],
};
describe("workflow boundary", () => {
  it("preserves user workflow without inventing business actions or executable code", () => {
    const ws = workspaceFromWorkflow(workflow);
    expect(ws.name).toBe(workflow.name);
    expect(
      JSON.parse(ws.files.find((f) => f.path === "workflow.json")!.content),
    ).toEqual(workflow);
    expect(ws.files.find((f) => f.path === "agent.py")!.content).toContain(
      "NotImplementedError",
    );
    expect(
      ws.files.find((f) => f.path === "monx.agent.yaml")!.content,
    ).toContain("sap_actions: []");
  });
  it("rejects duplicate node IDs and dangling edges", () => {
    expect(() =>
      parseWorkflow({
        ...workflow,
        nodes: [...workflow.nodes, workflow.nodes[0]],
      }),
    ).toThrow();
    expect(() =>
      parseWorkflow({
        ...workflow,
        edges: [{ source: "s", target: "missing" }],
      }),
    ).toThrow();
  });
  it("rejects malformed restore files and traversal paths", () => {
    for (const path of [
      "../agent.py",
      "/etc/passwd",
      "C:/agent.py",
      "lib\\agent.py",
      "lib/../agent.py",
      "lib//agent.py",
    ])
      expect(safePath(path)).toBe(false);
    const ws = createWorkspace();
    ws.files[0].path = "../agent.py";
    expect(() => parseWorkspace(ws)).toThrow();
    expect(safePath("lib/agent.py")).toBe(true);
  });
});
describe("approval and optimistic edits", () => {
  it("rejects the entire proposal if any source file changed", () => {
    const ws = createWorkspace();
    const original = structuredClone(ws);
    const proposal: CodeProposal = {
      id: "p",
      summary: "Güncelleme",
      changes: [
        {
          path: "agent.py",
          before: ws.files[0].content,
          after: "def main():\n    return 1\n",
          language: "python",
        },
        {
          path: "README.md",
          before: "stale content",
          after: "new",
          language: "markdown",
        },
      ],
    };
    expect(() => applyProposal(ws, proposal)).toThrow(/değişmiş/);
    expect(ws).toEqual(original);
  });
  it("requires explicit absence for newly generated files and rejects duplicates", () => {
    const ws = createWorkspace();
    const change = {
      path: "lib/new.py",
      before: null,
      after: "value = 1\n",
      language: "python" as const,
    };
    expect(
      applyProposal(ws, { id: "p", summary: "Yeni modül", changes: [change] })
        .files,
    ).toHaveLength(ws.files.length + 1);
    expect(() =>
      applyProposal(ws, {
        id: "p",
        summary: "Tekrar",
        changes: [change, change],
      }),
    ).toThrow();
    expect(() =>
      applyProposal(ws, {
        id: "p",
        summary: "Geçersiz",
        changes: [{ ...change, path: "agent.py" }],
      }),
    ).toThrow();
  });
});
describe("truthful local validation", () => {
  it("reports incomplete manifest and unfinished Python instead of a passing test", () => {
    const results = validateLocal(createWorkspace());
    expect(
      results.some(
        (d) => d.severity === "error" && d.path === "monx.agent.yaml",
      ),
    ).toBe(true);
    expect(
      results.some((d) => d.severity === "warning" && d.path === "agent.py"),
    ).toBe(true);
    expect(results.some((d) => d.message.includes("backend"))).toBe(true);
  });
  it("accepts a mail trigger with its address (2 Dec 2026: publishing a mail agent failed with HTTP 400)", () => {
    const yaml = (trigger: string) => ["name: siparis", "owner: FA-0021", "system_roles: [dev]", trigger,
      "budget: {tokens_per_run: 1000, timeout_s: 60}", "permissions: {sap_read: [KNA1], sap_actions: []}"].join("\n");
    const triggerError = (t: string) => {
      const ws = createWorkspace("Ajan", "agent");
      ws.files.find((f) => f.path === "monx.agent.yaml")!.content = yaml(t);
      return validateLocal(ws).some((d) => d.message === "Geçerli tetikleyici tanımı zorunlu.");
    };
    expect(triggerError("trigger: {type: mail, address: '+siparis'}")).toBe(false);
    expect(triggerError("trigger: {type: mail}")).toBe(true);
    expect(triggerError("trigger: {type: schedule, schedule: '0 8 * * 1-5'}")).toBe(false);
    expect(triggerError("trigger: {type: webhook}")).toBe(true);
  });
  it("reports invalid JSON from an editable file", () => {
    const ws = createWorkspace("Uygulama", "fiori");
    ws.files[0].content = "{invalid";
    expect(
      validateLocal(ws).some(
        (d) => d.severity === "error" && d.path === "webapp/manifest.json",
      ),
    ).toBe(true);
  });
});

describe("SAP enhancement baseline", async () => {
  const { enhancementInfo, normalizeSource, sourceHash, withEnhancementWrite } =
    await import("./domain");
  it("ignores CRLF and trailing blanks that SAP does not store", async () => {
    expect(normalizeSource("A  \r\nB\r\n\r\n")).toBe("A\nB");
    expect(await sourceHash("A  \r\nB\n")).toBe(await sourceHash("A\nB"));
    expect(await sourceHash("A\nB")).not.toBe(await sourceHash("A\nC"));
  });
  it("reads and updates the write target only for opened enhancements", () => {
    const meta = {
      kind: "ENHO",
      name: "ZENH",
      packageName: "$TMP",
      hooks: [{ path: "ZENH.abap", fullName: "\PR:Z\EI", baselineHash: "old" }],
    };
    const ws: any = {
      schemaVersion: 1,
      id: "x",
      name: "ZENH",
      mode: "sap",
      files: [
        { path: "ZENH.abap", language: "abap", content: "WRITE 1." },
        { path: "sap-object.json", language: "json", content: JSON.stringify(meta) },
      ],
    };
    expect(enhancementInfo(ws)?.hooks[0].fullName).toBe("\PR:Z\EI");
    expect(enhancementInfo({ ...ws, files: [ws.files[0]] })).toBeNull();
    const saved = withEnhancementWrite(ws, "ZENH.abap", "inactive", false);
    expect(enhancementInfo(saved)?.hooks[0]).toMatchObject({
      baselineHash: "old",
      savedHash: "inactive",
    });
    const active = withEnhancementWrite(saved, "ZENH.abap", "new", true);
    expect(enhancementInfo(active)?.hooks[0].baselineHash).toBe("new");
    expect(enhancementInfo(active)?.hooks[0].savedHash).toBeUndefined();
  });
});

describe("monX brain program hash", () => {
  it("matches sap_tools.program_hash for the same draft", async () => {
    const { minraProgramHash } = await import("./domain");
    expect(
      await minraProgramHash("ZAA_TEST", "$TMP", "", "REPORT zaa_test.\r\nWRITE 1.\n"),
    ).toBe("66540b2a444df62d85ec425a255753f32e0fbd434fcb89e2105c4d3d9ef635bd");
  });
});

describe("forward navigation from ABAP source", async () => {
  const { navigationTarget } = await import("./domain");
  it("opens includes, function modules and customer objects, never keywords", () => {
    expect(navigationTarget("zaa_0004_top", "  INCLUDE zaa_0004_top.")).toEqual({ name: "ZAA_0004_TOP", type: "PROG/I" });
    expect(navigationTarget("Z_GET_DATA", "CALL FUNCTION 'Z_GET_DATA'")).toEqual({ name: "Z_GET_DATA", type: "FUGR/FF" });
    expect(navigationTarget("zcl_monx_test_helper", "DATA lo TYPE REF TO zcl_monx_test_helper.")).toEqual({ name: "ZCL_MONX_TEST_HELPER", type: "CLAS/OC" });
    expect(navigationTarget("zaa_0004_t001", "SELECT * FROM zaa_0004_t001")).toEqual({ name: "ZAA_0004_T001", type: "" });
    expect(navigationTarget("SELECT", "SELECT * FROM mara")).toBeUndefined();
    expect(navigationTarget("lv_matnr", "DATA lv_matnr TYPE matnr.")).toBeUndefined();
  });
});
describe("large sources", () => {
  it("keeps a program larger than 1 MB, up to 5 MB, in the working copy", () => {
    const ws = createWorkspace("Büyük program", "sap");
    ws.files[0].content = "* satır\n".repeat(250_000);          // about 2 MB
    expect(() => parseWorkspace(ws)).not.toThrow();
    ws.files[0].content = "x".repeat(5_000_001);
    expect(() => parseWorkspace(ws)).toThrow();
  });
});

describe("validateLocal in an SAP tab", () => {
  it("adds no generic backend / manifest notes (SAP checks the source itself)", () => {
    const ws = createWorkspace("ZTEST", "sap");
    expect(validateLocal(ws).filter((d) => d.severity === "info")).toEqual([]);
    expect(validateLocal(createWorkspace("Ajan", "agent")).some((d) => d.severity === "info")).toBe(true);
  });
});
