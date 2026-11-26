import { describe, expect, it } from "vitest";
import { ddicRows, isApplyIntent, lineCount, shortTabTitle, workcopyApplyObjects, workcopyFromWorkspace, workcopyWorkspace } from "./workcopy";
import { fixRequestText } from "./ChangeCard";

describe("ddicRows", () => {
  it("reads a structure's fields: data elements without length, built-in types with it", () => {
    const parsed = ddicRows(JSON.stringify({
      description: "Deneme structure",
      fields: [
        { name: "ID", type: "numc", length: 4 },
        { name: "AMOUNT", type: "curr", length: 13, decimals: 2 },
        { name: "WAERS", data_element: "waers" },
        { name: "MANDT", data_element: "MANDT", key: true },
      ],
    }));
    expect(parsed?.description).toBe("Deneme structure");
    expect(parsed?.rows).toEqual([
      { field: "id", type: "NUMC", length: "4", decimals: "", key: false },
      { field: "amount", type: "CURR", length: "13", decimals: "2", key: false },
      { field: "waers", type: "WAERS", length: "", decimals: "", key: false },
      { field: "mandt", type: "MANDT", length: "", decimals: "", key: true },
    ]);
  });
  it("reads a domain / data element's own type and a table type's row type", () => {
    expect(ddicRows('{"datatype":"char","length":10}')?.rows).toEqual([{ field: "", type: "CHAR", length: "10", decimals: "", key: false }]);
    expect(ddicRows('{"domain":"zdom","length":10}')?.rows[0]).toMatchObject({ type: "ZDOM", length: "" });
    expect(ddicRows('{"row_type":"zst"}')?.rows[0].type).toBe("ZST");
  });
  it("is null for ABAP source and unknown JSON", () => {
    expect(ddicRows("REPORT z.")).toBeNull();
    expect(ddicRows("[1,2]")).toBeNull();
    expect(ddicRows('{"x":1}')).toBeNull();
  });
});

describe("isApplyIntent", () => {
  it.each(["uygula", "Uygula", "UYGULA", "uygula.", "onayla", "ONAYLA!", "sap'ye yaz", "SAP'ye yaz", "SAP’ye uygula",
    "sapye yaz", "  sap'ye   uygula  "])("%s is an apply", (text) => expect(isApplyIntent(text)).toBe(true));
  it.each(["uygula ama önce kontrol et", "uygulama", "yaz", "bunu SAP'ye yazma", "", "onaylama"])(
    "%s is not", (text) => expect(isApplyIntent(text)).toBe(false));
});

describe("working copy tab", () => {
  const copy = {
    id: "11111111-2222-4333-8444-555555555555",
    summary: "Stok listesi",
    package: "$TMP",
    objects: [
      { type: "PROG", name: "ZSTOCK", title: "Stok", existing: false, source: "REPORT zstock.\r\nWRITE 1.\r\n" },
      { type: "STRU", name: "ZST", title: "Yapı", existing: true, base: "abc", content: "json", source: '{"fields":[]}' },
    ],
  };
  it("round-trips through the tab and keeps the id (the chat card finds its tab by it)", () => {
    const ws = workcopyWorkspace(copy);
    expect(ws.id).toBe(copy.id);
    const back = workcopyFromWorkspace(ws)!;
    expect(back.id).toBe(copy.id);
    expect(back.objects.map((o) => [o.name, o.content, o.existing])).toEqual([["ZSTOCK", "abap", false], ["ZST", "json", true]]);
  });
  it("gives Uygula LF source, the package and an existing object's base", () => {
    const objects = workcopyApplyObjects(copy);
    expect(objects[0]).toMatchObject({ kind: "N", package: "$TMP", source: "REPORT zstock.\nWRITE 1.\n" });
    expect(objects[0]).not.toHaveProperty("base");
    expect(objects[1]).toMatchObject({ kind: "E", base: "abc" });
  });
  it("counts lines without the trailing newline", () => {
    expect(lineCount("a\nb\n")).toBe(2);
    expect(lineCount("")).toBe(0);
  });
});

describe("fixRequestText", () => {
  it("lists SAP's errors with object and line", () => {
    const text = fixRequestText([{ name: "ZSTOCK", line: 12, message: "Feld X ist unbekannt." }, { name: "ZST", message: "Typ fehlt" }]);
    expect(text).toContain("- ZSTOCK satır 12: Feld X ist unbekannt.");
    expect(text).toContain("- ZST: Typ fehlt");
  });
});

describe("shortTabTitle", () => {
  const ws = (name: string, objects: string[] = []) => ({
    ...workcopyWorkspace({ id: "11111111-2222-4333-8444-555555555555", summary: "x", package: "$TMP",
      objects: objects.map((n) => ({ type: "PROG", name: n, title: "", existing: false, source: "" })) }),
    name,
  });
  it("shows the one object of a working copy", () => expect(shortTabTitle(ws("Çalışma kopyası: Rapor", ["ZREP"]))).toBe("ZREP"));
  it("drops the prefix and a repeated suffix", () => {
    expect(shortTabTitle(ws("Çalışma kopyası: Stok raporu çalışma kopyası", ["A", "B"]))).toBe("Stok raporu");
    expect(shortTabTitle(ws("Çalışma kopyası: Stok raporu", ["A", "B"]))).toBe("Stok raporu");
  });
  it("keeps other names", () => {
    expect(shortTabTitle({ schemaVersion: 1, id: "a", name: "ZPROG", mode: "sap", files: [] } as never)).toBe("ZPROG");
  });
});
