import { readFile } from "node:fs/promises";
import { X509Certificate } from "node:crypto";
import { request, type RequestOptions } from "node:https";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import { afterResponse, applyIdentity } from "./sap-session.ts";

export function verifySapPeer(
  servername: string,
  fingerprint: string,
  peer: PeerCertificate,
) {
  const identityError = checkServerIdentity(servername, peer);
  if (identityError) return identityError;
  if (peer.fingerprint256 !== fingerprint)
    return Object.assign(
      new Error("SAP certificate does not match the supplied certificate."),
      { code: "SAP_TLS_PIN_MISMATCH" },
    );
}

/** Trust is limited to the supplied SAP certificate and its explicit identity. */
export async function sapTlsOptions(
  certificatePath: string,
  servername: string,
): Promise<RequestOptions> {
  const certificate = new X509Certificate(await readFile(certificatePath));
  if (!servername || !certificate.checkHost(servername))
    throw new Error("SAP_TLS_IDENTITY_MISMATCH");
  return {
    ca: certificate.toString(),
    servername,
    rejectUnauthorized: true,
    agent: false,
    checkServerIdentity: (_hostname, peer) =>
      verifySapPeer(servername, certificate.fingerprint256, peer),
  };
}

export async function sapResponse(
  env: Record<string, string | undefined>,
  headers: Record<string, string>,
  signal: AbortSignal,
  options: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: string | Buffer } = {},
): Promise<{ status: number; text: string; headers: Record<string, string>; cookies: string[] }> {
  const url = new URL(env.SAP_ODATA_METADATA_URL!);
  if (url.protocol !== "https:")
    throw new Error("SAP bağlantısı HTTPS olmalı.");
  // The user's own SAP session (SSO) instead of the shared development credential
  headers = applyIdentity(env, headers);
  if (!env.SAP_TLS_CERT_FILE && !env.SAP_TLS_SERVERNAME) {
    const response = await fetch(url, { headers, signal, redirect: "error", method: options.method || "GET", body: options.body });
    const cookies = response.headers.getSetCookie();
    afterResponse(response.status, cookies);
    return { status: response.status, text: await response.text(), headers: Object.fromEntries(response.headers.entries()), cookies };
  }
  if (!env.SAP_TLS_CERT_FILE || !env.SAP_TLS_SERVERNAME)
    throw new Error("SAP_TLS_CONFIG_INCOMPLETE");
  const tls = await sapTlsOptions(
    env.SAP_TLS_CERT_FILE,
    env.SAP_TLS_SERVERNAME,
  );
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      { ...tls, method: options.method || "GET", headers, signal },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 5_000_000) {
            res.destroy(new Error("SAP metadata exceeds 5 MB."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => {
          afterResponse(res.statusCode || 0, res.headers["set-cookie"] || []);
          resolve({
            status: res.statusCode || 0,
            text: Buffer.concat(chunks).toString("utf8"),
            headers: Object.fromEntries(Object.entries(res.headers).filter(([, value]) => value !== undefined).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)])),
            cookies: res.headers["set-cookie"] || [],
          });
        });
      },
    );
    req.on("error", reject);
    req.end(options.body);
  });
}
