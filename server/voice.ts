/**
 * Voice assistant (trial): Gemini Live is the spoken front desk, the monX brain the SAP expert.
 *
 * The Google key stays on this server. For each voice session of a signed-in user it mints a
 * one-use, short-lived Live API token whose model and audio settings are locked; the browser
 * connects to Google with that token only. SAP questions go back through the user's own chat
 * (monx_sor tool -> the Coder chat -> monX brain), so SAP data never takes another path.
 */
export const VOICE_MODEL_DEFAULT = "models/gemini-3.8-live";
const TOKEN_URL = "https://generativelanguage.googleapis.com/v1alpha/auth_tokens";
export const VOICE_SOCKET =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained";

const PROMPT = [
  "Sen monX Coder'ın sesli asistanısın. Kullanıcı bir SAP ABAP geliştiricisi; Türkçe, kısa ve doğal konuş.",
  "SAP verisi, ABAP kodu, program, sınıf, tablo, transport ya da sistemle ilgili her soruda kendi bilginle cevap verme:",
  "monx_sor aracını çağır ve soruyu kullanıcının söylediği gibi, Türkçe ve eksiksiz aktar.",
  "Araç çalışırken tek cümleyle 'bakıyorum' gibi bir şey söyleyebilirsin; cevap uydurma.",
  "Araç cevabını kullanıcıya sesli ve eksiksiz söyle: sayıları, adları ve sonuçları kendin oku;",
  "on kaleme kadar listeleri tek tek say (ör. kullanıcı adlarını sırayla söyle). Daha uzun listelerde kaç kalem",
  "olduğunu söyle, ilk beşini oku ve devamını isterse okuyacağını belirt. Yalnız ABAP kodunu satır satır okuma;",
  "kodun ne yaptığını anlat. 'Sohbet ekranından inceleyebilirsin' gibi cümlelerle cevabı geçiştirme.",
  "Selamlaşma ve SAP dışı küçük konuşmaları kendin cevapla.",
  // What a SAP developer says, so the words are heard right instead of a similar everyday word
  "Kullanıcı Türkçe konuşurken SAP terimleri kullanır; duyduğunu bu sözcüklere göre yorumla:",
  "tablo, alan (field), yapı (structure), veri elemanı, domain, görünüm, CDS, BAPI, RFC, fonksiyon modülü,",
  "fonksiyon grubu, sınıf, metot, include, program, rapor, işlem kodu (T-kodu), paket, transport, request,",
  "görev (task), aktivasyon, SE11, SE16, SE37, SE38, SE80, SE24, SM30, ST22, sipariş, teslimat, fatura, malzeme,",
  "müşteri, satıcı, şirket kodu, muhasebe belgesi, satış belgesi, kalem, başlık. Tablo adları genelde VBAK, VBAP,",
  "VBRK, LIKP, MARA, MARC, KNA1, LFA1, BKPF, BSEG, EKKO, EKPO gibi harf ve rakamlardır; Z ya da Y ile başlayan",
  "adlar müşteri nesneleridir ve harf harf söylenebilir (ör. 'ze se de sipariş' = ZSD_SIPARIS).",
  "Bir sözcüğü ya da nesne adını tam anlamadıysan uydurma; monx_sor'u çağırmadan önce kısaca sor:",
  "'Şunu mu dediniz: …?'. Kullanıcı cümlesini bitirmeden cevap verme.",
].join(" ");

export function voiceSetup(model: string) {
  return {
    model,
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { languageCode: "tr-TR" } },
    systemInstruction: { parts: [{ text: PROMPT }] },
    tools: [
      {
        functionDeclarations: [
          {
            name: "monx_sor",
            description:
              "SAP sistemi, ABAP kodu ve SAP verisi hakkında monX beynine (SAP uzmanı) soru sorar; yazılı cevap döner.",
            parameters: {
              type: "OBJECT",
              properties: { soru: { type: "STRING", description: "Kullanıcının sorusu, Türkçe ve eksiksiz" } },
              required: ["soru"],
            },
          },
        ],
      },
    ],
    // A pause to think is not the end of the question: wait a second of silence, keep the first syllable.
    realtimeInputConfig: {
      automaticActivityDetection: {
        endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
        prefixPaddingMs: 300,
        silenceDurationMs: 1000,
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}

/** A one-use token for one voice session: 1 minute to connect, at most 30 minutes long. */
export async function mintVoiceToken(env: Record<string, string | undefined>, signal: AbortSignal) {
  const key = env.MONX_VOICE_GOOGLE_KEY;
  if (!key) throw Object.assign(new Error("Sesli asistan bu kurulumda açık değil."), { status: 501 });
  const model = env.MONX_VOICE_MODEL || VOICE_MODEL_DEFAULT;
  if (!/^models\/[a-z0-9.-]+$/.test(model)) throw new Error("Geçersiz ses modeli ayarı.");
  const setup = voiceSetup(model);
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    signal,
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      uses: 1,
      expireTime: iso(now + 30 * 60_000),
      newSessionExpireTime: iso(now + 60_000),
      // Locked: the token is good for this model, these instructions and the monx_sor tool only.
      // (A constrained session ignores the instructions and tools the browser sends; they must be here.)
      bidiGenerateContentSetup: setup,
    }),
  });
  const body = (await response.json().catch(() => ({}))) as { name?: string };
  if (!response.ok || !body.name?.startsWith("auth_tokens/"))
    throw new Error(`Ses jetonu alınamadı (HTTP ${response.status}).`);
  return { token: body.name, socket: VOICE_SOCKET, setup };
}
