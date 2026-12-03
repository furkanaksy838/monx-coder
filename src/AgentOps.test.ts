import { describe, expect, it } from "vitest";
import { changeText, lineDiff, sapObjectText, paramLines, sapValue, splitTitle } from "./AgentOps";

describe("Ajan işlemleri > Version'lar", () => {
  it("says what a version changed in one line", () => {
    expect(changeText({ first: true })).toBe("İlk version.");
    expect(changeText({})).toContain("version geçmişi başlamadan önce");
    expect(changeText({
      files: { changed: [{ path: "agent.py", added: 3, removed: 1 }], added: ["helpers.py"], removed: [] },
      sapActions: { added: ["satis-siparisi"], removed: [] },
      sapRead: { added: [], removed: ["MARA"] },
      trigger: { before: { type: "manual" }, after: { type: "mail" } },
    })).toBe("agent.py +3 −1 · helpers.py (yeni) · SAP işlemi: + satis-siparisi · SAP tablosu: − MARA · tetikleyici: manual → mail");
    expect(changeText({ files: { changed: [], added: [], removed: [] } })).toBe("Kod aynı; yalnız yeniden yayımlandı.");
  });

  it("names the SAP class and method behind an SAP içi ajan", () => {
    expect(sapObjectText({ kind: "action", actionId: "satis-siparisi", title: "Satış siparişi aç",
      name: "YCL_MONX_ACTION_SD", method: "CREATE_ORDER" })).toBe("Satış siparişi aç · YCL_MONX_ACTION_SD=>CREATE_ORDER");
    expect(sapObjectText({ kind: "action", actionId: "x" })).toContain("sınıf bilinmiyor");
    expect(sapObjectText({ kind: "table", name: "KNA1", use: "read" })).toBe("KNA1 (okur)");
    expect(sapObjectText({ kind: "program", name: "ZPROG", transport: "MBPK900728", package: "YMONX" }))
      .toBe("ZPROG · MBPK900728 · YMONX");
  });

  it("keeps the line diff of the Fark tab", () => {
    expect(lineDiff("a\nb", "a\nc").map((l) => l.kind)).toEqual([" ", "-", "+"]);
  });
});

describe("SAP işlem kaydı readability (Fiori object list)", () => {
  it("drops SAP's leading zeros and turns JSON rows into short lines", () => {
    expect(sapValue("0000000088")).toBe("88");
    expect(sapValue("ST")).toBe("ST");
    expect(paramLines('[{"UNIT":"","MATNR":"000000000000000211","QUANTITY":200}]')).toEqual(["Malzeme 211 · Miktar 200"]);
    expect(paramLines("20261215")).toEqual(["20261215"]);
  });
  it("splits the test mark and the long approval text off the title", () => {
    expect(splitTitle("[TEST] Satış siparişi taslağı onayı (Onaylanacak: Ford (FORDOTOSAN) siparişi)"))
      .toEqual({ title: "Satış siparişi taslağı onayı", detail: "Onaylanacak: Ford (FORDOTOSAN) siparişi" });
    expect(splitTitle("Satış siparişi aç")).toEqual({ title: "Satış siparişi aç", detail: "" });
  });
});
