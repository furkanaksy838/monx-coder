import type { ReactNode } from "react";

export type WorkspaceMode =
  "agent" | "capability" | "project" | "fiori" | "sap";
export type SystemRole = "DEV" | "SANDBOX" | "QAS" | "PRD";
export type Language =
  | "python"
  | "yaml"
  | "json"
  | "markdown"
  | "javascript"
  | "typescript"
  | "xml"
  | "abap"
  | "plaintext";
export interface SourceFile {
  path: string;
  content: string;
  language: Language;
}
export interface Workspace {
  schemaVersion: 1;
  id: string;
  name: string;
  mode: WorkspaceMode;
  files: SourceFile[];
  workflow?: WorkflowDefinition;
  serverRevision?: string;
  system?: { id: string; label: string; client: string; role: SystemRole };
}
export interface WorkflowDefinition {
  schemaVersion: 1;
  id: string;
  name: string;
  description?: string;
  nodes: {
    id: string;
    type:
      | "start"
      | "sap-read"
      | "agent"
      | "decision"
      | "approval"
      | "report"
      | "notification"
      | "end";
    label: string;
    config?: Record<string, unknown>;
  }[];
  edges: { source: string; target: string; label?: string }[];
}
/** A definition found by SAP: the object's ADT address, its source, and the line / column in it. */
/** An agent designed in the Fiori agent screen and sent to the developers (monX brain /v1/agent-handoffs). */
export interface AgentTemplate {
  id: string;
  title: string;
  description: string;
  trigger: "manual" | "cron" | "event";
  schedule: string;
  event: string;
  note: string;
  sourceId: string;
  status: "new" | "taken" | "returned" | "ready" | "rework" | "accepted";
  sentBy: string;
  sentAt: string;
  takenBy: string | null;
  takenAt: string | null;
  returnedNote: string | null;
  /** Which format spec is in (e.g. "demo-flow/1"); the earlier handoff of the same Fiori agent. */
  specFormat?: string;
  previousId?: string | null;
  /** What the agent should do, in the business user's words ("Bu ajan ne yapsın?"). */
  request?: string;
  /** The Fiori user template it was sent from (Şablon olarak kaydet), when it was. */
  templateId?: string;
  /** The designer's JSON as sent (only when one template is read). */
  spec?: Record<string, unknown>;
  /** The n-th send of this agent by the business user; the flow agent the developer put it into. */
  version?: number;
  agentId?: string | null;
  /** What differs from the previous version (only when one template is read and it has one). */
  changes?: string[];
  previousVersion?: number;
  readyNote?: string | null;
  /** 25 Nov 2026: the business user tries the ready agent, then accepts it (publishing opens) or asks for changes. */
  reworkNote?: string | null;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  /** 26 Nov 2026: the accepted version the developer published in monX Coder. */
  publishedVersion?: string | null;
  publishedAt?: string | null;
  publishedBy?: string | null;
  /** One word for the list: the status, then what became of the agent (published, shadow, live, paused). */
  stage?: AgentTemplate["status"] | "published" | "shadow" | "live" | "paused";
  life?: { agentId: string; version: number | null; publishedAt: string | null;
    systems: { system: string; mode: string; state: string; version: number }[] } | null;
}

/** One item of the bell (/v1/notifications), the same as the Fiori bell's. */
export interface MonxNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  link?: { type: string; id?: string; runId?: string; agentId?: string; runRef?: string } | null;
}

export interface SapNavigationTarget {
  uri: string;
  sourceUri: string;
  type: string;
  name: string;
  line?: number;
  column?: number;
}
/** Where a name stands in SAP's saved sources (1-based line and columns), per object. */
export interface RenamePlaces {
  oldName: string;
  objects: { uri: string; name: string; type: string; places: { line: number; start: number; end: number }[] }[];
}
/** Eclipse's Data Preview of a table, view or CDS entity. */
export interface DataPreview {
  name: string;
  columns: { name: string; description: string; type: string; length: number; key: boolean }[];
  rows: string[][];
  seconds: number;
}
/** One entry of an SAP source's version history: who, when, with which request. */
export interface SourceVersion {
  id: string;
  author: string;
  date: string;
  request: string;
  title: string;
  contentUri: string;
}
/** One ABAP Unit alert, with where SAP stopped (source address and line) when it says. */
export interface UnitAlert {
  kind: string;
  severity: string;
  title: string;
  details: string[];
  uri?: string;
  line?: number;
}
export interface Diagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  path?: string;
  line?: number;
  column?: number;
  source: string;
  /** Open tab (workspace) the problem belongs to, and the SAP source it was reported for. */
  workspaceId?: string;
  uri?: string;
}
/** A monX brain program draft that SAP writes only after the user approves it. */
export interface SapApproval {
  token: string;
  sha256: string;
  /** "source": the user's own code (no monX brain draft); token and sha256 are then empty. */
  kind: "change" | "program" | "delete" | "source";
  /** Transport the monX brain locked the object in; prefilled, the user still confirms it. */
  transportHint?: string;
  name: string;
  package: string;
  title: string;
}
export interface FileChange {
  path: string;
  before: string | null;
  after: string;
  language: Language;
  approval?: SapApproval;
}
export interface CodeProposal {
  id: string;
  summary: string;
  changes: FileChange[];
  /** Open this workspace first and review the changes there (an SAP draft never lands in an agent or app). */
  workspace?: Workspace;
  /** The open tab the changes are for (the workspace the chat saw); reviewed there even if another tab is active. */
  targetId?: string;
}
export interface TestResult {
  runId: string;
  passed: number;
  failed: number;
  skipped: number;
  summary: string;
  diagnostics: Diagnostic[];
}
export interface PublishedVersion {
  version: string;
  digest: string;
  /** the agent came from a business user's template and they were told it is ready (Fiori bell) */
  notified?: boolean;
  /** a code agent: the version the brain keeps and runs (Version 1, 2 ...), or why the brain did not take it */
  liveVersion?: number;
  liveError?: string;
}

/** Implement in Theia backend / MONX API. No provider credentials belong in these DTOs. */
export interface ConnectionCheck {
  state: "connected" | "error" | "unconfigured";
  message: string;
  checkedAt: string;
}
export interface ConnectionReport {
  sap: ConnectionCheck;
  ai: ConnectionCheck;
}
export interface SapObject {
  name: string;
  type: string;
  uri: string;
  description: string;
  packageName: string;
  sourceAvailable: boolean;
}
export interface DeveloperServices {
  /** Eclipse's code completion (Ctrl+Space) at a 1-based line and column of the unsaved source (ADT). */
  codeCompletion?: (input: { sourceUri: string; source: string; line: number; column: number }, signal: AbortSignal) =>
    Promise<{ text: string; kind: number; prefixLength: number }[]>;
  /** Eclipse's element info (F2): what the name at the position is (ADT); null when SAP knows nothing there. */
  elementInfo?: (input: { sourceUri: string; source: string; line: number; column: number }, signal: AbortSignal) =>
    Promise<{ name: string; type: string; properties: { key: string; value: string }[] } | null>;
  /** Eclipse's ATC run on an SAP object's saved version (system check variant); priority 1 error, 2 warning, 3 note. */
  atcCheck?: (uri: string, signal: AbortSignal) =>
    Promise<{ priority: number; checkTitle: string; messageTitle: string; uri: string; line?: number; column?: number }[]>;
  /** Eclipse's rename, evaluated by SAP on the saved source: every place of the name, per object (nothing written). */
  renamePlaces?: (input: { sourceUri: string; line: number; column: number; endColumn: number }, signal: AbortSignal) =>
    Promise<RenamePlaces>;
  /** Eclipse's Data Preview: the first rows of a table, view or CDS entity, with SAP's column labels. */
  dataPreview?: (name: string, rows: number, signal: AbortSignal) => Promise<DataPreview>;
  /** Eclipse's version history of an SAP source (newest first) and one version's source. */
  sourceVersions?: (sourceUri: string, signal: AbortSignal) => Promise<SourceVersion[]>;
  versionSource?: (sourceUri: string, contentUri: string, signal: AbortSignal) => Promise<string>;
  /** Eclipse's ABAP Unit run on an SAP object's saved version: each test method and its alerts (failed assertions...). */
  unitRun?: (uri: string, signal: AbortSignal) => Promise<{
    methods: { testClass: string; method: string; seconds: number; alerts: UnitAlert[] }[];
    alerts: UnitAlert[];
  }>;
  /** Eclipse's Pretty Printer through ADT, with the user's SAP settings; the formatted source, nothing saved. */
  prettyPrint?: (source: string, signal: AbortSignal) => Promise<string>;
  /** SE38's syntax check (Ctrl+F2) on unsaved source; SAP writes nothing. */
  syntaxCheck?: (
    input: { objects: { uri: string; sourceUri: string; source: string }[] },
    signal: AbortSignal,
  ) => Promise<{ severity: "error" | "warning" | "info"; message: string; line?: number; column?: number; uri: string }[]>;
  /** SE11 where-used of a data element or domain: the objects that would break if it were deleted. */
  whereUsed?: (kind: "DTEL" | "DOMA", name: string, signal: AbortSignal) => Promise<{ name: string; type: string }[]>;
  searchSapObjects?: (
    query: string,
    type: string,
    signal: AbortSignal,
  ) => Promise<{ objects: SapObject[]; limit: number }>;
  openSapObject?: (uri: string, signal: AbortSignal) => Promise<Workspace>;
  /** A changed monX program draft checked again by SAP as written (no model); returns the new approval. */
  redraftSapProgram?: (
    input: { name: string; package: string; title: string; source: string },
    signal: AbortSignal,
  ) => Promise<{ approval: SapApproval | null; answer: string }>;
  /** Writes an approved monX brain program draft to SAP (POST /v1/dev/approve). User-confirmed only. */
  approveSapProposal?: (
    input: { token: string; sha256: string; transport: string },
    signal: AbortSignal,
  ) => Promise<{ answer: string }>;
  /** SE38's Save: the user's source of an existing program goes to SAP as the inactive version,
   *  recorded in the request (empty for a local package). */
  saveSapSource?: (
    input: { name: string; source: string; transport?: string; uri?: string; sourceUri?: string; type?: string; package?: string },
    signal: AbortSignal,
  ) => Promise<{ saved: boolean; transport?: string; task?: string }>;
  /** The program's request as Eclipse ADT sees it (ADT transport check). */
  /** `pkg`: a NEW program's package (it has none of its own yet), as Eclipse's new-object wizard asks. */
  sapTransportInfo?: (uri: string, signal: AbortSignal, pkg?: string) => Promise<TransportInfo>;
  /** Eclipse F3 / SE38 double-click: where SAP says the name at this position is defined (null: nowhere). */
  sapNavigationTarget?: (
    input: { sourceUri: string; source: string; line: number; start: number; end: number; implementation?: boolean },
    signal: AbortSignal,
  ) => Promise<SapNavigationTarget | null>;
  /** Otonom ajanlar > Şablonlar: designs sent from the Fiori agent screen; take = start on it (one developer). */
  agentTemplates?: (signal?: AbortSignal) => Promise<AgentTemplate[]>;
  /** Code agents (Otonom ajanlar): runs, Başla, secrets, diff (/agents/...). Throws with the server's message. */
  agentApi?: (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => Promise<any>;
  /** The brain's agent engine (SAP'deki ajanlar), path after /v1; the brain's answer as it came, errors too. */
  engine?: (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => Promise<{ status: number; body: any }>;
  /** Geliştirici devri GD-4: a plan's SAP step on Coder's server (name-check, skeleton(/write), method/<b>(/write), quality). */
  planStep?: (agentId: string, action: string, input: unknown) => Promise<{ status: number; body: any }>;
  agentTemplate?: (id: string, signal?: AbortSignal) => Promise<AgentTemplate>;
  takeAgentTemplate?: (id: string) => Promise<AgentTemplate>;
  /** The developer puts the sent design into its flow agent (the brain makes it on the first version). */
  applyAgentTemplate?: (id: string, agentId?: string) => Promise<{ agentId: string; rev: number; version: number; canTest: boolean;
    issues: { code: string; severity: string; message: string; node?: string }[] }>;
  /** The business user who sent it hears that it is live (Fiori bell). */
  readyAgentTemplate?: (id: string, note: string) => Promise<AgentTemplate>;
  returnAgentTemplate?: (id: string, note: string) => Promise<AgentTemplate>;
  /** After the business user accepted: the developer publishes that version (the request shows Yayınlandı). */
  publishAgentTemplate?: (id: string, note: string) => Promise<AgentTemplate>;
  /** The bell: the user's notifications (newest first) and how many are unread. */
  notifications?: () => Promise<{ notifications: MonxNotification[]; unread: number }>;
  /** One notification read, or all of them (null). */
  markNotificationRead?: (id: string | null) => Promise<void>;
  /** A new Workbench request for the program's package. */
  createSapTransport?: (input: { uri: string; text: string; package?: string }, signal: AbortSignal) => Promise<{ request: string }>;
  /** SAP's request decision for objects about to be written (hand-over cases A-H). */
  transportOptions?: (
    input: { objects: { type: string; name: string; new?: boolean }[]; package?: string },
    signal: AbortSignal,
  ) => Promise<TransportOptions>;
  /** SAP's five checks of names (plan card and apply card). */
  validateNames?: (
    input: { objects: { type: string; name: string; new: boolean }[]; package: string },
    signal: AbortSignal,
  ) => Promise<{ valid: boolean; rows: NameCheck[] }>;
  /** Names SAP builds from the package's naming rule; the hint fills only the variable part. */
  suggestNames?: (
    input: { rows: { type: string; hint: string }[]; package: string },
    signal: AbortSignal,
  ) => Promise<{ names: { type: string; name: string; rule: boolean; pattern: string }[] }>;
  /** The object types SAP has registered, with their field schema. */
  objectTypes?: (signal: AbortSignal) => Promise<{ types: ObjectType[] }>;
  /** The naming rules SAP holds (all, or the most specific of a package). */
  namingRules?: (pkg: string, signal: AbortSignal) => Promise<{ rules: NamingRule[] }>;
  /** Replaces the rule file (CSV text); SAP requires YMONX ADMIN. ok=false: the rows SAP refused, nothing loaded. */
  uploadNamingRules?: (
    content: string,
    signal: AbortSignal,
  ) => Promise<{ ok?: boolean; loaded?: number; errors?: { row: number; message: string }[] }>;
  /** "Uygula": the working copy, approved with one hash over everything the user saw (YCL_MONX_APPLY). */
  applyWorkcopy?: (
    input: { apply_id: string; request: string; objects: ApplyObject[]; sha256: string; activate?: boolean },
    signal: AbortSignal,
  ) => Promise<ApplyResult>;
  /** Doğrula of a working copy (26 Nov 2026): SAP's checks of Uygula's pre-check, syntax included; writes nothing. */
  checkWorkcopy?: (
    input: { objects: ApplyObject[] },
    signal: AbortSignal,
  ) => Promise<{ objects: { type: string; name: string; checked: boolean; ok: boolean;
    errors: { code: string; message: string; line?: number }[] }[] }>;
  /** "Uygulamayı geri al": deletes what the apply created, restores what it changed. */
  rollbackApply?: (
    input: { apply_id: string; sha256: string },
    signal: AbortSignal,
  ) => Promise<{ objects: { type: string; name: string; action: string; ok: boolean; message: string }[] }>;
  /** A new Workbench request with the user's task, created by SAP (only on the user's "Yeni request"). */
  createRequest?: (input: { text: string; package: string }, signal: AbortSignal) => Promise<{ request: string; task: string }>;
  /** SE38's Activate, through YCL_MONX_DEV's gates; the inactive version goes. User-confirmed only. */
  activateSapSource?: (
    input: { name: string; source: string; transport: string; uri?: string; sourceUri?: string; type?: string; package?: string },
    signal: AbortSignal,
  ) => Promise<{ unchanged: boolean; package: string; transport: string; task: string; lines: number }>;
  checkConnections?: (signal: AbortSignal) => Promise<ConnectionReport>;
  listWorkspaces?: () => Promise<Workspace[]>;
  sapMetadata?: () => Promise<{
    entities: {
      name: string;
      entityType: string;
      keys: string[];
      properties: { name: string; type: string }[];
    }[];
    readOnly: boolean;
  }>;
  versions?: (
    id: string,
  ) => Promise<{ version: string; releaseNote: string; digest: string }[]>;
  saveWorkspace?: (
    workspace: Workspace,
    options: { expectedRevision?: string; signal: AbortSignal },
  ) => Promise<{ revision: string }>;
  validate?: (
    workspace: Workspace,
    signal: AbortSignal,
  ) => Promise<Diagnostic[]>;
  generate?: (request: {
    workspace: Workspace;
    prompt: string;
    contextPaths: string[];
    signal: AbortSignal;
  }) => Promise<CodeProposal>;
  test?: (workspace: Workspace, signal: AbortSignal) => Promise<TestResult>;
  /** Kuru çalıştır: agent.py on monx.samples.json; never the passed test that publishing needs. */
  dryRun?: (workspace: Workspace, signal: AbortSignal) => Promise<TestResult>;
  publish?: (request: {
    workspaceId: string;
    expectedRevision: string;
    releaseNote: string;
    testRunId?: string;
    waiverReason?: string;
    signal: AbortSignal;
  }) => Promise<PublishedVersion>;
}
/** The approval card of an SAP içi ajan from the chat (monX brain proposal of kind sap_action). */
export interface SapActionCard {
  id: string;
  token: string;
  sha256: string;
  card: { actionId: string; title: string; descr?: string; method?: string;
    params: { name: string; label: string; value: string; fixed?: boolean }[] };
}

export interface DeveloperProps {
  initialWorkspace?: Workspace;
  initialWorkflow?: WorkflowDefinition;
  services?: DeveloperServices;
  /** Disable in production when code must remain on MONX API. Standalone preview uses browser drafts. */
  localDrafts?: boolean;
  backendKind?: "local" | "monx";
  modelName?: string;
  storageScope?: string;
  onWorkspaceChange?: (workspace: Workspace) => void;
  /** The file shown in the editor changed (tab, file tree, navigation): the chat's "this file". */
  onActiveFileChange?: (path: string) => void;
  /** The errors in the Sorunlar list of the open tab (SAP's checks, Doğrula, Uygula): sent with chat messages, so the
   *  model fixes SAP's real message instead of guessing (26 Nov 2026, Mert's "tahminde bulunma"). */
  onProblemsChange?: (problems: { path?: string; line?: number; message: string }[]) => void;
  onBackToDesigner?: () => void;
  /** Theia supplies its existing Monaco editor through this slot to avoid a second Monaco runtime. */
  renderEditor?: (props: EditorSlotProps) => ReactNode;
  renderDiffEditor?: (props: DiffSlotProps) => ReactNode;
  /** Theia owns chat; proposed changes still use the same review/accept flow. */
  externalChat?: boolean;
  /** Host the native Theia AI widget inside the existing Fiori right pane. */
  renderAssistant?: () => ReactNode;
  incomingProposal?: CodeProposal;
  /** Sends a message the user triggered (e.g. Save on the SE11 screen) to the MONX assistant. */
  onAskAssistant?: (text: string) => void;
  /** Ajan modu (10 Dec 2026): the step the developer is on, as the workspace the chat sends with every message
   * (null: back to Geliştirme modu, the editor's workspace again). */
  onAgentContext?: (workspace: Workspace | null) => void;
  /** A monX brain deletion draft (no source to diff): goes straight to the approval dialog. */
  incomingDeletion?: SapApproval & { id: string };
  /** The chat's object plan: the plan card opens (package, names checked by SAP, approve). */
  incomingPlan?: DevPlan;
  /** The chat's working copy of an approved plan: opens as a tab with Uygula. */
  incomingWorkcopy?: DevWorkcopy;
  /** A button of a chat card (Diff Göster, Kod, a write done from the card): the editor follows it. */
  incomingCardCommand?: ChatCardCommand;
  /** An SAP içi ajan the chat prepared and that needs approval: shown as a card, run on Onayla. */
  incomingAction?: SapActionCard;
  /** An SAP içi ajan registration the chat proposed: the SAP içi ajanlar form opens filled in; the developer saves. */
  incomingRegistration?: SapActionRegistration;
}
/** A method to register as an SAP içi ajan (YMONX_ACTION), proposed by the chat (sap_action_propose_registration). */
export interface SapActionRegistration {
  /** Event id: a new proposal opens the form again. */
  key: string;
  id: string;
  title: string;
  descr: string;
  whenText: string;
  className: string;
  methodName: string;
  needsApproval: boolean;
  params: Record<string, { text: string; mode: "ai" | "fixed"; value: string }>;
}
/** Request (transport) of an object: local, locked in an open request, or to be chosen. */
/** The object plan of a development (chat: sap_dev_plan): no code yet, nothing in SAP. */
export interface DevPlan {
  id: string;
  summary: string;
  package: string;
  /** The SAP module (MM, SD, PM...): the package field offers that module's packages. */
  module?: string;
  steps: string[];
  questions: string[];
  objects: {
    key: string;
    type: string;
    name: string;
    hint: string;
    description: string;
    role: string;
    depends_on: string[];
    existing: boolean;
  }[];
}
/**
 * What a chat card asks of the editor (26 Nov 2026): show a working copy's code or its diff against SAP, take over
 * the result of a write the card did (Sorunlar, "existing" from now on), or follow a draft the card wrote to SAP.
 */
export interface ChatCardCommand {
  /** Event time: the same command again is a new click. */
  at: number;
  action: "show" | "diff" | "applied" | "draft-diff" | "draft-written" | "plan-code";
  /** The working copy tab (its id is the working copy's id). */
  workspaceId?: string;
  /** The working copy itself: a closed tab opens again from it. */
  workcopy?: DevWorkcopy;
  result?: ApplyResult;
  /** A draft card: the proposal shown in Değişiklikler, and the object's name. */
  proposalId?: string;
  name?: string;
  approval?: SapApproval;
  /** draft-written: the request it went to ("" local). */
  request?: string;
  /** plan-code: the plan card's agent.py, opened as the code agent (Test et, Yayımla). */
  gen?: any;
}
/** The code of an approved plan (chat: sap_dev_workcopy): a working copy; SAP is written only by Uygula. */
export interface DevWorkcopy {
  id: string;
  summary: string;
  package: string;
  objects: { type: string; name: string; title: string; existing: boolean; source: string;
    /** "json": a definition (dictionary object, new function module); else ABAP source. */
    content?: string;
    /** sha256 of the source in SAP when the working copy was made (existing objects): Uygula stops if it changed. */
    base?: string }[];
}
/** A registered object type (YMONX_OBJTYPE): the plan card's fields come from here, not from code. */
export interface ObjectType {
  type: string;
  active: boolean;
  rank: number;
  text: string;
  transaction: string;
  content: string;
  tadir: string;
  fields: { name: string; label: string; required?: boolean; max?: number; options?: string[] }[];
}
/** A row of the customer's naming rule file (YMONX_NAMING). */
export interface NamingRule {
  package: string;
  type: string;
  pattern: string;
  chars: string;
  digits: number;
  text: string;
  example: string;
  severity: "E" | "W";
}
/** SAP's five checks of a name (YCL_MONX_NAMING_RULES): step 1 namespace, 2 rule, 3 length, 4 existence, 5 S_DEVELOP. */
export interface NameCheck {
  type: string;
  name: string;
  new: boolean;
  ok: boolean;
  step: number;
  code: string;
  severity: "E" | "W";
  message: string;
  rule_text: string;
  example: string;
  pattern: string;
}
export interface ApplyObject {
  type: string;
  name: string;
  package: string;
  title: string;
  kind: "N" | "E";
  source: string;
  base?: string;
}
export interface ApplyResult {
  applied: boolean;
  apply_id: string;
  status?: "DONE" | "PARTIAL";
  request?: string;
  /** false: written as the inactive version (Uygula with "Aktive et" off). */
  activated?: boolean;
  correlationId?: string;
  precheck?: { type: string; name: string; ok: boolean; errors: { code: string; message: string; line?: number }[] }[];
  objects?: { type: string; name: string; action: string; request: string; task: string; ok: boolean;
    errors: { code: string; message: string; line?: number }[] }[];
}
/** SAP's answer for the approval windows (YCL_MONX_TRANSPORT): hand-over cases A-H per object. */
export interface TransportOptions {
  user: string;
  package: string;
  target: string;
  new_request_allowed: boolean;
  objects: {
    type: string;
    name: string;
    exists: boolean;
    package: string;
    local: boolean;
    /** A not locked, B locked in a request of the user, C locked where he has no task, D new, F edited, H local. */
    state: "A" | "B" | "C" | "D" | "F" | "H";
    lock: { request: string; task: string; owner: string; text: string; mine: boolean };
    edited_by: string;
  }[];
  requests: { request: string; text: string; owner: string; date: string; has_task: boolean }[];
}
export interface TransportInfo {
  package: string;
  local: boolean;
  locked?: { request: string; text: string; owner: string; tasks: { task: string; owner: string }[] };
  requests: { request: string; text: string; owner: string }[];
  messages: string[];
}
export interface EditorSlotProps {
  path: string;
  value: string;
  language: Language;
  onChange: (value: string) => void;
  /** Ctrl+S: save (a program is saved inactive, as in SE38). */
  onSave: () => void;
  /** Ctrl+F3: check and activate (SE38's Activate). */
  onActivate?: () => void;
  /** Cursor position for the status bar. */
  onCursor?: (line: number, column: number) => void;
  /** Problems of this file, shown as squiggles in the editor. */
  markers?: { line: number; column?: number; message: string; severity: "error" | "warning" | "info" }[];
  /** Moves the cursor to a line (a click in the Problems panel); `at` makes repeated clicks count. */
  reveal?: { line: number; column?: number; at: number };
  /** Double-click or Ctrl+click on a word: open the object it names (forward navigation). */
  /** Double-click / Ctrl+click on a name; `at` is where it stands (1-based line, start and end column). */
  onNavigate?: (word: string, line: string, at?: { line: number; start: number; end: number }) => void;
  /** An SAP object's source: Alt+Shift+R renames the name at the cursor where SAP finds it (in the editor, unsaved). */
  rename?: (line: number, column: number, endColumn: number) => Promise<RenamePlaces>;
  /** An SAP object's source: Ctrl+Space completes and F2 tells what a name is, asked of SAP (ADT). */
  complete?: (source: string, line: number, column: number) => Promise<{ text: string; kind: number; prefixLength: number }[]>;
  elementInfo?: (source: string, line: number, column: number) =>
    Promise<{ name: string; type: string; properties: { key: string; value: string }[] } | null>;
}
export interface DiffSlotProps {
  path: string;
  original: string;
  modified: string;
  language: Language;
  onChange: (value: string) => void;
}
