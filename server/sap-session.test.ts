import { describe, expect, it } from "vitest";
import {
  applyIdentity,
  establish,
  launchUrl,
  runWithSession,
  sessionFor,
  SESSION_COOKIE,
} from "./sap-session.ts";

const env = {
  MONX_SSO: "1",
  SAP_ODATA_METADATA_URL: "https://sap.example:44302/sap/opu/odata/sap/YMINRA_DATA_HANDLER_SRV/$metadata?sap-client=100",
  SAP_USER: "SHARED",
  SAP_PASSWORD: "never-used",
};
const TICKET = "AjQxMDMBABhYAEkATQBQAFIATwBWAEEANgA2ACAgAQAH";

function sap(status: number, body: object, cookies: string[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const respond = async (e: Record<string, string | undefined>, headers: Record<string, string>) => {
    calls.push({ url: e.SAP_ODATA_METADATA_URL!, headers });
    return { status, text: JSON.stringify(body), cookies };
  };
  return { respond, calls };
}

describe("SAP SSO session", () => {
  it("presents the one-time ticket to whoami and keeps the user's SAP session cookies", async () => {
    const { respond, calls } = sap(200, { user: "fa-0021" },
      ["SAP_SESSIONID_MBP_100=abc123; path=/; secure; HttpOnly", "sap-usercontext=sap-client=100; path=/"]);
    const session = await establish(env, TICKET, false, respond, AbortSignal.timeout(1000));
    expect(session.user).toBe("FA-0021");
    expect(calls[0].url).toBe("https://sap.example:44302/sap/bc/ymonx/v1/coder/whoami?sap-client=100");
    expect(calls[0].headers.MYSAPSSO2).toBe(TICKET);
    expect(session.cookies.get("SAP_SESSIONID_MBP_100")).toBe("abc123");
    expect(session.cookies.has("MYSAPSSO2")).toBe(false);          // one-time ticket is not reused
    expect(sessionFor(`${SESSION_COOKIE}=${session.id}`)?.user).toBe("FA-0021");
    expect(sessionFor(`${SESSION_COOKIE}=forged`)).toBeUndefined();
  });

  it("sends the user's cookies and never the shared password", async () => {
    const { respond } = sap(200, { user: "MCELEN" }, ["SAP_SESSIONID_MBP_100=s1; path=/"]);
    const session = await establish(env, TICKET, false, respond, AbortSignal.timeout(1000));
    const headers = runWithSession(session, () =>
      applyIdentity(env, { Authorization: "Basic xyz", Cookie: "sap-XSRF=t" }));
    expect(headers.Authorization).toBeUndefined();
    expect(headers.Cookie).toBe("SAP_SESSIONID_MBP_100=s1; sap-XSRF=t");
    expect(() => applyIdentity(env, { Authorization: "Basic xyz" })).toThrow("SSO_REQUIRED");
    expect(applyIdentity({ ...env, MONX_SSO: "0" }, { Authorization: "Basic xyz" }).Authorization).toBe("Basic xyz");
  });

  it("refuses a rejected ticket and a missing user", async () => {
    await expect(establish(env, TICKET, false, sap(401, {}, []).respond, AbortSignal.timeout(1000)))
      .rejects.toThrow("SSO_REJECTED_401");
    await expect(establish(env, TICKET, false, sap(200, { user: "" }, ["a=b"]).respond, AbortSignal.timeout(1000)))
      .rejects.toThrow("SSO_WHOAMI_INVALID");
    await expect(establish(env, "<script>", false, sap(200, {}, []).respond, AbortSignal.timeout(1000)))
      .rejects.toThrow("SSO_TICKET_INVALID");
  });

  it("keeps a domain-wide MYSAPSSO2 cookie (customer SSO) and builds the launch address", async () => {
    const session = await establish(env, TICKET, true, sap(200, { user: "ALI" }, []).respond, AbortSignal.timeout(1000));
    expect(session.cookies.get("MYSAPSSO2")).toBe(TICKET);
    expect(launchUrl(env)).toBe("https://sap.example:44302/sap/bc/ymonx/v1/coder/launch?sap-client=100");
  });
});
