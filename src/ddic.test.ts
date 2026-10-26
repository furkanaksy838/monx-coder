import { describe, expect, it } from "vitest";
import { checkDraft, ddicJson, type DdicDefinition, type DdicDraft } from "./DdicView";
import { ddicWriteForm } from "../server/sap-repository";

const dtel: DdicDefinition = {
  kind: "DTEL", name: "ZDENEME2", type: "DTEL/DE", description: "deneme", package: "ZFURKAN",
  packageDescription: "", version: "active", responsible: "FA-0021", createdBy: "FA-0021",
  changedBy: "FA-0021", changedAt: "", masterLanguage: "TR",
  dataElement: {
    typeKind: "predefinedAbapType", typeName: "", dataType: "CHAR", length: 10, decimals: 0,
    labels: {
      short: { text: "deneme", length: 6, maxLength: 10 },
      medium: { text: "deneme", length: 6, maxLength: 20 },
      long: { text: "deneme", length: 6, maxLength: 40 },
      heading: { text: "deneme", length: 6, maxLength: 55 },
    },
    searchHelp: "", searchHelpParameter: "", parameterId: "", defaultComponentName: "", changeDocument: false,
  },
};
const draft: DdicDraft = {
  description: "deneme", typeMode: "builtin", domain: "", refName: "", refKind: "", dataType: "CHAR", length: 10, decimals: 0,
  labels: { short: "deneme", medium: "deneme", long: "deneme", heading: "deneme" }, fixedValues: [],
};

describe("SE11 screen definition", () => {
  it("writes an unchanged object exactly as the server reads it, so the diff stays empty", () => {
    expect(ddicJson(dtel, draft)).toBe(JSON.stringify(ddicWriteForm(dtel as any), null, 2));
  });
  it("applies the write service's rules: length only grows, labels fit their maximum", () => {
    expect(checkDraft(dtel, { ...draft, dataType: "NUMC" }).join()).toContain("Teknik tip değişir");
    expect(checkDraft(dtel, draft)).toEqual([]);
    expect(checkDraft(dtel, { ...draft, length: 8 }).join()).toContain("yalnız artırılabilir");
    expect(checkDraft(dtel, { ...draft, labels: { ...draft.labels, short: "çok uzun etiket" } }).join()).toContain("Short");
    expect(checkDraft(dtel, { ...draft, description: " " }).join()).toContain("Kısa tanım");
  });
  it("reads the entered domain from SAP before it can be used, and keeps an existing type", () => {
    const toDomain: DdicDraft = { ...draft, typeMode: "domain", domain: "ZSTATUS" };
    expect(checkDraft(dtel, toDomain).join()).toContain("doğrulanmadı");
    expect(checkDraft(dtel, toDomain, null).join()).toContain("SAP'de yok");
    const found = { name: "ZSTATUS", description: "Durum", dataType: "CHAR", length: 1, decimals: 0 };
    // CHAR 10 → a CHAR 1 domain shortens the field: refused like SE11 would need a conversion.
    expect(checkDraft(dtel, toDomain, found).join()).toContain("yalnız artırılabilir");
    // Same technical type (CHAR 10): the domain may be assigned.
    expect(checkDraft(dtel, toDomain, { ...found, length: 10 })).toEqual([]);
    // Another type: refused, tables would need a conversion.
    expect(checkDraft(dtel, toDomain, { ...found, dataType: "NUMC", length: 10 }).join()).toContain("Teknik tip değişir");
    expect(JSON.parse(ddicJson(dtel, toDomain))).toEqual({ description: "deneme", domain: "ZSTATUS", labels: draft.labels });
  });
  it("keeps a domain-typed data element unchanged when only labels change", () => {
    const byDomain: DdicDefinition = { ...dtel, dataElement: { ...dtel.dataElement!, typeKind: "domain", typeName: "ZSTATUS" } };
    const labels = { ...draft, typeMode: "domain" as const, domain: "ZSTATUS", labels: { ...draft.labels, short: "Durum" } };
    expect(checkDraft(byDomain, labels)).toEqual([]);
  });
  it("rejects duplicate or too long fixed values of a domain", () => {
    const doma: DdicDefinition = {
      ...dtel, kind: "DOMA", dataElement: undefined,
      domain: { dataType: "CHAR", length: 1, decimals: 0, outputLength: 1, conversionExit: "", signed: false, lowercase: false, valueTable: "", fixedValues: [] },
    };
    const errors = checkDraft(doma, { ...draft, length: 1, fixedValues: [{ value: "A", description: "" }, { value: "A", description: "" }, { value: "BB", description: "" }] });
    expect(errors.join()).toContain("iki kez");
    expect(errors.join()).toContain("uzun");
  });
});

describe("SE11 Create", async () => {
  const { newDdicDefinition } = await import("./DdicView");
  it("creates a data element by domain, after the domain is read from SAP", () => {
    const def = newDdicDefinition("DTEL", "zdenem5");
    const create: DdicDraft = { ...draft, typeMode: "domain", domain: "ZDO_DENEME", description: "deneme" };
    expect(checkDraft(def, create).join()).toContain("doğrulanmadı");
    const found = { name: "ZDO_DENEME", description: "test", dataType: "CHAR", length: 10, decimals: 0 };
    expect(checkDraft(def, create, found)).toEqual([]);
    expect(JSON.parse(ddicJson(def, create))).toEqual({ description: "deneme", domain: "ZDO_DENEME", labels: draft.labels });
  });
  it("refuses non-customer names and a domain without a valid type", () => {
    expect(checkDraft(newDdicDefinition("DTEL", "MATNR2"), { ...draft }).join()).toContain("Z ya da Y");
    const doma = newDdicDefinition("DOMA", "ZDO_X");
    expect(checkDraft(doma, { ...draft, dataType: "XXXX" }).join()).toContain("Geçersiz veri tipi");
    expect(checkDraft(doma, { ...draft, dataType: "CHAR", length: 4 })).toEqual([]);
  });
});

describe("reference types (TYPE REF TO)", async () => {
  const { REFERENCE_WRITE_SUPPORTED } = await import("./DdicView");
  const refDtel: DdicDefinition = {
    ...dtel, name: "ZREF_TEST",
    dataElement: { ...dtel.dataElement!, typeKind: "refToClifType", typeName: "ZCL_MONX_TEST_HELPER", dataType: "", length: 0 },
  };
  it("writes an unchanged reference-typed data element exactly as the server reads it", () => {
    const unchanged: DdicDraft = { ...draft, typeMode: "refType", refName: "ZCL_MONX_TEST_HELPER", dataType: "", length: 0 };
    expect(ddicJson(refDtel, unchanged)).toBe(JSON.stringify(ddicWriteForm(refDtel as any), null, 2));
    const builtin: DdicDefinition = { ...dtel, dataElement: { ...dtel.dataElement!, typeKind: "refToPredefinedAbapType", dataType: "STRING", length: 0 } };
    const asStored: DdicDraft = { ...draft, typeMode: "refBuiltin", dataType: "STRG", length: 0 };
    expect(ddicJson(builtin, asStored)).toBe(JSON.stringify(ddicWriteForm(builtin as any), null, 2));
  });
  it("checks the referenced type in SAP and keeps writes closed until YCL_MONX_DEV supports them", () => {
    const toClass: DdicDraft = { ...draft, typeMode: "refType", refName: "ZCL_X" };
    expect(checkDraft(dtel, toClass).join()).toContain("doğrulanmadı");
    expect(checkDraft(dtel, toClass, undefined, null).join()).toContain("bulunamadı");
    const found = checkDraft(dtel, toClass, undefined, { name: "ZCL_X", kind: "C", type: "CLAS/OC", description: "" });
    if (!REFERENCE_WRITE_SUPPORTED) expect(found.join()).toContain("YCL_MONX_DEV");
    // From CHAR 10 to a reference the field changes its technical type.
    expect(found.join()).toContain("Teknik tip değişir");
  });
});
