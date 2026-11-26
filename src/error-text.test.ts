import { describe, expect, it } from "vitest";
import { humanError, withHumanErrors } from "./error-text";

describe("humanError", () => {
  it.each([
    ["signal timed out", "SAP zamanında yanıt vermedi. Biraz sonra tekrar deneyin."],
    ["Failed to fetch", "monX'e ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin."],
    ["Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON", "monX şu an yanıt vermiyor. Birkaç saniye sonra tekrar deneyin."],
    ["HTTP 403", "Bu işlem için SAP yetkiniz yok."],
    ["SAP ADT isteği başarısız (HTTP 403)", "Bu işlem için SAP yetkiniz yok."],
    ["HTTP 502", "monX şu an yanıt vermiyor. Birkaç saniye sonra tekrar deneyin."],
    ["HTTP 404", "İşlem tamamlanamadı (HTTP 404)."],
    [
      "monX beyin isteği başarısız (HTTP 422, invalid_arguments): {\"x\":1} (Kimlik: abc)",
      "monX isteği tamamlayamadı (invalid_arguments). (Kimlik: abc)",
    ],
  ])("%s", (raw, friendly) => expect(humanError(raw)).toBe(friendly));
  it("keeps sentences meant for people", () => {
    expect(humanError("Paket ZMM01 bulunamadı.")).toBe("Paket ZMM01 bulunamadı.");
    expect(humanError("")).toBe("İşlem tamamlanamadı.");
  });
});

describe("withHumanErrors", () => {
  it("turns a failed call into a sentence and passes a stop on", async () => {
    const abort = new DOMException("stopped", "AbortError");
    const s = withHumanErrors({
      fail: async () => { throw new Error("HTTP 403"); },
      stop: async () => { throw abort; },
      ok: async (n: number) => n + 1,
      value: 7,
    });
    await expect(s.fail()).rejects.toThrow("Bu işlem için SAP yetkiniz yok.");
    await expect(s.stop()).rejects.toBe(abort);
    await expect(s.ok(1)).resolves.toBe(2);
    expect(s.value).toBe(7);
  });
});
