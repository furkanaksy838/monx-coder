import { describe, expect, it } from "vitest";
import { parseTransportCheck } from "./sap-repository.ts";

const wrap = (data: string) =>
  `<?xml version="1.0" encoding="utf-8"?><asx:abap version="1.0" xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA>${data}</DATA></asx:values></asx:abap>`;

describe("ADT transport check", () => {
  it("a program locked in an open request: that request, no question (answer of MBP/100)", () => {
    const info = parseTransportCheck(wrap(
      "<PGMID>LIMU</PGMID><OBJECT>REPS</OBJECT><OBJECTNAME>YMONO_AKT_P001</OBJECTNAME><DEVCLASS>YMONO_AKT</DEVCLASS>" +
      "<KORRFLAG>X</KORRFLAG><RESULT>S</RESULT><RECORDING/><MESSAGES/><REQUESTS/>" +
      "<LOCKS><CTS_OBJECT_LOCK><OBJECT_KEY><PGMID>LIMU</PGMID><OBJECT>REPS</OBJECT><OBJ_NAME>YMONO_AKT_P001</OBJ_NAME></OBJECT_KEY>" +
      "<LOCK_HOLDER><REQ_HEADER><TRKORR>MBPK900675</TRKORR><TRFUNCTION>K</TRFUNCTION><TRSTATUS>D</TRSTATUS>" +
      "<AS4USER>FA-0021</AS4USER><AS4TEXT>FURKAN DEVLOPMENTS</AS4TEXT></REQ_HEADER><REQ_ATTRS/>" +
      "<TASK_HEADERS><CTS_TASK_HEADER><TRKORR>MBPK900676</TRKORR><TRFUNCTION>S</TRFUNCTION><AS4USER>FA-0021</AS4USER></CTS_TASK_HEADER></TASK_HEADERS>" +
      "</LOCK_HOLDER></CTS_OBJECT_LOCK></LOCKS><TADIRDEVC>YMONO_AKT</TADIRDEVC>"));
    expect(info).toEqual({
      package: "YMONO_AKT",
      local: false,
      locked: { request: "MBPK900675", text: "FURKAN DEVLOPMENTS", owner: "FA-0021",
        tasks: [{ task: "MBPK900676", owner: "FA-0021" }] },
      requests: [],
      messages: [],
    });
  });

  it("a program in $TMP: local, nothing to record (answer of MBP/100)", () => {
    const info = parseTransportCheck(wrap(
      "<PGMID>LIMU</PGMID><OBJECT>REPS</OBJECT><OBJECTNAME>ZAB_PROG_0003</OBJECTNAME><DEVCLASS>$TMP</DEVCLASS>" +
      "<KORRFLAG/><RESULT>S</RESULT><RECORDING/><MESSAGES/><REQUESTS/><LOCKS/><TADIRDEVC>$TMP</TADIRDEVC>"));
    expect(info).toMatchObject({ package: "$TMP", local: true, requests: [] });
    expect(info.locked).toBeUndefined();
  });

  it("not locked yet: the user's modifiable requests to choose from, each once", () => {
    const req = (nr: string, text: string) =>
      `<CTS_REQUEST><REQ_HEADER><TRKORR>${nr}</TRKORR><AS4USER>FA-0021</AS4USER><AS4TEXT>${text}</AS4TEXT></REQ_HEADER></CTS_REQUEST>`;
    const info = parseTransportCheck(wrap(
      "<DEVCLASS>ZSD</DEVCLASS><KORRFLAG>X</KORRFLAG><RECORDING>X</RECORDING><LOCKS/>" +
      `<REQUESTS>${req("MBPK900700", "SD raporları")}${req("MBPK900711", "Fatura &amp; iade")}${req("MBPK900700", "SD raporları")}</REQUESTS>`));
    expect(info.local).toBe(false);
    expect(info.requests).toEqual([
      { request: "MBPK900700", text: "SD raporları", owner: "FA-0021" },
      { request: "MBPK900711", text: "Fatura & iade", owner: "FA-0021" },
    ]);
  });
});
