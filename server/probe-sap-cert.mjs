import { sapResponse } from "./sap-transport.ts";
import { parseMetadata } from "./api.ts";
try {
  const headers = { Accept: "application/xml" };
  if (process.env.SAP_USER && process.env.SAP_PASSWORD)
    headers.Authorization = `Basic ${Buffer.from(`${process.env.SAP_USER}:${process.env.SAP_PASSWORD}`).toString("base64")}`;
  const result = await sapResponse(
    process.env,
    headers,
    AbortSignal.timeout(20000),
  );
  const entities = result.status === 200 ? parseMetadata(result.text) : [];
  console.log(
    JSON.stringify({
      status: result.status,
      bytes: result.text.length,
      isMetadata: /<(?:\w+:)?Edmx\b/.test(result.text),
      certificateValidation: true,
      certificatePinned: !!process.env.SAP_TLS_CERT_FILE,
      entities: entities.map(({name, keys, properties}) => ({name, keys, propertyNames: properties.map((p) => p.name)})),
    }),
  );
  if (result.status !== 200) process.exitCode = 1;
} catch (error) {
  console.log(
    JSON.stringify({
      error: error.message,
      code: error.cause?.code || error.code,
    }),
  );
  process.exitCode = 1;
}
