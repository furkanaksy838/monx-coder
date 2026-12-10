import { createHash, randomBytes } from "node:crypto";
import { sapResponse } from "./sap-transport.ts";
import { currentSession } from "./sap-session.ts";

/**
 * The monX brain (monX-Beyin) is reached only through SAP's /sap/bc/ymonx relay:
 * SAP authenticates the user, adds the identity header and runs the agent's SAP
 * reads in that user's session. Nothing here talks to the brain directly.
 */
const PREFIX = "/sap/bc/ymonx";
const CONVERSATION = /^[0-9a-f]{32}$/;
const TRANSPORT = /^[A-Z0-9]{3}K\d{6}$/;
const HASH = /^[0-9a-f]{64}$/;
const PROGRAM = /^(?:\/[A-Z0-9_]{1,10}\/|[ZY])[A-Z0-9_]{0,39}$/;

/** YCL_MONX_DEV refusals, in the user's words. */
const SOURCE_ERRORS: Record<string, string> = {
  not_authorized_dev: "SAP kullanıcınızda YMONX DEV yetkisi yok.",
  not_authorized_s_develop: "SAP geliştirme yetkiniz (S_DEVELOP) bu nesne için yok.",
  production_client: "Üretim istemcisinde geliştirme yapılamaz.",
  client_locked: "Bu istemci repository değişikliğine kapalı (SCC4).",
  not_customer_object: "Yalnız Z*, Y* ya da müşteri ad alanındaki nesneler değiştirilebilir.",
  not_found: "Program SAP'de bulunamadı.",
  type_not_supported: "Bu nesne henüz yazılamıyor: program, modül havuzu, alt program havuzu ve kendi başına include yazılabilir; fonksiyon grubu ve sınıf include'ları kendi nesneleriyle değiştirilir. Include için YCL_MONX_DEV'in include desteği gerekli.",
  include_without_master: "Bu include hiçbir programda kullanılmıyor; sözdizimi kontrol edilemediği için yazılmadı.",
  system_program: "Sistem ya da üretilmiş programlar değiştirilmez.",
  transport_required: "Paket transport istiyor; bir request seçin.",
  transport_not_modifiable: "Transport yok ya da serbest bırakılmış.",
  customizing_request: "Bu bir Customizing transportu; program için Workbench transportu gerekir.",
  locked_in_other_request: "Program başka bir request'te kilitli; o request ile kaydedin.",
  locked_or_not_permitted: "Program kilitli (başka biri düzenliyor olabilir) ya da değiştirilemez.",
  statement_not_allowed: "Kodda izin verilmeyen bir komut var.",
  line_too_long: "Bir satır 255 karakteri aşıyor.",
  source_too_large: "Kaynak çok büyük.",
  enhancement_lost: "Yeni kod, programdaki uygulanmış geliştirme noktalarını siliyor; SAP eski kodu geri yükledi.",
  transport_refused: "Transport nesneyi kabul etmedi.",
  task_not_created: "Transport altında size ait görev açılamadı.",
};

const REASONS: Record<string, string> = {
  // requests and locks (YCL_MONX_TRANSPORT / YCL_MONX_DEV, 25 Nov 2026)
  apply_changed: "Uygulanan içerik onayladığınızdan farklı; kartı yeniden açıp tekrar uygulayın.",
  already_applied: "Bu uygulama zaten çalıştırıldı.",
  nothing_to_take_back: "Bu uygulamada geri alınacak bir şey kalmadı.",
  not_own_apply: "Uygulamayı yalnız onu çalıştıran kullanıcı geri alabilir.",
  changed_in_sap: "Nesne planlandıktan sonra SAP'de değişti.",
  charm_mode: "Bu sistemde request'ler ChaRM'dan açılıyor; listeden bir request seçin.",
  local_package: "Bu paket değişiklik kaydetmiyor; request gerekmez.",
  request_not_created: "SAP yeni request'i oluşturmadı.",
  no_task_in_request: "Bu request'te göreviniz yok; request sahibinin size görev eklemesi gerekiyor.",
  edited_by_other: "Nesne şu an başka bir kullanıcı tarafından düzenleniyor.",
  locked_in_other_request: "Nesne başka bir request'te kilitli; değişiklik yalnız o request'e yazılabilir.",
  feature_not_allowed:
    "Bu işlem için monX beyin yetkiniz yok. Program yazmak için SAP'de YMONX_DEV rolü gerekli.",
  not_authorized: "SAP kullanıcınızın monX (YMONX) yetkisi yok.",
  csrf_required: "SAP oturumu doğrulanamadı; tekrar deneyin.",
  model_busy: "monX beyin şu an yoğun; biraz sonra tekrar deneyin.",
  agent_error: "monX beyin isteği işleyemedi.",
  conversation_not_found: "monX beyin sohbeti bulunamadı; yeni bir sohbet başlatın.",
  system_read_only: "Bu SAP sisteminde yazma kapalı.",
  sap_identity_required: "Yazma yalnız SAP kimliğiyle yapılabilir.",
  proposal_changed: "Onaylanan kod monX beynin önerisinden farklı; yeni öneri isteyin.",
  proposal_state_expired: "Öneri süresi doldu; monX beyinden yeniden öneri isteyin.",
  destination_error: "SAP'de monX beyin bağlantısı (SM59 YMONX_AI) bulunamadı.",
  upstream_unreachable: "SAP, monX beyne ulaşamadı.",
  unknown_system: "Bu SAP sistemi monX beyin kaydında yok.",
  model_not_allowed: "Seçtiğiniz model artık kullanılamıyor; model menüsünden başka bir model seçin.",
  folder_exists: "Bu adda bir projeniz zaten var.",
  folder_limit: "En fazla 50 proje oluşturabilirsiniz.",
  folder_name_invalid: "Proje adı geçersiz (1-60 karakter).",
  folder_not_found: "Proje bulunamadı; listeyi yenileyin.",
  handoff_not_found: "Şablon bulunamadı; listeyi yenileyin.",
  already_taken: "Bu şablonu başka bir geliştirici üstlendi.",
  voice_not_configured: "Sesli asistan için monX beyin portalında bir ses modeli (Google Gemini Live) tanımlı değil.",
  voice_too_often: "Biraz bekleyip yeniden deneyin.",
  voice_token_failed: "Ses modeline bağlanılamadı; portaldaki Gemini Live anahtarını ve model adını kontrol edin.",
  // 25 Nov 2026: these came to the user as raw "HTTP 502, relay_limit: {...}" text
  relay_limit: "Bu soru SAP'ye çok fazla gidiş gerektirdi ve SAP isteği kesti. Soruyu daraltın ya da parçalara bölün.",
  bad_relay_body: "SAP ile monX beyin arasındaki yanıt bozuk geldi; tekrar deneyin.",
  results_incomplete: "SAP'den gelen sonuçlar eksikti; tekrar deneyin.",
  state_expired: "Bu sorunun süresi doldu; soruyu yeniden sorun.",
  state_invalid: "Bu sorunun durumu doğrulanamadı; soruyu yeniden sorun.",
  quota_exceeded: "Bu ayki monX kotanız doldu; yöneticinize başvurun.",
  identity_invalid: "SAP oturumunuz doğrulanamadı; monX Coder'ı Fiori'den yeniden açın.",
  identity_expired: "SAP oturumunuzun süresi doldu; monX Coder'ı Fiori'den yeniden açın.",
};

export class MinraError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function reason(status: number, text: string) {
  let code = "";
  let cid = "";
  try {
    const body = JSON.parse(text);
    cid = typeof body?.correlationId === "string" ? body.correlationId : "";
    // flat (agent and admin endpoints: {"code"}) or nested ({"error": {"code"}} / {"detail"})
    const detail = body?.detail ?? body?.error;
    code = typeof body?.code === "string" ? body.code
      : typeof detail === "string" ? detail : String(detail?.code || detail?.error || "");
  } catch {}
  if (REASONS[code]) return cid ? `${REASONS[code]} (Kimlik: ${cid})` : REASONS[code];
  // Unknown refusals (e.g. an SAP ICF page) are shown verbatim so they can be diagnosed.
  const raw = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  console.error(`[minra] HTTP ${status}: ${raw}`);
  return `monX beyin isteği başarısız (HTTP ${status}${code ? `, ${code}` : ""})${raw ? `: ${raw}` : "."}${cid ? ` (Kimlik: ${cid})` : ""}`;
}

/** What the monX brain accepts as attachments (GET /v1/me limits.files.types); .abap goes as plain text. */
const UPLOAD_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
  abap: "text/plain",
};
const ATTACHMENT = /^[A-Za-z0-9_.:-]{1,128}$/;

export function createMinraClient(env: Record<string, string | undefined>) {
  // SAP's CSRF token and its cookies belong to one SAP session: kept per user session, never shared,
  // or one user's POST would travel with another user's SAP cookies.
  const csrf = new Map<string, { token: string; cookie: string; at: number }>();
  const csrfKey = () => currentSession()?.id ?? "";
  const target = (path: string) => {
    const base = new URL(env.SAP_ODATA_METADATA_URL!);
    const url = new URL(`${PREFIX}${path}`, base);
    url.searchParams.set("sap-client", base.searchParams.get("sap-client") || "100");
    return url.href;
  };
  const auth = (): Record<string, string> =>
    env.SAP_USER && env.SAP_PASSWORD
      ? { Authorization: `Basic ${Buffer.from(`${env.SAP_USER}:${env.SAP_PASSWORD}`).toString("base64")}` }
      : {};
  async function open(signal: AbortSignal) {
    for (const [key, entry] of csrf) if (Date.now() - entry.at >= 10 * 60_000) csrf.delete(key);
    const cached = csrf.get(csrfKey());
    if (cached) return cached;
    const response = await sapResponse(
      { ...env, SAP_ODATA_METADATA_URL: target("/v1/me") },
      { Accept: "application/json", "X-CSRF-Token": "Fetch", ...auth() },
      signal,
    );
    if (response.status !== 200) throw new MinraError(reason(response.status, response.text), response.status);
    const token = response.headers["x-csrf-token"];
    if (!token) throw new MinraError("SAP CSRF belirteci alınamadı.", 502);
    const entry = {
      token,
      cookie: response.cookies.map((cookie) => cookie.split(";")[0]).join("; "),
      at: Date.now(),
    };
    csrf.set(csrfKey(), entry);
    return entry;
  }
  async function call(
    path: string,
    signal: AbortSignal,
    body?: unknown,
    retry = true,
    raw?: { data: Buffer; type: string },
    method?: "PATCH" | "DELETE" | "PUT",
    extra: Record<string, string> = {},
  ): Promise<any> {
    const headers: Record<string, string> = { Accept: "application/json", ...auth(), ...extra };
    let options: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: string | Buffer } = {};
    if (body !== undefined || raw || method) {
      const { token, cookie } = await open(signal);
      Object.assign(headers, {
        ...(body !== undefined || raw ? { "Content-Type": raw ? raw.type : "application/json" } : {}),
        "X-CSRF-Token": token,
        Cookie: cookie,
      });
      options = {
        method: method || "POST",
        body: raw ? raw.data : body === undefined ? undefined : JSON.stringify(body),
      };
    }
    const response = await sapResponse({ ...env, SAP_ODATA_METADATA_URL: target(path) }, headers, signal, options);
    if (response.status === 403 && /csrf/.test(response.text) && retry) {
      csrf.delete(csrfKey());
      return call(path, signal, body, false, raw, method, extra);
    }
    if (response.status < 200 || response.status >= 300)
      throw new MinraError(reason(response.status, response.text), response.status);
    if (response.status === 204 || !response.text.trim()) return {};
    try {
      return JSON.parse(response.text);
    } catch {
      throw new MinraError("monX beyin geçerli JSON yanıtı döndürmedi.", 502);
    }
  }
  return {
    me: (signal: AbortSignal) => call("/v1/me", signal),
    /** The user's own conversation history; the monX brain keeps it per SAP identity. */
    conversations: (signal: AbortSignal) => call("/v1/conversations?limit=100", signal),
    async conversation(id: unknown, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id))
        throw new MinraError("Geçersiz sohbet kimliği.", 400);
      return call(`/v1/conversations/${id}`, signal);
    },
    /** Fiori Asistan > "Coder'a aktar" (3 Dec 2026): the conversation the user sent from Fiori, taken once. */
    coderOpen: (signal: AbortSignal) => call("/v1/chat/coder-open", signal, {}),
    /** Deletes one of the user's conversations (and its attachments) in the monX brain. */
    async deleteConversation(id: unknown, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id))
        throw new MinraError("Geçersiz sohbet kimliği.", 400);
      await call(`/v1/conversations/${id}`, signal, undefined, true, undefined, "DELETE");
      return { deleted: true };
    },
    /** Pins / unpins a conversation or moves it to a project (folder_id null: out of any project). */
    async pinConversation(id: unknown, input: { pinned?: unknown; folderId?: unknown }, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id))
        throw new MinraError("Geçersiz sohbet kimliği.", 400);
      const patch: Record<string, unknown> = {};
      if (input?.pinned !== undefined) {
        if (typeof input.pinned !== "boolean") throw new MinraError("pinned true ya da false olmalı.", 400);
        patch.pinned = input.pinned;
      }
      if (input?.folderId !== undefined) {
        if (input.folderId !== null && (typeof input.folderId !== "string" || !CONVERSATION.test(input.folderId)))
          throw new MinraError("Geçersiz proje.", 400);
        patch.folder_id = input.folderId;
      }
      if (!Object.keys(patch).length) throw new MinraError("Değişiklik yok.", 400);
      return call(`/v1/conversations/${id}`, signal, patch, true, undefined, "PATCH");
    },
    /** Projects (the brain's folders, per user and system): create, rename, delete (chats stay, without project). */
    async createFolder(input: { name?: unknown }, signal: AbortSignal) {
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name || name.length > 60) throw new MinraError("Proje adı 1-60 karakter olmalı.", 400);
      return call("/v1/folders", signal, { name });
    },
    async renameFolder(id: unknown, input: { name?: unknown }, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz proje.", 400);
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name || name.length > 60) throw new MinraError("Proje adı 1-60 karakter olmalı.", 400);
      return call(`/v1/folders/${id}`, signal, { name }, true, undefined, "PATCH");
    },
    async deleteFolder(id: unknown, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz proje.", 400);
      await call(`/v1/folders/${id}`, signal, undefined, true, undefined, "DELETE");
      return { deleted: true };
    },
    /**
     * Models the user may pick for their own chats (the brain portal's chat models) and the portal's active one,
     * which answers when the user picked none. Picking changes nothing in the portal.
     */
    async models(signal: AbortSignal): Promise<{
      active: string | null;
      options: { id: string; name: string; model: string; vendor: string }[];
    }> {
      const result = await call("/v1/models", signal);
      return {
        active: typeof result?.active === "string" ? result.active : null,
        options: (Array.isArray(result?.models) ? result.models : []).map((m: any) => ({
          id: String(m.id),
          name: String(m.name || m.id),
          model: String(m.model || ""),
          vendor: String(m.vendor || ""), // the Fiori chat's model menu groups by it (25 Nov 2026)
        })),
      };
    },
    /**
     * A one-use Gemini Live token for the user's voice session. The voice model and its key are the brain
     * portal's; the key stays in the brain, the browser connects to Google with this token only.
     */
    async voiceToken(signal: AbortSignal): Promise<{ token: string; socket: string; setup: Record<string, unknown>; model: string }> {
      const result = await call("/v1/voice/token", signal, {});
      const token = String(result?.token || "");
      const socket = String(result?.socket || "");
      if (
        !token.startsWith("auth_tokens/") ||
        !socket.startsWith("wss://generativelanguage.googleapis.com/") ||
        typeof result?.setup !== "object" ||
        !result.setup
      )
        throw new MinraError("monX beyin geçersiz bir ses jetonu döndürdü.", 502);
      return { token, socket, setup: result.setup, model: String(result.model || "") };
    },
    /**
     * Agent templates: designs a consultant sent from the Fiori agent screen ("Geliştiriciye gönder"), listed in
     * Otonom ajanlar > Şablonlar. take = this developer starts on it (one developer per template).
     */
    agentTemplates: (signal: AbortSignal) => call("/v1/agent-handoffs", signal),
    /**
     * The brain's agent engine (SAP'deki ajanlar): the path is checked by the caller (ENGINE_ROUTES). The answer
     * comes back as the brain gave it, errors included ({code, issues, tables ...}), so the designer can show
     * the validator's issues and the Dene rule's tables; only SAP/transport failures throw.
     */
    async engine(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, signal: AbortSignal, retry = true): Promise<{ status: number; body: any }> {
      const headers: Record<string, string> = { Accept: "application/json", ...auth() };
      let options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: string } = {};
      if (method !== "GET") {
        const { token, cookie } = await open(signal);
        Object.assign(headers, { "X-CSRF-Token": token, Cookie: cookie });
        options = method === "DELETE" ? { method } : { method, body: JSON.stringify(body ?? {}) };
        if (method !== "DELETE") headers["Content-Type"] = "application/json";
      }
      const response = await sapResponse({ ...env, SAP_ODATA_METADATA_URL: target(path) }, headers, signal, options);
      if (response.status === 403 && /csrf/.test(response.text) && retry) {
        csrf.delete(csrfKey());
        return this.engine(method, path, body, signal, false);
      }
      let parsed: any = null;
      try {
        parsed = response.text.trim() ? JSON.parse(response.text) : {};
      } catch {
        throw new MinraError(reason(response.status, response.text), response.status >= 400 ? response.status : 502);
      }
      return { status: response.status, body: parsed };
    },
    async agentTemplate(id: unknown, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz şablon.", 400);
      return call(`/v1/agent-handoffs/${id}`, signal);
    },
    async applyAgentTemplate(id: unknown, input: { agentId?: unknown }, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz şablon.", 400);
      const agentId = typeof input?.agentId === "string" && /^agt_[0-9a-f]{20}$/.test(input.agentId) ? input.agentId : "";
      return call(`/v1/agent-handoffs/${id}/apply`, signal, agentId ? { agentId } : {});
    },
    async takeAgentTemplate(id: unknown, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz şablon.", 400);
      return call(`/v1/agent-handoffs/${id}/take`, signal, {});
    },
    async returnAgentTemplate(id: unknown, input: { note?: unknown }, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz şablon.", 400);
      const note = typeof input?.note === "string" ? input.note.trim() : "";
      if (!note || note.length > 2000) throw new MinraError("Geri gönderme notu 1-2000 karakter olmalı.", 400);
      return call(`/v1/agent-handoffs/${id}/return`, signal, { note });
    },
    /** The developer finished a taken template: the business user who sent it is told (Fiori bell). */
    async handoffReady(id: unknown, input: { note?: string; version?: string }, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz şablon.", 400);
      return call(`/v1/agent-handoffs/${id}/ready`, signal, {
        note: String(input.note || "").slice(0, 2000),
        version: String(input.version || "").slice(0, 100),
      });
    },
    /** After the business user accepted: the developer publishes that version (26 Nov 2026). */
    async publishHandoff(id: unknown, input: { note?: unknown }, signal: AbortSignal) {
      if (typeof id !== "string" || !CONVERSATION.test(id)) throw new MinraError("Geçersiz şablon.", 400);
      return call(`/v1/agent-handoffs/${id}/publish`, signal, {
        note: typeof input?.note === "string" ? input.note.trim().slice(0, 2000) : "",
      });
    },
    /** The bell (the same notifications as Fiori's). */
    notifications: (signal: AbortSignal) => call("/v1/notifications", signal),
    async readNotification(id: unknown, signal: AbortSignal) {
      if (id === null) return call("/v1/notifications/read-all", signal, {});
      if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)) throw new MinraError("Geçersiz bildirim.", 400);
      return call(`/v1/notifications/${id}/read`, signal, {});
    },
    /** monX Coder's writes in SAP's log (YMONX_T_DEVLOG); "precheck" only proves YMONX DEV. */
    devLog: (entry: Record<string, unknown>, signal: AbortSignal) => call("/v1/dev/log", signal, entry),
    /** The user's chat folders (history filter). */
    folders: (signal: AbortSignal) => call("/v1/folders", signal),
    /** What the running answer does in SAP now (labels and object names: "Kaynak okuma · ZMM_REPORT"). */
    live: (conversationId: unknown, signal: AbortSignal) =>
      // in the path: SAP's gate forwards no query parameter but limit (400 invalid_query)
      call(`/v1/chat/live/coder${typeof conversationId === "string" && CONVERSATION.test(conversationId)
        ? `/${conversationId}` : ""}`, signal),
    /** model: the user's own model (catalog id, from the model menu); none = the portal's active model. */
    async chat(input: { message: unknown; conversationId?: unknown; attachments?: unknown; folderId?: unknown;
      context?: unknown; resume?: unknown }, signal: AbortSignal, model?: string) {
      if (typeof input.message !== "string" || !input.message.trim() || input.message.length > 4000)
        throw new MinraError("Mesaj 1-4000 karakter olmalı.", 400);
      // the open workspace (files, active file, selection); the brain cuts what is too long for the model
      const context = input.context && typeof input.context === "object" && !Array.isArray(input.context)
        && JSON.stringify(input.context).length <= 400_000 ? input.context : undefined;
      const conversation =
        typeof input.conversationId === "string" && CONVERSATION.test(input.conversationId)
          ? input.conversationId
          : undefined;
      const attachments = Array.isArray(input.attachments) ? input.attachments : [];
      if (attachments.length > 5 || attachments.some((id) => typeof id !== "string" || !ATTACHMENT.test(id)))
        throw new MinraError("Bir mesaja en fazla 5 geçerli dosya eklenebilir.", 400);
      return call("/v1/chat", signal, {
        message: input.message,
        // code is written in monX Coder only: the brain offers its development tools to this app, not to Fiori
        app: "coder",
        conversation_id: conversation,
        // a new chat started inside a project
        ...(!conversation && typeof input.folderId === "string" && CONVERSATION.test(input.folderId)
          ? { folder_id: input.folderId }
          : {}),
        ...(attachments.length ? { attachments } : {}),
        ...(model ? { model } : {}),
        ...(context ? { context } : {}),
        // Coder fetching a parked answer by itself: the brain stores neither this "devam" nor a waiting note
        ...(input.resume === true && conversation ? { resume: true } : {}),
      });
    },
    /** Coder's ring > "Şimdi özetle": the conversation's earlier messages become its summary now (as Claude's compact). */
    async compact(input: { conversationId?: unknown }, signal: AbortSignal) {
      if (typeof input.conversationId !== "string" || !CONVERSATION.test(input.conversationId))
        throw new MinraError("Geçersiz sohbet.", 400);
      return call(`/v1/conversations/${input.conversationId}/compact`, signal, {});
    },
    /** A file or image for the next message (the monX brain keeps it 24 h); returns its attachment id. */
    async upload(input: { name: unknown; data: unknown }, signal: AbortSignal) {
      const name = typeof input.name === "string" ? input.name.replace(/[\r\n"\\/]/g, "_").trim().slice(0, 200) : "";
      const type = UPLOAD_TYPES[name.split(".").pop()?.toLowerCase() || ""];
      if (!name || !type)
        throw new MinraError("Bu dosya türü eklenemez (PNG, JPG, PDF, DOCX, XLSX, CSV, TXT, ABAP).", 400);
      if (typeof input.data !== "string" || !input.data) throw new MinraError("Dosya boş.", 400);
      const file = Buffer.from(input.data, "base64");
      if (!file.length || file.length > 10 * 1024 * 1024)
        throw new MinraError("Dosya en fazla 10 MB olabilir.", 400);
      const boundary = `monx${randomBytes(12).toString("hex")}`;
      const data = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`,
        ),
        file,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const result = await call("/v1/files", signal, undefined, true, {
        data,
        type: `multipart/form-data; boundary=${boundary}`,
      });
      const id = result?.id ?? result?.file_id ?? result?.attachment_id ?? result?.file?.id;
      if (typeof id !== "string" || !id)
        throw new MinraError(`monX beyin dosya kimliği döndürmedi (alanlar: ${Object.keys(result || {}).join(", ")}).`, 502);
      return { id, name };
    },
    /** The developer changed a monX draft before Kaydet: SAP checks exactly that source (no model) and the answer
     *  carries a new signed proposal (POST /v1/dev/programs/draft); nothing is written yet. */
    async programDraft(input: { name?: unknown; package?: unknown; title?: unknown; source?: unknown }, signal: AbortSignal) {
      const name = typeof input.name === "string" ? input.name.trim().toUpperCase() : "";
      const pkg = typeof input.package === "string" ? input.package.trim().toUpperCase() : "";
      const title = typeof input.title === "string" ? input.title.trim() : "";
      if (!PROGRAM.test(name)) throw new MinraError("Yalnız Z/Y programları oluşturulabilir.", 400);
      if (!/^[A-Z0-9_$\/]{1,30}$/.test(pkg)) throw new MinraError("Geçersiz paket.", 400);
      if (!title || title.length > 70) throw new MinraError("Program başlığı 1-70 karakter olmalı.", 400);
      if (typeof input.source !== "string" || !input.source.trim()) throw new MinraError("Kaynak boş olamaz.", 400);
      return call("/v1/dev/programs/draft", signal, { name, package: pkg, title, source: input.source });
    },
    /**
     * What SAP decides about the request before a write (YCL_MONX_TRANSPORT, hand-over cases A-H): per object
     * package, lock (request, task, owner, has the user a task), editor lock; the user's requests for the
     * package and whether a new request may be created. Read-only.
     */
    async transportOptions(input: { objects?: unknown; package?: unknown }, signal: AbortSignal) {
      const objects = Array.isArray(input.objects) ? input.objects.slice(0, 50) : [];
      const clean = objects.flatMap((o: any) => {
        const type = typeof o?.type === "string" ? o.type.trim().toUpperCase() : "";
        const name = typeof o?.name === "string" ? o.name.trim().toUpperCase() : "";
        return /^[A-Z]{4}$/.test(type) && /^[A-Z0-9_/]{1,40}$/.test(name) ? [{ type, name, new: o.new === true }] : [];
      });
      if (!clean.length) throw new MinraError("Nesne listesi geçersiz.", 400);
      const pkg = typeof input.package === "string" ? input.package.trim().toUpperCase() : "";
      if (pkg && !/^\$?[A-Z0-9_/]{1,30}$/.test(pkg)) throw new MinraError("Geçersiz paket.", 400);
      return call("/v1/dev/transport-options", signal, { objects: clean, package: pkg });
    },
    /** The customer's naming rules as SAP holds them (YMONX DEV or ADMIN in SAP). */
    async namingRules(pkg: unknown, signal: AbortSignal) {
      const p = typeof pkg === "string" ? pkg.trim().toUpperCase() : "";
      if (p && !/^\$?[A-Z0-9_/]{1,30}$/.test(p)) throw new MinraError("Geçersiz paket.", 400);
      return call(`/v1/dev/naming-rules${p ? `?package=${encodeURIComponent(p)}` : ""}`, signal);
    },
    /** Replaces the rule file; SAP requires YMONX ADMIN and refuses the whole file on one bad row. */
    async uploadNamingRules(input: { content?: unknown }, signal: AbortSignal) {
      const content = typeof input.content === "string" ? input.content : "";
      if (!content.trim() || content.length > 1_000_000) throw new MinraError("Kural dosyası boş ya da 1 MB'tan büyük.", 400);
      return call("/v1/dev/naming-rules", signal, { content }, true, undefined, "PUT");
    },
    /** The object types SAP has registered (YMONX_OBJTYPE): the plan card is drawn from them. */
    objectTypes: (signal: AbortSignal) => call("/v1/dev/object-types", signal),
    /** SAP's five checks of names (YCL_MONX_NAMING_RULES); read-only. */
    async validateNames(input: { objects?: unknown; package?: unknown }, signal: AbortSignal) {
      const objects = (Array.isArray(input.objects) ? input.objects : []).slice(0, 50).flatMap((o: any) => {
        const type = typeof o?.type === "string" ? o.type.trim().toUpperCase() : "";
        const name = typeof o?.name === "string" ? o.name.trim().toUpperCase() : "";
        return /^[A-Z]{4}$/.test(type) && /^[A-Z0-9_/]{1,40}$/.test(name) ? [{ type, name, new: o.new !== false }] : [];
      });
      if (!objects.length) throw new MinraError("Kontrol edilecek ad yok.", 400);
      const pkg = typeof input.package === "string" ? input.package.trim().toUpperCase() : "";
      return call("/v1/dev/plan/validate", signal, { objects, package: /^\$?[A-Z0-9_/]{0,30}$/.test(pkg) ? pkg : "" });
    },
    async suggestNames(input: { rows?: unknown; package?: unknown }, signal: AbortSignal) {
      const rows = (Array.isArray(input.rows) ? input.rows : []).slice(0, 50).flatMap((r: any) => {
        const type = typeof r?.type === "string" ? r.type.trim().toUpperCase() : "";
        return /^[A-Z]{4}$/.test(type) ? [{ type, hint: typeof r?.hint === "string" ? r.hint.slice(0, 60) : "" }] : [];
      });
      const pkg = typeof input.package === "string" ? input.package.trim().toUpperCase() : "";
      // the package may be empty (not chosen yet) or local: without a rule SAP builds Z + hint
      if (!rows.length || !/^[A-Z0-9_/$]{0,30}$/.test(pkg)) throw new MinraError("Ad önerisi için geçerli paket ve satırlar gerekir.", 400);
      return call("/v1/dev/names/suggest", signal, { rows, package: pkg });
    },
    /** Only the user's "Uygula" reaches this; the brain and SAP check the hash of everything he saw. */
    /**
     * The brain's log of an apply written through ADT (27 Nov 2026): "start" with the rows and old contents before the
     * write, "result" after it, "rolledback" after a take-back; and reading it back (the owner only).
     */
    async applyLog(input: { apply_id: string; step: "start" | "result" | "rolledback"; request?: string;
      rows?: { seq: number; type: string; name: string; action: string; request: string; old?: string }[];
      results?: { seq: number; ok: boolean; message: string; action?: "CREATED_FG" }[] }, signal: AbortSignal) {
      if (!/^[0-9a-f]{32}$/.test(input.apply_id)) throw new MinraError("Geçersiz uygulama.", 400);
      return call("/v1/dev/source/applylog", signal, { request: "", rows: [], results: [], ...input });
    },
    async applyLogGet(applyId: string, signal: AbortSignal): Promise<{ request: string; state: string;
      rows: { seq: number; type: string; name: string; action: string; request: string; old: string; status: string; message: string }[] }> {
      if (!/^[0-9a-f]{32}$/.test(applyId)) throw new MinraError("Geçersiz uygulama.", 400);
      return call(`/v1/dev/source/applylog/${applyId}`, signal);
    },
    async applyWorkcopy(input: { apply_id?: unknown; request?: unknown; objects?: unknown; sha256?: unknown; mode?: "prepare" | "authorize" },
      signal: AbortSignal) {
      if (typeof input.apply_id !== "string" || !/^[0-9a-f]{32}$/.test(input.apply_id)) throw new MinraError("Geçersiz uygulama.", 400);
      if (typeof input.sha256 !== "string" || !HASH.test(input.sha256)) throw new MinraError("Geçersiz onay özeti.", 400);
      if (!Array.isArray(input.objects) || !input.objects.length || input.objects.length > 30)
        throw new MinraError("1-30 nesne uygulanabilir.", 400);
      return call("/v1/dev/apply", signal, {
        apply_id: input.apply_id,
        request: typeof input.request === "string" ? input.request : "",
        objects: input.objects,
        sha256: input.sha256,
        activate: (input as { activate?: unknown }).activate !== false,
        ...(input.mode === "prepare" || input.mode === "authorize" ? { mode: input.mode } : {}),
      });
    },
    /** After the ADT write of a prepared apply: its outcome per log row in SAP (the take-back reads that log). */
    async recordApply(applyId: string, results: { seq: number; ok: boolean; message: string; action?: "CREATED_FG" }[],
      signal: AbortSignal) {
      if (!/^[0-9a-f]{32}$/.test(applyId) || !results.length) throw new MinraError("Geçersiz uygulama sonucu.", 400);
      return call("/v1/dev/apply", signal, {
        apply_id: applyId,
        mode: "record",
        results: results.map((r) => ({ seq: r.seq, ok: r.ok, message: r.message.slice(0, 2000), ...(r.action ? { action: r.action } : {}) })),
        sha256: createHash("sha256").update(`monx-apply-record-v1\n${applyId}`).digest("hex"),
      });
    },
    /** Doğrula of a working copy (26 Nov 2026): SAP's checks of Uygula's pre-check; nothing is written. */
    async checkWorkcopy(input: { objects?: unknown }, signal: AbortSignal) {
      if (!Array.isArray(input.objects) || !input.objects.length || input.objects.length > 30)
        throw new MinraError("1-30 nesne kontrol edilebilir.", 400);
      return call("/v1/dev/check", signal, { objects: input.objects });
    },
    async rollbackApply(input: { apply_id?: unknown; sha256?: unknown; mode?: "prepare" | "record";
      results?: { seq: number; ok: boolean; message: string }[] }, signal: AbortSignal) {
      if (typeof input.apply_id !== "string" || !/^[0-9a-f]{32}$/.test(input.apply_id)) throw new MinraError("Geçersiz uygulama.", 400);
      if (typeof input.sha256 !== "string" || !HASH.test(input.sha256)) throw new MinraError("Geçersiz onay özeti.", 400);
      return call("/v1/dev/apply/rollback", signal, {
        apply_id: input.apply_id, sha256: input.sha256,
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.mode === "record" ? { results: (input.results || []).map((r) => ({ ...r, message: r.message.slice(0, 2000) })) } : {}),
      });
    },
    /** The user's "Yeni request": a Workbench request with his task (TR_INSERT_REQUEST_WITH_TASKS in SAP). */
    async createRequest(input: { text?: unknown; package?: unknown }, signal: AbortSignal) {
      const text = typeof input.text === "string" ? input.text.trim() : "";
      const pkg = typeof input.package === "string" ? input.package.trim().toUpperCase() : "";
      if (!text || text.length > 60) throw new MinraError("Request açıklaması 1-60 karakter olmalı.", 400);
      if (!/^[A-Z0-9_/]{1,30}$/.test(pkg)) throw new MinraError("Request için taşınabilir bir paket gerekir.", 400);
      return call("/v1/dev/requests", signal, { text, package: pkg });
    },
    /** Only the user's explicit approval reaches this; the monX brain and SAP re-check the hash. */
    async approve(input: { token: unknown; sha256: unknown; transport: unknown }, signal: AbortSignal) {
      const transport = typeof input.transport === "string" ? input.transport.trim().toUpperCase() : "";
      if (typeof input.token !== "string" || input.token.length < 10 || input.token.length > 600_000)
        throw new MinraError("Geçersiz öneri.", 400);
      if (typeof input.sha256 !== "string" || !HASH.test(input.sha256))
        throw new MinraError("Geçersiz öneri özeti.", 400);
      // empty: a local package ($TMP), which records nothing; SAP refuses it for a transportable package
      if (transport && !TRANSPORT.test(transport))
        throw new MinraError("Transport numarası geçersiz (ör. MBPK900123).", 400);
      return call("/v1/dev/approve", signal, {
        proposal_token: input.token,
        sha256: input.sha256,
        transport,
      });
    },
    /**
     * Source the user wrote in monX Coder, written by YCL_MONX_DEV in SAP (never sent to the brain):
     * a dry run first returns the hash of exactly this source, the write then names that hash.
     * Only the user's "SAP'ye yaz" confirmation reaches this.
     */
    /** SE38's Save: the source goes to SAP as the inactive version, also with syntax errors. */
    async saveSource(input: { name: unknown; source: unknown; transport?: unknown }, signal: AbortSignal) {
      // The request records the change like SE38's Save (YCL_MONX_HTTP puts it in the user's task)
      const body = sourceBody(input.name, input.source, input.transport ?? "");
      const saved = await step("/v1/dev/source/save", body, signal);
      if (!saved?.ok) throw refused(saved);
      return { saved: true, transport: String(saved.transport || ""), task: String(saved.task || "") };
    },
    /**
     * SE38's Activate: YCL_MONX_DEV writes the active version after all its gates (syntax, transport,
     * log), then the inactive version goes. Only the user's "Aktive et" confirmation reaches this.
     */
    async activateSource(input: { name: unknown; source: unknown; transport: unknown }, signal: AbortSignal) {
      const body = sourceBody(input.name, input.source, input.transport);
      // A dry run returns the hash of exactly this source; the write names that hash.
      const check = await step("/v1/dev/source/check", body, signal);
      if (!check?.ok || !HASH.test(String(check.sha256))) throw refused(check);
      const written = await step(
        "/v1/dev/source/write",
        { ...body, sha256: check.sha256, drop_inactive: "X" },
        signal,
      );
      if (!written?.ok) throw refused(written);
      return {
        unchanged: written.unchanged === true,
        package: String(written.package || check.package || ""),
        transport: String(written.transport || ""),
        task: String(written.task || ""),
        lines: Number(written.lines) || 0,
      };
    },
  };
  function sourceBody(rawName: unknown, source: unknown, rawTransport: unknown) {
    const name = typeof rawName === "string" ? rawName.trim().toUpperCase() : "";
    const transport = typeof rawTransport === "string" ? rawTransport.trim().toUpperCase() : "";
    if (!PROGRAM.test(name)) throw new MinraError("Yalnız Z/Y programları yazılabilir.", 400);
    if (transport && !TRANSPORT.test(transport))
      throw new MinraError("Transport numarası geçersiz (ör. MBPK900123).", 400);
    // The source travels base64 encoded (+1/3); SAP takes source writes up to 6 MB (YCL_MONX_HTTP)
    if (typeof source !== "string" || !source.trim())
      throw new MinraError("Kaynak boş olamaz.", 400);
    if (Buffer.byteLength(source, "utf8") > 4_400_000)
      throw new MinraError("Kaynak SAP'ye en fazla 4,4 MB yazılabilir.", 400);
    return {
      name,
      transport,
      source_b64: Buffer.from(source.replace(/\r\n/g, "\n"), "utf8").toString("base64"),
    };
  }
  function refused(result: any) {
    const errors: { code?: string; message?: string; line?: number }[] = Array.isArray(result?.errors)
      ? result.errors
      : [];
    const text = errors
      .map((e) =>
        e.code === "syntax_error"
          ? `Satır ${e.line ?? "?"}: ${e.message}`
          : SOURCE_ERRORS[String(e.code)] || e.message || String(e.code),
      )
      .join(" · ");
    return new MinraError(`SAP yazmadı: ${text || "bilinmeyen neden"}`, 422);
  }
  async function step(path: string, payload: unknown, signal: AbortSignal) {
    try {
      return await call(path, signal, payload);
    } catch (e) {
      // Before YCL_MONX_HTTP has the source paths, SAP passes them on to the brain, which does not know them.
      if (e instanceof MinraError && e.status === 404)
        throw new MinraError(
          "SAP'de bu işlem için giriş henüz yok (YCL_MONX_HTTP, docs/ycl_monx_http_source_write.abap).",
          501,
        );
      throw e;
    }
  }
}
