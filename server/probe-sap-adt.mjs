import { writeFile } from "node:fs/promises";
import { sapResponse } from "./sap-transport.ts";
const target = new URL("/sap/bc/adt/discovery", process.env.SAP_ODATA_METADATA_URL);
target.searchParams.set("sap-client", new URL(process.env.SAP_ODATA_METADATA_URL).searchParams.get("sap-client") || "100");
const headers = { Accept: "application/atomsvc+xml, application/xml" };
if (process.env.SAP_USER && process.env.SAP_PASSWORD)
  headers.Authorization = `Basic ${Buffer.from(`${process.env.SAP_USER}:${process.env.SAP_PASSWORD}`).toString("base64")}`;
try {
  const result = await sapResponse({ ...process.env, SAP_ODATA_METADATA_URL: target.href }, headers, AbortSignal.timeout(20000));
  console.log(JSON.stringify({ status: result.status, bytes: result.text.length,
    xml: result.text.slice(0, 300), links: [...new Set([...result.text.matchAll(/(?:href|url)="([^"]+)"/g)].map((match) => match[1]))] }));
  if (result.status === 200) await writeFile("server/sap-adt.local.xml", result.text);
} catch (error) { console.log(JSON.stringify({ error: error.message, code: error.code || error.cause?.code })); process.exitCode = 1; }
