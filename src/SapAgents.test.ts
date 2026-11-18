import { describe, it, expect } from "vitest";
import { actionId, sigLabel } from "./SapAgents";

describe("SAP içi ajanlar", () => {
  it("a title gives the id SAP keeps (lower case, digits, dashes)", () => {
    expect(actionId("Olur Talebi Yarat")).toBe("olur-talebi-yarat");
    expect(actionId("Satınalma siparişi başlığı")).toBe("satinalma-siparisi-basligi");
    expect(actionId("  İzin / talep  ")).toBe("izin-talep");
  });
  it("structure and table parameters are labelled grup / liste", () => {
    expect(sigLabel({ name: "I_INPUT", kind: "importing", type: "ZOLUR_S", optional: false, elementary: false, abapType: "u" }))
      .toBe("grup · ZOLUR_S");
    expect(sigLabel({ name: "IT_X", kind: "importing", type: "ZT", optional: true, elementary: false, abapType: "h" }))
      .toBe("liste · ZT");
    expect(sigLabel({ name: "IV_D", kind: "importing", type: "D", optional: true, elementary: true, abapType: "D" })).toBe("D");
  });
});
