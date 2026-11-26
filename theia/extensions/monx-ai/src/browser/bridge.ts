import { injectable } from "@theia/core/shared/inversify";
import { Emitter } from "@theia/core";
import { applyProposal, parseWorkspace } from "../../../../../src/domain";
import type {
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

@injectable()
export class MonxCodeContext {
  /** Attached files by name until the message is sent: base64 content. */
  readonly files = new Map<string, string>();
  workspace: Workspace | undefined;
  /** The file and selection the developer works on (the focused Monaco editor); sent with every chat message. */
  active: { path: string; line: number; selection: string } | undefined;
  /** The errors in the Sorunlar list of the open tab; sent with every chat message. */
  problems: { path?: string; line?: number; message: string }[] = [];
  /** What the model was last shown; proposals are diffed against it. */
  promptSnapshot: Workspace | undefined;
  /** Theia chat session id → monX brain conversation id, so a reopened chat continues there. */
  readonly conversations = new Map<string, string>();
  /** Theia chat session id → project (brain folder) a new chat starts in, until it has a conversation. */
  readonly folders = new Map<string, string>();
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
  private readonly workcopies = new Emitter<DevWorkcopy>();
  readonly onWorkcopy = this.workcopies.event;
  /** The chat's object plan: the plan card opens; nothing is in SAP. */
  proposeDevPlan(plan: Omit<DevPlan, "id">): void {
    this.plans.fire({ ...plan, id: crypto.randomUUID() });
  }
  /** The chat's working copy of an approved plan: opens as a tab; SAP is written only by Uygula. */
  proposeWorkcopy(copy: Omit<DevWorkcopy, "id">): void {
    this.workcopies.fire({ ...copy, id: crypto.randomUUID() });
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
  }
  propose(proposal: CodeProposal): void {
    const target = proposal.workspace ?? this.workspace;
    if (!target) throw new Error("Önce bir çalışma alanı açın.");
    applyProposal(target, proposal); // Validate paths, full before content and limits; never apply here.
    this.proposals.fire(structuredClone(proposal));
  }
  /** A monX brain draft is shown as a diff; the approval travels with it to Kaydet. */
  proposeSapDraft(draft: SapApproval & { source: string; before?: string }): void {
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
    this.propose({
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
  }
}

/** Language of a new file from its extension. */
function languageOf(path: string): Workspace["files"][number]["language"] {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return ({ py: "python", yaml: "yaml", yml: "yaml", json: "json", md: "markdown", js: "javascript",
    ts: "typescript", xml: "xml", abap: "abap" } as const)[ext as "py"] ?? "plaintext";
}
