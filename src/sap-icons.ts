/** The object kind of an ADT type ("PROG/P", "PROG/I", "FUGR/FF", "CLAS/OC", "TABL/DT"…): PROG, INCL, FUNC, CLAS… */
export function sapKind(type: string): string {
  const [main, sub = ""] = String(type || "").toUpperCase().split("/");
  if (main === "PROG" && sub === "I") return "INCL";
  if (main === "FUGR" && (sub === "FF" || sub === "FM")) return "FUNC";
  if (main === "TABL" && sub === "DS") return "STRU";
  return main;
}
const ICONS: Record<string, string> = {
  PROG: "document-text",
  INCL: "attachment-text-file",
  CLAS: "source-code",
  INTF: "source-code",
  FUGR: "folder-blank",
  FUNC: "fx",
  TABL: "table-view",
  STRU: "table-view",
  VIEW: "table-view",
  TTYP: "table-view",
  DTEL: "tag",
  DOMA: "tag",
  SHLP: "search",
  ENHO: "puzzle",
  MSAG: "message-popup",
  TRAN: "action",
  DEVC: "product",
};
/** The UI5 icon of an SAP object type in lists (Açtığım nesneler). */
export function sapTypeIcon(type: string): string {
  return ICONS[sapKind(type)] || "document";
}
