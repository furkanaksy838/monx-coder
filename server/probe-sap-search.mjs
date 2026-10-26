import { writeFile } from "node:fs/promises";
import { sapResponse } from "./sap-transport.ts";
const target = new URL("/sap/bc/adt/repository/informationsystem/search", process.env.SAP_ODATA_METADATA_URL);
for (const [key, value] of Object.entries({operation:"quickSearch",query:process.argv[2] || "Z*",maxResults:"20","sap-client":new URL(process.env.SAP_ODATA_METADATA_URL).searchParams.get("sap-client") || "100"})) target.searchParams.set(key,value);
const headers = { Accept: "application/*" };
if (process.env.SAP_USER && process.env.SAP_PASSWORD)
  headers.Authorization = `Basic ${Buffer.from(`${process.env.SAP_USER}:${process.env.SAP_PASSWORD}`).toString("base64")}`;
try {
  const result = await sapResponse({ ...process.env, SAP_ODATA_METADATA_URL: target.href }, headers, AbortSignal.timeout(45000));
  console.log(JSON.stringify({status:result.status,bytes:result.text.length,xml:result.text.slice(0,3500)}));
  if (result.status === 200) await writeFile("server/sap-search.local.xml", result.text);
} catch(error) {console.log(JSON.stringify({error:error.message,code:error.code || error.cause?.code}));process.exitCode=1;}
