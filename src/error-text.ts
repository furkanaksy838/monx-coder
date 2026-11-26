/**
 * What a failed call tells the developer (27 Nov 2026): one Turkish sentence instead of "HTTP 403", "signal timed
 * out", a JSON parse error from an HTML page or "monX beyin isteği başarısız (HTTP 422, invalid_arguments): {…}".
 * A message that is already a sentence for people is kept; the raw text stays in the browser console.
 */
export function humanError(message: string): string {
  const text = String(message || "").trim();
  if (!text) return "İşlem tamamlanamadı.";
  const id = /\(Kimlik: [^)]+\)/.exec(text)?.[0];
  const withId = (s: string) => (id ? `${s} ${id}` : s);
  if (/signal timed out|TimeoutError|timed out|zaman aşımı/i.test(text))
    return "SAP zamanında yanıt vermedi. Biraz sonra tekrar deneyin.";
  if (/^Failed to fetch|NetworkError|Load failed|ERR_NETWORK/i.test(text))
    return "monX'e ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.";
  if (/Unexpected token|is not valid JSON|JSON\.parse|Unexpected end of JSON/i.test(text))
    return "monX şu an yanıt vermiyor. Birkaç saniye sonra tekrar deneyin.";
  if (/^HTTP 401\b|\bHTTP 401\b/.test(text)) return "Oturumunuz sona erdi. Sayfayı yenileyip yeniden girin.";
  if (/^HTTP 403\b|\(HTTP 403\b|\bnot_authorized/.test(text)) return withId("Bu işlem için SAP yetkiniz yok.");
  if (/^HTTP 5\d\d\b|\(HTTP 5\d\d\b/.test(text)) return withId("monX şu an yanıt vermiyor. Birkaç saniye sonra tekrar deneyin.");
  // the server's verbatim refusal of an unknown brain code: keep the code, drop the raw body
  const raw = /^monX beyin isteği başarısız \(HTTP (\d+)(?:, ([^)]+))?\)/.exec(text);
  if (raw) return withId(`monX isteği tamamlayamadı (${raw[2] || `HTTP ${raw[1]}`}).`);
  if (/^HTTP \d{3}$/.test(text)) return `İşlem tamamlanamadı (${text}).`;
  return text;
}

/** Every call of a service object goes through humanError when it fails; a stop (AbortError) is passed on. */
export function withHumanErrors<T extends object>(services: T): T {
  const wrap = (e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") return e;
    const message = e instanceof Error ? e.message : String(e);
    if (message) console.warn("[monX]", message);
    const friendly = new Error(humanError(message));
    if (e instanceof DOMException && e.name === "TimeoutError") friendly.name = "TimeoutError";
    return friendly;
  };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(services)) {
    out[key] = typeof value !== "function" ? value : (...args: unknown[]) => {
      try {
        const r = (value as (...a: unknown[]) => unknown)(...args);
        return r instanceof Promise ? r.catch((e) => { throw wrap(e); }) : r;
      } catch (e) {
        throw wrap(e);
      }
    };
  }
  return out as T;
}
