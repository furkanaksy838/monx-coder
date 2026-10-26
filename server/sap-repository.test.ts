import { describe, expect, it } from "vitest";
import {
  createSapRepository,
  parseCheckMessages,
  parseDdicDefinition,
  parsePreviewRows,
  parseUsageReferences,
  parseSapObjects,
  sameSapTarget,
  sourceLink,
} from "./sap-repository";
describe("read-only SAP repository", () => {
  it("reads actual object attributes and distinguishes source-supported types", () => {
    const result = parseSapObjects(
      '<adt:objectReferences xmlns:adt="urn:adt"><adt:objectReference adt:uri="/sap/bc/adt/programs/programs/z_example" adt:type="PROG/P" adt:name="Z_EXAMPLE" adt:packageName="$TMP" adt:description="Test"/><adt:objectReference adt:uri="/sap/bc/adt/vit/wb/object_type/wdynyc/object_name/Z_EXAMPLE" adt:type="WDYN/YC" adt:name="Z_EXAMPLE"/><adt:objectReference adt:uri="/sap/bc/adt/vit/wb/object_type/viewdv/object_name/Z_VIEW" adt:type="VIEW/DV" adt:name="Z_VIEW"/></adt:objectReferences>',
    );
    expect(result[0]).toMatchObject({
      name: "Z_EXAMPLE",
      type: "PROG/P",
      packageName: "$TMP",
      sourceAvailable: true,
    });
    expect(result[1].sourceAvailable).toBe(false);
    // Views have no source but open as a read-only display.
    expect(result[2].sourceAvailable).toBe(true);
  });
  it("reads ADT data preview rows column by column", () => {
    const rows = parsePreviewRows(
      '<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">' +
        '<dataPreview:columns><dataPreview:metadata dataPreview:name="FIELDNAME"/><dataPreview:dataSet><dataPreview:data>MATNR</dataPreview:data><dataPreview:data>WERKS</dataPreview:data></dataPreview:dataSet></dataPreview:columns>' +
        '<dataPreview:columns><dataPreview:metadata dataPreview:name="TEXT"/><dataPreview:dataSet><dataPreview:data>A &amp; B</dataPreview:data><dataPreview:data/></dataPreview:dataSet></dataPreview:columns>' +
        "</dataPreview:tableData>",
    );
    expect(rows).toEqual([
      { FIELDNAME: "MATNR", TEXT: "A & B" },
      { FIELDNAME: "WERKS", TEXT: "" },
    ]);
  });
  it("reads a data element and a domain into the SE11 view definition", () => {
    const dtel = parseDdicDefinition(
      '<?xml version="1.0"?><blue:wbobj adtcore:name="ZDENEME2" adtcore:type="DTEL/DE" adtcore:version="active" adtcore:description="deneme" adtcore:changedBy="FA-0021" xmlns:blue="b" xmlns:adtcore="a"><adtcore:packageRef adtcore:name="ZFURKAN" adtcore:description="FURKAN DEVELOPMENT"/><dtel:dataElement xmlns:dtel="d"><dtel:typeKind>predefinedAbapType</dtel:typeKind><dtel:typeName/><dtel:dataType>CHAR</dtel:dataType><dtel:dataTypeLength>000010</dtel:dataTypeLength><dtel:dataTypeDecimals>000000</dtel:dataTypeDecimals><dtel:shortFieldLabel>deneme</dtel:shortFieldLabel><dtel:shortFieldLength>06</dtel:shortFieldLength><dtel:shortFieldMaxLength>10</dtel:shortFieldMaxLength><dtel:changeDocument>false</dtel:changeDocument></dtel:dataElement></blue:wbobj>',
    );
    expect(dtel).toMatchObject({
      kind: "DTEL",
      name: "ZDENEME2",
      package: "ZFURKAN",
      version: "active",
      dataElement: { dataType: "CHAR", length: 10, decimals: 0, typeName: "" },
    });
    expect(dtel.dataElement!.labels.short).toEqual({ text: "deneme", length: 6, maxLength: 10 });
    const doma = parseDdicDefinition(
      '<doma:domain adtcore:name="ZSTAT" adtcore:type="DOMA/DD" xmlns:doma="x" xmlns:adtcore="a"><doma:content><doma:typeInformation><doma:datatype>CHAR</doma:datatype><doma:length>000001</doma:length><doma:decimals>000000</doma:decimals></doma:typeInformation><doma:outputInformation><doma:length>000001</doma:length><doma:conversionExit/><doma:lowercase>true</doma:lowercase></doma:outputInformation><doma:valueInformation><doma:fixValues><doma:fixValue><doma:low>A</doma:low><doma:high/><doma:text>Aktif</doma:text></doma:fixValue></doma:fixValues></doma:valueInformation></doma:content></doma:domain>',
    );
    expect(doma.domain).toMatchObject({
      dataType: "CHAR",
      length: 1,
      lowercase: true,
      fixedValues: [{ low: "A", high: "", text: "Aktif" }],
    });
  });
  it("lists the objects that use a data element, without packages and table fields", () => {
    const xml =
      '<usageReferences:usageReferenceResult numberOfResults="2" xmlns:usageReferences="u" xmlns:adtcore="a"><usageReferences:referencedObjects>' +
      '<usageReferences:referencedObject><usageReferences:adtObject adtcore:name="ZAA_0004_T001" adtcore:type="TABL/DT"/></usageReferences:referencedObject>' +
      '<usageReferences:referencedObject><usageReferences:adtObject adtcore:name="ZAA_0004" adtcore:type="DEVC/K"/></usageReferences:referencedObject>' +
      '<usageReferences:referencedObject><usageReferences:adtObject adtcore:name="STAJYER_ID" adtcore:type="TABL/DTF"/></usageReferences:referencedObject>' +
      '<usageReferences:referencedObject><usageReferences:adtObject adtcore:name="ZAA_0004_T001" adtcore:type="TABL/DT"/></usageReferences:referencedObject>' +
      "</usageReferences:referencedObjects></usageReferences:usageReferenceResult>";
    expect(parseUsageReferences(xml)).toEqual([{ name: "ZAA_0004_T001", type: "TABL/DT" }]);
    expect(parseUsageReferences('<usageReferences:usageReferenceResult numberOfResults="0"/>')).toEqual([]);
  });
  it("reads SE38-style syntax messages with line and column from an ADT check run", () => {
    const xml =
      '<chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun"><chkrun:checkReport chkrun:reporter="abapCheckRun"><chkrun:checkMessageList>' +
      '<chkrun:checkMessage chkrun:uri="/sap/bc/adt/programs/programs/zaa_0004_itab/source/main#start=7,20" chkrun:type="E" chkrun:shortText="Type &quot;ZZZ_NO_SUCH_TYPE&quot; is unknown."/>' +
      '<chkrun:checkMessage chkrun:uri="/sap/bc/adt/programs/includes/zaa_top/source/main#start=3,0" chkrun:type="W" chkrun:shortText="Unused &lt;variable&gt;"/>' +
      "</chkrun:checkMessageList></chkrun:checkReport></chkrun:checkRunReports>";
    expect(parseCheckMessages(xml)).toEqual([
      { severity: "error", message: 'Type "ZZZ_NO_SUCH_TYPE" is unknown.', line: 7, column: 21, uri: "/sap/bc/adt/programs/programs/zaa_0004_itab/source/main" },
      { severity: "warning", message: "Unused <variable>", line: 3, column: 1, uri: "/sap/bc/adt/programs/includes/zaa_top/source/main" },
    ]);
    expect(parseCheckMessages('<chkrun:checkRunReports xmlns:chkrun="x"/>')).toEqual([]);
    // An include checked in its main program reports its own uri with the context attached.
    const inInclude = parseCheckMessages(
      '<chkrun:checkMessage chkrun:uri="/sap/bc/adt/programs/includes/ymono_akt_p001_top/source/main?context=%2fsap%2fbc%2fadt%2fprograms%2fprograms%2fymono_akt_p001#start=8,31" chkrun:type="E" chkrun:shortText="Type &quot;LCL_MAIN&quot; is unknown."/>',
    );
    expect(inInclude[0]).toMatchObject({ line: 8, column: 32, uri: "/sap/bc/adt/programs/includes/ymono_akt_p001_top/source/main" });
  });
  it("treats an empty search answer as no hits, not as an SAP error", () => {
    expect(
      parseSapObjects(
        '<?xml version="1.0" encoding="utf-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"/>',
      ),
    ).toEqual([]);
    expect(() => parseSapObjects("<html>login</html>")).toThrow("geçerli nesne");
  });
  it("uses the metadata's plain-text source relation, even after an XML declaration", () => {
    expect(
      sourceLink(
        '<?xml version="1.0"?><p:program xmlns:p="urn:p"><a:link xmlns:a="urn:a" href="source/main" rel="http://www.sap.com/adt/relations/source" type="text/plain"/></p:program>',
      ),
    ).toBe("source/main");
    expect(() => sourceLink("<html>login</html>")).toThrow("kaynak bağlantısı");
  });
  it("selects a class's main include instead of local definitions or generated ABAP Doc", () => {
    expect(
      sourceLink(
        '<class:abapClass xmlns:class="urn:class" xmlns:source="urn:source"><class:include class:includeType="definitions" source:sourceUri="includes/definitions"/><class:include class:includeType="main" source:sourceUri="source/main"/></class:abapClass>',
      ),
    ).toBe("source/main");
  });
  it("rejects external origins and source links escaping the chosen object", () => {
    const base = new URL(
      "https://sap.example.test/sap/bc/adt/programs/programs/z_example/",
    );
    const prefix = base.pathname;
    expect(sameSapTarget("source/main", base, prefix).pathname).toBe(
      prefix + "source/main",
    );
    expect(() =>
      sameSapTarget("https://other.example.test/source", base, prefix),
    ).toThrow();
    expect(() =>
      sameSapTarget("../../../programrun/foo", base, prefix),
    ).toThrow();
    expect(() =>
      sameSapTarget(
        "https://user:secret@sap.example.test" + prefix + "source/main",
        base,
        prefix,
      ),
    ).toThrow();
  });
  it("never proxies arbitrary source URIs that were not returned by a search", async () => {
    const repository = createSapRepository({
      SAP_ODATA_METADATA_URL: "https://sap.example.test/metadata",
    });
    await expect(
      repository.open(
        "/sap/bc/adt/programs/programrun/z_example",
        new AbortController().signal,
      ),
    ).rejects.toThrow("önce SAP aramasında");
  });
});

describe("SE80 inactive objects", () => {
  it("keeps objects and drops transport requests", async () => {
    const { parseInactiveObjects } = await import("./sap-repository.ts");
    const xml = `<ioc:inactiveObjects xmlns:ioc="x" xmlns:adtcore="y">
      <ioc:entry><ioc:object><ioc:ref adtcore:uri="/sap/bc/adt/cts/transportrequests/mbpk900675" adtcore:type="/RQ" adtcore:name="MBPK900675"/></ioc:object></ioc:entry>
      <ioc:entry><ioc:object><ioc:ref adtcore:uri="/sap/bc/adt/programs/programs/zaa_x" adtcore:type="PROG/P" adtcore:name="ZAA_X" adtcore:packageName="$TMP"/></ioc:object></ioc:entry>
    </ioc:inactiveObjects>`;
    const objects = parseInactiveObjects(xml);
    expect(objects.map((o) => o.name)).toEqual(["ZAA_X"]);
    expect(objects[0].sourceAvailable).toBe(true);
  });
});
