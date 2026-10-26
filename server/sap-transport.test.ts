import { describe, expect, it } from "vitest";
import type { PeerCertificate } from "node:tls";
import { verifySapPeer } from "./sap-transport";

describe("SAP certificate identity and pin", () => {
  const peer = {
    subject: { CN: "sap.example.test" },
    fingerprint256: "AA:BB",
  } as PeerCertificate;
  it("accepts only the explicitly trusted identity and fingerprint together", () => {
    expect(verifySapPeer("sap.example.test", "AA:BB", peer)).toBeUndefined();
  });
  it("rejects another identity even if the fingerprint matches", () => {
    expect(verifySapPeer("other.example.test", "AA:BB", peer)?.code).toBe(
      "ERR_TLS_CERT_ALTNAME_INVALID",
    );
  });
  it("rejects another certificate even if its identity matches", () => {
    expect(verifySapPeer("sap.example.test", "CC:DD", peer)?.code).toBe(
      "SAP_TLS_PIN_MISMATCH",
    );
  });
});
