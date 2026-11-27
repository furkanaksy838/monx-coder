import { describe, expect, it } from "vitest";
import { mergeDdlSource } from "./adt-ddic.ts";
import { functionKeepingInterface } from "./sap-repository.ts";

describe("mergeDdlSource (existing table through ADT)", () => {
  const current = [
    "@EndUserText.label : 'Eski'",
    "@AbapCatalog.enhancement.category : #EXTENSIBLE_CHARACTER_NUMERIC",
    "@AbapCatalog.tableCategory : #TRANSPARENT",
    "define table zt {",
    "  key mandt : mandt not null;",
    "  key ebeln : ebeln not null;",
    "  include zmis7004;",
    "",
    "}",
  ].join("\n");
  const generated = [
    "@EndUserText.label : 'Yeni'",
    "define table zt {",
    "  key mandt : mandt not null;",
    "  key ebeln : ebeln not null;",
    "  key ebelp : ebelp not null;",
    "  @Semantics.amount.currencyCode : 'zt.waers'",
    "  netwr     : netwr;",
    "  waers     : waers;",
    "",
    "}",
  ].join("\n");

  it("keeps SAP's lines and the include, adds only the new fields (a key after the last key)", () => {
    expect(mergeDdlSource(current, generated, "Yeni")).toBe([
      "@EndUserText.label : 'Yeni'",
      "@AbapCatalog.enhancement.category : #EXTENSIBLE_CHARACTER_NUMERIC",
      "@AbapCatalog.tableCategory : #TRANSPARENT",
      "define table zt {",
      "  key mandt : mandt not null;",
      "  key ebeln : ebeln not null;",
      "  key ebelp : ebelp not null;",
      "  include zmis7004;",
      "  @Semantics.amount.currencyCode : 'zt.waers'",
      "  netwr     : netwr;",
      "  waers     : waers;",
      "",
      "}",
    ].join("\n"));
  });

  it("changes nothing when every field is there and no description is given", () => {
    expect(mergeDdlSource(current, current)).toBe(current);
  });

  it("refuses a source it cannot read", () => {
    expect(() => mergeDdlSource("garbage", generated)).toThrow(/okunamadı/);
  });
});

describe("functionKeepingInterface (existing function module through ADT)", () => {
  const sap = [
    "FUNCTION z_fm",
    "  IMPORTING",
    "    VALUE(iv_x) TYPE i",
    "  EXPORTING",
    "    VALUE(ev_y) TYPE string.",
    "",
    "  ev_y = iv_x.",
    "ENDFUNCTION.",
  ].join("\n");

  it("puts SAP's FUNCTION statement over a body in SE37's form (interface comments dropped)", () => {
    const se37 = [
      "FUNCTION z_fm.",
      '*"----------------------------------------------------------------------',
      '*"*"Local interface:',
      '*"  IMPORTING',
      '*"     VALUE(IV_X) TYPE  I',
      '*"----------------------------------------------------------------------',
      "  ev_y = |{ iv_x * 2 }|.",
      "ENDFUNCTION.",
    ].join("\n");
    expect(functionKeepingInterface(sap, se37)).toBe([
      "FUNCTION z_fm",
      "  IMPORTING",
      "    VALUE(iv_x) TYPE i",
      "  EXPORTING",
      "    VALUE(ev_y) TYPE string.",
      "  ev_y = |{ iv_x * 2 }|.",
      "ENDFUNCTION.",
    ].join("\n"));
  });

  it("writes a source that has its own interface as it is", () => {
    const own = sap.replace("ev_y = iv_x.", "ev_y = iv_x + 1.");
    expect(functionKeepingInterface(sap, own)).toBe(own);
  });

  it("keeps a period inside a default value from ending the statement", () => {
    const withDefault = "FUNCTION z_fm\n  IMPORTING\n    iv_s TYPE string DEFAULT 'a.b'\n    iv_t TYPE i.\n  x = 1.\nENDFUNCTION.";
    expect(functionKeepingInterface(withDefault, "FUNCTION z_fm.\n  x = 2.\nENDFUNCTION.")).toBe(
      "FUNCTION z_fm\n  IMPORTING\n    iv_s TYPE string DEFAULT 'a.b'\n    iv_t TYPE i.\n  x = 2.\nENDFUNCTION.");
  });
});

describe("parseDataPreview", () => {
  it("turns SAP's column-wise answer into rows with labels", async () => {
    const { parseDataPreview } = await import("./sap-repository.ts");
    const xml = `<dataPreview:tableData xmlns:dataPreview="x"><dataPreview:name>T000</dataPreview:name><dataPreview:queryExecutionTime>0.21</dataPreview:queryExecutionTime>`
      + `<dataPreview:columns><dataPreview:metadata dataPreview:name="MANDT" dataPreview:type="C" dataPreview:description="Üst birim" dataPreview:keyAttribute="true" dataPreview:length="3"/><dataPreview:dataSet><dataPreview:data>000</dataPreview:data><dataPreview:data>100</dataPreview:data></dataPreview:dataSet></dataPreview:columns>`
      + `<dataPreview:columns><dataPreview:metadata dataPreview:name="MTEXT" dataPreview:type="C" dataPreview:description="Tanım" dataPreview:keyAttribute="false" dataPreview:length="25"/><dataPreview:dataSet><dataPreview:data>SAP &amp; Co</dataPreview:data><dataPreview:data/></dataPreview:dataSet></dataPreview:columns></dataPreview:tableData>`;
    expect(parseDataPreview(xml)).toEqual({
      name: "T000", seconds: 0.21,
      columns: [{ name: "MANDT", description: "Üst birim", type: "C", length: 3, key: true },
        { name: "MTEXT", description: "Tanım", type: "C", length: 25, key: false }],
      rows: [["000", "SAP & Co"], ["100", ""]],
    });
  });
});

describe("renamePlaces", () => {
  it("lists each place of the name per object, 1-based", async () => {
    const { renamePlaces } = await import("./sap-repository.ts");
    const xml = `<rename:renameRefactoring xmlns:rename="r"><rename:oldName>lv_total</rename:oldName><generic:genericRefactoring xmlns:generic="g"><generic:affectedObjects>`
      + `<generic:affectedObject adtcore:uri="/sap/bc/adt/programs/programs/zp/source/main" adtcore:type="PROG/P" adtcore:name="ZP"><generic:textReplaceDeltas>`
      + `<generic:textReplaceDelta><generic:rangeFragment>#start=8,9;end=8,17</generic:rangeFragment></generic:textReplaceDelta>`
      + `<generic:textReplaceDelta><generic:rangeFragment>#start=9,4;end=9,12</generic:rangeFragment></generic:textReplaceDelta>`
      + `</generic:textReplaceDeltas></generic:affectedObject></generic:affectedObjects></generic:genericRefactoring></rename:renameRefactoring>`;
    expect(renamePlaces(xml)).toEqual({ oldName: "lv_total", objects: [{ uri: "/sap/bc/adt/programs/programs/zp/source/main", name: "ZP", type: "PROG/P",
      places: [{ line: 8, start: 10, end: 18 }, { line: 9, start: 5, end: 13 }] }] });
  });
});
