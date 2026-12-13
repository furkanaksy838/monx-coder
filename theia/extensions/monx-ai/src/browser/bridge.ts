import { injectable } from "@theia/core/shared/inversify";
import { Emitter } from "@theia/core";
import { applyProposal, parseWorkspace } from "../../../../../src/domain";
import { WORKCOPY_FILE } from "../../../../../src/workcopy";
import type {
  ApplyResult,
  ChatCardCommand,
  CodeProposal,
  DevPlan,
  DevWorkcopy,
  SapActionCard,
  SapActionRegistration,
  SapApproval,
  Workspace,
} from "../../../../../src/contracts";
/** A file the user attached to the next monX brain message (images use Theia's own image variable). */
export const MONX_FILE_VARIABLE = {
  id: "monx-file",
  name: "monxFile",
  label: "Dosya",
  description: "monX beyne gönderilecek dosya",
  isContextVariable: true as const,
  iconClasses: ["codicon", "codicon-file"],
};
/** The object plan as a card in the chat answer (26 Nov 2026); theia/extension renders it (chat-cards.tsx). The
 *  card's answer (approved / rejected) stays on the object, so a re-render shows it closed. */
export class MonxPlanContent {
  readonly kind = "monx-plan";
  state: "open" | "approved" | "rejected" = "open";
  result = "";
  constructor(readonly plan: DevPlan) {}
  asString(): string | undefined {
    return undefined;
  }
}

/** Geliştirici devri U-1 (13 Dec 2026): Ajanı uygula opens a chat and the agent's one plan card sits in it (no step
 *  screens). The card reads the plan from the brain itself, so a reopened chat shows it as it is now. */
export class MonxDevPlanContent {
  readonly kind = "monx-devplan";
  constructor(readonly agentId: string) {}
  asString(): string | undefined {
    return undefined;
  }
}

/** The question card (27 Nov 2026): what monX needs from the user as a small form; the answer goes to the chat. */
export class MonxAskContent {
  readonly kind = "monx-ask";
  state: "open" | "answered" | "cancelled" = "open";
  result = "";
  constructor(
    readonly title: string,
    readonly intro: string,
    readonly fields: { key: string; label: string; kind: "text" | "select" | "multiselect"; required: boolean;
      placeholder: string; options: string[] }[],
  ) {}
  asString(): string | undefined {
    return undefined;
  }
}

/** The package card (27 Nov 2026, VexHub's flow): the first step of a creation; the choice goes back as "Paket: X". */
export class MonxPackageContent {
  readonly kind = "monx-package";
  state: "open" | "chosen" | "cancelled" = "open";
  result = "";
  constructor(readonly summary: string, readonly module: string) {}
  asString(): string | undefined {
    return undefined;
  }
}

/** A change to write to SAP, as a card in the chat answer (26 Nov 2026): a working copy (Uygula's objects) or a
 *  monX brain program / change draft (Kaydet's approval). Its answer stays on the object, so a re-render shows it. */
export type MonxChange =
  | { kind: "workcopy"; copy: DevWorkcopy }
  | { kind: "draft"; proposalId: string; approval: SapApproval; source: string; before?: string; type: string; ddic: boolean };
export class MonxChangeContent {
  readonly kind = "monx-change";
  state: "open" | "applied" | "partial" | "rejected" | "revise" | "rolledback" = "open";
  /** "MBPK900728 · aktif" of a write, or why it was closed. */
  result = "";
  applyResult?: ApplyResult;
  constructor(readonly change: MonxChange) {}
  asString(): string | undefined {
    return undefined;
  }
}
/** One SAP step of the running answer (brain GET /v1/chat/live): "Kaynak okuma" on "ZMM_REPORT". */
export interface MonxLiveStep { label: string; object: string; state: "running" | "ok" | "error" }

/** The line at the top of an answer while the brain works: "Düşünüyor", "Hâlâ hazırlanıyor"; under it the SAP
 *  steps so far (polled by the agent while it waits, 10 Dec 2026). */
export class MonxProgressContent {
  readonly kind = "monx-progress";
  phase: "thinking" | "waiting" | "done" = "thinking";
  readonly startedAt = Date.now();
  doneAt = 0;
  steps: MonxLiveStep[] = [];
  asString(): string | undefined {
    return undefined;
  }
}

/** How full a conversation's next question is, as Claude's "x% of context remaining until auto-compact": the brain
 * sends the model the messages after the conversation's summary; at 100% (a token budget) they are summarized too. */
export interface ChatFill { used: number; tokens: number; budget: number; summarized: boolean; canCompact: boolean }

export function chatFill(value: unknown): ChatFill | undefined {
  const v = (value && typeof value === "object" ? value : null) as Record<string, unknown> | null;
  if (!v || typeof v.used !== "number" || !Number.isFinite(v.used)) return undefined;
  return { used: Math.max(0, Math.min(100, Math.round(v.used))), tokens: Math.max(0, Number(v.tokens) || 0),
    budget: Math.max(0, Number(v.budget) || 0), summarized: v.summarized === true, canCompact: v.canCompact === true };
}

@injectable()
export class MonxCodeContext {
  /** Attached files by name until the message is sent: base64 content. */
  readonly files = new Map<string, string>();
  workspace: Workspace | undefined;
  /** Ajan modu (10 Dec 2026): the agent step on screen; while set, the chat sends it instead of the editor's workspace. */
  agentWorkspace: Workspace | undefined;
  /** The file and selection the developer works on (the focused Monaco editor); sent with every chat message. */
  active: { path: string; line: number; selection: string } | undefined;
  /** The errors in the Sorunlar list of the open tab; sent with every chat message. */
  problems: { path?: string; line?: number; message: string }[] = [];
  /** The working copy tabs as the editor last reported them (id → workspace): a card writes what the tab shows. */
  readonly workcopies = new Map<string, Workspace>();
  private readonly cardCommands = new Emitter<ChatCardCommand>();
  readonly onCardCommand = this.cardCommands.event;
  /** A button of a chat card for the editor (Diff Göster, Kod, a write the card did). */
  cardCommand(command: Omit<ChatCardCommand, "at">): void {
    this.cardCommands.fire({ ...command, at: Date.now() });
  }
  /** What the model was last shown; proposals are diffed against it. */
  promptSnapshot: Workspace | undefined;
  /** Theia chat session id → monX brain conversation id, so a reopened chat continues there. */
  readonly conversations = new Map<string, string>();
  /** Theia chat session id → project (brain folder) a new chat starts in, until it has a conversation. */
  readonly folders = new Map<string, string>();
  /** Theia chat session id → how full its next question's window is (the brain's context; the ring next to Gönder). */
  readonly fills = new Map<string, ChatFill>();
  private readonly fillEvents = new Emitter<string>();
  readonly onFill = this.fillEvents.event;
  setFill(sessionId: string, fill: unknown): void {
    const f = chatFill(fill);
    if (!f) return;
    this.fills.set(sessionId, f);
    this.fillEvents.fire(sessionId);
  }
  private readonly proposals = new Emitter<CodeProposal>();
  readonly onProposal = this.proposals.event;
  private readonly deletions = new Emitter<SapApproval & { id: string }>();
  readonly onDeletion = this.deletions.event;
  private readonly actions = new Emitter<SapActionCard>();
  readonly onAction = this.actions.event;
  private readonly registrations = new Emitter<SapActionRegistration>();
  readonly onRegistration = this.registrations.event;
  private readonly plans = new Emitter<DevPlan>();
  readonly onPlan = this.plans.event;
  private readonly workcopyEvents = new Emitter<DevWorkcopy>();
  readonly onWorkcopy = this.workcopyEvents.event;
  /** The chat's object plan: the plan card opens; nothing is in SAP. */
  proposeDevPlan(plan: Omit<DevPlan, "id">): void {
    this.plans.fire({ ...plan, id: crypto.randomUUID() });
  }
  /** The chat's working copy of an approved plan: opens as a tab; SAP is written only by Uygula. */
  proposeWorkcopy(copy: Omit<DevWorkcopy, "id">): DevWorkcopy {
    const full = { ...copy, id: crypto.randomUUID() };
    this.workcopyEvents.fire(full);
    return full;
  }
  /** An SAP içi ajan registration from the chat: the SAP içi ajanlar form opens filled in; nothing is saved here. */
  proposeRegistration(registration: Omit<SapActionRegistration, "key">): void {
    this.registrations.fire({ ...registration, key: crypto.randomUUID() });
  }
  /** New content for files of the workspace the chat saw (chat: coder_propose_files), shown as a diff to apply in
   *  that workspace's tab. base: the workspace as it was sent with the message. */
  proposeFiles(summary: string, files: { path: string; content: string }[], base = this.workspace): void {
    if (!base) throw new Error("Önce bir çalışma alanı açın.");
    const proposal: CodeProposal = {
      id: crypto.randomUUID(),
      summary: summary || "monX beyin önerisi",
      targetId: base.id,
      changes: files.map((f) => {
        const current = base.files.find((x) => x.path === f.path);
        return { path: f.path, before: current?.content ?? null, after: f.content, language: current?.language ?? languageOf(f.path) };
      }),
    };
    applyProposal(base, proposal); // Validate paths, full before content and limits; never apply here.
    this.proposals.fire(structuredClone(proposal));
  }
  /** An SAP içi ajan the chat prepared: the card opens over the editor and runs only on Onayla. */
  proposeSapAction(card: Omit<SapActionCard, "id">): void {
    this.actions.fire({ ...card, id: crypto.randomUUID() });
  }
  /** A monX brain deletion draft has no source; it is approved without a diff. */
  proposeSapDeletion(approval: SapApproval): void {
    this.deletions.fire({ ...approval, id: crypto.randomUUID() });
  }
  setWorkspace(workspace: Workspace): void {
    this.workspace = parseWorkspace(structuredClone(workspace));
    if (this.workspace.files.some((f) => f.path === WORKCOPY_FILE)) this.workcopies.set(this.workspace.id, this.workspace);
  }
  propose(proposal: CodeProposal): string {
    const target = proposal.workspace ?? this.workspace;
    if (!target) throw new Error("Önce bir çalışma alanı açın.");
    applyProposal(target, proposal); // Validate paths, full before content and limits; never apply here.
    this.proposals.fire(structuredClone(proposal));
    return proposal.id;
  }
  /** A monX brain draft is shown as a diff; the approval travels with it to Kaydet (or the chat card's Onayla).
   *  Returns what the card needs: the proposal's id, the object type and whether it is a dictionary definition. */
  proposeSapDraft(draft: SapApproval & { source: string; before?: string }): { proposalId: string; type: string; ddic: boolean } {
    const name = draft.name.toUpperCase();
    const safe = name.replace(/[^A-Z0-9_]/g, "_");
    // Programs and classes are ABAP source; DDIC drafts (data element, table, …) are a JSON definition.
    const ddic = /^\s*[{[]/.test(draft.source);
    const ext = ddic ? "json" : "abap";
    const file = `${safe}.${ext}`;
    // The draft goes to the SAP object it belongs to: the open SAP workspace only
    // when it already holds that object, otherwise a new SAP workspace named after
    // it. An agent, app or another program is never edited by an SAP draft.
    const open = this.workspace;
    const current =
      open?.mode === "sap"
        ? open.files.find((f) => f.path.toUpperCase() === file.toUpperCase())
        : undefined;
    const type = /^[A-Z]{4}$/.test(draft.title) ? draft.title : ddic ? "DDIC" : "PROG/P";
    const workspace: Workspace | undefined = current
      ? undefined
      : parseWorkspace({
          schemaVersion: 1,
          id: crypto.randomUUID(),
          name,
          mode: "sap",
          files: [
            {
              path: "sap-object.json",
              content: JSON.stringify({ name, type, package: draft.package || "" }, null, 2),
              language: "json",
            },
            // What is in SAP now (the brain sends it): the diff then shows only what the draft changes,
            // not the whole object as new (24 Nov 2026)
            ...(typeof draft.before === "string"
              ? [{ path: file, content: draft.before, language: (ddic ? "json" : "abap") as "json" | "abap" }]
              : []),
          ],
        });
    const { source, before: sapBefore, ...approval } = draft;
    const proposalId = this.propose({
      id: crypto.randomUUID(),
      summary: `monX beyin önerisi: ${draft.name}${draft.package ? ` · ${draft.package}` : ""}`,
      workspace,
      changes: [
        {
          path: current?.path ?? file,
          before: current?.content ?? (typeof sapBefore === "string" ? sapBefore : null),
          after: source,
          language: ddic ? "json" : "abap",
          approval,
        },
      ],
    });
    return { proposalId, type, ddic };
  }
}

/** Language of a new file from its extension. */
function languageOf(path: string): Workspace["files"][number]["language"] {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return ({ py: "python", yaml: "yaml", yml: "yaml", json: "json", md: "markdown", js: "javascript",
    ts: "typescript", xml: "xml", abap: "abap" } as const)[ext as "py"] ?? "plaintext";
}

/**
 * The chat's token ring (Theia's token usage indicator): what the model read and wrote on the last call of the
 * answer. The brain sends per model call timing.tokens [[input, output], ...] and timing.cached [cached input, ...];
 * the input there includes the cached part, Theia counts it apart (cacheReadInputTokens), so it is taken out once.
 * The ring stays about level in a long chat: the brain sends the model only the last messages and a summary of the
 * earlier ones (monx_chat_summary), not the whole conversation.
 */
export function lastCallUsage(timing: unknown):
  { inputTokens: number; outputTokens: number; cacheReadInputTokens?: number } | undefined {
  const t = (timing && typeof timing === "object" ? timing : {}) as { tokens?: unknown; cached?: unknown };
  const calls = Array.isArray(t.tokens) ? t.tokens : [];
  const last = calls[calls.length - 1];
  if (!Array.isArray(last)) return undefined;
  const input = Number(last[0]) || 0;
  if (input <= 0) return undefined;
  const cachedOf = Array.isArray(t.cached) ? Number(t.cached[calls.length - 1]) || 0 : 0;
  const cached = Math.max(0, Math.min(input, cachedOf));
  return { inputTokens: input - cached, outputTokens: Number(last[1]) || 0, ...(cached ? { cacheReadInputTokens: cached } : {}) };
}
