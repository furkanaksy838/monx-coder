import {
  ContainerModule,
  inject,
  injectable,
} from "@theia/core/shared/inversify";
import { Agent, AIVariableContribution, AIVariableResolutionRequest } from "@theia/ai-core";
import { LabelProviderContribution } from "@theia/core/lib/browser/label-provider";
import type { AIVariableResolver, AIVariableService } from "@theia/ai-core";
import { ImageContextVariable } from "@theia/ai-chat/lib/common/image-context-variable";
import {
  ChatAgent,
  ChatAgentLocation,
  MarkdownChatResponseContentImpl,
} from "@theia/ai-chat";
import type { MutableChatRequestModel } from "@theia/ai-chat";
import {DefaultChatAgentId,FallbackChatAgentId} from '@theia/ai-chat';
import { MONX_FILE_VARIABLE, MonxChangeContent, MonxCodeContext, MonxAskContent, MonxPackageContent, MonxPlanContent, MonxProgressContent, lastCallUsage } from "monx-ai/lib/browser/bridge";
import type { Workspace } from "../../../../../src/contracts";
import { isApplyIntent, workcopyFromWorkspace } from "../../../../../src/workcopy";

/** Attached files show as chips in the chat input; their content stays in MonxCodeContext.files. */
/** What a tool did, in the user's words (the chat never shows the tool's technical name). */
const TOOL_TEXT: Record<string, string> = {
  sap_query: "veri okuma", sap_describe_table: "tablo tanımı", sap_find_views: "görünüm arama",
  sap_analyze_program: "program analizi", sap_dev_read_source: "kaynak okuma", sap_dev_read_ddic: "sözlük okuma",
  sap_dev_propose_program: "program taslağı", sap_dev_propose_edit: "değişiklik taslağı",
  sap_dev_propose_change: "değişiklik taslağı", sap_dev_propose_class: "sınıf taslağı",
  sap_dev_propose_function: "fonksiyon modülü taslağı", sap_dev_propose_ddic: "sözlük taslağı",
  sap_dev_plan: "nesne planı", sap_dev_workcopy: "çalışma kopyası", sap_dev_create_program: "program oluşturma",
  sap_dev_write_source: "kaynak yazma", coder_read_file: "dosya okuma", coder_propose_files: "dosya önerisi",
  sap_exits_find: "geliştirme noktası arama", sap_agents_list: "SAP içi ajanlar", sap_agent_run: "SAP içi ajan",
}

/** The brain's "still being prepared" answers of a parked turn (monx_relay WAIT_ANSWER / STILL_ANSWER). */
function isWaitAnswer(answer: unknown): boolean {
  const text = typeof answer === "string" ? answer.trim() : "";
  return text.startsWith("Bu cevap uzun sürüyor") || text.startsWith("Cevap hâlâ hazırlanıyor");
}

@injectable()
class MonxFileVariable implements AIVariableContribution, AIVariableResolver {
  registerVariables(service: AIVariableService): void {
    service.registerResolver(MONX_FILE_VARIABLE, this);
  }
  canResolve(request: AIVariableResolutionRequest): number {
    return request.variable.name === MONX_FILE_VARIABLE.name ? 1 : 0;
  }
  async resolve(request: AIVariableResolutionRequest) {
    const name = String(request.arg || "");
    return { variable: request.variable, arg: name, value: name, contextValue: name };
  }
}
const IMAGE_EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg" };
/** Chips in the chat input: the file name and "Dosya"/"Görsel", not the variable name or the image data. */
@injectable()
class MonxAttachmentLabels implements LabelProviderContribution {
  canHandle(element: object): number {
    if (!AIVariableResolutionRequest.is(element)) return -1;
    return element.variable.name === MONX_FILE_VARIABLE.name || ImageContextVariable.isImageContextRequest(element) ? 20 : -1;
  }
  getIcon(element: AIVariableResolutionRequest): string {
    return element.variable.name === MONX_FILE_VARIABLE.name ? "codicon codicon-file" : "codicon codicon-file-media";
  }
  getName(element: AIVariableResolutionRequest): string | undefined {
    if (element.variable.name === MONX_FILE_VARIABLE.name) return String(element.arg || "");
    try {
      return ImageContextVariable.parseArg(String(element.arg || "")).name || "Görsel";
    } catch {
      return "Görsel";
    }
  }
  getDetails(element: AIVariableResolutionRequest): string {
    if (element.variable.name === MONX_FILE_VARIABLE.name) return "Dosya";
    try {
      const size = imageSize(ImageContextVariable.parseArg(String(element.arg || "")).data || "");
      return size ? `${size.width}×${size.height}` : "Görsel";
    } catch {
      return "Görsel";
    }
  }
}
/** Width and height from a PNG (IHDR) or JPEG (SOF marker) header; the image itself is not decoded. */
function imageSize(base64: string): { width: number; height: number } | undefined {
  const head = atob(base64.slice(0, 87384)); // ~64 KB is enough to reach a JPEG's SOF marker
  const byte = (i: number) => head.charCodeAt(i);
  const u16 = (i: number) => (byte(i) << 8) | byte(i + 1);
  if (head.startsWith("PNG")) return { width: (u16(16) << 16) | u16(18), height: (u16(20) << 16) | u16(22) };
  if (byte(0) !== 0xff || byte(1) !== 0xd8) return undefined;
  for (let i = 2; i + 9 < head.length; ) {
    if (byte(i) !== 0xff) return undefined;
    const marker = byte(i + 1);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { width: u16(i + 7), height: u16(i + 5) };
    i += 2 + u16(i + 2);
  }
  return undefined;
}
/**
 * Default agent. The monX brain runs behind SAP's /sap/bc/ymonx relay: it reads SAP in
 * the user's own session and returns program drafts that SAP writes only after
 * the user approves them with Kaydet. It has no tool that writes by itself.
 */
@injectable()
class MinraAgent implements ChatAgent {
  readonly id = "MONX";
  readonly name = "MONX";
  readonly description =
    "monX beyin · SAP verisini yetkinizle okur; program taslakları Kaydet onayıyla yazılır.";
  readonly iconClass = "codicon codicon-hubot";
  readonly locations = [ChatAgentLocation.Panel];
  readonly tags = ["monX beyin"];
  readonly variables: string[] = [];
  readonly prompts = [];
  readonly languageModelRequirements = [];
  readonly agentSpecificVariables = [];
  readonly functions: string[] = [];
  @inject(MonxCodeContext) protected readonly context!: MonxCodeContext;
  /** Every 2 s while the answer is prepared: the SAP steps of this user's running Coder turn (brain monx_live).
   *  A turn seen running first: until then the steps are the previous answer's. */
  protected pollSteps(progress: MonxProgressContent, request: MutableChatRequestModel): number {
    let running = false;
    let busy = false;
    const over = () => progress.phase === "done" || request.response.isCanceled;
    const timer = window.setInterval(async () => {
      if (over()) return window.clearInterval(timer);
      if (busy) return;
      busy = true;
      try {
        const known = this.context.conversations.get(request.session.id);
        const res = await fetch(`/api/monx/minra/live${known ? `?conversationId=${encodeURIComponent(known)}` : ""}`,
          { credentials: "same-origin", headers: { Accept: "application/json" } });
        const live = res.ok ? await res.json() : null;
        if (!live || !Array.isArray(live.steps) || over()) return;
        running = running || live.done === false;
        if (running)
          progress.steps = live.steps.slice(0, 40).map((s: any) => ({
            label: String(s.label || "SAP işlemi"), object: String(s.object || ""),
            state: s.state === "ok" || s.state === "error" ? s.state : "running",
          }));
      } catch {
        // the steps are a bonus: the answer comes all the same
      } finally {
        busy = false;
      }
    }, 2000);
    return timer;
  }

  async invoke(request: MutableChatRequestModel): Promise<void> {
    // "Düşünüyor · 0:12" at the top of the answer until it arrives (chat-cards.tsx ticks it every second)
    const progress = new MonxProgressContent();
    let polling: number | undefined;
    const finish = () => {
      progress.phase = "done";
      progress.doneAt = Date.now();
      window.clearInterval(polling);
    };
    try {
      const text = request.request.text
        .replace(/^@[^\s]+\s*/, "")
        .replace(/#(?:imageContext|monxFile)\S*/g, "")
        .trim();
      // "uygula" / "sap'ye yaz" / "onayla" with a working copy open: its change card, without asking the brain
      const open = isApplyIntent(text) ? workcopyFromWorkspace(this.context.workspace) : null;
      if (open) {
        request.response.response.addContent(new MarkdownChatResponseContentImpl(
          "Açık çalışma kopyası SAP'ye yazılmaya hazır. Kontrol edip **Onayla** düğmesine basın."));
        request.response.response.addContent(new MonxChangeContent({ kind: "workcopy", copy: open }) as any);
        request.response.complete();
        return;
      }
      request.response.response.addContent(progress as any);
      polling = this.pollSteps(progress, request);
      // the workspace this message is about: a file proposal in the answer is diffed against it
      const shown = this.context.agentWorkspace ?? this.context.workspace;
      const sentWorkspace = shown ? structuredClone(shown) : undefined;
      const { ids: attachments, names } = await this.attachments(request);
      // The files go with this message: shown in its answer, no longer waiting in the input for the next one
      (request.session as any).context?.clear?.();
      if (names.length)
        request.response.response.addContent(
          new MarkdownChatResponseContentImpl(`📎 **Ekler:** ${names.map((n) => `\`${n}\``).join(", ")}\n\n`),
        );
      const response = await fetch("/api/monx/minra/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          message: this.withObject(text || "Ekteki dosyalara bak.").slice(0, 4000),
          conversationId: this.context.conversations.get(request.session.id),
          folderId: this.context.folders.get(request.session.id),
          attachments,
          // the open workspace (files, active file, selection): "bu dosya", "burası" mean these
          context: this.workspaceContext(sentWorkspace),
        }),
      });
      let body = await response.json();
      if (!response.ok) throw new Error(body.error || "monX beyin yanıt vermedi.");
      if (isWaitAnswer(body.answer)) progress.phase = "waiting";
      this.context.conversations.set(request.session.id, body.conversation_id);
      // A long answer is parked by the brain ("uzun sürüyor ... devam yazın"): Coder fetches it by itself
      // (resume: nothing of the waiting is stored), while the chat shows its in-progress state (25 Nov 2026)
      for (let round = 0; round < 20 && isWaitAnswer(body.answer) && !request.response.isCanceled; round++) {
        const again = await fetch("/api/monx/minra/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ message: "devam", conversationId: body.conversation_id, resume: true }),
        });
        const next = await again.json().catch(() => ({}));
        if (again.status === 409) break;        // nothing waits any more (e.g. the brain restarted): show the note
        if (!again.ok) throw new Error(next.error || "monX beyin yanıt vermedi.");
        body = next;
        if (isWaitAnswer(body.answer)) progress.phase = "waiting";
      }
      finish();
      this.context.setFill(request.session.id, body.context);          // the ring next to Gönder
      if (request.response.isCanceled) return;
      // what SAP did, in words (hand-over: technical names such as sap_dev_propose_program are never shown)
      const counted = new Map<string, number>();
      for (const tool of Array.isArray(body.tools) ? body.tools : []) {
        if (!tool?.tool || tool.tool === "no_sap_data") continue;
        const label = `${TOOL_TEXT[tool.tool] || "SAP işlemi"}${tool.ok === false ? " (hata)" : ""}`;
        counted.set(label, (counted.get(label) || 0) + 1);
      }
      const tools = [...counted].map(([label, n]) => (n > 1 ? `${label} ×${n}` : label));
      let note = "";
      const cards: (MonxPlanContent | MonxChangeContent | MonxPackageContent | MonxAskContent)[] = [];
      for (const draft of Array.isArray(body.proposals) ? body.proposals : []) {
        if (draft?.kind === "workspace_files" && Array.isArray(draft.files)) {
          // files of the open workspace: a diff to review and apply; nothing is published or written to SAP
          try {
            this.context.proposeFiles(String(draft.summary || ""), draft.files
              .filter((f: any) => typeof f?.path === "string" && typeof f?.content === "string")
              .map((f: any) => ({ path: f.path, content: f.content })), sentWorkspace);
            note += `\n\n> Değişiklik **Değişiklikler** alanında (${draft.files.map((f: any) => `\`${f.path}\``).join(", ")}). ` +
              "İnceleyip **Çalışma kopyasına uygula** düğmesine basın.";
          } catch (e) {
            note += `\n\n> Değişiklik gösterilemedi: ${e instanceof Error ? e.message : e}`;
          }
          continue;
        }
        if (draft?.kind === "sap_action_registration" && draft.registration) {
          // the SAP içi ajanlar form opens filled in; the developer saves it once the class exists in SAP
          const r = draft.registration;
          this.context.proposeRegistration({
            id: String(r.id), title: String(r.title), descr: String(r.descr || ""), whenText: String(r.whenText || ""),
            className: String(r.className), methodName: String(r.methodName), needsApproval: r.needsApproval !== false,
            params: r.params && typeof r.params === "object" ? r.params : {},
          });
          note += `\n\n> **${String(r.title)}** için SAP içi ajan formu açıldı. Sınıf SAP'de aktif olunca **SAP'ye kaydet** düğmesine basın.`;
          continue;
        }
        if (draft?.kind === "ask_fields" && Array.isArray(draft.fields)) {
          cards.push(new MonxAskContent(String(draft.title || draft.name || ""), String(draft.intro || ""),
            draft.fields.map((f: any) => ({
              key: String(f.key), label: String(f.label || f.key),
              kind: f.kind === "select" || f.kind === "multiselect" ? f.kind : "text",
              required: f.required !== false, placeholder: String(f.placeholder || ""),
              options: Array.isArray(f.options) ? f.options.map(String) : [],
            }))));
          continue;
        }
        if (draft?.kind === "package_choice") {
          cards.push(new MonxPackageContent(String(draft.summary || ""), String(draft.module || "")));
          continue;
        }
        if (draft?.kind === "dev_plan" && Array.isArray(draft.objects)) {
          // the object plan card: package, names (SAP checks them), approve; no code and nothing in SAP yet
          // 26 Nov 2026: the plan is a card in this answer (Onayla · Reddet · Revize), no window over the editor
          cards.push(new MonxPlanContent({
            id: crypto.randomUUID(),
            summary: String(draft.summary || ""), package: String(draft.package || ""), module: String(draft.module || ""),
            steps: Array.isArray(draft.steps) ? draft.steps.map(String) : [],
            questions: Array.isArray(draft.questions) ? draft.questions.map(String) : [],
            objects: draft.objects.map((o: any) => ({
              key: String(o.key), type: String(o.type), name: String(o.name || ""), hint: String(o.hint || ""),
              description: String(o.description || ""), role: String(o.role || ""),
              depends_on: Array.isArray(o.depends_on) ? o.depends_on.map(String) : [], existing: !!o.existing,
            })),
          }));
          continue;
        }
        if (draft?.kind === "dev_workcopy" && Array.isArray(draft.objects)) {
          // 26 Nov 2026: the change card in this answer writes it (Onayla); the tab still opens for manual edits
          const copy = this.context.proposeWorkcopy({
            summary: String(draft.summary || ""), package: String(draft.package || ""),
            objects: draft.objects.map((o: any) => ({
              type: String(o.type), name: String(o.name), title: String(o.title || ""), existing: !!o.existing,
              source: String(o.source || ""), content: String(o.content || "abap"), base: String(o.base || ""),
            })),
          });
          cards.push(new MonxChangeContent({ kind: "workcopy", copy }));
          continue;
        }
        if (draft?.kind === "sap_action" && draft.card) {
          // An SAP içi ajan that needs approval: nothing ran; the card opens and runs only on Onayla
          this.context.proposeSapAction({ token: String(draft.token), sha256: String(draft.sha256), card: draft.card });
          note += `\n\n> **${String(draft.card.title)}** için onay kartı açıldı. Bilgileri kontrol edip **Onayla** düğmesine basın.`;
          continue;
        }
        try {
          const approval = {
            token: String(draft.token),
            sha256: String(draft.sha256),
            kind: (draft.kind === "program" ? "program" : /delete/.test(String(draft.kind)) ? "delete" : "change") as
              | "program"
              | "delete"
              | "change",
            name: String(draft.name),
            package: String(draft.package || ""),
            title: String(draft.title || ""),
            transportHint: typeof draft.transport_hint === "string" ? draft.transport_hint : undefined,
          };
          if (approval.kind === "delete") {
            // Nothing to diff: the deletion goes straight to the approval dialog.
            this.context.proposeSapDeletion(approval);
            note += "\n\n> Silme onayı açıldı. Nesneyi ve transportu kontrol edip **SAP'den sil** düğmesine basın.";
          } else {
            // the diff still opens in Değişiklikler (Kaydet works as before); the card in this answer is the short way
            const before = typeof draft.before === "string" ? draft.before : undefined;
            const shown = this.context.proposeSapDraft({ ...approval, source: String(draft.source),
              ...(before !== undefined ? { before } : {}) });
            cards.push(new MonxChangeContent({ kind: "draft", proposalId: shown.proposalId, approval,
              source: String(draft.source), before, type: shown.type, ddic: shown.ddic }));
          }
        } catch (e) {
          note += `\n\n> Taslak gösterilemedi: ${e instanceof Error ? e.message : e}`;
        }
      }
      request.response.response.addContent(
        new MarkdownChatResponseContentImpl(`${body.answer || ""}${note}`),
      );
      for (const card of cards) request.response.response.addContent(card as any);
      // the token ring next to Gönder: what the model read on this answer's last call (stays level in a long chat)
      const usage = lastCallUsage(body.timing);
      if (usage) request.response.setTokenUsage(usage);
      request.response.complete();
    } catch (e) {
      // the error is the answer (25 Nov 2026: an empty bubble plus a "Chat request failed" toast before)
      finish();
      const message = e instanceof Error ? e.message : String(e);
      request.response.response.addContent(new MarkdownChatResponseContentImpl(`> ⚠️ **İstek tamamlanamadı.** ${message}`));
      request.response.complete();
    }
  }
  /** Pasted or attached images and files go to the monX brain first (POST /v1/files); the message names their ids. */
  private async attachments(request: MutableChatRequestModel): Promise<{ ids: string[]; names: string[] }> {
    const items: { name: string; data: string; image: boolean }[] = [];
    const seen = new Set<string>();
    const images = [
      ...(request.context?.variables ?? []).flatMap((v) => {
        const image = ImageContextVariable.parseResolved(v);
        return image ? [image] : [];
      }),
      ...ImageContextVariable.extractInlineImages(request.message.parts),
    ];
    for (const image of images) {
      if (seen.has(image.data)) continue;
      seen.add(image.data);
      const extension = IMAGE_EXTENSION[image.mimeType];
      if (!extension) throw new Error("monX beyin yalnız PNG ve JPG görselleri kabul ediyor.");
      const base = (image.name || "gorsel").replace(/\.[a-z0-9]+$/i, "");
      items.push({ name: `${base}.${extension}`, data: image.data, image: true });
    }
    for (const v of request.context?.variables ?? []) {
      if (v.variable.name !== MONX_FILE_VARIABLE.name) continue;
      const data = this.context.files.get(String(v.arg));
      if (data && !seen.has(data)) {
        seen.add(data);
        items.push({ name: String(v.arg), data, image: false });
      }
    }
    if (items.filter((i) => i.image).length > 3) throw new Error("Bir mesaja en fazla 3 görsel eklenebilir.");
    if (items.length > 5) throw new Error("Bir mesaja en fazla 5 dosya eklenebilir.");
    const ids: string[] = [];
    for (const item of items) {
      const response = await fetch("/api/monx/minra/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ name: item.name, data: item.data }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(`${item.name}: ${body.error || "dosya yüklenemedi."}`);
      ids.push(String(body.id));
      if (!item.image) this.context.files.delete(item.name);
    }
    return { ids, names: items.map((i) => i.name) };
  }
  /** The open workspace for the brain: its text files, the active file and the selection (at most ~300 000 characters). */
  private workspaceContext(ws: Workspace | undefined): Record<string, unknown> | undefined {
    if (!ws) return undefined;
    let total = 0;
    const files: { path: string; content: string }[] = [];
    for (const f of ws.files) {
      if (typeof f.content !== "string" || total + f.content.length > 300_000) continue;
      total += f.content.length;
      files.push({ path: f.path, content: f.content });
    }
    const a = this.context.active;
    const active = a && ws.files.some((f) => f.path === a.path) ? a : undefined;
    const problems = this.context.problems.slice(0, 50);
    return { workspace: { name: ws.name, mode: ws.mode, files, ...(active ? { active } : {}), ...(problems.length ? { problems } : {}) } };
  }
  /** The monX brain reads the program from SAP itself; it only needs to know which one is open. */
  private withObject(text: string): string {
    const workspace = this.context.workspace;
    if (this.context.agentWorkspace) return text;           // Ajan modu: the agent step is the context, not the tab
    const meta = workspace?.files.find((file) => file.path === "sap-object.json");
    if (workspace?.mode !== "sap" || !meta) return text;
    try {
      const object = JSON.parse(meta.content);
      const kind = object.kind === "ENHO" ? "enhancement" : String(object.type || "nesne");
      // The monX brain cannot read search helps or DDIC definitions itself; monX Coder already read them from SAP.
      const definition = object.shlp
        ? searchHelpText(object.shlp)
        : object.ddic
          ? ddicText(object.ddic)
          : object.info
            ? infoText(object.info)
            : "";
      return (
        `[Açık SAP nesnesi: ${String(object.name || workspace.name)} · ${kind}]\n` +
        (definition ? `[SAP'den okunan tanım (monX Coder): ${definition.slice(0, 1500)}]\n` : "") +
        text
      );
    } catch {
      return text;
    }
  }
}
/** A search help in a few lines: selection method, dialog, parameters. */
function searchHelpText(h: any): string {
  const fields = (Array.isArray(h.fields) ? h.fields : [])
    .map((f: any) => {
      const facts = [
        f.dataElement,
        f.import && "içe aktarma",
        f.export && "dışa aktarma",
        f.listPosition && `liste ${f.listPosition}`,
        f.selectionPosition && `seçim ${f.selectionPosition}`,
        f.defaultValue && `varsayılan ${f.defaultValue}`,
      ];
      return `${f.name} (${facts.filter(Boolean).join(", ")})`;
    })
    .join("; ");
  return h.collective
    ? `Toplu arama yardımı ${h.name} "${h.description}", paket ${h.package}; içerdiği arama yardımları: ${(h.included || []).map((i: any) => i.name).join(", ") || "-"}`
    : `Basit arama yardımı ${h.name} "${h.description}", paket ${h.package}; seçim yöntemi ${h.selectionMethod || "-"}` +
        `${h.textTable ? `, metin tablosu ${h.textTable}` : ""}; diyalog tipi: ${h.dialogType || "-"}; parametreler: ${fields || "-"}`;
}
/** A view, table type, message class, transaction, lock object, function group or package display. */
function infoText(d: any): string {
  const rows = (d.rows || []).filter((r: any) => r.value).map((r: any) => `${r.label}: ${r.value}`).join("; ");
  const tables = (d.tables || [])
    .map((t: any) => {
      const lines = (t.rows || []).slice(0, 40).map((r: any) => r.cells.filter(Boolean).join(" "));
      const more = t.rows.length > 40 ? ` (+${t.rows.length - 40} daha)` : "";
      return `${t.title} [${t.columns.join(", ")}]: ${lines.join(" | ") || "-"}${more}`;
    })
    .join("; ");
  return `${d.title}: ${d.name} "${d.description}"${d.package ? `, paket ${d.package}` : ""}; ${rows}${tables ? `; ${tables}` : ""}`;
}
/** A data element or domain in a few lines. */
function ddicText(d: any): string {
  if (d.kind === "DTEL") {
    const e = d.dataElement || {};
    const labels = Object.entries(e.labels || {})
      .map(([key, value]: [string, any]) => `${key}: ${value?.text || ""}`)
      .join(", ");
    return (
      `Data element ${d.name} "${d.description}", paket ${d.package}; tip: ${e.typeKind || ""} ${e.typeName || ""} ` +
      `(${e.dataType || ""} ${e.length || ""}${e.decimals ? `,${e.decimals}` : ""}); etiketler: ${labels}` +
      `${e.searchHelp ? `; arama yardımı ${e.searchHelp}` : ""}`
    );
  }
  const m = d.domain || {};
  const values = (m.fixedValues || []).map((v: any) => `${v.low}${v.high ? `-${v.high}` : ""}=${v.text}`).join(", ");
  return (
    `Domain ${d.name} "${d.description}", paket ${d.package}; ${m.dataType || ""} ${m.length || ""}${m.decimals ? `,${m.decimals}` : ""}` +
    `${m.valueTable ? `; değer tablosu ${m.valueTable}` : ""}${values ? `; sabit değerler: ${values}` : ""}`
  );
}
// Only the monX brain (over SAP) is offered; local/development models are not registered.
export default new ContainerModule((bind,unbind,isBound) => {
  if(!isBound(DefaultChatAgentId))bind(DefaultChatAgentId).toConstantValue({id:'MONX'});
  if(!isBound(FallbackChatAgentId))bind(FallbackChatAgentId).toConstantValue({id:'MONX'});
  bind(MonxCodeContext).toSelf().inSingletonScope();
  bind(MinraAgent).toSelf().inSingletonScope();
  bind(Agent).toService(MinraAgent);
  bind(ChatAgent).toService(MinraAgent);
  bind(MonxFileVariable).toSelf().inSingletonScope();
  bind(AIVariableContribution).toService(MonxFileVariable);
  bind(MonxAttachmentLabels).toSelf().inSingletonScope();
  bind(LabelProviderContribution).toService(MonxAttachmentLabels);
});
