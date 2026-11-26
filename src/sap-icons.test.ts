import { describe, expect, it } from "vitest";
import { sapKind, sapTypeIcon } from "./sap-icons";

describe("sap type icons", () => {
  it.each([
    ["PROG/P", "PROG", "document-text"],
    ["PROG/I", "INCL", "attachment-text-file"],
    ["CLAS/OC", "CLAS", "source-code"],
    ["FUGR/F", "FUGR", "folder-blank"],
    ["FUGR/FF", "FUNC", "fx"],
    ["TABL/DT", "TABL", "table-view"],
    ["TABL/DS", "STRU", "table-view"],
    ["DTEL/DE", "DTEL", "tag"],
    ["", "", "document"],
  ])("%s", (type, kind, icon) => {
    expect(sapKind(type)).toBe(kind);
    expect(sapTypeIcon(type)).toBe(icon);
  });
});
