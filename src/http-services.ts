import { withHumanErrors } from "./error-text";
import type {
  ConnectionReport,
  DeveloperServices,
  Diagnostic,
  TestResult,
} from "./contracts";

/** Proposed same-origin HTTP boundary. These routes must be implemented by the host. */
/** The HTTP services; every failure reaches the screen as one Turkish sentence (withHumanErrors, 27 Nov 2026). */
export function createHttpServices(basePath = "/v1/dev"): DeveloperServices {
  return withHumanErrors(createRawHttpServices(basePath));
}

function createRawHttpServices(basePath: string): DeveloperServices {
  if (
    !basePath.startsWith("/") ||
    basePath.startsWith("//") ||
    basePath.includes("?") ||
    basePath.includes("#")
  )
    throw new Error("Backend yolu aynı origin üzerinde göreli olmalı.");
  const base = basePath.replace(/\/$/, "");
  /** POST to the server's monX brain routes (<base>/minra/<path>); the error text is the server's. */
  async function minraPost(path: string, input: unknown, signal: AbortSignal, fallback: string): Promise<any> {
    const response = await fetch(`${base}/minra/${path}`, {
      method: "POST",
      signal,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || fallback);
    return result;
  }
  /** The user's own program source, saved (inactive) or activated in SAP through YCL_MONX_DEV. */
  async function sourceCall(action: "save" | "activate", input: unknown, signal: AbortSignal, failure: string) {
    const response = await fetch(`${base}/sap/source/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(input),
      signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || failure);
    return result;
  }
  async function request(
    path: string,
    method: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      credentials: "same-origin",
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      if (response.status === 409)
        throw new Error(
          "Çalışma kopyası sunucuda değişti. Güncel revizyonu açıp yeniden deneyin.",
        );
      if (response.status === 401 || response.status === 403)
        throw new Error("Oturum veya işlem yetkisi doğrulanamadı.");
      throw new Error(
        `MONX servisi işlemi tamamlayamadı (HTTP ${response.status}).`,
      );
    }
    return response.json();
  }
  function diagnostics(value: unknown): Diagnostic[] {
    if (
      !Array.isArray(value) ||
      value.some(
        (d) =>
          !d ||
          !["error", "warning", "info"].includes(d.severity) ||
          typeof d.message !== "string" ||
          typeof d.source !== "string",
      )
    )
      throw new Error("Sunucu geçersiz kontrol sonucu döndürdü.");
    return value;
  }
  const sapPost = async (route: string, body: unknown, signal: AbortSignal) => {
    const response = await fetch(`${base}${route}`, {
      method: "POST", signal, credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "SAP cevap vermedi.");
    return result;
  };
  return {
    codeCompletion: async (input, signal) => (await sapPost("/sap/completion", input, signal)).proposals || [],
    elementInfo: async (input, signal) => (await sapPost("/sap/elementinfo", input, signal)).info ?? null,
    atcCheck: async (uri, signal) => (await sapPost("/sap/atc", { uri }, signal)).findings || [],
    sourceVersions: async (sourceUri, signal) => (await sapPost("/sap/versions", { sourceUri }, signal)).versions || [],
    versionSource: async (sourceUri, contentUri, signal) => {
      const result = await sapPost("/sap/version", { sourceUri, contentUri }, signal);
      if (typeof result.source !== "string") throw new Error("Version okunamadı.");
      return result.source;
    },
    renamePlaces: async (input, signal) => {
      const r = await sapPost("/sap/rename", input, signal);
      return { oldName: r.oldName || "", objects: r.objects || [] };
    },
    dataPreview: async (name, rows, signal) => {
      const r = await sapPost("/sap/datapreview", { name, rows }, signal);
      return { name: r.name || name, columns: r.columns || [], rows: r.rows || [], seconds: r.seconds || 0 };
    },
    unitRun: async (uri, signal) => {
      const result = await sapPost("/sap/unit", { uri }, signal);
      return { methods: result.methods || [], alerts: result.alerts || [] };
    },
    prettyPrint: async (source, signal) => {
      const response = await fetch(`${base}/sap/prettyprint`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.source !== "string") throw new Error(result.error || "SAP Pretty Printer çalışmadı.");
      return result.source;
    },
    syntaxCheck: async (input, signal) => {
      const response = await fetch(`${base}/sap/check`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result)) throw new Error(result.error || "SAP sözdizimi kontrolü çalışmadı.");
      return result;
    },
    whereUsed: async (kind, name, signal) => {
      const response = await fetch(`${base}/sap/where-used?${new URLSearchParams({ kind, name })}`, {
        signal,
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result)) throw new Error(result.error || "Kullanım listesi okunamadı.");
      return result;
    },
    searchSapObjects: async (query, type, signal) => {
      const response = await fetch(
        `${base}/sap/search?${new URLSearchParams({ query, type })}`,
        { signal, credentials: "same-origin" },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "SAP nesneleri aranamadı.");
      if (!Array.isArray(result.objects) || !Number.isInteger(result.limit))
        throw new Error("Geçersiz SAP arama yanıtı.");
      return result;
    },
    openSapObject: async (uri, signal) => {
      const response = await fetch(
        `${base}/sap/source?${new URLSearchParams({ uri })}`,
        { signal, credentials: "same-origin" },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "SAP kaynağı açılamadı.");
      return result;
    },
    saveSapSource: (input, signal) => sourceCall("save", input, signal, "Kod SAP'ye kaydedilemedi."),
    sapTransportInfo: async (uri, signal, pkg) => {
      const response = await fetch(`${base}/sap/transport?${new URLSearchParams({ uri, ...(pkg ? { package: pkg } : {}) })}`, {
        signal,
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.local !== "boolean" || !Array.isArray(result.requests))
        throw new Error(result.error || "Request bilgisi okunamadı.");
      return result;
    },
    sapNavigationTarget: async (input, signal) => {
      const response = await fetch(`${base}/sap/navigation`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Tanım bulunamadı.");
      return result.target ?? null;
    },
    agentApi: async (method, path, body) => {
      const response = await fetch(`${base}${path}`, {
        method,
        credentials: "same-origin",
        ...(method === "GET" ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }),
      });
      let result: any = {};
      try {
        result = await response.json().catch(() => ({}));
      } catch {}
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      return result;
    },
    planStep: async (agentId, action, input) => {
      const response = await fetch(`${base}/plan/${encodeURIComponent(agentId)}/${action}`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input ?? {}),
      });
      const result = await response.json().catch(() => ({}));
      return { status: response.status, body: result };
    },
    engine: async (method, path, body) => {
      const response = await fetch(`${base}/minra/engine${path}`, {
        method,
        credentials: "same-origin",
        ...(method === "GET" || method === "DELETE" ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }),
      });
      let result: any = {};
      try {
        result = await response.json().catch(() => ({}));
      } catch {}
      return { status: response.status, body: result };
    },
    agentTemplates: async (signal) => {
      const response = await fetch(`${base}/minra/agent-handoffs`, { signal, credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Şablonlar alınamadı.");
      return result.handoffs ?? [];
    },
    agentTemplate: async (id, signal) => {
      const response = await fetch(`${base}/minra/agent-handoffs/${encodeURIComponent(id)}`, {
        signal,
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Şablon alınamadı.");
      return result;
    },
    takeAgentTemplate: async (id) => {
      const response = await fetch(`${base}/minra/agent-handoffs/${encodeURIComponent(id)}/take`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Şablon üstlenilemedi.");
      return result;
    },
    applyAgentTemplate: async (id, agentId) => {
      const response = await fetch(`${base}/minra/agent-handoffs/${encodeURIComponent(id)}/apply`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(agentId ? { agentId } : {}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Tasarım ajana uygulanamadı.");
      return result;
    },
    readyAgentTemplate: async (id, note) => {
      const response = await fetch(`${base}/minra/agent-handoffs/${encodeURIComponent(id)}/ready`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Bildirim gönderilemedi.");
      return result;
    },
    publishAgentTemplate: async (id, note) => {
      const response = await fetch(`${base}/minra/agent-handoffs/${encodeURIComponent(id)}/publish`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Yayınlanamadı.");
      return result;
    },
    notifications: async () => {
      const response = await fetch(`${base}/minra/notifications`, { credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Bildirimler alınamadı.");
      return { notifications: Array.isArray(result.notifications) ? result.notifications : [],
        unread: Number(result.unread) || 0 };
    },
    markNotificationRead: async (id) => {
      const path = id ? `/minra/notifications/${encodeURIComponent(id)}/read` : "/minra/notifications/read-all";
      await fetch(`${base}${path}`, { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: "{}" });
    },
    returnAgentTemplate: async (id, note) => {
      const response = await fetch(`${base}/minra/agent-handoffs/${encodeURIComponent(id)}/return`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Şablon geri gönderilemedi.");
      return result;
    },
    createSapTransport: async (input, signal) => {
      const response = await fetch(`${base}/sap/transport`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !/^[A-Z0-9]{3}K\d{6}$/.test(String(result.request)))
        throw new Error(result.error || "Request oluşturulamadı.");
      return result;
    },
    activateSapSource: (input, signal) => sourceCall("activate", input, signal, "Program aktive edilemedi."),
    transportOptions: async (input, signal) => {
      const response = await fetch(`${base}/minra/transport-options`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.objects) || !Array.isArray(result.requests))
        throw new Error(result.error || "SAP request bilgisini vermedi.");
      return result;
    },
    validateNames: (input, signal) => minraPost("plan/validate", input, signal, "SAP adları kontrol edemedi."),
    objectTypes: async (signal) => {
      const response = await fetch(`${base}/minra/object-types`, { signal, credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.types)) throw new Error(result.error || "Nesne türleri okunamadı.");
      return result;
    },
    namingRules: async (pkg, signal) => {
      const response = await fetch(`${base}/minra/naming-rules?${new URLSearchParams({ package: pkg })}`, {
        signal,
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.rules)) throw new Error(result.error || "Kurallar okunamadı.");
      return result;
    },
    uploadNamingRules: async (content, signal) => {
      const response = await fetch(`${base}/minra/naming-rules`, {
        method: "PUT",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ content }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Kural dosyası yüklenemedi.");
      return result;
    },
    suggestNames: (input, signal) => minraPost("names/suggest", input, signal, "SAP ad öneremedi."),
    applyWorkcopy: (input, signal) => minraPost("apply", input, signal, "Uygulama SAP'ye yazılamadı."),
    rollbackApply: (input, signal) => minraPost("apply/rollback", input, signal, "Uygulama geri alınamadı."),
    checkWorkcopy: (input, signal) => minraPost("check", input, signal, "SAP kontrolü yapılamadı."),
    createRequest: async (input, signal) => {
      const response = await fetch(`${base}/minra/requests`, {
        method: "POST",
        signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !/^[A-Z0-9]{3}K\d{6}$/.test(String(result.request)))
        throw new Error(result.error || "Request oluşturulamadı.");
      return result;
    },
    redraftSapProgram: async (input, signal) => {
      const response = await fetch(`${base}/minra/programs/draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(input),
        signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "SAP kontrolü çalışmadı.");
      const answer = typeof result.answer === "string" ? result.answer : "";
      const p = Array.isArray(result.proposals) ? result.proposals[0] : null;
      if (!p || typeof p.token !== "string" || typeof p.sha256 !== "string") return { approval: null, answer };
      return {
        answer,
        approval: {
          token: p.token,
          sha256: p.sha256,
          kind: "program",
          name: String(p.name || input.name),
          package: String(p.package || input.package),
          title: String(p.title ?? input.title),
        },
      };
    },
    approveSapProposal: async (input, signal) => {
      const response = await fetch(`${base}/minra/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify(input),
        signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "Program SAP'ye yazılamadı.");
      const answer = typeof result.answer === "string" ? result.answer : "";
      // HTTP 200 also when SAP refused the write (e.g. EU 510, the name is locked): the write tool says so
      const refused = Array.isArray(result.tools) && result.tools.some((t: any) => t && t.ok === false);
      if (refused) throw new Error(answer || "SAP yazmayı reddetti.");
      return { answer };
    },
    checkConnections: async (signal) => {
      const result = (await request(
        "/connections/check",
        "POST",
        {},
        signal,
      )) as ConnectionReport;
      for (const key of ["sap", "ai"] as const) {
        if (
          !result?.[key] ||
          !["connected", "error", "unconfigured"].includes(result[key].state) ||
          typeof result[key].message !== "string" ||
          typeof result[key].checkedAt !== "string"
        )
          throw new Error("Sunucu geçersiz bağlantı durumu döndürdü.");
      }
      return result;
    },
    listWorkspaces: async () => {
      const response = await fetch(`${base}/workspaces`, {
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("Çalışma alanları alınamadı.");
      return await response.json().catch(() => ({}));
    },
    sapMetadata: async () => {
      const response = await fetch(`${base}/sap/metadata`, {
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "SAP metadata alınamadı.");
      return result;
    },
    versions: async (id) => {
      const response = await fetch(
        `${base}/versions/${encodeURIComponent(id)}`,
        { credentials: "same-origin" },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Version'lar alınamadı.");
      return result;
    },
    saveWorkspace: async (workspace, { expectedRevision, signal }) => {
      const result = (await request(
        `/workspaces/${encodeURIComponent(workspace.id)}`,
        "PUT",
        { workspace, expectedRevision },
        signal,
      )) as { revision?: unknown };
      if (!result || typeof result.revision !== "string" || !result.revision)
        throw new Error("Sunucu kayıt revizyonu döndürmedi.");
      return { revision: result.revision };
    },
    validate: async (workspace, signal) =>
      diagnostics(await request("/validate", "POST", { workspace }, signal)),
    generate: async ({ workspace, prompt, contextPaths, signal }) =>
      (await request(
        "/generate",
        "POST",
        { workspace, prompt, contextPaths },
        signal,
      )) as Awaited<ReturnType<NonNullable<DeveloperServices["generate"]>>>,
    dryRun: async (workspace, signal) =>
      (await request("/dry-run", "POST", { workspace }, signal)) as TestResult,
    test: async (workspace, signal) => {
      const result = (await request(
        "/test",
        "POST",
        { workspace },
        signal,
      )) as TestResult;
      if (
        !result ||
        typeof result.runId !== "string" ||
        !result.runId ||
        typeof result.summary !== "string" ||
        ![result.passed, result.failed, result.skipped].every(
          (n) => Number.isInteger(n) && n >= 0,
        )
      )
        throw new Error("Sunucu geçersiz test sonucu döndürdü.");
      return { ...result, diagnostics: diagnostics(result.diagnostics) };
    },
    publish: async ({ signal, ...body }) => {
      const result = (await request("/publish", "POST", body, signal)) as {
        version?: unknown;
        digest?: unknown;
        notified?: unknown;
        live?: { version?: unknown } | null;
        liveError?: unknown;
      };
      if (
        !result ||
        typeof result.version !== "string" ||
        !result.version ||
        typeof result.digest !== "string" ||
        !/^[a-f0-9]{64}$/i.test(result.digest)
      )
        throw new Error("Sunucu geçerli version ve SHA-256 özeti döndürmedi.");
      return { version: result.version, digest: result.digest, notified: result.notified === true,
        ...(typeof result.live?.version === "number" ? { liveVersion: result.live.version } : {}),
        ...(typeof result.liveError === "string" && result.liveError ? { liveError: result.liveError } : {}) };
    },
  };
}
