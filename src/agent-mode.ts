import { BUSINESS_CLASS_TEMPLATE } from "./agent-class-template";
import type { SourceFile, Workspace } from "./contracts";

/**
 * MONX Coder "Ajan modu" (10 Dec 2026): the developer walks a business user's agent step by step instead of a block
 * list with JSON. The path is ① Anla › one step per block that needs an implementation (in flow order) › agent.py
 * (written from the steps; then the old code agent way: Test, Yayımla).
 * The assistant gets each step as data (a workspace file, so the brain needs nothing new); the chat shows one short
 * sentence. Decisions: one business class per agent, one method per read (SAP okuma = the developer's ABAP method).
 */

export type AgentTask = {
  agentId: string;
  name?: string;
  owner?: string;
  businessRev?: number;
  handoff?: { id: string; status: string; sentBy?: string; takenBy?: string; note?: string; returnedNote?: string } | null;
  developerPoints?: { id: string; block: string; text: string }[];
  notReady?: { block: string; name: string; implStatus: string }[];
  qualityGaps?: { class?: string; block?: string; problem?: string; message: string }[];
  reads?: { blockId: string; name: string; text: string; fields: string[]; clarifications: string[]; implKind: string }[];
  document?: { blocks: AgentBlock[]; edges?: { from: string; outcome?: string; to: string }[] };
  implKinds?: Record<string, string[]>;
};

export type AgentBlock = {
  id: string;
  type: string;
  business: { name?: string; text?: string; understood?: string; outcomes?: { id: string; label: string }[];
    clarifications?: { sentence: string }[] };
  impl?: { kind?: string; config?: any };
  implStatus?: string;
  staleReason?: string;
};

export type AgentStep =
  | { key: "anla"; title: string; done: boolean }
  | { key: string; title: string; done: boolean; block: AgentBlock }
  | { key: "teslim"; title: string; done: boolean };

/** Blocks without a technical layer (Bitiş, Not): never a step. */
const NO_STEP = new Set(["end", "note"]);

export const TYPE_LABEL: Record<string, string> = {
  start: "Başlangıç", sap_read: "SAP okuma", ai: "Yapay zekâ", approval: "Onay", sap_action: "SAP işlemi",
  decision: "Karar", request: "Bilgi iste", notify: "Bildirim", wait: "Bekle",
};

/** Handoff states in which someone works on it (Anla is behind the developer). */
const TAKEN = new Set(["taken", "ready", "rework", "accepted"]);

/** The blocks in the order the flow runs them (from Başlangıç along the arrows), the rest after in document order. */
export function flowOrder(task: AgentTask): AgentBlock[] {
  const blocks = task.document?.blocks || [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const next = new Map<string, string[]>();
  for (const e of task.document?.edges || []) next.set(e.from, [...(next.get(e.from) || []), e.to]);
  const seen = new Set<string>();
  const out: AgentBlock[] = [];
  const queue = blocks.filter((b) => b.type === "start").map((b) => b.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    out.push(byId.get(id)!);
    queue.push(...(next.get(id) || []));
  }
  for (const b of blocks) if (!seen.has(b.id)) out.push(b);
  return out;
}

export function steps(task: AgentTask): AgentStep[] {
  const blocks = flowOrder(task).filter((b) => !NO_STEP.has(b.type));
  const work: AgentStep[] = blocks.map((b) => ({
    key: b.id,
    title: `${TYPE_LABEL[b.type] || b.type}: ${b.business.name || b.id}`,
    done: b.implStatus === "ready",
    block: b,
  }));
  const taken = !!task.handoff && TAKEN.has(task.handoff.status);
  return [
    { key: "anla", title: "Anla", done: taken || !task.handoff },
    ...work,
    { key: "teslim", title: "agent.py", done: false },
  ];
}

/** Where the developer continues: the first step not done (Teslim when everything else is). */
export function currentStep(all: AgentStep[]): string {
  return (all.find((s) => !s.done) || all[all.length - 1]).key;
}

export function nextStep(all: AgentStep[], key: string): string | null {
  const i = all.findIndex((s) => s.key === key);
  const after = all.slice(i + 1).find((s) => !s.done);
  return after ? after.key : i + 1 < all.length ? all[i + 1].key : null;
}

/** The blocks before this one along the arrows, nearest first. */
export function earlierBlocks(task: AgentTask, id: string): AgentBlock[] {
  const blocks = new Map((task.document?.blocks || []).map((b) => [b.id, b]));
  const prev = new Map<string, string[]>();
  for (const e of task.document?.edges || []) prev.set(e.to, [...(prev.get(e.to) || []), e.from]);
  const seen = new Set([id]);
  const queue = [...(prev.get(id) || [])];
  const out: AgentBlock[] = [];
  while (queue.length) {
    const x = queue.shift()!;
    if (seen.has(x) || !blocks.has(x)) continue;
    seen.add(x);
    out.push(blocks.get(x)!);
    queue.push(...(prev.get(x) || []));
  }
  return out;
}

/** The data a mail can send: the AI results (in its text) and SAP reads (an Excel file) before it, nearest first. */
export function dataSources(task: AgentTask, id: string): AgentBlock[] {
  return earlierBlocks(task, id).filter((b) => b.type === "sap_read"
    || (b.type === "ai" && (b.impl?.config?.task || "summarize") === "summarize"));
}

/** A proposal over what is saved: what the developer already filled in stays. */
export function withProposal(saved: any, proposed: any): any {
  const filled = (v: unknown) => !(v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)
    || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length));
  const out: any = { ...(proposed || {}) };
  for (const [k, v] of Object.entries(saved || {})) {
    if (k === "to" && (v as any)?.kind === "email" && !((v as any).emails || []).some((e: string) => e.trim())) continue;
    // a monX mail goes to typed addresses (or the mail's sender / the item's own address); an owner or SAP users
    // left from an older save cannot be sent and would hide the address the business user wrote
    if (k === "to" && ((saved as any).channel || "email") === "email"
      && !["email", "sender", "data"].includes((v as any)?.kind)) continue;
    if (filled(v)) out[k] = v;
  }
  return out;
}

/** Zamanlı başlangıç: "dakika saat * * gün" (every day or Monday to Friday) and back. */
export function dailyCron(time: string, weekdays: boolean): string {
  const [h, m] = (time || "17:00").split(":").map((x) => Number(x) || 0);
  return `${m} ${h} * * ${weekdays ? "1-5" : "*"}`;
}

export function cronTime(cron: string | undefined): { time: string; weekdays: boolean } | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5)$/.exec((cron || "").trim());
  if (!m) return null;
  return { time: `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`, weekdays: m[3] === "1-5" };
}

/** The agent's business class (one per agent): YCL_MONX_A<agent no>_V1, the name the brain's template expects. */
export function businessClass(task: AgentTask): string {
  const known = (task.document?.blocks || []).map((b) => b.impl?.kind === "class_method" ? b.impl.config?.class : "")
    .find((c) => typeof c === "string" && c);
  if (known) return String(known).toUpperCase();
  const no = task.agentId.replace(/^agt_/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
  return `YCL_MONX_A${no}_V1`;
}

/** A read's method (the operation id DESCRIBE lists and impl.config.method names): read_ + the block's name in ABAP
 * letters, lower case like the template's open_orders (at most 30 characters). */
export function readMethod(block: AgentBlock): string {
  const tr: Record<string, string> = { ç: "C", ğ: "G", ı: "I", İ: "I", ö: "O", ş: "S", ü: "U", Ç: "C", Ğ: "G", Ö: "O", Ş: "S", Ü: "U" };
  const base = (block.business.name || block.id).replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => tr[c] || c)
    .toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `READ_${base || "DATA"}`.slice(0, 30).replace(/_+$/, "").toLowerCase();
}

function bullet(lines: (string | number | false | null | undefined)[]): string {
  return lines.filter(Boolean).join("\n");
}

/** What the business user wants, in their words: the whole agent in a few lines (the Anla step and every prompt). */
export function agentSummary(task: AgentTask): string {
  const rows = flowOrder(task).filter((b) => !NO_STEP.has(b.type)).map((b, i) =>
    `${i + 1}. ${TYPE_LABEL[b.type] || b.type} · ${b.business.name || b.id}: ${(b.business.text || "").trim() || "—"}`);
  return bullet([
    `Ajan: ${task.name || task.agentId} (${task.agentId}) · iş kullanıcısı ${task.handoff?.sentBy || task.owner || "?"}`
      + ` · iş katmanı Version ${task.businessRev ?? "?"}`,
    task.handoff?.note && `İş kullanıcısının notu: ${task.handoff.note}`,
    "Akış (iş kullanıcısının sözleriyle):",
    ...rows,
  ]);
}

/**
 * The step for the assistant: the short sentence the chat shows (as if the developer said it) and the step file the
 * model reads (data). The read step follows the decision: one business class per agent, one method per read.
 */
export function stepPrompt(task: AgentTask, step: AgentStep): { message: string; file: string } {
  const summary = agentSummary(task);
  if (step.key === "anla") {
    return {
      message: `"${task.name || task.agentId}" ajanını üstleniyorum. Bana iş kullanıcısının ne istediğini kısaca anlat, ` +
        "belirsiz ya da eksik gördüğün noktaları söyle.",
      file: bullet([summary, "",
        "Görev: iş kullanıcısının ne istediğini geliştiriciye 3-4 cümleyle iş dilinde anlat. Sonra belirsiz noktaları " +
        "madde madde yaz (örnek: alıcı kim, eşik değeri ne, hangi organizasyon). Kod yazma."]),
    };
  }
  if (step.key === "teslim") {
    return {
      message: "agent.py'yi oluşturmadan önce eksik kalan bir şey var mı, kontrol eder misin?",
      file: bullet([summary, "",
        `Hazır olmayan adımlar: ${(task.notReady || []).map((n) => n.name).join(", ") || "yok"}`,
        `Kalite eksikleri: ${(task.qualityGaps || []).map((g) => g.message).join(" · ") || "yok"}`,
        "Görev: agent.py bu adımların ayarlarından üretilecek; üretmeden önce eksikleri iş dilinde, sırayla söyle. " +
        "Kod yazma."]),
    };
  }
  const b = (step as { block: AgentBlock }).block;
  const outcomes = (b.business.outcomes || []).map((o) => `${o.label} (${o.id})`).join(", ") || "sonraki adım";
  const points = (task.developerPoints || []).filter((p) => p.block === b.id).map((p) => `- ${p.text}`);
  const read = (task.reads || []).find((r) => r.blockId === b.id);
  const head = bullet([summary, "",
    `Şimdiki adım: ${TYPE_LABEL[b.type] || b.type} · "${b.business.name || b.id}" (blok ${b.id})`,
    `İş metni: ${(b.business.text || "").trim() || "—"}`,
    b.business.understood && `Kontrol turunun anladığı: ${b.business.understood}`,
    `Sonuçlar: ${outcomes}`,
    read?.fields.length && `Gereken bilgiler: ${read.fields.join(", ")}`,
    (read?.clarifications.length || b.business.clarifications?.length) &&
      `Netleştirmeler: ${(read?.clarifications || b.business.clarifications!.map((c) => c.sentence)).join(" | ")}`,
    points.length && `Geliştirici açık noktaları:\n${points.join("\n")}`,
  ]);
  if (b.type === "sap_read" || b.type === "sap_action") {
    // "Metodu hazırla" (11 Dec 2026): the method as the drawing built it; the developer only checks the plan card
    const cls = b.impl?.kind === "class_method" && b.impl.config?.class ? String(b.impl.config.class) : businessClass(task);
    const method = b.impl?.kind === "class_method" && b.impl.config?.method ? String(b.impl.config.method) : readMethod(b);
    const input = Object.entries((b.impl?.config?.input || {}) as Record<string, string>)
      .map(([k, v]) => `${k} ← ${v}`).join(", ");
    const write = b.type === "sap_action";
    return {
      message: `"${b.business.name || b.id}" ${write ? "işlemi" : "okuması"} için ${cls} sınıfına ${method} metodunu yaz.`,
      file: bullet([head, "",
        input && `Girdi (IV_INPUT JSON'unda, ajan bunlarla çağırır): ${input}`,
        write && "Bu bir yazma işlemi (DESCRIBE'da kind write): SIMULATE kipinde yalnız ne değişeceğini ev_data'da " +
          "{targetKey, changes} olarak döner, hiçbir şey yazmaz; RUN kipinde yazar (BAPI, COMMIT yok) ve ev_data'da " +
          "businessKey (ör. belge no) döner. İş reddi outcome failed, teknik hata exception.",
        `Karar (10.12.2026): her ajanın bir iş sınıfı vardır (${cls}), her okuma bloğu o sınıfta bir metottur. ` +
        "Okuma geliştiricinin yazdığı ABAP metoduyla yapılır; genel tablo okuma (table_read) kullanılmaz.",
        `Görev: ${cls} sınıfına ${method} işlemini ekle (sınıf yoksa oluştur; YIF_MONX_ACTION ve YIF_MONX_AGENT_OPS; ` +
        "şablon: is-sinifi-sablonu.abap dosyası; işlem id'si = metot adı). DESCRIBE'da id ve kind read; VALIDATE; RUN gereken " +
        "bilgileri satır satır döner ve bloğun her sonucunu (sonuç id'si) verir; yetki kontrolü (AUTHORITY-CHECK) " +
        "metodun içinde; COMMIT, RFC, e-posta yok; 7.40 sözdizimi. Yerel test sınıfında her sonuç için " +
        `${method.toUpperCase()}_<SONUÇ> adlı (en çok 30 karakter) bir test metodu. SAP'ye yazmayı her zamanki gibi paket ve request ` +
        "kartıyla öner. Önce geliştiriciye bir cümleyle ne yazdığını söyle (\"Bu okuma için SAP'de bir metot " +
        "yazıyorum, taslağa bakar mısın?\"), sonra kartı ver.",
        // 11 Dec 2026 (Furkan): what the agent does is settled on the drawing screen; here the code is written, and
        // only the class, package and request are chosen (on the card)
        "Soru sorma: iş kurallarını iş kullanıcısı akış ekranında belirledi, burada yalnız kod yazılır. Geliştiriciden " +
        "yalnız paket alınır (paket kartı, paket henüz belli değilse); request'i SAP'ye yazma kartı seçtirir, sınıf adı " +
        "yukarıda verildi. Bunların dışında soru ya da form kartı yok. Teknik seçimleri (hangi SAP tablosu ya da BAPI, " +
        "alanlar, filtreler, yetki kontrolü, testler) sen yap ve kartı verirken 'Varsayımlar:' diye en çok üç satırda " +
        "yaz; geliştirici beğenmezse kartta Revize der. \"Daha önce gönderilmemiş\", \"tekrar " +
        "bildirme\" gibi şartlar ABAP'ta tutulmaz (Z tablo, işaret alanı yok): bunu motorun tekrar kuralı yapar ve " +
        "o kural çizimdedir. Metot eleme yapmaz, her satırda o kaydın benzersiz anahtarını (ör. dump için tarih, saat, " +
        "sunucu ve kullanıcı) döner. Geliştirici açık noktaları teknikse kendin karar ver ve varsayım olarak yaz."]),
    };
  }
  return {
    message: `"${b.business.name || b.id}" adımı ne yapıyor? Kısaca anlat.`,
    file: bullet([head, "",
      `Ayarlar (Kontrol et'in iş metninden okuduğu, salt okunur): ${JSON.stringify(b.impl?.config || {})}`,
      "Görev: bu adımın ne yapacağını geliştiriciye iki üç cümleyle iş dilinde anlat. Ayarları değiştirme önerme: " +
      "değişiklik gerekiyorsa iş kullanıcısı çizimde yapar (11 Dec 2026). Kod yazma."]),
  };
}

/** The step as the chat's workspace: the model sees it as the open file (data), the brain needs nothing new. */
export function stepWorkspace(task: AgentTask, step: AgentStep): Workspace {
  const files: SourceFile[] = [{ path: "ajan-adimi.md", content: stepPrompt(task, step).file, language: "markdown" }];
  // the read step writes the business class: the template goes with it (the brain does not have it for the model)
  if ("block" in step && (step.block.type === "sap_read" || step.block.type === "sap_action"))
    files.push({ path: "is-sinifi-sablonu.abap", content: BUSINESS_CLASS_TEMPLATE, language: "abap" });
  return { schemaVersion: 1, id: `agent-mode-${task.agentId}`, name: `Ajan modu · ${task.name || task.agentId}`, mode: "agent", files };
}
