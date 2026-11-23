import { describe, expect, it } from "vitest";
import { MonxCodeContext } from "./bridge";
import type { CodeProposal, SapActionRegistration, Workspace } from "../../../../../src/contracts";

const ws = (): Workspace => ({ schemaVersion: 1, id: "ws1", name: "PM", mode: "agent", files: [
  { path: "agent.py", content: "def main():\n    return 1\n", language: "python" },
  { path: "monx.agent.yaml", content: "name: pm\n", language: "yaml" },
] });

describe("chat proposals for the open workspace", () => {
  it("diffs the files against the workspace the chat saw and names its tab", () => {
    const c = new MonxCodeContext();
    const got: CodeProposal[] = [];
    c.onProposal((p) => got.push(p));
    c.setWorkspace(ws());
    const sent = ws();
    c.setWorkspace({ ...ws(), id: "other", mode: "sap" });          // the developer switched tabs meanwhile
    c.proposeFiles("main 2 döner", [{ path: "agent.py", content: "def main():\n    return 2\n" },
      { path: "README.md", content: "# PM\n" }], sent);
    expect(got).toHaveLength(1);
    expect(got[0].targetId).toBe("ws1");
    expect(got[0].changes[0]).toMatchObject({ path: "agent.py", before: "def main():\n    return 1\n", language: "python" });
    expect(got[0].changes[1]).toMatchObject({ path: "README.md", before: null, language: "markdown" });
  });

  it("refuses a path outside the workspace", () => {
    const c = new MonxCodeContext();
    c.setWorkspace(ws());
    expect(() => c.proposeFiles("x", [{ path: "../x.py", content: "" }])).toThrow();
  });

  it("passes an SAP içi ajan registration on with an event key", () => {
    const c = new MonxCodeContext();
    const got: SapActionRegistration[] = [];
    c.onRegistration((r) => got.push(r));
    c.proposeRegistration({ id: "pm-bakim-siparisi", title: "Bakım siparişi aç", descr: "", whenText: "",
      className: "YCL_MONX_ACTION_PM", methodName: "CREATE_ORDER", needsApproval: true, params: {} });
    expect(got[0].key).toBeTruthy();
    expect(got[0].className).toBe("YCL_MONX_ACTION_PM");
  });
});
