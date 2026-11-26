import { describe, expect, it } from "vitest";
import { ddicCreateXml, ddicSource, mergeDdicDocument } from "./adt-ddic.ts";

/** monX's dictionary definitions in Eclipse's (ADT's) forms; checked live on MBP-100 on 26 Nov 2026. */
describe("dictionary objects through ADT", () => {
  it("a table becomes its DDL source: keys not null, amount and quantity with their reference annotations", async () => {
    const asked: string[] = [];
    const source = await ddicSource("TABL", "ZSD_ORDERS", {
      description: "Sipariş's kopyası", delivery_class: "C",
      fields: [
        { name: "MANDT", data_element: "MANDT", key: true },
        { name: "VBELN", data_element: "VBELN_VA", key: true },
        { name: "NETWR", data_element: "NETWR_AK", ref_table: "ZSD_ORDERS", ref_field: "WAERK" },
        { name: "WAERK", data_element: "WAERK" },
        { name: "MENGE", type: "QUAN", length: 13, decimals: 3, ref_table: "ZSD_ORDERS", ref_field: "MEINS" },
        { name: "MEINS", data_element: "MEINS", not_null: true },
        { name: "NOTE", type: "STRING" },
      ],
    }, async (de) => { asked.push(de); return "CURR"; });
    expect(source).toBe([
      "@EndUserText.label : 'Sipariş''s kopyası'",
      "@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE",
      "@AbapCatalog.tableCategory : #TRANSPARENT",
      "@AbapCatalog.deliveryClass : #C",
      "@AbapCatalog.dataMaintenance : #RESTRICTED",
      "define table zsd_orders {",
      "  key mandt : mandt not null;",
      "  key vbeln : vbeln_va not null;",
      "  @Semantics.amount.currencyCode : 'zsd_orders.waerk'",
      "  netwr     : netwr_ak;",
      "  waerk     : waerk;",
      "  @Semantics.quantity.unitOfMeasure : 'zsd_orders.meins'",
      "  menge     : abap.quan(13,3);",
      "  meins     : meins not null;",
      "  note      : abap.string(0);",
      "",
      "}",
    ].join("\n"));
    expect(asked).toEqual(["NETWR_AK"]);         // only a data element with a reference is asked about
  });

  it("a structure has no table annotations and no not null", async () => {
    const source = await ddicSource("STRU", "ZSD_S", { description: "Yapı", fields: [{ name: "ID", type: "NUMC", length: 10, key: true }] },
      async () => "");
    expect(source).toContain("define structure zsd_s {");
    expect(source).not.toContain("tableCategory");
    expect(source).toContain("  key id : abap.numc(10);");
  });

  it("a new object's document carries name, description and package only", () => {
    expect(ddicCreateXml("DOMA", "zsd_dm", "Durum <A>", "$tmp")).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><doma:domain xmlns:doma="http://www.sap.com/dictionary/domain" ' +
      'xmlns:adtcore="http://www.sap.com/adt/core" adtcore:description="Durum &lt;A&gt;" adtcore:name="ZSD_DM" ' +
      'adtcore:type="DOMA/DD"><adtcore:packageRef adtcore:name="$TMP"/></doma:domain>');
  });

  it("a domain: SAP's document keeps its language and settings; description, type and fixed values are monX's", () => {
    const sap = '<?xml version="1.0" encoding="utf-8"?><doma:domain adtcore:masterLanguage="TR" adtcore:name="ZSD_DM" ' +
      'adtcore:language="TR" xmlns:doma="http://www.sap.com/dictionary/domain"><atom:link href="versions"/>' +
      '<adtcore:packageRef adtcore:name="$TMP" adtcore:description="Temporary Objects"/><doma:content><doma:typeInformation>' +
      "<doma:datatype/><doma:length>000000</doma:length><doma:decimals>000000</doma:decimals></doma:typeInformation>" +
      "<doma:outputInformation><doma:length>000000</doma:length><doma:conversionExit>ALPHA</doma:conversionExit></doma:outputInformation>" +
      "<doma:valueInformation><doma:fixValues/></doma:valueInformation></doma:content></doma:domain>";
    const xml = mergeDdicDocument("DOMA", sap, { description: "Durum", datatype: "char", length: 1,
      fixed_values: [{ value: "A", description: "Açık" }] });
    expect(xml).toContain('<doma:domain adtcore:description="Durum" adtcore:masterLanguage="TR"');
    expect(xml).toContain('adtcore:description="Temporary Objects"');           // the package's own description stays
    expect(xml).toContain("<doma:datatype>CHAR</doma:datatype><doma:length>000001</doma:length>");
    expect(xml).toContain("<doma:outputInformation><doma:length>000000</doma:length><doma:conversionExit>ALPHA</doma:conversionExit>");
    expect(xml).toContain("<doma:fixValue><doma:position>0001</doma:position><doma:low>A</doma:low><doma:high/><doma:text>Açık</doma:text></doma:fixValue>");
    expect(xml).not.toContain("atom:link");
  });

  it("a data element on a domain, and a table type's row and key", () => {
    const dtel = mergeDdicDocument("DTEL", '<blue:wbobj adtcore:description="eski" adtcore:name="ZDE"><dtel:dataElement>' +
      "<dtel:typeKind>predefinedAbapType</dtel:typeKind><dtel:typeName/><dtel:dataType>CHAR</dtel:dataType>" +
      "<dtel:shortFieldLabel/><dtel:searchHelp>ZSH</dtel:searchHelp></dtel:dataElement></blue:wbobj>",
    { description: "yeni", domain: "zdm", labels: { short: "Kısa" } });
    expect(dtel).toContain('adtcore:description="yeni"');
    expect(dtel).toContain("<dtel:typeKind>domain</dtel:typeKind><dtel:typeName>ZDM</dtel:typeName><dtel:dataType/>");
    expect(dtel).toContain("<dtel:shortFieldLabel>Kısa</dtel:shortFieldLabel><dtel:searchHelp>ZSH</dtel:searchHelp>");
    const ttyp = mergeDdicDocument("TTYP", '<ttyp:tableType adtcore:name="ZTT"><ttyp:rowType><ttyp:typeKind>predefinedAbapType</ttyp:typeKind>' +
      "<ttyp:typeName/></ttyp:rowType><ttyp:accessType>standard</ttyp:accessType><ttyp:primaryKey><ttyp:definition>standard</ttyp:definition>" +
      "<ttyp:kind>nonUnique</ttyp:kind></ttyp:primaryKey></ttyp:tableType>",
    { description: "Satırlar", row_type: "zsd_s", access: "H", key_def: "K" });
    expect(ttyp).toContain("<ttyp:typeKind>dictionaryType</ttyp:typeKind><ttyp:typeName>ZSD_S</ttyp:typeName>");
    expect(ttyp).toContain("<ttyp:accessType>hashed</ttyp:accessType>");
    expect(ttyp).toContain("<ttyp:definition>rowType</ttyp:definition><ttyp:kind>unique</ttyp:kind>");
  });
});
