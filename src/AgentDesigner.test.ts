import { describe, it, expect } from "vitest";
import { connect, newNode, readFields } from "./AgentDesigner";

describe("agent designer (SAP'deki ajanlar)", () => {
  it("a new block gets a free id and the props the validator expects", () => {
    const nodes = [newNode("sap_read", [])];
    expect(nodes[0]).toMatchObject({ id: "sap_read1", type: "sap_read", name: "SAP okuma", props: { maxRows: 100, filters: [] } });
    expect(newNode("sap_read", nodes).id).toBe("sap_read2");
    expect(newNode("end", []).props).toEqual({ outcome: "done", reason: "DONE" });
    expect(newNode("start", []).props).toEqual({ trigger: { manual: true } });
  });
  it("a port points at one block; choosing nothing removes the arrow", () => {
    let edges = connect([], "read", "found", "report");
    edges = connect(edges, "read", "found", "end");
    expect(edges).toEqual([{ from: "read", port: "found", to: "end" }]);
    expect(connect(edges, "read", "found", "")).toEqual([]);
  });
  it("fields of an SAP table come from the block's columns, of a catalog source from the registry", () => {
    expect(readFields({ source: "sap:EKPO", columns: { EBELN: { type: "id", label: "Belge" }, MENGE: { type: "quantity" } } }, null))
      .toEqual([{ name: "EBELN", label: "Belge", type: "id" }, { name: "MENGE", label: "MENGE", type: "quantity" }]);
    const reg: any = { datasources: { "demo.po_schedule": { fields: [{ name: "po", label: "Sipariş", type: "id", sap: "EBELN" }] } } };
    expect(readFields({ source: "demo.po_schedule" }, reg)).toEqual([{ name: "po", label: "Sipariş", type: "id" }]);
    expect(readFields({ source: "" }, reg)).toEqual([]);
  });
});
