import { writeFile } from "node:fs/promises";
const url = process.env.SAP_ODATA_METADATA_URL;
if (!url) throw new Error("SAP_ODATA_METADATA_URL gerekli.");
try {
  const headers = { Accept: "application/xml" };
  if (process.env.SAP_USER && process.env.SAP_PASSWORD)
    headers.Authorization = `Basic ${Buffer.from(`${process.env.SAP_USER}:${process.env.SAP_PASSWORD}`).toString("base64")}`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    headers,
  });
  console.log(
    JSON.stringify({
      status: response.status,
      contentType: response.headers.get("content-type"),
    }),
  );
  if (response.ok) {
    const text = await response.text();
    await writeFile("server/sap-metadata.local.xml", text);
    console.log(JSON.stringify({ saved: true, bytes: text.length }));
  }
} catch (error) {
  console.log(
    JSON.stringify({
      error: error.message,
      code: error.cause?.code,
      certificateName: error.cause?.cert?.subject?.CN,
      subjectAltName: error.cause?.cert?.subjectaltname,
    }),
  );
  process.exitCode = 1;
}
