import { sapResponse } from "./sap-transport.ts";

function lowerKeys(value: any): any {
  if (Array.isArray(value)) return value.map(lowerKeys);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.toLowerCase(), lowerKeys(item)]));
  return value;
}
export class ODataActionError extends Error {
  readonly rc: number;
  readonly result: any;
  constructor(message: string, rc: number, result: any) { super(message); this.rc = rc; this.result = result; }
}
export function createODataClient(env: Record<string, string | undefined>) {
  return async (action: "list_objects" | "read_enho" | "select", data: Record<string, unknown>, signal: AbortSignal) => {
    const metadata = new URL(env.SAP_ODATA_METADATA_URL!);
    const root = new URL("./", metadata);
    root.searchParams.set("sap-client", metadata.searchParams.get("sap-client") || "100");
    const headers: Record<string, string> = { Accept: "application/json" };
    if (env.SAP_USER && env.SAP_PASSWORD) headers.Authorization = `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}`;
    const session = await sapResponse({ ...env, SAP_ODATA_METADATA_URL: root.href }, { ...headers, "x-csrf-token": "Fetch" }, signal);
    const token = session.headers["x-csrf-token"];
    if (session.status !== 200 || !token || token.toLowerCase() === "required") throw new Error("SAP OData oturumu veya CSRF doğrulanamadı.");
    const target = new URL("YMINRA_DATA_HANDLERSet", root);
    target.searchParams.set("sap-client", metadata.searchParams.get("sap-client") || "100");
    const response = await sapResponse({ ...env, SAP_ODATA_METADATA_URL: target.href }, {
      ...headers, "Content-Type": "application/json; charset=utf-8", "x-csrf-token": token,
      Cookie: session.cookies.map((cookie) => cookie.split(";")[0]).join("; "),
    }, signal, { method: "POST", body: JSON.stringify({ Action: action, Data: JSON.stringify(data) }) });
    if (response.status < 200 || response.status >= 300) throw new Error(`SAP OData işlemi başarısız (HTTP ${response.status}).`);
    let payload: any;
    try { const json = JSON.parse(response.text); payload = lowerKeys(json.d || json); }
    catch { throw new Error("SAP geçerli OData JSON yanıtı döndürmedi."); }
    const rc = Number(payload.rc);
    if (!Number.isInteger(rc)) throw new Error("SAP işlem sonucu Rc alanı doğrulanamadı.");
    let result: any;
    try { result = typeof payload.result === "string" && payload.result ? lowerKeys(JSON.parse(payload.result)) : lowerKeys(payload.result); }
    catch { throw new Error("SAP Result alanı geçerli JSON değil."); }
    const message = typeof payload.message === "string" ? payload.message.slice(0, 2000) : "";
    if (rc !== 0) throw new ODataActionError(`SAP işlemi reddetti (Rc=${rc}): ${message}`, rc, result);
    return { rc, message, result };
  };
}
