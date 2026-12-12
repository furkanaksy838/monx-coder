import { useEffect, useRef, useState } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import { Button } from "@ui5/webcomponents-react/Button";
import { Icon } from "@ui5/webcomponents-react/Icon";
import { scopedKey } from "./user-scope";
import type { ApplyObject, ApplyResult, ChatCardCommand, DevPlan, SapNavigationTarget, TransportInfo, TransportOptions } from "./contracts";
import { shortTabTitle, workcopyWorkspace } from "./workcopy";
import { friendlyModel } from "./model-names";
import { sapKind, sapTypeIcon } from "./sap-icons";
import { TransportDialog } from "./TransportDialog";
import { NewProgramDialog } from "./NewProgramDialog";
import { ApplyDialog } from "./ApplyDialog";
import { DataPreviewDialog } from "./DataPreviewDialog";
import { NotificationBell } from "./NotificationBell";
import { AgentMode } from "./AgentMode";
import { DevPlanCard } from "./DevPlanCard";
import { stepPrompt, stepWorkspace } from "./agent-mode";
import { codeAgentFromMode, codeAgentOf, updateFromTemplate } from "./module-domain";
import { NamingRulesDialog, NewDevelopmentDialog, RenameDialog, renameInSource } from "./DevToolsDialogs";
import { orderRequests, rememberRequest, requestLabel } from "./requests";
import { MessageStrip } from "@ui5/webcomponents-react/MessageStrip";
import { Toolbar } from "@ui5/webcomponents-react/Toolbar";
import { EmptyState } from "./EmptyState";
import { ToolbarButton } from "@ui5/webcomponents-react/ToolbarButton";
import {
  applyProposal,
  createWorkspace,
  languageFor,
  minraProgramHash,
  navigationTarget,
  parseWorkspace,
  safePath,
  validateLocal,
  workspaceFromWorkflow,
} from "./domain";
import type {
  CodeProposal,
  DeveloperProps,
  SapApproval,
  Diagnostic,
  UnitAlert,
  SourceVersion,
  TestResult,
  Workspace,
  WorkspaceMode,
} from "./contracts";
import "./theme-tokens.css";
import "./theme-sapblue.css";
import "./styles.css";
import "./ide.css";
import {
  AgentPanel,
  type PanelFocus,
  CapabilityPanel,
  CreateModuleDialog,
  FileTree,
  FioriPanel,
  ProjectPanel,
  fileIcon,
} from "./SidePanels";
import { useConnections } from "./use-connections";
import { ActionCardDialog, SapAgentsPanel } from "./SapAgents";
import { SapRepositorySearch } from "./SapRepositorySearch";
import { DdicView, InfoView, ShlpView, type DdicDefinition, type DdicServices, type SearchHelpDefinition, type InfoDefinition } from "./DdicView";

const modes: { id: WorkspaceMode; label: string; icon: string }[] = [
  { id: "sap", label: "SAP Gezgini", icon: "database" },
  { id: "capability", label: "SAP içi ajanlar", icon: "lightbulb" },
  { id: "agent", label: "Otonom ajanlar", icon: "machine" },
  { id: "project", label: "Projeler", icon: "folder-blank" },
  { id: "fiori", label: "Fiori uygulamaları", icon: "iphone" },
];
const badges: Record<WorkspaceMode, string> = {
  sap: "ABAP",
  capability: "AJAN",
  agent: "PY",
  fiori: "UI5",
  project: "SPEC",
};
type Dialog =
  | "new"
  | "file"
  | "publish"
  | "help"
  | "discard"
  | "sapApprove"
  | "syntaxWarning"
  | "sapTransport"
  | null;
type LogEntry = {
  id: string;
  time: string;
  message: string;
  kind: "info" | "error" | "success";
};
type View = "code" | "diff";
const clone = (ws: Workspace) => structuredClone(ws);
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "İşlem tamamlanamadı.";

/** The working copy's own file: what Uygula needs (package, objects, new or existing). */
const WORKCOPY_FILE = "monx-workcopy.json";
/** The request dialog's "create a new request" choice (not a request number). */
const NEW_REQUEST = "__new__";

/** The editor language as people write it, for the status bar. */
const LANGUAGE_NAMES: Record<string, string> = {
  abap: "ABAP", json: "JSON", yaml: "YAML", xml: "XML", python: "Python", javascript: "JavaScript",
  typescript: "TypeScript", markdown: "Markdown", html: "HTML", css: "CSS", plaintext: "Metin",
};

/** Geliştirici devri: the plan card is on for a developer who turned it on in this browser (localStorage
 *  monx.devPlan = "1") until the release; at the release (GD-8) the brain's /v1/me flags.devPlan turns it on for all. */
let brainDevPlan = false;
function devPlanOn(): boolean {
  if (brainDevPlan) return true;              // the release (GD-8): the brain's /v1/me flags.devPlan
  try {
    return window.localStorage.getItem("monx.devPlan") === "1";
  } catch {
    return false;
  }
}

export function MonxDeveloper({
  initialWorkspace,
  initialWorkflow,
  services = {},
  localDrafts = true,
  storageScope = "standalone",
  backendKind = "monx",
  modelName,
  onWorkspaceChange,
  onActiveFileChange,
  onProblemsChange,
  onBackToDesigner,
  renderEditor,
  renderDiffEditor,
  externalChat = false,
  renderAssistant,
  incomingProposal,
  incomingDeletion,
  incomingWorkcopy,
  incomingCardCommand,
  incomingAction,
  incomingRegistration,
  onAskAssistant,
  onAgentContext,
}: DeveloperProps) {
  const draftKey = scopedKey(`monx.developer.v1.${storageScope}`);
  const initial = useRef<{
    workspace: Workspace;
    restored: boolean;
    warning?: string;
  } | null>(null);
  if (!initial.current) {
    try {
      const saved =
        !initialWorkspace && !initialWorkflow && localDrafts
          ? localStorage.getItem(draftKey)
          : null;
      initial.current = {
        workspace: initialWorkspace
          ? parseWorkspace(clone(initialWorkspace))
          : initialWorkflow
            ? workspaceFromWorkflow(initialWorkflow)
            : saved
              ? parseWorkspace(JSON.parse(saved))
              : createWorkspace("ABAP çalışma alanı", "sap"),
        restored: !!saved,
      };
    } catch (e) {
      initial.current = {
        workspace: createWorkspace("ABAP çalışma alanı", "sap"),
        restored: false,
        warning: `Önceki taslak yüklenemedi: ${errorText(e)}`,
      };
    }
  }
  const [workspace, setWorkspace] = useState(initial.current.workspace);
  const [path, setPath] = useState(workspace.files[0].path);
  const [dirty, setDirty] = useState(
    !!initialWorkflow ||
      (!!initialWorkspace && !initialWorkspace.serverRevision),
  );
  const [activeMode, setActiveMode] = useState<WorkspaceMode>(workspace.mode);
  // a notification's "göster": which request or agent the Otonom ajanlar panel shows (3 Dec 2026)
  const [agentFocus, setAgentFocus] = useState<PanelFocus | null>(null);
  // Devir 2 (4 Dec 2026): the agent whose technical layer is being written (ajan uygulama modu)
  const [implAgent, setImplAgent] = useState<string | null>(null);
  // geliştirici devri GD-7: an agent made with a plan: no Version oluştur while the plan runs; Yayımla when it is done
  const [planBlocksPublish, setPlanBlocksPublish] = useState(false);
  const [, setDevPlanFlag] = useState(false);
  useEffect(() => {
    // the brain's /v1/me (Coder's /minra/me): flags.devPlan turns the plan card on at the release (GD-8)
    fetch("/api/monx/minra/me", { credentials: "same-origin" }).then((r) => r.ok ? r.json() : null).then((me) => {
      brainDevPlan = !!me?.flags?.devPlan;
      setDevPlanFlag(brainDevPlan);
    }).catch(() => undefined);
  }, []);
  const [planDone, setPlanDone] = useState(false);
  // Ajan modu (10 Dec 2026): the step on screen; the chat gets it only when the developer asks ("Asistana sor"),
  // never by itself (10 Dec 2026, Furkan: a click into the chat sent questions the developer had not asked)
  const agentStep = useRef<{ key: string; message: string } | null>(null);
  // 11 Dec 2026 (Furkan): a chat card's "Editörde aç" in Ajan modu shows the editor tab; Ajan modu stays open behind it
  // as the first tab of the strip, where it was left
  const [agentBehind, setAgentBehind] = useState(false);
  const [agentName, setAgentName] = useState("");
  function askAgentStep() {
    const step = agentStep.current;
    if (!step || !onAskAssistant) return;
    setChatOpen(true);
    onAskAssistant(step.message);
  }
  function closeAgentMode() {
    setImplAgent(null);
    setAgentBehind(false);
    setAgentName("");
    agentStep.current = null;
    onAgentContext?.(null);
  }
  // Fiori's technical view > "Coder'da aç" (5 Dec 2026): Ajanı uygula opens on that agent. The chat panel takes the
  // brain's note at start (POST /v1/agents/{id}/coder, then SAP's launch page); ?ajan=<id> in the address does the same.
  useEffect(() => {
    if (!services.engine) return;
    const open = (id: unknown) => {
      if (typeof id === "string" && /^agt_[A-Za-z0-9_-]{1,60}$/.test(id)) setImplAgent(id);
    };
    open(new URLSearchParams(window.location.search).get("ajan") || sessionStorage.getItem("monx.openAgent"));
    sessionStorage.removeItem("monx.openAgent");
    const onOpen = (e: Event) => {
      open((e as CustomEvent).detail);
      sessionStorage.removeItem("monx.openAgent");
    };
    window.addEventListener("monx:open-agent", onOpen);
    return () => window.removeEventListener("monx:open-agent", onOpen);
  }, [services.engine]);
  /** Open editors: every opened object keeps its edits, file and unsaved state while another is shown. */
  const [tabs, setTabs] = useState<{ ws: Workspace; dirty: boolean; path: string }[]>(() => [
    { ws: workspace, dirty, path },
  ]);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  useEffect(() => {
    setTabs((rows) =>
      rows.some((row) => row.ws.id === workspace.id)
        ? rows.map((row) => (row.ws.id === workspace.id ? { ws: workspace, dirty, path } : row))
        : [...rows, { ws: workspace, dirty, path }],
    );
  }, [workspace, dirty, path]);
  const [creating, setCreating] = useState<WorkspaceMode | null>(null);
  /** The chat's SAP içi ajan card that is open (one at a time; a new card replaces it). */
  const [cardOpen, setCardOpen] = useState("");
  useEffect(() => {
    if (incomingAction) setCardOpen(incomingAction.id);
  }, [incomingAction]);
  /** The side panel folds away like VS Code: click the active view icon again, the close button or Ctrl+B. */
  // under 1100 px (150 % zoom on a laptop) the editor needs the room: the side panel starts folded (27 Nov 2026)
  const [sideOpen, setSideOpen] = useState(() => window.innerWidth >= 1100);
  // Width of the side panel, dragged at its right edge; kept per SAP user in this browser.
  const SIDE_WIDTH_KEY = scopedKey("monx.sideWidth");
  const SIDE_DEFAULT = 300;
  const clampSide = (w: number) =>
    Math.round(Math.max(200, Math.min(w, Math.max(240, Math.floor(window.innerWidth * 0.5)))));
  const [sideWidth, setSideWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(SIDE_WIDTH_KEY));
      return saved ? clampSide(saved) : SIDE_DEFAULT;
    } catch {
      return SIDE_DEFAULT;
    }
  });
  const keepSideWidth = (w: number) => {
    try {
      localStorage.setItem(SIDE_WIDTH_KEY, String(w));
    } catch {}
  };
  function startSideResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const left = handle.parentElement?.getBoundingClientRect().left ?? 48;
    document.body.classList.add("monx-resizing");
    let last = sideWidth;
    const move = (ev: PointerEvent) => {
      last = clampSide(ev.clientX - left);
      setSideWidth(last);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      document.body.classList.remove("monx-resizing");
      keepSideWidth(last);
      window.dispatchEvent(new Event("resize"));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  /** The assistant column closes completely (more room for reading code) and opens again; remembered. */
  const CHAT_OPEN_KEY = scopedKey("monx.chatOpen");
  const [chatOpen, setChatOpen] = useState(() => {
    try {
      return localStorage.getItem(CHAT_OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(CHAT_OPEN_KEY, chatOpen ? "1" : "0");
    } catch {}
    window.dispatchEvent(new Event("resize")); // editors and the chat widget measure their containers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOpen, sideOpen]);
  useEffect(() => {
    // the chat panel (a Theia widget) asks through a window event: its close button
    const onChat = (e: Event) => {
      const want = (e as CustomEvent<string>).detail;
      setChatOpen((open) => (want === "close" ? false : want === "open" ? true : !open));
    };
    // VS Code's keys: Ctrl+B side panel, Ctrl+Alt+B the assistant column (by key position, any layout)
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.code !== "KeyB") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) setChatOpen((open) => !open);
      else setSideOpen((open) => !open);
    };
    window.addEventListener("monx-chat", onChat);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("monx-chat", onChat);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  // A narrow window (laptop, split screen): the assistant column closes once when the window gets narrower than
  // NARROW, so the editor keeps room; the user may open it again and it stays open (25 Nov 2026)
  useEffect(() => {
    const NARROW = 1200;
    let wide = window.innerWidth >= NARROW;
    if (!wide) setChatOpen(false);
    const onResize = () => {
      const now = window.innerWidth >= NARROW;
      if (wide && !now) setChatOpen(false);
      wide = now;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Width of the assistant column, dragged like VS Code's side bars; kept per SAP user in this browser.
  const CHAT_WIDTH_KEY = scopedKey("monx.chatWidth");
  const CHAT_DEFAULT = 360;
  const clampChat = (w: number) =>
    Math.round(Math.max(280, Math.min(w, Math.max(320, Math.floor(window.innerWidth * 0.7)))));
  const [chatWidth, setChatWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(CHAT_WIDTH_KEY));
      return saved ? clampChat(saved) : CHAT_DEFAULT;
    } catch {
      return CHAT_DEFAULT;
    }
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const keepChatWidth = (w: number) => {
    try {
      localStorage.setItem(CHAT_WIDTH_KEY, String(w));
    } catch {}
  };
  function startChatResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const right = rootRef.current?.getBoundingClientRect().right ?? window.innerWidth;
    document.body.classList.add("monx-resizing");
    let last = chatWidth;
    const move = (ev: PointerEvent) => {
      last = clampChat(right - ev.clientX);
      setChatWidth(last);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      document.body.classList.remove("monx-resizing");
      keepChatWidth(last);
      // editors measure their container on window resize
      window.dispatchEvent(new Event("resize"));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  const [catalog, setCatalog] = useState<Workspace[]>([]);
  const [view, setView] = useState<View>("code");
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [bottomTab, setBottomTab] = useState<"problems" | "log">("log");
  const [bottomOpen, setBottomOpen] = useState(false);
  // Height of the Problems / log panel, dragged upwards from its top edge; kept per SAP user in this browser.
  const BOTTOM_HEIGHT_KEY = scopedKey("monx.bottomHeight");
  const BOTTOM_DEFAULT = 177;
  const bottomRef = useRef<HTMLElement>(null);
  const clampBottom = (h: number) => {
    const room = bottomRef.current?.parentElement?.getBoundingClientRect().height || window.innerHeight;
    return Math.round(Math.max(120, Math.min(h, Math.max(160, room - 160))));
  };
  const [bottomHeight, setBottomHeight] = useState(() => {
    try {
      return Number(localStorage.getItem(BOTTOM_HEIGHT_KEY)) || BOTTOM_DEFAULT;
    } catch {
      return BOTTOM_DEFAULT;
    }
  });
  const keepBottomHeight = (h: number) => {
    try {
      localStorage.setItem(BOTTOM_HEIGHT_KEY, String(h));
    } catch {}
    window.dispatchEvent(new Event("resize")); // editors measure their container on window resize
  };
  function startBottomResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const bottom = bottomRef.current?.getBoundingClientRect().bottom ?? window.innerHeight;
    document.body.classList.add("monx-resizing", "monx-resizing-rows");
    let last = bottomHeight;
    const move = (ev: PointerEvent) => {
      last = clampBottom(bottom - ev.clientY);
      setBottomHeight(last);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      document.body.classList.remove("monx-resizing", "monx-resizing-rows");
      keepBottomHeight(last);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  const [notice, setNotice] = useState(initial.current.warning || "");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  /** The open program's request, read from SAP (as Eclipse ADT shows it). */
  const [trInfo, setTrInfo] = useState<{ uri: string; info?: TransportInfo; error?: string } | null>(null);
  /** Request choice for a program that is not locked in a request yet. */
  const [trChoice, setTrChoice] = useState<{ info: TransportInfo; action: string; allowNew?: boolean } | null>(null);
  const trThen = useRef<((transport: string) => void) | null>(null);
  /** The package of the object the request dialog is for (a new request is created for it by SAP). */
  const trPackage = useRef("");
  const [dialogError, setDialogError] = useState("");
  const [dialogName, setDialogName] = useState("");
  const [releaseNote, setReleaseNote] = useState("");
  const [waiver, setWaiver] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<
    { role: "user" | "assistant"; text: string }[]
  >([]);
  const [proposal, setProposal] = useState<CodeProposal | null>(null);
  const [diffPath, setDiffPath] = useState("");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [published, setPublished] = useState<string | null>(null);
  const [transport, setTransport] = useState("");
  /** The requests the approved draft may go to (Fiori: suggestions instead of a free text field). */
  const [approveRequests, setApproveRequests] = useState<{
    locked?: { request: string; text: string; owner: string };
    requests: { request: string; text: string; owner: string }[];
  } | null>(null);
  /**
   * Where a NEW program goes, chosen in the approval dialog with nothing preselected (SE38's "Local object" or a
   * package with a request): local = $TMP and no request; transportable = a package and one of the user's
   * requests SAP lists for it, or a new one. 25 Nov 2026: the model chose ZBC and a request for a program the user
   * had asked to be local, and a task number typed into the free field failed with TK 886 "Unclassified Task".
   */
  const [newTarget, setNewTarget] = useState<"" | "local" | "transport">("");
  const [newPackage, setNewPackage] = useState("");
  const [newRequestText, setNewRequestText] = useState("");
  const [newPkgInfo, setNewPkgInfo] = useState<{
    pkg: string;
    local?: boolean;
    requests?: { request: string; text: string; owner: string }[];
    newAllowed?: boolean;
    error?: string;
  } | null>(null);
  /**
   * SAP's request decision for the object of a monX draft (YCL_MONX_TRANSPORT, hand-over cases): B locked in a
   * request of the user (fixed), C locked where he has no task (nothing can be written), F edited by another user,
   * H local package, A free choice from his requests or a new one.
   */
  const [approveOptions, setApproveOptions] = useState<{
    loading?: boolean;
    error?: string;
    state?: TransportOptions["objects"][number]["state"];
    lock?: TransportOptions["objects"][number]["lock"];
    editedBy?: string;
    name?: string;
    pkg?: string;
    requests: TransportOptions["requests"];
    newAllowed: boolean;
  } | null>(null);
  const [approveNewText, setApproveNewText] = useState("");
  /** monX brain drafts applied to the working copy, by file path, until written. */
  const [approvals, setApprovals] = useState<Record<string, SapApproval>>({});
  const [approving, setApproving] = useState<
    (SapApproval & { path: string }) | null
  >(null);
  // monX drafts (the pending one in Değişiklikler and the applied ones waiting for Kaydet) live in this browser per
  // working copy: a page reload or a Coder restart no longer loses them (19 Nov 2026). The brain still checks each
  // token's signature and age on Kaydet, so an old one is refused there with a clear message.
  const sapDraftKey = scopedKey(`monx.sapdrafts.v1.${workspace.id}`);
  const restoredDrafts = useRef("");
  useEffect(() => {
    if (restoredDrafts.current === sapDraftKey) return;
    restoredDrafts.current = sapDraftKey;
    try {
      const saved = JSON.parse(localStorage.getItem(sapDraftKey) || "null");
      setApprovals(saved && typeof saved.approvals === "object" && saved.approvals ? saved.approvals : {});
      if (saved?.proposal && Array.isArray(saved.proposal.changes)) setProposal(saved.proposal);
    } catch {
      setApprovals({});
    }
  }, [sapDraftKey]);
  useEffect(() => {
    if (restoredDrafts.current !== sapDraftKey) return;
    try {
      if (!Object.keys(approvals).length && !proposal) localStorage.removeItem(sapDraftKey);
      else localStorage.setItem(sapDraftKey, JSON.stringify({ approvals, proposal }));
    } catch {
      /* storage full or blocked: the drafts still work until the page closes */
    }
  }, [approvals, proposal, sapDraftKey]);
  /** Proposals of one chat answer (an ABAP class, then agent.py ...) are reviewed one after the other. */
  const queuedProposals = useRef<CodeProposal[]>([]);
  function receiveProposal(incoming: CodeProposal) {
    if (proposal || pendingProposal.current) {
      queuedProposals.current.push(incoming);
      return;
    }
    if (!incoming.workspace && incoming.targetId && incoming.targetId !== wsRef.current.id) {
      // made for another open tab (the agent the chat saw): review it there
      const tab = tabsRef.current.find((row) => row.ws.id === incoming.targetId);
      if (!tab) {
        setNotice("Önerinin ait olduğu çalışma alanı kapatılmış; değişiklik gösterilemedi.");
        return;
      }
      incoming = { ...incoming, workspace: tab.ws };
    }
    if (incoming.workspace) {
      // Open the draft's own workspace; the diff is shown once it is active.
      pendingProposal.current = incoming;
      replaceWorkspace(parseWorkspace(clone(incoming.workspace)));
      return;
    }
    try {
      applyProposal(wsRef.current, incoming);
      setProposal(incoming);
      setDiffPath(incoming.changes[0].path);
      setView("diff");
    } catch (error) {
      setNotice(errorText(error));
    }
  }
  useEffect(() => {
    if (incomingProposal) receiveProposal(incomingProposal);
  }, [incomingProposal]);
  useEffect(() => {
    // the reviewed proposal was applied or discarded: the next one of the same answer
    if (!proposal && !pendingProposal.current && queuedProposals.current.length)
      receiveProposal(queuedProposals.current.shift()!);
  }, [proposal]);
  /** An SAP içi ajan registration from the chat: the SAP içi ajanlar panel opens with the form filled in. */
  useEffect(() => {
    if (!incomingRegistration) return;
    setActiveMode("capability");
    setSideOpen(true);
  }, [incomingRegistration]);
  // The approval dialog of a draft for an existing object: its requests as ADT shows them (locked request
  // first, else the user's modifiable ones). The object's ADT address is not in the draft: tried as include,
  // program and class; a new object (or no answer) keeps the plain field.
  useEffect(() => {
    setApproveRequests(null);
    if (dialog !== "sapApprove" || !approving || !services.sapTransportInfo || services.transportOptions) return;
    if (approving.kind === "delete" || approving.kind === "program") return;
    const name = approving.name.toLowerCase();
    if (!/^[a-z0-9_/]{1,40}$/.test(name)) return;
    const controller = new AbortController();
    const candidates = [
      `/sap/bc/adt/programs/includes/${encodeURIComponent(name)}/source/main`,
      `/sap/bc/adt/programs/programs/${encodeURIComponent(name)}/source/main`,
      `/sap/bc/adt/oo/classes/${encodeURIComponent(name)}/source/main`,
    ];
    void (async () => {
      for (const uri of candidates) {
        try {
          const info = await services.sapTransportInfo!(uri, controller.signal);
          if (controller.signal.aborted) return;
          setApproveRequests({ locked: info.locked, requests: info.requests || [] });
          if (info.locked) setTransport((current) => current || info.locked!.request);
          return;
        } catch {
          if (controller.signal.aborted) return;
        }
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, approving?.name, approving?.kind]);
  /** Cases B, C, F, H and A for the object of a draft that changes or deletes an existing object. */
  useEffect(() => {
    setApproveOptions(null);
    setApproveNewText("");
    if (dialog !== "sapApprove" || !approving || !services.transportOptions) return;
    if (approving.kind === "program" || approving.kind === "source") return;
    const name = approving.name.toUpperCase();
    const named = approving.title.replace(/^DELETE\s*/i, "").toUpperCase();
    const types = /^[A-Z]{4}$/.test(named) ? [named] : ["PROG", "CLAS", "INTF"];
    const controller = new AbortController();
    setApproveOptions({ loading: true, requests: [], newAllowed: false });
    services
      .transportOptions({ objects: types.map((type) => ({ type, name })), package: approving.package }, controller.signal)
      .then((answer) => {
        if (controller.signal.aborted) return;
        const object = answer.objects.find((o) => o.exists) ?? answer.objects[0];
        setApproveOptions({
          state: object?.state,
          lock: object?.lock,
          editedBy: object?.edited_by,
          name: object?.name || name,
          pkg: object?.package || answer.package,
          requests: orderRequests(answer.requests),
          newAllowed: answer.new_request_allowed,
        });
        if (object?.state === "B") setTransport(object.lock.request);
        else if (object?.state === "H") setTransport("");
        else setTransport((current) => (answer.requests.some((r) => r.request === current) ? current : ""));
      })
      .catch((e) => !controller.signal.aborted && setApproveOptions({ error: errorText(e), requests: [], newAllowed: false }));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, approving?.token, approving?.kind]);
  const workcopyMeta = (() => {
    try {
      const file = workspace.files.find((f) => f.path === WORKCOPY_FILE);
      return file ? (JSON.parse(file.content) as {
        summary: string; package: string;
        objects: { type: string; name: string; title: string; existing: boolean; path: string; base?: string }[];
      }) : null;
    } catch {
      return null;
    }
  })();
  const [applyOpen, setApplyOpen] = useState(false);
  /** "Yeni geliştirme", "Adı değiştir" (working copy) and "Adlandırma kuralları". */
  const [devTool, setDevTool] = useState<"" | "new" | "rename" | "rules">("");
  /** Renames an object of the working copy everywhere it stands as an identifier; no code is written again. */
  function renameWorkcopyObject(from: string, to: string) {
    const cur = wsRef.current;
    const metaFile = cur.files.find((f) => f.path === WORKCOPY_FILE);
    if (!metaFile) return;
    const meta = JSON.parse(metaFile.content);
    const target = meta.objects.find((o: any) => o.name === from);
    if (!target) return;
    const newPath = `${to.replace(/[^A-Za-z0-9_]/g, "_")}.abap`;
    let total = 0;
    const files = cur.files.map((f) => {
      if (f.path === WORKCOPY_FILE) return f;
      const { text, count } = renameInSource(f.content, from, to);
      total += count;
      return { ...f, content: text, path: f.path === target.path ? newPath : f.path };
    });
    meta.objects = meta.objects.map((o: any) => (o.name === from ? { ...o, name: to, path: newPath } : o));
    update({ ...cur, files: files.map((f) => (f.path === WORKCOPY_FILE ? { ...f, content: JSON.stringify(meta, null, 2) } : f)) });
    if (path === target.path) setPath(newPath);
    setDevTool("");
    log(`${from} → ${to}: ${total} yerde değişti; kod yeniden yazılmadı.`, "success");
  }
  /** The objects of the working copy as the editor shows them now (the user may have edited them). */
  function workcopyObjects(): ApplyObject[] {
    const meta = workcopyMeta!;
    return meta.objects.map((o) => ({
      type: o.type,
      name: o.name,
      package: meta.package,
      title: o.title || "",
      kind: o.existing ? "E" : "N",
      source: (wsRef.current.files.find((f) => f.path === o.path)?.content || "").replace(/\r\n/g, "\n"),
      ...(o.base && o.existing ? { base: o.base } : {}),
    }));
  }
  /** SAP's errors per object of the working copy as Sorunlar rows: a click goes to the line. */
  function workcopyRows(errorsOf: (name: string) => { message: string; line?: number }[]): Diagnostic[] {
    const cur = wsRef.current;
    return (workcopyMeta?.objects || []).flatMap((o) =>
      errorsOf(o.name).map((e) => ({
        severity: "error" as const,
        message: `${o.name}: ${e.message}`,
        path: o.path,
        line: e.line || undefined,
        source: "SAP",
        workspaceId: cur.id,
      })),
    );
  }
  /** Uygula's pre-check and write errors (26 Nov 2026) are Sorunlar rows too. */
  function applyIssues(result: ApplyResult) {
    const cur = wsRef.current;
    const rows = workcopyRows((name) => {
      const out = result.objects?.find((x) => x.name === name);
      const pre = result.precheck?.find((x) => x.name === name);
      return (out?.errors?.length ? out.errors : pre?.errors) || [];
    });
    setDiagnostics((old) => [...old.filter((d) => !(d.source === "SAP" && d.workspaceId === cur.id)), ...rows]);
    if (rows.length) {
      setBottomOpen(true);
      setBottomTab("problems");
      log(`Uygula ön kontrolü: ${rows.length} hata; Sorunlar listesinde.`, "error");
    }
  }
  /** Doğrula of a working copy (26 Nov 2026): SAP checks it as Uygula would, nothing is written. */
  function workcopyCheck() {
    const startVersion = version.current;
    const local = validateLocal(clone(wsRef.current));
    const objects = workcopyObjects();
    void run(
      "SAP kontrolü",
      (signal) => services.checkWorkcopy!({ objects }, signal),
      (answer) => {
        if (version.current !== startVersion) {
          log("Kod değişti; eski kontrol sonucu gösterilmedi.");
          return;
        }
        const rows = workcopyRows((name) => answer.objects.find((x) => x.name === name)?.errors || []);
        setDiagnostics([...local, ...rows]);
        setBottomOpen(true);
        setBottomTab("problems");
        const first = rows.find((d) => d.line && d.path);
        if (first?.line) {
          if (first.path !== path) setPath(first.path!);
          setReveal({ line: first.line, at: Date.now(), workspaceId: wsRef.current.id });
        }
        const unchecked = answer.objects.filter((o) => !o.checked).map((o) => o.name);
        log(
          (rows.length ? `SAP kontrolü: ${rows.length} hata${first?.line ? `, ilki satır ${first.line}` : ""}.`
            : "SAP kontrolü: hata yok; Uygula'ya hazır.") +
            (unchecked.length ? ` Sözdizimi kontrolü olmayanlar (Uygula'da kontrol edilir): ${unchecked.join(", ")}.` : ""),
          rows.length ? "error" : "success",
        );
      },
    );
  }
  /** After a write: created objects are existing from now on, so a second Uygula changes them. */
  function afterApply(result: ApplyResult) {
    const written = new Set((result.objects || []).filter((o) => o.ok).map((o) => o.name));
    const cur = wsRef.current;
    const metaFile = cur.files.find((f) => f.path === WORKCOPY_FILE);
    if (metaFile && written.size) {
      const meta = JSON.parse(metaFile.content);
      meta.objects = meta.objects.map((o: any) => (written.has(o.name) ? { ...o, existing: true } : o));
      update({ ...cur, files: cur.files.map((f) => (f.path === WORKCOPY_FILE ? { ...f, content: JSON.stringify(meta, null, 2) } : f)) });
    }
    const summary = (result.objects || []).map((o) => `${o.name} ${o.ok ? (o.action === "CREATED" ? "yaratıldı" : "değişti") : "hata"}`).join(", ");
    log(`SAP: uygulama ${result.status === "DONE" ? "tamamlandı" : "yarıda kaldı"} · ${summary}${result.request ? ` · ${result.request}` : ""}`,
      result.status === "DONE" ? "success" : "error");
    setPublished(result.status === "DONE" ? `Uygulandı · aktif${result.request ? ` · ${result.request}` : ""}` : "Uygulama yarıda kaldı");
    window.setTimeout(save, 0);
  }
  /** The sentence of a case that stops the write (hand-over "Sorular ve mesajlar"). */
  function blockedText(o: NonNullable<typeof approveOptions>): string {
    if (o.state === "C")
      return `${o.name}, ${o.lock?.owner} kullanıcısının ${o.lock?.request} request'inde kilitli. Bu request'te görevin yok; request sahibinin sana görev eklemesi gerekiyor.`;
    if (o.state === "F") return `${o.name} şu an ${o.editedBy} tarafından düzenleniyor; o kapatınca yeniden deneyin.`;
    return "";
  }
  const newProgramUri = (name: string) =>
    `/sap/bc/adt/programs/programs/${encodeURIComponent(name.toLowerCase())}/source/main`;
  useEffect(() => {
    if (dialog !== "sapApprove" || approving?.kind !== "program") return;
    setNewTarget("");
    setNewPackage(approving.package && !approving.package.startsWith("$") ? approving.package : "");
    setNewRequestText("");
    setNewPkgInfo(null);
    setTransport("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, approving?.token]);
  useEffect(() => {
    if (dialog !== "sapApprove" || approving?.kind !== "program" || newTarget !== "transport") return;
    const pkg = newPackage.trim().toUpperCase();
    setNewPkgInfo(null);
    if (!/^[A-Z0-9_/]{1,30}$/.test(pkg) || !services.sapTransportInfo) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const ask = services.transportOptions
        ? services.transportOptions({ objects: [{ type: "PROG", name: approving.name, new: true }], package: pkg }, controller.signal)
            .then((answer) => {
              const object = answer.objects[0];
              if (object?.exists) throw new Error(`${approving.name} SAP'de zaten var; mevcut programı değiştirin ya da başka ad verin.`);
              return {
                local: object?.state === "H",
                requests: answer.requests.map((r) => ({ request: r.request, text: r.text, owner: r.owner })),
                newAllowed: answer.new_request_allowed,
              };
            })
        : services.sapTransportInfo!(newProgramUri(approving.name), controller.signal, pkg)
            .then((info) => ({ local: info.local, requests: info.requests || [], newAllowed: true }));
      ask
        .then((info) => {
          if (controller.signal.aborted) return;
          setNewPkgInfo({ pkg, ...info });
          // one request only: it is the obvious choice, still visible before SAP'ye yaz
          setTransport((current) => current || (info.requests?.length === 1 ? info.requests[0].request : ""));
        })
        .catch((e) => !controller.signal.aborted && setNewPkgInfo({ pkg, error: errorText(e) }));
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, approving?.token, newTarget, newPackage]);
  /**
   * The working copy of an approved plan waits in its chat card (27 Nov 2026): the card checks it with SAP and writes
   * it; "Editörde aç" opens it as a tab (runShow). It no longer opens a tab by itself: that took the focus, stopped
   * what the editor was doing and let SAP check the same objects twice.
   */
  useEffect(() => {
    if (!incomingWorkcopy) return;
    const names = incomingWorkcopy.objects.map((o) => o.name).join(", ");
    log(`Çalışma kopyası hazır: ${names}. Sohbetteki kartta Onayla ile SAP'ye yazılır; elle düzenlemek için Editörde aç.`, "success");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingWorkcopy]);
  /** The working copy against SAP's active version (a chat card's Diff Göster); read-only. */
  const [wcDiff, setWcDiff] = useState<{
    wsId: string;
    pick: string;
    items: { path: string; name: string; original: string; modified: string; language: "abap" | "json" }[];
  } | null>(null);
  async function showWorkcopyDiff() {
    const cur = wsRef.current;
    const meta = workcopyMeta;
    if (!meta) return setView("code");
    log("Diff: SAP'deki version okunuyor…");
    const items = await Promise.all(
      meta.objects.map(async (o) => {
        const language = o.path.endsWith(".json") ? ("json" as const) : ("abap" as const);
        const modified = cur.files.find((f) => f.path === o.path)?.content || "";
        let original = "";
        if (o.existing && services.openSapObject) {
          try {
            const hit = await findExact(o.name, "");
            if (hit) {
              const opened = await services.openSapObject(hit.uri, AbortSignal.timeout(30000));
              original = opened.files.find((f) => f.path !== "sap-object.json" && f.language === language)?.content || "";
            }
          } catch (e) {
            log(`${o.name}: SAP'deki version okunamadı (${errorText(e)}).`, "error");
          }
        }
        return { path: o.path, name: o.name, original, modified, language };
      }),
    );
    setWcDiff({ wsId: cur.id, pick: items.find((i) => i.original)?.path || items[0]?.path || "", items });
    setView("diff");
  }
  /** A chat card's button (26 Nov 2026): show a working copy or its diff, take over a write the card did. */
  const pendingCard = useRef<ChatCardCommand | null>(null);
  function runCardCommand(c: ChatCardCommand) {
    if (c.action === "applied" && c.result) {
      applyIssues(c.result);
      if (c.result.applied) afterApply(c.result);
    } else if (c.action === "diff") void showWorkcopyDiff();
    else setView("code");
  }
  /** A draft card: Diff Göster opens it in Değişiklikler; after its Onayla the tab holds what SAP has now. */
  function draftCommand(c: ChatCardCommand) {
    const current = proposal?.id === c.proposalId ? proposal : null;
    if (c.action === "draft-diff") {
      if (current) return setView("diff");
      if (queuedProposals.current.some((p) => p.id === c.proposalId))
        return setNotice("Bu taslak sırada: önce Değişiklikler'deki açık öneriyi uygulayın ya da reddedin.");
      return runShow({ ...c, action: "show" });
    }
    // draft-written: the card wrote the draft with its own approval
    queuedProposals.current = queuedProposals.current.filter((p) => p.id !== c.proposalId);
    setApprovals((rows) => Object.fromEntries(Object.entries(rows).filter(([, a]) => a.token !== c.approval?.token)));
    log(`SAP: ${c.name} sohbetteki karttan yazıldı${c.request ? ` · ${c.request}` : " · yerel"}.`, "success");
    if (!current) return;
    try {
      update(applyProposal(wsRef.current, current));
    } catch (e) {
      log(errorText(e), "error");
    }
    setProposal(null);
    setView("code");
    const path = current.changes[0]?.path;
    if (c.approval?.kind === "program" && path) bindToSapProgram(c.approval.name, c.approval.package, path);
    else {
      setDirty(false);
      window.setTimeout(() => setPublished(`SAP'ye yazıldı${c.request ? ` · ${c.request}` : ""}`), 0);
    }
  }
  function runShow(c: ChatCardCommand) {
    const tab =
      tabsRef.current.find((row) => row.ws.id === c.workspaceId) ??
      (c.name ? tabsRef.current.find((row) => row.ws.mode === "sap" && row.ws.name.toUpperCase() === c.name!.toUpperCase()) : undefined);
    if (!tab) {
      if (c.action === "applied") return; // the tab was closed: nothing to update
      if (c.workcopy) {
        pendingCard.current = { ...c, workspaceId: c.workcopy.id };
        return replaceWorkspace(workcopyWorkspace(c.workcopy));
      }
      return setNotice("Bu nesnenin sekmesi kapatılmış; SAP Gezgini'nden açabilirsiniz.");
    }
    if (tab.ws.id === wsRef.current.id) return runCardCommand(c);
    pendingCard.current = { ...c, workspaceId: tab.ws.id };
    commitWorkspace(tab.ws);
  }
  useEffect(() => {
    const c = incomingCardCommand;
    if (!c) return;
    if (implAgent && (c.action === "show" || c.action === "diff" || c.action === "draft-diff")) setAgentBehind(true);
    if (c.action === "draft-diff" || c.action === "draft-written") draftCommand(c);
    else runShow(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingCardCommand]);
  useEffect(() => {
    const c = pendingCard.current;
    if (!c || c.workspaceId !== workspace.id) return;
    pendingCard.current = null;
    runCardCommand(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id]);
  useEffect(() => {
    if (!incomingDeletion) return;
    setApproving({ ...incomingDeletion, path: "" });
    setTransport(incomingDeletion.transportHint || "");
    setDialogError("");
    setDialog("sapApprove");
  }, [incomingDeletion]);
  const [pendingWorkspace, setPendingWorkspace] = useState<Workspace | null>(
    null,
  );
  const [selection, setSelection] = useState({ line: 1, column: 1 });
  const version = useRef(0);
  const wsRef = useRef(workspace);
  wsRef.current = workspace;
  const abortRef = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const source =
    workspace.files.find((f) => f.path === path) || workspace.files[0];
  const selectedChange =
    proposal?.changes.find((c) => c.path === diffPath) || proposal?.changes[0];
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  /** Sorunlar's one number (panel title and tab): the errors and warnings it lists. */
  const problemCount = diagnostics.filter((d) => d.severity === "error" || d.severity === "warning").length;
  /** "Modele düzelt" of a Sorunlar row: the error, where it is, to the chat. */
  function askFix(d: Diagnostic) {
    onAskAssistant?.(
      `Şu hatayı düzelt: ${[d.path, d.line ? `satır ${d.line}` : ""].filter(Boolean).join(" ")}${d.path || d.line ? ": " : ""}${d.message}`,
    );
  }
  const localOnly = !services.saveWorkspace;
  const currentMode = modes.find((m) => m.id === workspace.mode) ?? {
    id: workspace.mode,
    label: "Çalışma alanı",
    icon: "document",
  };
  const currentView = modes.find((m) => m.id === activeMode) ?? modes[0];
  const sapMeta = (() => {
    try {
      const meta = workspace.files.find((f) => f.path === "sap-object.json");
      return meta ? JSON.parse(meta.content) : null;
    } catch {
      return null;
    }
  })();
  const badge =
    workspace.mode === "sap" && sapMeta?.type
      ? String(sapMeta.type).split("/")[0]
      : badges[workspace.mode];
  const pendingPath = useRef<string | undefined>(undefined);
  const visibleFiles = workspace.files.filter(
    (f) =>
      !f.path.startsWith("tests/") &&
      !f.path.startsWith("resources/") &&
      // SAP object metadata is internal; the object bar shows it.
      f.path !== "sap-object.json" &&
      f.path !== WORKCOPY_FILE,
  );
  /** Data elements and domains open as an SE11-like screen; their JSON stays one click away. */
  const ddic: DdicDefinition | undefined = sapMeta?.ddic?.kind ? sapMeta.ddic : undefined;
  const shlp: SearchHelpDefinition | undefined = sapMeta?.shlp?.kind === "SHLP" ? sapMeta.shlp : undefined;
  const info: InfoDefinition | undefined = sapMeta?.info?.kind === "INFO" ? sapMeta.info : undefined;
  const [ddicJson, setDdicJson] = useState(false);
  const pendingProposal = useRef<CodeProposal | null>(null);
  /** One entry per SAP object name: the most recently stored working copy. */
  // 27 Nov 2026: the open object stays in the list (marked) and every name keeps its place; a newly opened name goes
  // to the top. Before, the open one vanished and came back elsewhere, as the catalog is sorted by the last save.
  const RECENT_ORDER_KEY = scopedKey("monx.recentSapOrder");
  const recentOrder = useRef<string[] | null>(null);
  if (!recentOrder.current) {
    try {
      const kept = JSON.parse(localStorage.getItem(RECENT_ORDER_KEY) || "[]");
      recentOrder.current = Array.isArray(kept) ? kept.filter((n) => typeof n === "string") : [];
    } catch {
      recentOrder.current = [];
    }
  }
  const latestSap = new Map(
    catalog
      .filter((row) => row.mode === "sap" && !/\s/.test(row.name))
      .map((row) => [row.name, row] as const),
  );
  const freshNames = [...latestSap.keys()].filter((n) => !recentOrder.current!.includes(n));
  if (freshNames.length) {
    recentOrder.current = [...freshNames, ...recentOrder.current].slice(0, 200);
    try {
      localStorage.setItem(RECENT_ORDER_KEY, JSON.stringify(recentOrder.current));
    } catch {}
  }
  const recentSap = recentOrder.current.filter((n) => latestSap.has(n)).map((n) => latestSap.get(n)!);
  const saveRef = useRef(save);
  saveRef.current = save;
  const connections = useConnections(services.checkConnections);
  const sapConnected = connections.report?.sap.state === "connected";
  const aiConnected = connections.report?.ai.state === "connected";

  useEffect(() => {
    onWorkspaceChange?.(workspace);
  }, [workspace, onWorkspaceChange]);
  useEffect(() => {
    onProblemsChange?.(diagnostics
      .filter((d) => d.severity === "error" && (!d.workspaceId || d.workspaceId === workspace.id))
      .slice(0, 50)
      .map((d) => ({ ...(d.path ? { path: d.path } : {}), ...(d.line ? { line: d.line } : {}), message: d.message })));
  }, [diagnostics, workspace.id, onProblemsChange]);
  // A new working copy, or a reviewed change applied to one, is checked by SAP right away (Doğrula), so its errors are
  // on the screen and in the chat before anyone asks
  const autoCheck = useRef(false);
  useEffect(() => {
    if (!autoCheck.current || !workcopyMeta || !services.checkWorkcopy) return;
    autoCheck.current = false;
    workcopyCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace]);
  // The chat's "this file" follows the open tab, not only the last editor clicked into
  useEffect(() => {
    if (source?.path) onActiveFileChange?.(source.path);
  }, [workspace.id, source?.path, onActiveFileChange]);
  useEffect(() => {
    if (services.listWorkspaces)
      void services
        .listWorkspaces()
        .then((rows) => setCatalog(rows.map(parseWorkspace)))
        .catch((e) => setNotice(errorText(e)));
  }, [services]);
  useEffect(() => {
    setCatalog((rows) => [
      ...rows.filter((row) => row.id !== workspace.id),
      clone(workspace),
    ]);
  }, [workspace]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  useEffect(() => {
    // the request choice and a new program's place are their own Fiori dialogs
    const generic = !!dialog && dialog !== "sapTransport" && !(dialog === "sapApprove" && approving?.kind === "program");
    if (generic && !formRef.current?.open) formRef.current?.showModal();
    if (!generic && formRef.current?.open) formRef.current.close();
  }, [dialog]);

  function log(message: string, kind: LogEntry["kind"] = "info") {
    setLogs((rows) => [
      ...rows.slice(-99),
      {
        id: crypto.randomUUID(),
        time: new Date().toLocaleTimeString("tr-TR"),
        message,
        kind,
      },
    ]);
  }
  function update(next: Workspace) {
    version.current++;
    setWorkspace(next);
    setDirty(true);
    // SAP's syntax, ATC and ABAP Unit results are of the saved version: kept until the next run (as in Eclipse)
    setDiagnostics((rows) => rows.filter((d) => d.source === "SAP" || d.source === "ATC" || d.source === "ABAP Unit"));
    setTestResult(null);
    setPublished(null);
  }
  /**
   * Kaydet on a monX brain draft writes it to SAP, but only if the code is still
   * exactly what the monX brain proposed (SAP re-checks the same hash). Anything else
   * is saved locally as before.
   */
  /** Problems the last Kaydet found; shown in the warning popup. */
  const [syntaxIssues, setSyntaxIssues] = useState<Diagnostic[]>([]);
  /** Kaydet: like SE38, the source is checked first; with errors the user is told and may save anyway. */
  function saveOrApprove() {
    if (busy) return;
    // A program is saved inactive, like SE38's Save; Aktive et (Ctrl+F3) checks and activates it
    if (isProgram) return void proceedSave(false, true);
    const checkable =
      wsRef.current.mode === "sap" && sapMeta?.uri && sapMeta?.sourceUri && services.syntaxCheck && source.language === "abap";
    if (!checkable) return void proceedSave();
    sapSyntaxCheck((errors) => {
      if (!errors.length) return void proceedSave();
      setSyntaxIssues(errors);
      setDialogError("");
      setDialog("syntaxWarning");
    });
  }
  // Every source object (program, include, class, interface, function module, function group include) is
  // saved, activated and recorded in a request the same way, as in Eclipse ADT
  const isProgram =
    workspace.mode === "sap" &&
    /\/sap\/bc\/adt\/(?:programs\/(?:programs|includes)|oo\/(?:classes|interfaces)|functions\/groups\/[^/]+\/(?:fmodules|includes))\/[^/]+$/i.test(
      String(sapMeta?.uri || ""),
    ) &&
    String(sapMeta?.sourceUri || "").endsWith("/source/main");
  /** What the server needs to write this object through ADT. */
  const sapTarget = () => ({
    uri: String(sapMeta?.uri || ""),
    sourceUri: String(sapMeta?.sourceUri || ""),
    type: String(sapMeta?.type || ""),
    package: String(sapMeta?.packageName || ""),
  });
  /** Aktive et (Ctrl+F3): SAP syntax check first; with errors nothing is activated, as in SE38. */
  function activateProgram() {
    if (busy || !isProgram || !services.activateSapSource) return;
    if (!services.syntaxCheck || !sapMeta?.sourceUri) return void saveAndActivate();
    if (cleanCheck.current?.ws === wsRef.current.id && cleanCheck.current.version === version.current) return void saveAndActivate();
    sapSyntaxCheck((errors) => {
      if (errors.length) {
        setNotice(`Sözdizimi hatası var (${errors.length}); düzeltmeden aktive edilemez. Hatalar Sorunlar sekmesinde.`);
        log(`SAP: ${String(sapMeta.name || workspace.name)} aktive edilmedi; ${errors.length} sözdizimi hatası.`, "error");
        return;
      }
      saveAndActivate();
    });
  }
  /** The request of the open program, as Eclipse ADT shows it; refreshed after every write. */
  const trUri = isProgram ? String(sapMeta?.sourceUri || "") : "";
  function loadTransport(signal?: AbortSignal) {
    if (!trUri || !services.sapTransportInfo) return void setTrInfo(null);
    const uri = trUri;
    services
      .sapTransportInfo(uri, signal ?? AbortSignal.timeout(30000))
      .then((info) => setTrInfo({ uri, info }))
      .catch((e) => !signal?.aborted && setTrInfo({ uri, error: errorText(e) }));
  }
  useEffect(() => {
    const controller = new AbortController();
    loadTransport(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trUri]);
  /**
   * The request a write goes to, decided as in SE38 / Eclipse ADT: a local package takes none, an object
   * locked in an open request keeps that request (no question), otherwise the user picks one of his
   * requests or creates a new one, once; from then on the object is locked in it.
   */
  function withTransport(action: string, then: (transport: string) => void) {
    if (!trUri || !services.sapTransportInfo) return then("");
    // already read: a local object or one locked in its request needs no new question (SAP's lock still checks)
    if (trInfo?.uri === trUri && trInfo.info && !trInfo.error) {
      if (trInfo.info.local) return then("");
      if (trInfo.info.locked) return then(trInfo.info.locked.request);
    }
    const r3tr = ({ "PROG/P": "PROG", "PROG/I": "PROG", "CLAS/OC": "CLAS", "INTF/OI": "INTF" } as Record<string, string>)[
      String(sapMeta?.type || "")
    ];
    const objectName = String(sapMeta?.name || workspace.name).toUpperCase();
    if (r3tr && services.transportOptions) {
      // SAP decides as SE38 does (hand-over cases): locked -> that request, no task there or edited -> stop
      void run(
        "Request kontrolü",
        async (signal) => {
          const [options, info] = await Promise.all([
            services.transportOptions!({ objects: [{ type: r3tr, name: objectName }] }, signal),
            services.sapTransportInfo!(trUri, signal).catch(() => null),
          ]);
          return { options, info };
        },
        ({ options, info }) => {
          if (info) setTrInfo({ uri: trUri, info });
          const object = options.objects[0];
          if (!object?.exists) return then("");      // deleted in SAP: the write says so
          if (object.state === "F") {
            const why = `${object.name} şu an ${object.edited_by} tarafından düzenleniyor; ${action.toLocaleLowerCase("tr-TR")} yapılmadı.`;
            setNotice(why);
            return log(why, "error");
          }
          if (object.state === "C") {
            const why = `${object.name}, ${object.lock.owner} kullanıcısının ${object.lock.request} request'inde kilitli. ` +
              "Bu request'te görevin yok; request sahibinin sana görev eklemesi gerekiyor.";
            setNotice(why);
            return log(why, "error");
          }
          if (object.state === "H") return then("");
          if (object.state === "B") return then(object.lock.request);
          trThen.current = then;
          trPackage.current = object.package;
          setTrChoice({
            info: {
              package: object.package,
              local: false,
              requests: options.requests.map((r) => ({ request: r.request, text: r.text, owner: r.owner })),
              messages: [],
            },
            action,
            allowNew: options.new_request_allowed,
          });
          setDialogError("");
          setDialog("sapTransport");
        },
      );
      return;
    }
    void run("Request kontrolü", (signal) => services.sapTransportInfo!(trUri, signal), (info) => {
      setTrInfo({ uri: trUri, info });
      if (info.local) return then("");
      if (info.locked) return then(info.locked.request);
      trThen.current = then;
      setTrChoice({ info, action });
      setDialogError("");
      setDialog("sapTransport");
    });
  }
  /** Kaydet without syntax errors: saved and activated in one step (SE38's Activate). */
  function saveAndActivate() {
    const draft = {
      name: String(sapMeta.name || workspace.name),
      package: String(sapMeta.packageName || ""),
      path: source.path,
    };
    withTransport("Kaydet ve aktive et", (target) => activate(draft, target));
  }
  function activate(draft: { name: string; package: string; path: string }, target: string) {
    const file = wsRef.current.files.find((f) => f.path === draft.path);
    if (!file) return setNotice("Yazılacak kaynak bulunamadı.");
    void run(
      "Kaydet ve aktive et",
      (signal) =>
        services.activateSapSource!({ name: draft.name, source: file.content, transport: target, ...sapTarget() }, signal),
      (result) => {
        setDialog(null);
        loadTransport();
        log(`SAP: ${draft.name} kaydedildi ve aktive edildi${result.task ? ` · görev ${result.task}` : ""}.`, "success");
        // The editor now matches SAP's active version; the working copy is saved once this has finished.
        setDirty(false);
        setPublished(`Kaydedildi · aktif${target ? ` · ${target}` : ""}`);
        window.setTimeout(save, 0);
      },
    );
  }
  async function proceedSave(withErrors = false, inactive = false) {
    if (busy) return;
    const current = wsRef.current;
    // SAP's write service refuses source with syntax errors, so a monX brain draft is not sent then.
    if (services.approveSapProposal && !withErrors) {
      for (const [path, approval] of Object.entries(approvals)) {
        const file = current.files.find((f) => f.path === path);
        if (!file) continue;
        const hash = await minraProgramHash(
          approval.name,
          approval.package,
          approval.title,
          file.content,
        );
        if (hash === approval.sha256) {
          setApproving({ ...approval, path });
          setTransport(approval.transportHint || "");
          setDialogError("");
          setDialog("sapApprove");
          return;
        }
        // The developer changed a monX program draft (e.g. pasted the real code): instead of saving it only here,
        // SAP checks exactly this source (no model in between) and a new approval card follows.
        if (approval.kind === "program" && services.redraftSapProgram) {
          const content = file.content;
          void run(
            "SAP kontrolü",
            (signal) =>
              services.redraftSapProgram!(
                { name: approval.name, package: approval.package, title: approval.title, source: content },
                signal,
              ),
            async (result) => {
              if (!result.approval) {
                const why = result.answer || "SAP kodu kabul etmedi.";
                setNotice(why);
                log(why, "error");
                return;
              }
              const fresh = result.approval;
              const local = await minraProgramHash(fresh.name, fresh.package, fresh.title, content);
              if (local !== fresh.sha256) {
                const why = "SAP'nin kontrol ettiği kod ekrandakiyle aynı değil (REPORT satırındaki adı programın adıyla aynı yapın).";
                setNotice(why);
                log(why, "error");
                return;
              }
              setApprovals((current) => ({ ...current, [path]: fresh }));
              setApproving({ ...fresh, path });
              setTransport(approval.transportHint || "");
              setDialogError("");
              setDialog("sapApprove");
              log(`${fresh.name}: değiştirilen kod SAP kontrolünden geçti; onaylayınca SAP'ye yazılır.`);
            },
          );
          return;
        }
        if (path === source.path)
          setNotice("Kod monX taslağından farklı; SAP'ye yazılmadı, yalnız burada kaydedildi. Bu değişiklik için yeni taslak isteyin.");
      }
    }
    // The user's own change of an existing program: without syntax errors it is saved and activated;
    // with errors (the user chose "Yine de kaydet") it is saved inactive, as SE38 does.
    const meta = sapMeta;
    if (services.activateSapSource && isProgram && dirty && !withErrors && !inactive) return void saveAndActivate();
    if (services.saveSapSource && isProgram && dirty) {
      const file = current.files.find((f) => f.path === source.path) ?? source;
      withTransport("Kaydet", (target) => void run(
        "SAP'ye kaydetme",
        (signal) =>
          services.saveSapSource!({ name: String(meta.name || current.name), source: file.content, transport: target, ...sapTarget() }, signal),
        (result) => {
          setDirty(false);
          loadTransport();
          const tr = result.transport ? ` · ${result.transport}` : "";
          setPublished(withErrors ? `SAP'ye kaydedildi · inaktif · sözdizimi hatalı${tr}` : `SAP'ye kaydedildi · inaktif${tr}`);
          log(`SAP: ${current.name} inaktif kaydedildi${result.transport ? ` (request ${result.transport})` : ""}; aktive etmek için Aktive et (Ctrl+F3).`, "success");
          window.setTimeout(save, 0);
        },
      ));
      return;
    }
    // ABAP in a tab that is no SAP object (a draft never created, or one whose program was deleted): say plainly
    // that SAP was not written (25 Nov 2026: "kaydedildi" read as saved in SAP)
    if (current.files.some((f) => f.path === WORKCOPY_FILE))
      setNotice("Çalışma kopyası kaydedildi (yalnız burada). SAP'ye yazmak için Uygula.");
    else if (current.mode === "sap" && !meta?.uri && source.language === "abap")
      setNotice("Bu sekme SAP'deki bir programa bağlı değil: kod yalnız çalışma kopyasına kaydedildi, SAP'ye yazılmadı. " +
        "SAP'de oluşturmak için sohbetten program taslağı isteyin.");
    save();
  }
  /**
   * Save on the SE11 screen: the new definition becomes the working copy, and the monX brain is asked
   * for the matching draft. SAP is written only after the user reviews it and approves with a transport.
   */
  const kindText = (kind: string) => (kind === "DTEL" ? "data element" : "domain");
  /** Delete + Recreate waits for the deletion to be approved, then asks for the creation draft. */
  const pendingRecreate = useRef<{ name: string; kind: string; json: string; packageName: string; transport: string } | null>(null);
  function createMessage(name: string, kind: string, json: string, packageName: string, transport: string) {
    return (
      `${name} adında yeni bir ${kindText(kind)} oluştur. Paket ${packageName}, transport ${transport}. ` +
      "Aşağıdaki tanımı hiçbir alanı değiştirmeden, eklemeden ya da çıkarmadan kullanarak oluşturma taslağını hazırla.\n```json\n" +
      json +
      "\n```"
    );
  }
  /** Create on the SE11 screen: the definition becomes the working copy and the monX brain is asked for the draft. */
  function createDdic(definition: DdicDefinition, json: string, packageName: string, transport: string) {
    if (!onAskAssistant) return;
    const current = wsRef.current;
    const path = `${definition.name.replace(/[^A-Za-z0-9_]/g, "_")}.json`;
    update({ ...current, files: current.files.map((f) => (f.path === path ? { ...f, content: json } : f)) });
    log(`${definition.name}: oluşturma taslağı monX beyinden istendi.`);
    onAskAssistant(createMessage(definition.name, definition.kind, json, packageName, transport));
  }
  function recreateDdic(definition: DdicDefinition, json: string, packageName: string, transport: string) {
    if (!onAskAssistant) return;
    pendingRecreate.current = { name: definition.name, kind: definition.kind, json, packageName, transport };
    log(`${definition.name}: Delete + Recreate başladı; önce silme taslağı istendi.`);
    onAskAssistant(
      `${definition.name} ${kindText(definition.kind)}'ini sil. Paket ${packageName}, transport ${transport}. ` +
        "Hiçbir yerde kullanılmıyor. Sadece silme taslağı hazırla; ardından aynı adla yeni tipiyle yeniden oluşturacağım.",
    );
  }
  function saveDdic(definition: DdicDefinition, json: string, summary: string) {
    const current = wsRef.current;
    const file = current.files.find(
      (f) => f.path.toUpperCase() === `${definition.name.replace(/[^A-Za-z0-9_]/g, "_")}.JSON`.toUpperCase(),
    );
    if (!file || !onAskAssistant) return;
    update({
      ...current,
      files: current.files.map((f) => (f.path === file.path ? { ...f, content: json } : f)),
    });
    log(`${definition.name}: değişiklik monX beyne gönderildi (${summary}).`);
    onAskAssistant(
      `${definition.name} ${definition.kind === "DTEL" ? "data element" : "domain"}'ini değiştir. ` +
        `Mevcut nesne, paket ${definition.package || "—"}. Değişiklik: ${summary}. ` +
        "Aşağıdaki tanımı hiçbir alanı değiştirmeden, eklemeden ya da çıkarmadan kullanarak değişiklik taslağını hazırla. " +
        "Transportu onay ekranında ben seçeceğim.\n```json\n" +
        json +
        "\n```",
    );
  }
/** DD04L-REFTYPE for an ADT object type that a reference type may point to. */
  function refKindOf(type: string): "C" | "I" | "S" | "L" | "E" | undefined {
    if (type.startsWith("CLAS/OC")) return "C";
    if (type.startsWith("INTF/OI")) return "I";
    if (type === "TABL/DS" || type === "TABL/DT") return "S";
    if (type.startsWith("TTYP")) return "L";
    if (type.startsWith("DTEL")) return "E";
    return undefined;
  }
  /** Finds one object by exact name and type through the SAP search, as SE11's navigation does. */
  async function findExact(name: string, type: string) {
    if (!services.searchSapObjects) throw new Error("SAP arama servisi bağlı değil.");
    const { objects } = await services.searchSapObjects(name, type, AbortSignal.timeout(30000));
    // With no type the search spans all object types; prefer one whose source can be opened.
    const exact = objects.filter((o) => o.name.toUpperCase() === name.toUpperCase());
    return exact.find((o) => o.sourceAvailable) ?? exact[0];
  }
  const ddicServices: DdicServices = {
    whereUsed: async (kind, name) => {
      if (!services.whereUsed) throw new Error("Kullanım listesi servisi bağlı değil.");
      return services.whereUsed(kind, name, AbortSignal.timeout(55000));
    },
    findRefTypes: async (query) => {
      if (!services.searchSapObjects) throw new Error("SAP arama servisi bağlı değil.");
      const { objects } = await services.searchSapObjects(query, "", AbortSignal.timeout(30000));
      return objects.flatMap((o) => {
        const kind = refKindOf(o.type);
        return kind ? [{ name: o.name, kind, type: o.type, description: o.description }] : [];
      });
    },
    readRefType: async (name) => {
      if (!services.searchSapObjects) throw new Error("SAP arama servisi bağlı değil.");
      const { objects } = await services.searchSapObjects(name, "", AbortSignal.timeout(30000));
      const hit = objects.find((o) => o.name.toUpperCase() === name.toUpperCase() && refKindOf(o.type));
      return hit ? { name: hit.name, kind: refKindOf(hit.type)!, type: hit.type, description: hit.description } : null;
    },
    findDomains: async (query) => {
      if (!services.searchSapObjects) throw new Error("SAP arama servisi bağlı değil.");
      const { objects } = await services.searchSapObjects(query, "DOMA/DD", AbortSignal.timeout(30000));
      return objects.map((o) => ({ name: o.name, description: o.description }));
    },
    readDomain: async (name) => {
      const hit = await findExact(name, "DOMA/DD");
      if (!hit || !services.openSapObject) return null;
      const ws = await services.openSapObject(hit.uri, AbortSignal.timeout(30000));
      const meta = JSON.parse(ws.files.find((f) => f.path === "sap-object.json")?.content || "{}");
      const def = meta.ddic as DdicDefinition | undefined;
      if (!def?.domain || def.version !== "active") return null;
      return {
        name: def.name,
        description: def.description,
        dataType: def.domain.dataType,
        length: def.domain.length,
        decimals: def.domain.decimals,
      };
    },
    openObject: (name, type) => {
      void findExact(name, type)
        .then(async (hit) => {
          if (!hit || !services.openSapObject) throw new Error(`${name} SAP'de bulunamadı.`);
          replaceWorkspace(parseWorkspace(await services.openSapObject(hit.uri, AbortSignal.timeout(30000))));
          log(`${name} açıldı (ileri navigasyon).`);
        })
        .catch((e) => setNotice(errorText(e)));
    },
  };
  /** Opens the object a word in ABAP source names, like a double-click in SE80. */
  /**
   * SE38's double-click / Eclipse's F3: SAP itself says where the name is defined (a variable's DATA, a
   * method's implementation, a FORM, a function module, a class, an include), in the source as it is in
   * the editor. Opens that object (or its tab) at that line; the name-based lookup is the fallback.
   */
  function navigate(word: string, line: string, at?: { line: number; start: number; end: number }) {
    if (wsRef.current.mode !== "sap") return;
    if (navigateLocal(word, line)) return;
    const cur = wsRef.current;
    const own = String(sapMeta?.sourceUri || "");
    const file = cur.files.find((f) => f.path === source.path);
    if (at && own && file && file.language === "abap" && services.sapNavigationTarget) {
      // a call (method, FORM, function) goes to its implementation; anything else to its definition
      const rest = line.slice(at.end - 1);
      const before = line.slice(0, at.start - 1);
      const implementation =
        /^\s*\(/.test(rest) || /(?:->|=>)$/.test(before) || /\b(?:PERFORM|CALL\s+(?:METHOD|FUNCTION))\s+['"]?$/i.test(before);
      void services
        .sapNavigationTarget(
          { sourceUri: own, source: file.content, line: at.line, start: at.start, end: at.end, implementation },
          AbortSignal.timeout(30000),
        )
        .then((target) => {
          if (target?.line) return goToDefinition(target);
          if (target) return openDefinition(target);
          nameNavigate(word, line);
        })
        .catch(() => nameNavigate(word, line));
      return;
    }
    nameNavigate(word, line);
  }
  /**
   * A working copy of several sources (program + includes, 26 Nov 2026): an INCLUDE name or a PERFORM goes to the
   * copy's own file first. A new include exists only here until Uygula, so SAP answered "bulunamadı".
   */
  function navigateLocal(word: string, line: string): boolean {
    const cur = wsRef.current;
    const name = word.trim().toUpperCase();
    const abap = cur.files.filter((f) => f.language === "abap");
    if (!name || abap.length < 2) return false;
    const file = abap.find((f) => (f.path.split("/").pop() || "").replace(/\.abap$/i, "").toUpperCase() === name);
    if (file) {
      setPath(file.path);
      setView("code");
      return true;
    }
    if (/\bPERFORM\s+/i.test(line) && /^[A-Z0-9_]+$/.test(name)) {
      const form = new RegExp(`^\\s*FORM\\s+${name}\\b`, "i");
      for (const f of abap) {
        const at = f.content.split("\n").findIndex((l) => form.test(l));
        if (at >= 0) {
          setPath(f.path);
          setView("code");
          setReveal({ line: at + 1, column: 1, at: Date.now(), workspaceId: cur.id });
          return true;
        }
      }
    }
    return false;
  }
  /** Moves to the definition SAP found: the same source, an open tab, or the object opened from SAP. */
  function goToDefinition(target: SapNavigationTarget) {
    const reveal = (workspaceId: string) =>
      setReveal({ line: target.line!, column: target.column, at: Date.now(), workspaceId });
    const sourceUriOf = (ws: Workspace) => {
      try {
        return String(JSON.parse(ws.files.find((f) => f.path === "sap-object.json")?.content || "{}").sourceUri || "");
      } catch {
        return "";
      }
    };
    const abapOf = (ws: Workspace) => ws.files.find((f) => f.language === "abap")?.path;
    const cur = wsRef.current;
    if (sourceUriOf(cur) === target.sourceUri) {
      const file = abapOf(cur);
      if (file) setPath(file);
      setView("code");
      return reveal(cur.id);
    }
    const tab = tabsRef.current.find((row) => sourceUriOf(row.ws) === target.sourceUri);
    if (tab) {
      replaceWorkspace(tab.ws, abapOf(tab.ws));
      return reveal(tab.ws.id);
    }
    openDefinition(target, reveal);
  }
  function openDefinition(target: SapNavigationTarget, then?: (workspaceId: string) => void) {
    if (!services.openSapObject) return;
    log(`${target.name || target.uri} açılıyor (ileri navigasyon)…`);
    void services
      .openSapObject(target.uri, AbortSignal.timeout(30000))
      .then((opened) => {
        const next = parseWorkspace(opened);
        const open =
          tabsRef.current.find((row) => row.ws.mode === "sap" && row.ws.name.toUpperCase() === next.name.toUpperCase())?.ws ?? next;
        replaceWorkspace(next, open.files.find((f) => f.language === "abap")?.path);
        then?.(open.id);
        log(`${target.name || next.name} açıldı (ileri navigasyon).`);
      })
      .catch((e) => setNotice(errorText(e)));
  }
  /** Name-based lookup (INCLUDE, CALL FUNCTION, TYPE REF TO ...): when SAP's navigation has no answer. */
  function nameNavigate(word: string, line: string) {
    const target = navigationTarget(word, line);
    if (!target || target.name === wsRef.current.name.toUpperCase()) return;
    log(`${target.name} aranıyor (ileri navigasyon)…`);
    void findExact(target.name, target.type)
      .then(async (hit) => {
        if (!hit) {
          if (target.type) setNotice(`${target.name} SAP'de bulunamadı.`);
          return;
        }
        if (!hit.sourceAvailable || !services.openSapObject)
          throw new Error(`${target.name} (${hit.type}) için açma bağlı değil.`);
        replaceWorkspace(parseWorkspace(await services.openSapObject(hit.uri, AbortSignal.timeout(30000))));
        log(`${target.name} açıldı (ileri navigasyon).`);
      })
      .catch((e) => setNotice(errorText(e)));
  }
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  function updateFile(content: string) {
    const current = wsRef.current;
    if (current.files.find((f) => f.path === source.path)?.content === content)
      return;
    update({
      ...current,
      files: current.files.map((f) =>
        f.path === source.path ? { ...f, content } : f,
      ),
    });
  }
  function openDialog(which: Dialog) {
    if (which === "new") {
      setCreating(activeMode);
      return;
    }
    setDialogError("");
    setDialogName("");
    setReleaseNote("");
    setWaiver("");
    setDialog(which);
  }
  /** Opens a workspace from a side panel, optionally at one of its files. */
  function openFrom(next: Workspace, file?: string) {
    if (next.id === workspace.id) {
      if (file && workspace.files.some((f) => f.path === file)) setPath(file);
      setView("code");
      return;
    }
    replaceWorkspace(next, file);
  }
  /** Opens a workspace in its own tab; the current one keeps its state in its tab. */
  function replaceWorkspace(next: Workspace, file?: string) {
    pendingPath.current = file;
    // An SAP object read again gets a new id; like VS Code, focus the tab already showing it.
    // A monX brain draft opens its own workspace, so it is not folded into an existing tab.
    const same =
      !pendingProposal.current && next.mode === "sap"
        ? tabsRef.current.find(
            (row) => row.ws.id !== next.id && row.ws.mode === "sap" && row.ws.name.toUpperCase() === next.name.toUpperCase(),
          )
        : undefined;
    commitWorkspace(same ? same.ws : next);
  }
  /** Closes an editor tab, asking first when it holds unsaved changes. */
  function closeTab(id: string, force = false) {
    const tab = tabsRef.current.find((row) => row.ws.id === id);
    if (!tab) return;
    if (id === wsRef.current.id && busyRef.current && WRITING.test(busyRef.current))
      return setNotice(`${busyRef.current} sürüyor; sekme bitince kapatılabilir.`);
    if (
      !force &&
      tab.dirty &&
      !window.confirm(`${tab.ws.name} içinde kaydedilmemiş değişiklikler var. Sekme kapatılsın ve değişiklikler kaybolsun mu?`)
    )
      return;
    const index = tabsRef.current.indexOf(tab);
    const rest = tabsRef.current.filter((row) => row.ws.id !== id);
    setTabs(rest);
    tabsRef.current = rest;
    if (id !== workspace.id) return;
    const neighbour = rest[Math.min(index, rest.length - 1)];
    commitWorkspace(neighbour ? neighbour.ws : createWorkspace("ABAP çalışma alanı", "sap"));
  }
  /** A write to SAP is never cut off by a tab change (27 Nov 2026 UI review): the change waits until it ends. */
  const WRITING = /kaydet|aktive|yazma|uygula|yayınla|request oluşturma|geri al/i;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const deferredWorkspace = useRef<Workspace | null>(null);
  useEffect(() => {
    if (busy || !deferredWorkspace.current) return;
    const next = deferredWorkspace.current;
    deferredWorkspace.current = null;
    commitWorkspace(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);
  function commitWorkspace(next: Workspace) {
    if (busyRef.current && WRITING.test(busyRef.current) && next.id !== wsRef.current.id) {
      deferredWorkspace.current = next;
      setNotice(`${busyRef.current} sürüyor; bitince ${next.name} açılacak.`);
      return;
    }
    const open = tabsRef.current.find((row) => row.ws.id === next.id);
    if (open && open.ws !== workspace) {
      // Back to an open tab: restore its own state instead of reloading it.
      if (modes.some((m) => m.id === open.ws.mode)) setActiveMode(open.ws.mode);
      abortRef.current?.abort();
      setProposal(null);
      setView("code");
      const file = pendingPath.current;
      pendingPath.current = undefined;
      version.current++;
      setWorkspace(open.ws);
      setPath(file && open.ws.files.some((f) => f.path === file) ? file : open.path);
      setDirty(open.dirty);
      setDialog(null);
      const waiting = pendingProposal.current;
      pendingProposal.current = null;
      if (waiting?.workspace?.id === open.ws.id) {
        const { workspace: _opened, ...review } = waiting;
        setProposal(review);
        setDiffPath(review.changes[0].path);
        setView("diff");
      }
      return;
    }
    if (modes.some((m) => m.id === next.mode)) setActiveMode(next.mode);
    abortRef.current?.abort();
    setProposal(null);
    setMessages([]);
    setSearch("");
    setView("code");
    const file = pendingPath.current;
    pendingPath.current = undefined;
    setPath(
      file && next.files.some((f) => f.path === file) ? file : next.files[0].path,
    );
    update(next);
    // An object read from SAP is unchanged until the user edits it.
    setDirty(
      next.mode === "sap" && next.files.some((f) => f.path === "sap-object.json")
        ? false
        : !next.serverRevision,
    );
    setDialog(null);
    const waiting = pendingProposal.current;
    pendingProposal.current = null;
    if (waiting?.workspace?.id === next.id) {
      const { workspace: _opened, ...review } = waiting;
      setProposal(review);
      setDiffPath(review.changes[0].path);
      setView("diff");
    }
    log(`Çalışma alanı açıldı: ${next.name}`);
    setPendingWorkspace(null);
  }
  async function run<T>(
    label: string,
    task: (signal: AbortSignal) => Promise<T>,
    done: (result: T) => void,
  ) {
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(label);
    setNotice("");
    log(`${label} başlatıldı.`);
    const timer = window.setTimeout(() => controller.abort(), 190000);
    // done runs after this operation is closed, so it may start the next one (Kaydet: check, then save and
    // activate); started while this one still counted as running, that one was silently skipped.
    let finished: { result: T } | undefined;
    try {
      const result = await task(controller.signal);
      if (!controller.signal.aborted) finished = { result };
    } catch (e) {
      if (!controller.signal.aborted) {
        setNotice(errorText(e));
        log(errorText(e), "error");
      }
    } finally {
      clearTimeout(timer);
      if (controller.signal.aborted) {
        setNotice("İşlem iptal edildi veya zaman aşımına uğradı.");
        log(`${label} durduruldu.`);
      }
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(null);
      }
    }
    if (finished)
      try {
        done(finished.result);
      } catch (e) {
        setNotice(errorText(e));
        log(errorText(e), "error");
      }
  }
  function save() {
    if (busy) return;
    const snapshot = clone(wsRef.current),
      savedVersion = version.current;
    if (services.saveWorkspace) {
      void run(
        "Kaydetme",
        (signal) =>
          services.saveWorkspace!(snapshot, {
            expectedRevision: snapshot.serverRevision,
            signal,
          }),
        (result) => {
          setWorkspace((current) => ({
            ...current,
            serverRevision: result.revision,
          }));
          if (version.current === savedVersion) setDirty(false);
          log(
            backendKind === "local"
              ? "Çalışma kopyası yerel sunucuya kaydedildi."
              : "Çalışma kopyası MONX servisine kaydedildi.",
            "success",
          );
        },
      );
    } else if (localDrafts) {
      try {
        localStorage.setItem(draftKey, JSON.stringify(snapshot));
        setDirty(false);
        log("Taslak bu tarayıcıya kaydedildi.", "success");
      } catch {
        setNotice(
          "Tarayıcı taslağı kaydedilemedi. Dışa aktar ile çalışmanızı koruyabilirsiniz.",
        );
      }
    } else setNotice("Çalışma kopyası kayıt servisi bağlı değil.");
  }
  /** Where the Problems panel last asked the editor to go. */
  const [reveal, setReveal] = useState<{ line: number; column?: number; at: number; workspaceId: string } | undefined>(undefined);
  // A reveal is a one-off jump; once the editor had time to apply it, returning to the tab does not repeat it.
  useEffect(() => {
    if (!reveal) return;
    const at = reveal.at;
    const timer = window.setTimeout(() => setReveal((r) => (r?.at === at ? undefined : r)), 2500);
    return () => window.clearTimeout(timer);
  }, [reveal]);
  /** A problem in another include: switch to (or open) its tab, then go to the line. */
  function openProblem(d: Diagnostic) {
    if (!d.line) return;
    const sourceUriOf = (ws: Workspace) => {
      try {
        return String(JSON.parse(ws.files.find((f) => f.path === "sap-object.json")?.content || "{}").sourceUri || "");
      } catch {
        return "";
      }
    };
    const abapOf = (ws: Workspace) => ws.files.find((f) => f.language === "abap")?.path;
    const fileIn = (ws: Workspace) =>
      d.path && ws.files.some((f) => f.path === d.path) ? d.path : ws.mode === "sap" ? abapOf(ws) : undefined;
    const go = (workspaceId: string) =>
      setReveal({ line: d.line!, column: d.column, at: Date.now(), workspaceId });
    const cur = wsRef.current;
    // 1. The problem is in the source on screen.
    if (d.workspaceId === cur.id || (!d.workspaceId && (!d.uri || d.uri === sourceUriOf(cur)))) {
      const file = fileIn(cur);
      if (!file) return;
      setPath(file);
      setView("code");
      go(cur.id);
      return;
    }
    // 2. In an open tab (found by its id, or by the SAP source it shows).
    const tab =
      tabsRef.current.find((row) => row.ws.id === d.workspaceId) ??
      (d.uri ? tabsRef.current.find((row) => sourceUriOf(row.ws) === d.uri) : undefined);
    if (tab) {
      replaceWorkspace(tab.ws, fileIn(tab.ws));
      go(tab.ws.id);
      return;
    }
    // 3. In an include / class / function module not open yet: open it from SAP, then go to the line.
    const objectUri = d.uri?.replace(/\/source\/main$/, "");
    if (!objectUri || !services.openSapObject) return;
    const name = objectUri.split("/").pop()?.toUpperCase() || objectUri;
    log(`${name} SAP'den açılıyor (satır ${d.line})…`);
    void services
      .openSapObject(objectUri, AbortSignal.timeout(30000))
      .then((opened) => {
        const next = parseWorkspace(opened);
        // the tab replaceWorkspace focuses: an already open one with the same name, or the new one
        const target =
          tabsRef.current.find((row) => row.ws.mode === "sap" && row.ws.name.toUpperCase() === next.name.toUpperCase())?.ws ??
          next;
        setDiagnostics((rows) =>
          rows.map((row) => (row.uri === d.uri ? { ...row, workspaceId: target.id, path: abapOf(target) ?? row.path } : row)),
        );
        replaceWorkspace(next, abapOf(target));
        go(target.id);
      })
      .catch((e) => setNotice(`${name} açılamadı: ${errorText(e)}`));
  }
  /** SE38's Ctrl+F2: SAP checks the source as it is in the editor; nothing is saved. */
  /** The tab and code version SAP last found without syntax errors: Aktive et does not check that again. */
  const cleanCheck = useRef<{ ws: string; version: number } | null>(null);
  function sapSyntaxCheck(then?: (errors: Diagnostic[]) => void) {
    const file = wsRef.current.files.find((f) => f.path === source.path) ?? source;
    const startVersion = version.current;
    // Like SE80, changed but unsaved includes and programs in other tabs are checked too.
    const metaOf = (ws: Workspace) => {
      try {
        return JSON.parse(ws.files.find((f) => f.path === "sap-object.json")?.content || "{}");
      } catch {
        return {};
      }
    };
    const others = tabsRef.current
      .filter((row) => row.ws.id !== wsRef.current.id && row.dirty && row.ws.mode === "sap")
      .flatMap((row) => {
        const meta = metaOf(row.ws);
        const abap = row.ws.files.find((f) => f.language === "abap");
        return meta.uri && meta.sourceUri && abap && /\/programs\//.test(String(meta.uri))
          ? [{ uri: String(meta.uri), sourceUri: String(meta.sourceUri), source: abap.content }]
          : [];
      });
    void run(
      others.length ? `SAP sözdizimi kontrolü (${others.length + 1} kaynak)` : "SAP sözdizimi kontrolü",
      (signal) =>
        services.syntaxCheck!(
          {
            objects: [
              { uri: String(sapMeta.uri), sourceUri: String(sapMeta.sourceUri), source: file.content },
              ...others,
            ].slice(0, 20),
          },
          signal,
        ),
      (messages) => {
        if (version.current !== startVersion) {
          log("Kod değişti; eski kontrol sonucu gösterilmedi.");
          return;
        }
        const own = String(sapMeta.sourceUri);
        const tabOf = (uri: string) =>
          tabsRef.current.find((row) => {
            try {
              return JSON.parse(row.ws.files.find((f) => f.path === "sap-object.json")?.content || "{}").sourceUri === uri;
            } catch {
              return false;
            }
          });
        const rows: Diagnostic[] = messages.map((m) => {
          const uri = m.uri || own;
          const tab = uri === own ? { ws: wsRef.current, path: file.path } : tabOf(uri);
          const objectName = uri.split("/").slice(-3, -2)[0]?.toUpperCase() || uri;
          return {
            severity: m.severity,
            message: m.message,
            path: tab ? (uri === own ? file.path : tab.ws.files.find((f) => f.language === "abap")?.path) : `${objectName}.abap`,
            line: m.line,
            column: m.column,
            source: "SAP",
            workspaceId: tab?.ws.id,
            uri,
          };
        });
        setDiagnostics(rows);
        setBottomOpen(true);
        setBottomTab("problems");
        const errors = rows.filter((d) => d.severity === "error").length;
        const first = rows.find((d) => d.workspaceId === wsRef.current.id && d.path === file.path && d.line);
        if (first?.line) setReveal({ line: first.line, column: first.column, at: Date.now(), workspaceId: wsRef.current.id });
        log(
          errors
            ? `Sözdizimi: ${errors} hata${first?.line ? `, ilki satır ${first.line}` : ""}.`
            : rows.length
              ? `Sözdizimi hatası yok; ${rows.length} uyarı.`
              : `${wsRef.current.name}: sözdizimi hatası yok.`,
          errors ? "error" : "success",
        );
        if (!errors) cleanCheck.current = { ws: wsRef.current.id, version: startVersion };
        setInfoBand(errors
          ? `Sözdizimi: ${errors} hata${first?.line ? `, ilki satır ${first.line}` : ""} (Sorunlar).`
          : rows.length ? `Sözdizimi temiz; ${rows.length} uyarı (Sorunlar).` : "Sözdizimi temiz.");
        then?.(rows.filter((d) => d.severity === "error"));
      },
    );
  }
  /** One line under the editor title after an editor action ("Pretty print uygulandı (kaydedilmedi)"). */
  const [infoBand, setInfoBand] = useState("");
  /** The tab as it was last saved (or opened): Vazgeç goes back to it. */
  const savedSnapshot = useRef<Workspace | null>(null);
  useEffect(() => {
    if (!dirty) savedSnapshot.current = clone(workspace);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, workspace.id, workspace.serverRevision]);
  useEffect(() => setInfoBand(""), [workspace.id]);
  /** The save state next to the object's name (on a narrow bar only its dot, the text in the tooltip). */
  const stateText = dirty
    ? "Kaydedilmedi"
    : published
      ? published
      : sapMeta?.sourceAccess === "read-only"
        ? "SAP'den okundu · salt okunur"
        : localOnly
          ? "Tarayıcıya kaydedildi"
          : workspace.serverRevision
            ? "Kaydedildi"
            : "Yeni taslak";
  /** What the open tab is (VexHub screens): an SAP object edited in place, a working copy, a monX draft. */
  const modeLabel: { text: string; kind: string } | null = workcopyMeta
    ? { text: "Çalışma kopyası", kind: "workcopy" }
    : Object.keys(approvals).length
      ? { text: "Taslak", kind: "draft" }
      : sapMeta
        ? sapMeta.sourceAccess === "read-only"
          ? { text: "SAP kaynağı · Salt okunur", kind: "readonly" }
          : { text: "SAP kaynağı · Düzenleme", kind: "sap" }
        : null;
  function prettyPrint() {
    const text = source.content;
    const at = source.path;
    void run(
      "Pretty Print",
      (signal) => services.prettyPrint!(text, signal),
      (formatted) => {
        if (wsRef.current.files.find((f) => f.path === at)?.content !== text) {
          log("Kod değişti; Pretty Print sonucu uygulanmadı.");
          return;
        }
        if (formatted === text) {
          setInfoBand("Pretty print: kod zaten SAP biçiminde.");
          return;
        }
        updateFile(formatted);
        setInfoBand("Pretty print uygulandı (kaydedilmedi).");
      },
    );
  }
  /** Eclipse's ATC on the object's saved version in SAP; findings go to Sorunlar (source "ATC"), replacing older ones. */
  function runAtc() {
    if (!sapMeta?.uri || !services.atcCheck) return;
    const objectUri = String(sapMeta.uri);
    const own = new URL(objectUri, "http://x").pathname.replace(/\/source\/main$/, "");
    const tabId = wsRef.current.id;
    const path = source.path;
    void run(
      "ATC denetimi",
      (signal) => services.atcCheck!(objectUri, signal),
      (findings) => {
        const rows: Diagnostic[] = findings.map((f) => {
          const mine = f.uri === own || f.uri === `${own}/source/main`;
          const objectName = decodeURIComponent(f.uri.replace(/\/source\/main$/, "").split("/").pop() || "").toUpperCase();
          return {
            severity: f.priority === 1 ? "error" : f.priority === 2 ? "warning" : "info",
            message: `${f.messageTitle}${f.checkTitle ? ` (${f.checkTitle})` : ""}`,
            path: mine ? path : `${objectName}.abap`,
            line: f.line,
            column: f.column,
            source: "ATC",
            workspaceId: mine ? tabId : undefined,
            uri: f.uri,
          };
        });
        setDiagnostics((old) => [...old.filter((d) => !(d.source === "ATC" && d.workspaceId === tabId)), ...rows]);
        setBottomOpen(true);
        setBottomTab("problems");
        const count = (p: number) => findings.filter((f) => f.priority === p).length;
        setInfoBand(
          findings.length
            ? `ATC: ${count(1)} hata, ${count(2)} uyarı, ${count(3)} not${dirty ? " (kaydedilmemiş değişiklikler denetlenmedi)" : ""}.`
            : `ATC: bulgu yok${dirty ? " (kaydedilmemiş değişiklikler denetlenmedi)" : ""}.`,
        );
      },
    );
  }
  /** Eclipse's revision history: SAP's versions of the open source, one compared with the editor (diff tab). */
  const [versionView, setVersionView] = useState<{
    wsId: string;
    path: string;
    sourceUri: string;
    list: SourceVersion[];
    pick: string;
    original: string | null;
  } | null>(null);
  function loadVersion(view: NonNullable<typeof versionView>, contentUri: string) {
    setVersionView({ ...view, pick: contentUri, original: null });
    void run(
      "Version okunuyor",
      (signal) => services.versionSource!(view.sourceUri, contentUri, signal),
      (text) => setVersionView((cur) => (cur && cur.pick === contentUri ? { ...cur, original: text } : cur)),
    );
  }
  function openVersions() {
    if (!sapMeta?.sourceUri || !services.sourceVersions) return;
    const sourceUri = String(sapMeta.sourceUri);
    const wsId = wsRef.current.id;
    const path = source.path;
    void run(
      "Version geçmişi",
      (signal) => services.sourceVersions!(sourceUri, signal),
      (list) => {
        if (!list.length) {
          setInfoBand("Version geçmişi: SAP'de kayıtlı version yok.");
          return;
        }
        const view = { wsId, path, sourceUri, list, pick: list[0].contentUri, original: null };
        setView("diff");
        loadVersion(view, list[0].contentUri);
      },
    );
  }
  function takeVersion() {
    const v = versionView;
    if (!v || v.original === null || v.wsId !== wsRef.current.id) return;
    const entry = v.list.find((x) => x.contentUri === v.pick);
    if (!window.confirm("Bu version editöre alınsın mı? Editördeki kod değişir; SAP'ye ancak Kaydet ile yazılır.")) return;
    updateFile(v.original);
    setVersionView(null);
    setView("code");
    setInfoBand(`Version ${entry?.id || ""} (${entry?.author || ""}) editöre alındı (kaydedilmedi).`);
  }
  /** Eclipse's Data Preview (F8): a table, view or CDS entity open from SAP; the dialog shows its first rows. */
  const [previewName, setPreviewName] = useState("");
  const previewable = workspace.mode === "sap" && !workcopyMeta && /^(TABL\/DT|VIEW\/DV|DDLS\/DF)/.test(String(sapMeta?.type || info?.type || ""));
  /** Eclipse's ABAP Unit on the object's saved version; failures go to Sorunlar (source "ABAP Unit"), with the line. */
  function runUnit() {
    if (!sapMeta?.uri || !services.unitRun) return;
    const objectUri = String(sapMeta.uri);
    const own = new URL(objectUri, "http://x").pathname.replace(/\/source\/main$/, "");
    const tabId = wsRef.current.id;
    const path = source.path;
    void run(
      "ABAP Unit",
      (signal) => services.unitRun!(objectUri, signal),
      (result) => {
        const toRow = (a: UnitAlert, where: string): Diagnostic => {
          const mine = a.uri === `${own}/source/main` || a.uri === own;
          const name = decodeURIComponent((a.uri || own).split("/").filter((p) => p && p !== "source" && p !== "main").pop() || "").toUpperCase();
          return {
            severity: a.severity === "critical" || a.severity === "fatal" ? "error" : "warning",
            message: `${where}${a.title}${a.details.length ? ` · ${a.details.join(" · ")}` : ""}`,
            path: mine ? path : `${name}.abap`,
            line: a.line,
            source: "ABAP Unit",
            workspaceId: mine ? tabId : undefined,
            uri: a.uri || own,
          };
        };
        const rows = [
          ...result.methods.flatMap((m) => m.alerts.map((a) => toRow(a, `${m.testClass}->${m.method}: `))),
          ...result.alerts.map((a) => toRow(a, "")),
        ];
        setDiagnostics((old) => [...old.filter((d) => !(d.source === "ABAP Unit" && d.workspaceId === tabId)), ...rows]);
        const failed = result.methods.filter((m) => m.alerts.some((a) => a.severity === "critical" || a.severity === "fatal")).length;
        if (rows.length) {
          setBottomOpen(true);
          setBottomTab("problems");
        }
        setInfoBand(
          !result.methods.length
            ? `ABAP Unit: test bulunamadı${result.alerts.length ? ` (${result.alerts[0].title})` : ""}.`
            : `ABAP Unit: ${result.methods.length} test, ${failed ? `${failed} başarısız` : "hepsi başarılı"}${dirty ? " (kaydedilmemiş değişiklikler çalıştırılmadı)" : ""}.`,
        );
      },
    );
  }
  /**
   * Eclipse's keys, sent by the Theia shell's keybindings (it takes keys before the page does, so a React key handler
   * never sees Ctrl+F2): Ctrl+S, Ctrl+F2, Ctrl+F3, Ctrl+Shift+F2, Ctrl+Shift+F10, Shift+F1.
   */
  const sapKeys = useRef<Record<string, () => void>>({});
  sapKeys.current = {
    save: () => void saveOrApprove(),
    check: validate,
    activate: () =>
      isProgram && services.activateSapSource
        ? activateProgram()
        : setInfoBand(workcopyMeta
          ? "Aktive et (Ctrl+F3) SAP'den açılan kaynakta çalışır; çalışma kopyasını Uygula yazar ve aktive eder."
          : "Aktive et (Ctrl+F3) yalnız SAP'den açılan bir program, include, sınıf ya da fonksiyon modülünde çalışır."),
    atc: () => (sapMeta?.uri && !workcopyMeta ? runAtc() : setInfoBand("ATC yalnız SAP'deki bir nesnede çalışır.")),
    unit: () =>
      !sapMeta?.uri || workcopyMeta
        ? setInfoBand("ABAP Unit yalnız SAP'deki bir nesnede çalışır.")
        : /\/(programs\/programs|oo\/classes|functions\/groups)\//.test(String(sapMeta.uri))
          ? runUnit()
          : setInfoBand("ABAP Unit program, sınıf ya da fonksiyon grubunda çalışır; include'un testleri ana programıyla çalıştırılır."),
    prettyPrint: () => (source.language === "abap" && services.prettyPrint ? prettyPrint() : undefined),
  };
  useEffect(() => {
    const onKey = (e: Event) => {
      const name = (e as CustomEvent<string>).detail;
      if (busy) return setInfoBand(`${busy} sürüyor; bitince yeniden deneyin.`);
      sapKeys.current[name]?.();
    };
    window.addEventListener("monx-sap-key", onKey);
    return () => window.removeEventListener("monx-sap-key", onKey);
  }, [busy]);
  function discardChanges() {
    const back = savedSnapshot.current;
    if (!back || !dirty) return;
    if (!window.confirm("Kaydedilmemiş değişiklikler atılsın, son kaydedilen hale dönülsün mü?")) return;
    update(clone(back));
    setDirty(false);
    setInfoBand("Değişiklikler atıldı; son kaydedilen hale dönüldü.");
  }
  function validate() {
    if (
      wsRef.current.mode === "sap" &&
      sapMeta?.uri &&
      sapMeta?.sourceUri &&
      services.syntaxCheck &&
      source.language === "abap"
    )
      return sapSyntaxCheck();
    if (workcopyMeta && services.checkWorkcopy) return workcopyCheck();
    const snapshot = clone(wsRef.current),
      startVersion = version.current;
    const local = validateLocal(snapshot);
    setDiagnostics(local);
    setBottomOpen(true);
    setBottomTab("problems");
    log(
      `Yerel kontrol: ${local.filter((d) => d.severity === "error").length} hata, ${local.filter((d) => d.severity === "warning").length} uyarı.`,
    );
    if (services.validate)
      void run(
        "Sunucu doğrulaması",
        (signal) => services.validate!(snapshot, signal),
        (server) => {
          if (version.current !== startVersion) {
            log("Kod değişti; eski doğrulama sonucu gösterilmedi.");
            return;
          }
          setDiagnostics([
            ...new Map(
              [...local, ...server].map((item) => [
                `${item.severity}:${item.path || ""}:${item.message}`,
                item,
              ]),
            ).values(),
          ]);
          log("Sunucu doğrulaması tamamlandı.", "success");
        },
      );
  }
  function test() {
    if (!services.test) return;
    const snapshot = clone(wsRef.current),
      startVersion = version.current;
    void run(
      "Deneme testi",
      (signal) => services.test!(snapshot, signal),
      (result) => {
        if (version.current !== startVersion) {
          log("Kod değişti; eski test sonucu geçersiz sayıldı.");
          return;
        }
        setTestResult(result);
        setDiagnostics(result.diagnostics);
        setBottomOpen(true);
        setBottomTab("problems");
        log(result.summary, result.failed ? "error" : "success");
      },
    );
  }
  function dryRun() {
    if (!services.dryRun) return;
    const snapshot = clone(wsRef.current);
    void run(
      "Kuru çalıştırma",
      (signal) => services.dryRun!(snapshot, signal),
      (result) => {
        // not setTestResult: a dry run never stands for the passed test that publishing needs
        setDiagnostics(result.diagnostics);
        setBottomOpen(true);
        setBottomTab("problems");
        log(result.summary, result.failed ? "error" : "success");
      },
    );
  }
  function generate() {
    const text = prompt.trim();
    if (!services.generate || !text) return;
    const snapshot = clone(wsRef.current);
    setMessages((rows) => [...rows, { role: "user", text }]);
    setPrompt("");
    void run(
      "Kod önerisi",
      (signal) =>
        services.generate!({
          workspace: snapshot,
          prompt: text,
          contextPaths: [
            source.path,
            ...snapshot.files
              .filter(
                (f) =>
                  ["workflow.json", "monx.agent.yaml"].includes(f.path) &&
                  f.path !== source.path,
              )
              .map((f) => f.path),
          ],
          signal,
        }),
      (result) => {
        applyProposal(snapshot, result);
        setProposal(result);
        setDiffPath(result.changes[0].path);
        setView("diff");
        setMessages((rows) => [
          ...rows,
          { role: "assistant", text: result.summary },
        ]);
        log("Kod önerisi incelemeye hazır.");
      },
    );
  }
  function acceptProposal() {
    if (!proposal) return;
    try {
      const next = applyProposal(wsRef.current, proposal);
      if (next.files.some((f) => f.path === WORKCOPY_FILE)) autoCheck.current = true;
      update(next);
      const drafts = proposal.changes.filter((change) => change.approval);
      if (drafts.length)
        setApprovals((current) => ({
          ...current,
          ...Object.fromEntries(
            drafts.map((change) => [change.path, change.approval!]),
          ),
        }));
      setPath(proposal.changes[0].path);
      setProposal(null);
      setView("code");
      log("İncelenen değişiklikler çalışma kopyasına uygulandı.", "success");
    } catch (e) {
      setNotice(errorText(e));
      log(errorText(e), "error");
    }
  }
  function updateProposedFile(selectedPath: string, content: string) {
    setProposal((current) =>
      current
        ? {
            ...current,
            changes: current.changes.map((c) =>
              c.path === selectedPath ? { ...c, after: content } : c,
            ),
          }
        : null,
    );
  }
  /** The request picked (or a new one created) in the request dialog; the waiting save goes on with it. */
  function chooseTransport(choice: { request: string } | { text: string }) {
    const then = trThen.current;
    if (!then) return setDialogError("İşlem bulunamadı; yeniden deneyin.");
    const done = (request: string) => {
      setDialog(null);
      setTrChoice(null);
      trThen.current = null;
      then(request);
    };
    if ("request" in choice) return done(choice.request);
    if (services.createRequest && trPackage.current) {
      // SAP creates the request together with the user's task (TR_INSERT_REQUEST_WITH_TASKS)
      setDialogError("");
      const pkg = trPackage.current;
      void run(
        "Request oluşturma",
        async (signal) => {
          try {
            return await services.createRequest!({ text: choice.text, package: pkg }, signal);
          } catch (e) {
            setDialogError(errorText(e));
            throw e;
          }
        },
        (created) => {
          log(`SAP: yeni request ${created.request} görevinizle (${created.task}) oluşturuldu.`, "success");
          done(created.request);
        },
      );
      return;
    }
    if (!services.createSapTransport) return setDialogError("Request oluşturma servisi bağlı değil.");
    setDialogError("");
    void run("Request oluşturma", (signal) => services.createSapTransport!({ uri: trUri, text: choice.text }, signal), (created) => {
      log(`SAP: yeni request ${created.request} oluşturuldu.`, "success");
      done(created.request);
    });
  }
  /**
   * SAP'ye yaz for a NEW program: the place the user chose (local or a package with a request) is checked here,
   * another package than the draft's gets a new signed draft from SAP first (no model in between), then SAP
   * creates the program. Afterwards the tab is that program in SAP.
   */
  function approveNewProgram(draft: SapApproval & { path: string }) {
    if (!services.approveSapProposal) throw new Error("Yazılacak monX beyin taslağı bulunamadı.");
    if (!newTarget) throw new Error("Programın nereye yazılacağını seçin: Yerel nesne ($TMP) ya da Taşınabilir paket.");
    let pkg = "$TMP";
    let request = "";
    if (newTarget === "transport") {
      pkg = newPackage.trim().toUpperCase();
      if (!/^[A-Z0-9_/]{1,30}$/.test(pkg) || pkg.startsWith("$"))
        throw new Error("Paket adını yazın (ör. ZBC). Yerel program için Yerel nesne'yi seçin.");
      if (!newPkgInfo || newPkgInfo.pkg !== pkg) throw new Error("Paket SAP'de kontrol ediliyor; birazdan yeniden deneyin.");
      if (newPkgInfo.error) throw new Error(newPkgInfo.error);
      if (!newPkgInfo.local) {
        request = transport.trim().toUpperCase();
        if (!request) throw new Error("Bir request seçin ya da yeni request oluşturun.");
        if (request === NEW_REQUEST && !newRequestText.trim()) throw new Error("Yeni request için kısa açıklama yazın.");
        if (request !== NEW_REQUEST && !newPkgInfo.requests?.some((r) => r.request === request))
          throw new Error("Request listeden seçilmeli (görev numarası değil, request).");
      }
    }
    if (pkg !== draft.package && !services.redraftSapProgram) throw new Error("Paket değiştirme servisi bağlı değil.");
    setDialogError("");
    void run(
      "SAP'ye yazma",
      async (signal) => {
        try {
          let approval = draft;
          if (pkg !== draft.package) {
            const file = wsRef.current.files.find((f) => f.path === draft.path);
            if (!file) throw new Error("Yazılacak kaynak bulunamadı.");
            const result = await services.redraftSapProgram!(
              { name: draft.name, package: pkg, title: draft.title, source: file.content },
              signal,
            );
            if (!result.approval) throw new Error(result.answer || `SAP programı ${pkg} paketinde kabul etmedi.`);
            const hash = await minraProgramHash(result.approval.name, result.approval.package, result.approval.title, file.content);
            if (hash !== result.approval.sha256)
              throw new Error("SAP'nin kontrol ettiği kod ekrandakiyle aynı değil (REPORT satırındaki adı programın adıyla aynı yapın).");
            approval = { ...result.approval, path: draft.path };
          }
          let target = request;
          if (request === NEW_REQUEST) {
            target = services.createRequest
              ? (await services.createRequest({ text: newRequestText.trim(), package: pkg }, signal)).request
              : (await services.createSapTransport!({ uri: newProgramUri(draft.name), text: newRequestText.trim(), package: pkg }, signal))
                  .request;
            log(`SAP: yeni request ${target} oluşturuldu.`, "success");
          }
          const written = await services.approveSapProposal!({ token: approval.token, sha256: approval.sha256, transport: target }, signal);
          return { written, approval, target };
        } catch (e) {
          setDialogError(errorText(e));
          throw e;
        }
      },
      ({ written, approval, target }) => {
        setDialog(null);
        setApprovals(({ [draft.path]: _written, ...rest }) => rest);
        log(`SAP: ${approval.name} · ${written.answer || "oluşturuldu"}`, "success");
        setPublished(target ? `SAP'de oluşturuldu · aktif · ${target}` : "SAP'de oluşturuldu · aktif · yerel ($TMP)");
        bindToSapProgram(approval.name, approval.package, draft.path);
      },
    );
  }
  /**
   * The program SAP just created is what this tab edits from now on: Kaydet saves to SAP, Aktive et appears and
   * the request is shown (25 Nov 2026: the tab stayed a draft, Kaydet only saved the working copy and said
   * "kaydedildi", Aktive et never appeared, and after the program was deleted in SAP the copy still "saved").
   */
  function bindToSapProgram(name: string, pkg: string, path: string) {
    const objectUri = newProgramUri(name).slice(0, -"/source/main".length);
    const fallback = { name: name.toUpperCase(), type: "PROG/P", uri: objectUri, sourceUri: `${objectUri}/source/main`, packageName: pkg };
    const apply = (meta: Record<string, unknown>) => {
      const cur = wsRef.current;
      const old = (() => {
        try {
          return JSON.parse(cur.files.find((f) => f.path === "sap-object.json")?.content || "{}");
        } catch {
          return {};
        }
      })();
      const content = JSON.stringify({ ...old, ...fallback, ...meta, importedAt: new Date().toISOString() }, null, 2);
      const files = [
        ...cur.files.filter((f) => f.path !== "sap-object.json"),
        { path: "sap-object.json", content, language: "json" as const },
      ];
      version.current++;
      setWorkspace({ ...cur, files });
      setPath(path);
      setDirty(false);
      window.setTimeout(save, 0);
    };
    // SAP's own description of the object (package, type, addresses); the tab keeps the source just written
    void findExact(name, "PROG/P")
      .then(async (hit) => {
        if (!hit || !services.openSapObject) return apply({});
        const opened = await services.openSapObject(hit.uri, AbortSignal.timeout(30000));
        const meta = JSON.parse(opened.files.find((f) => f.path === "sap-object.json")?.content || "{}");
        apply(meta && typeof meta === "object" ? meta : {});
      })
      .catch(() => apply({}));
  }
  function submitDialog() {
    try {
      if (dialog === "sapApprove" && approving?.kind === "source") {
        const target = transport.trim().toUpperCase();
        if (!/^[A-Z0-9]{3}K\d{6}$/.test(target))
          throw new Error("Geçerli bir transport numarası girin (ör. MBPK900123).");
        setDialogError("");
        activate(approving, target);
        return;
      }
      if (dialog === "sapApprove" && approving?.kind === "program") {
        approveNewProgram(approving);
        return;
      }
      if (dialog === "sapApprove") {
        const draft = approving;
        if (!draft || !services.approveSapProposal)
          throw new Error("Yazılacak monX beyin taslağı bulunamadı.");
        let target = transport.trim().toUpperCase();
        const opt = approveOptions;
        const decided = !!opt && !opt.loading && !opt.error && !!opt.state;
        if (opt?.loading) throw new Error("SAP request bilgisini kontrol ediyor; birazdan yeniden deneyin.");
        if (decided && blockedText(opt!)) throw new Error(blockedText(opt!));
        if (decided && opt!.state === "H") target = "";
        else if (decided && opt!.state === "B") target = opt!.lock!.request;
        else if (decided && target === NEW_REQUEST) {
          if (!approveNewText.trim()) throw new Error("Yeni request için kısa açıklama yazın.");
        } else if (decided && !opt!.requests.some((r) => r.request === target))
          throw new Error("Request listeden seçilmeli (ya da yeni request oluşturun).");
        else if (!decided && !/^[A-Z0-9]{3}K\d{6}$/.test(target))
          throw new Error("Geçerli bir transport numarası girin (ör. MBPK900123).");
        setDialogError("");
        const newText = approveNewText.trim();
        const pkg = opt?.pkg || draft.package;
        void run(
          "SAP'ye yazma",
          async (signal) => {
            try {
              if (target === NEW_REQUEST) {
                target = (await services.createRequest!({ text: newText, package: pkg }, signal)).request;
                log(`SAP: yeni request ${target} görevinizle birlikte oluşturuldu.`, "success");
              }
              const written = await services.approveSapProposal!({ token: draft.token, sha256: draft.sha256, transport: target }, signal);
              if (target) rememberRequest(target);
              return written;
            } catch (e) {
              setDialogError(errorText(e));
              throw e;
            }
          },
          (result) => {
            setDialog(null);
            setApprovals(({ [draft.path]: _written, ...rest }) => rest);
            log(`SAP: ${draft.name} · ${result.answer || "yazıldı"}`, "success");
            if (draft.kind === "delete") {
              setPublished(`SAP'den silindi · ${target}`);
              const next = pendingRecreate.current;
              if (next && next.name === draft.name.toUpperCase()) {
                // Second step of Delete + Recreate, which the user started on the SE11 screen.
                pendingRecreate.current = null;
                log(`${next.name}: silindi; oluşturma taslağı monX beyinden istendi.`);
                onAskAssistant?.(createMessage(next.name, next.kind, next.json, next.packageName, next.transport));
              }
              return;
            }
            // The approved draft is now the SAP version; nothing is left unsaved.
            setDirty(false);
            setPublished(`SAP'ye yazıldı · ${target}`);
          },
        );
        return;
      }
      if (dialog === "syntaxWarning") {
        setDialog(null);
        void proceedSave(true);
        log(`${wsRef.current.name}: ${syntaxIssues.length} sözdizimi hatasıyla kaydediliyor.`, "error");
        return;
      }
      if (dialog === "discard") {
        if (pendingWorkspace) commitWorkspace(pendingWorkspace);
        return;
      }
      if (dialog === "file") {
        const value = dialogName.trim();
        if (!safePath(value))
          throw new Error(
            "Göreli bir dosya yolu girin; .., ters eğik çizgi ve mutlak yol kullanmayın.",
          );
        if (workspace.files.some((f) => f.path === value))
          throw new Error("Bu dosya zaten var.");
        if (workspace.files.length >= 100)
          throw new Error("En fazla 100 dosya.");
        update({
          ...workspace,
          files: [
            ...workspace.files,
            { path: value, content: "", language: languageFor(value) },
          ],
        });
        setPath(value);
        setView("code");
        setDialog(null);
        log(`Dosya eklendi: ${value}`);
      }
      if (dialog === "publish") {
        if (!services.publish || !workspace.serverRevision || dirty)
          throw new Error("Önce çalışma kopyasını MONX servisine kaydedin.");
        if (releaseNote.trim().length < 15)
          throw new Error("Version notu en az 15 karakter olmalı.");
        if ((!testResult || testResult.failed > 0) && waiver.trim().length < 15)
          throw new Error(
            "Başarılı güncel test veya en az 15 karakterlik muafiyet gerekçesi gerekli.",
          );
        const snapshot = clone(workspace),
          startVersion = version.current;
        void run(
          "Yayınlama",
          (signal) =>
            services.publish!({
              workspaceId: snapshot.id,
              expectedRevision: snapshot.serverRevision!,
              releaseNote: releaseNote.trim(),
              testRunId:
                testResult && !testResult.failed ? testResult.runId : undefined,
              waiverReason:
                !testResult || testResult.failed > 0
                  ? waiver.trim()
                  : undefined,
              signal,
            }),
          (result) => {
            setDialog(null);
            if (version.current === startVersion) setPublished(result.version);
            log(
              result.liveVersion ? `Version ${result.liveVersion} yayımlandı · ${result.digest.slice(0, 12)}`
                : `${result.version} version kaydedildi · ${result.digest}`,
              "success",
            );
            if (result.liveError)
              log(`monX beyni bu version'ı almadı: ${result.liveError}`, "error");
            if (result.notified)
              log("Şablonu gönderen iş kullanıcısına ajanın hazır olduğu bildirildi.", "success");
          },
        );
      }
    } catch (e) {
      setDialogError(errorText(e));
    }
  }
  async function exportWorkspace(target: Workspace = workspace) {
    const workspace = target;
    try {
      parseWorkspace(clone(workspace));
      const { zipSync, strToU8 } = await import("fflate");
      const entries: Record<string, Uint8Array> = Object.create(null);
      workspace.files.forEach((f) => (entries[f.path] = strToU8(f.content)));
      entries[".monx/workspace.json"] = strToU8(
        JSON.stringify(workspace, null, 2),
      );
      const bytes = zipSync(entries);
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes).buffer], { type: "application/zip" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `${workspace.name.replace(/[^\p{L}\p{N}_-]/gu, "-") || "monx-workspace"}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      log("Kaynak paketi dışa aktarıldı.", "success");
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  const candidateMatches = (() => {
    try {
      if (proposal) applyProposal(workspace, proposal);
      return true;
    } catch {
      return false;
    }
  })();

  useEffect(() => {
    const flowId = workspace.mode === "agent"
      ? (workspace.files.find((f) => f.path === "monx.agent.yaml")?.content || "").match(/fioriId:\s*["']?(agt_[A-Za-z0-9_-]{1,60})/)?.[1]
      : undefined;
    if (!flowId || !services.engine) {
      setPlanBlocksPublish(false);
      setPlanDone(false);
      return;
    }
    let live = true;
    services.engine("GET", `/agents/${flowId}/plan`).then((r) => {
      if (!live) return;
      const plan = r.status < 300 ? r.body?.plan : null;
      const done = !!plan && plan.steps.every((st: any) => st.kind === "finish" || st.state === "done");
      setPlanBlocksPublish(!!plan && !done && plan.status !== "published");
      setPlanDone(!!plan && done);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [workspace.id, workspace.files, services.engine]);

  return (
    <div
      ref={rootRef}
      className={`monx-app monx-ide ui5-content-density-compact ${externalChat && !renderAssistant ? "no-chat" : ""} ${sideOpen ? "" : "side-collapsed"} ${chatOpen ? "" : "chat-collapsed"} ${implAgent && services.engine && !agentBehind ? "agent-mode-on" : ""}`}
      style={{ "--monx-chat-width": `${chatWidth}px`, "--monx-side-width": `${sideWidth}px` } as React.CSSProperties}
      onKeyDownCapture={(e) => {
        // Outside the editor (toolbar, problems ...); the editor handles its own keys, SE11 screens theirs
        if (!(e.ctrlKey || e.metaKey) || !isProgram) return;
        if ((e.target as Element | null)?.closest?.(".monx-native-editor, .monaco-editor")) return;
        if (e.key === "F3") {
          e.preventDefault();
          activateProgram();
        } else if (e.key.toLowerCase() === "s" && !(e.target as Element | null)?.closest?.(".monx-native-chat")) {
          e.preventDefault();
          saveOrApprove();
        }
      }}
    >
      {!chatOpen && (!externalChat || renderAssistant) && (
        <button
          className="chat-reopen"
          title="Sohbet panelini aç (Ctrl+Alt+B)"
          aria-label="Sohbet panelini aç"
          onClick={() => setChatOpen(true)}
        >
          <Icon name="discussion-2" />
          <span>Sohbet</span>
        </button>
      )}
      <nav className="activity-bar" aria-label="Görünümler">
        {modes.map((mode) => (
          <button
            key={mode.id}
            className={`activity-item ${activeMode === mode.id ? "active" : ""} ${activeMode === mode.id && !sideOpen ? "folded" : ""}`}
            aria-pressed={activeMode === mode.id && sideOpen}
            aria-label={mode.label}
            title={activeMode === mode.id && sideOpen ? `${mode.label} · paneli kapat` : mode.label}
            onClick={() => {
              if (implAgent) closeAgentMode();
              if (activeMode === mode.id) setSideOpen((open) => !open);
              else {
                setActiveMode(mode.id);
                setSideOpen(true);
              }
              setNotice("");
            }}
          >
            <Icon name={mode.icon} />
          </button>
        ))}
        <div className="activity-spacer" />
        <NotificationBell
          services={services}
          onOpen={(link) => {
            // a request: Otonom ajanlar > Şablonlar with that request marked; an agent's message: that agent's runs
            if (link && ["handoff", "code_run", "run"].includes(link.type)) {
              setActiveMode("agent");
              setSideOpen(true);
              setAgentFocus(link.type === "handoff"
                ? { kind: "handoff", id: link.id || "", n: Date.now() }
                : { kind: "agent", id: String(link.agentId || "").replace(/^code:/, ""), n: Date.now() });
            }
          }}
        />
        {(!externalChat || renderAssistant) && (
          <button
            className={`activity-item ${chatOpen ? "active" : ""}`}
            aria-pressed={chatOpen}
            aria-label="Sohbet paneli"
            title={chatOpen ? "Sohbet panelini kapat (Ctrl+Alt+B)" : "Sohbet panelini aç (Ctrl+Alt+B)"}
            onClick={() => setChatOpen((open) => !open)}
          >
            <Icon name="discussion-2" />
          </button>
        )}
        <button
          className="activity-item"
          aria-label="İşlem günlüğü"
          title="İşlem günlüğü"
          onClick={() => {
            setBottomOpen(true);
            setBottomTab("log");
          }}
        >
          <Icon name="activity-items" />
        </button>
        <button
          className="activity-item"
          aria-label="Bağlantılar"
          title="Bağlantılar"
          onClick={() => openDialog("help")}
        >
          <Icon name="hint" />
        </button>
      </nav>
      <aside className="side-panel" aria-label={currentView.label}>
        <div
          className="side-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Sol panelin genişliği"
          aria-valuenow={sideWidth}
          tabIndex={0}
          title="Sürükleyerek genişliği ayarlayın · çift tık: varsayılan"
          onPointerDown={startSideResize}
          onDoubleClick={() => {
            setSideWidth(SIDE_DEFAULT);
            keepSideWidth(SIDE_DEFAULT);
            window.dispatchEvent(new Event("resize"));
          }}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const next = clampSide(sideWidth + (e.key === "ArrowRight" ? 24 : -24));
            setSideWidth(next);
            keepSideWidth(next);
            window.dispatchEvent(new Event("resize"));
          }}
        />
        <div className="side-title">
          <span>{currentView.label}</span>
          <button
            className="side-close"
            aria-label="Paneli kapat"
            title="Paneli kapat (Ctrl+B)"
            onClick={() => setSideOpen(false)}
          >
            <Icon name="close-command-field" />
          </button>
        </div>
        {/* SAP connection state: status bar and the Bağlantılar dialog */}
        <div className="side-content">
          {activeMode === "sap" && (
            <>
              <SapRepositorySearch
                services={services}
                onOpen={(next) => replaceWorkspace(next)}
                compact
              />
              {recentSap.length > 0 && (
                <div className="sap-drafts">
                  <span className="meta-label">Açtığım nesneler</span>
                  {recentSap.map((row) => {
                    // the object's type icon and its short text, from what SAP said when it was opened
                    const meta = (() => {
                      try {
                        return JSON.parse(row.files.find((f) => f.path === "sap-object.json")?.content || "{}");
                      } catch {
                        return {};
                      }
                    })();
                    const type = String(meta.type || "");
                    const description = String(meta.description || "");
                    return (
                      <button
                        key={row.name}
                        className={`file-item sap-recent ${row.name === workspace.name ? "selected" : ""}`}
                        aria-current={row.name === workspace.name ? "true" : undefined}
                        title={[row.name, type && sapKind(type), description].filter(Boolean).join(" · ")}
                        onClick={() =>
                          row.name !== workspace.name &&
                          // the source, never the object's info file (sap-object.json opened as JSON, 27 Nov 2026)
                          replaceWorkspace(row, row.files.find((f) => f.path !== "sap-object.json")?.path)
                        }
                      >
                        <Icon name={sapTypeIcon(type)} />
                        <span className="sap-recent-name">{row.name}</span>
                        {description && <small className="sap-recent-desc">{description}</small>}
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
          {activeMode === "capability" && (
            services.engine ? (
              // SAP içi ajanlar: the registry in SAP (YMONX_ACTION), through the brain in the developer's session
              <SapAgentsPanel engine={services.engine} proposed={incomingRegistration} />
            ) : (
              <CapabilityPanel
                workspaces={catalog}
                currentId={workspace.id}
                onOpen={openFrom}
                onCreate={() => setCreating("capability")}
              />
            )
          )}
          {activeMode === "agent" && (
            <AgentPanel
              focus={agentFocus}
              onImplement={services.engine ? setImplAgent : undefined}
              workspaces={catalog}
              currentId={workspace.id}
              services={services}
              onOpen={openFrom}
              onCreate={() => setCreating("agent")}
              onExport={(ws) => void exportWorkspace(ws)}
              onAdopt={(next) => replaceWorkspace(next)}
              onProposeUpdate={receiveProposal}
              // Kod ajanını sil (26 Nov 2026): gone from the catalog, its tab closes without asking
              onDeleted={(gone) => {
                setCatalog((rows) => rows.filter((row) => row.id !== gone.id));
                closeTab(gone.id, true);
              }}
            />
          )}
          {activeMode === "project" && (
            <ProjectPanel
              workspaces={catalog}
              currentId={workspace.id}
              onOpen={openFrom}
              onCreate={() => setCreating("project")}
            />
          )}
          {activeMode === "fiori" && (
            <FioriPanel
              workspaces={catalog}
              currentId={workspace.id}
              services={services}
              onOpen={openFrom}
              onCreate={() => setCreating("fiori")}
            />
          )}
          {activeMode === workspace.mode && workspace.mode !== "sap" && (
            <FileTree
              workspace={workspace}
              selected={source.path}
              onSelect={(file) => {
                setPath(file.path);
                setView("code");
              }}
              onAdd={() => openDialog("file")}
            />
          )}
        </div>
      </aside>
      <main className="editor-area" aria-label="Kod çalışma alanı">
        {incomingAction && services.engine && cardOpen === incomingAction.id && (
          <ActionCardDialog engine={services.engine} action={incomingAction} onClose={() => setCardOpen("")} />
        )}
        <div className="editor-tabs" role="tablist" aria-label="Açık nesneler">
          {implAgent && services.engine && agentBehind && (
            <div role="tab" aria-selected={false} tabIndex={0} className="editor-tab agent-mode-tab"
              onClick={() => setAgentBehind(false)} onKeyDown={(e) => e.key === "Enter" && setAgentBehind(false)}
              title="Ajan moduna dön">
              <Icon name="machine" />
              <span>Ajan modu{agentName ? ` · ${agentName}` : ""}</span>
              <button className="tab-close" aria-label="Ajan modunu kapat" title="Ajan modunu kapat"
                onClick={(e) => { e.stopPropagation(); closeAgentMode(); }}>
                <span className="x">×</span>
              </button>
            </div>
          )}
          {tabs.map((tab) => {
            const active = tab.ws.id === workspace.id;
            const icon = modes.find((m) => m.id === tab.ws.mode)?.icon || "document";
            return (
              <div
                key={tab.ws.id}
                role="tab"
                aria-selected={active && view === "code"}
                tabIndex={0}
                className={`editor-tab ${active && view === "code" ? "selected" : ""} ${active ? "active" : ""}`}
                onClick={() => {
                  if (!active) replaceWorkspace(tab.ws);
                  setView("code");
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(tab.ws.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") replaceWorkspace(tab.ws);
                }}
                title={tab.ws.name}
              >
                <Icon name={icon} />
                <span>{shortTabTitle(tab.ws)}</span>
                <button
                  className={`tab-close ${tab.dirty ? "dirty" : ""}`}
                  aria-label={`${tab.ws.name} sekmesini kapat`}
                  title={tab.dirty ? "Kaydedilmedi · kapat" : "Kapat"}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.ws.id);
                  }}
                >
                  <span className="dot">●</span>
                  <span className="x">×</span>
                </button>
              </div>
            );
          })}
          <button
            role="tab"
            aria-selected={view === "diff"}
            className={`editor-tab diff-tab ${view === "diff" ? "selected" : ""} ${proposal ? "pending" : ""}`}
            onClick={() => setView("diff")}
            title="AI önerileri"
          >
            <Icon name="compare" />
            <span>Değişiklikler{proposal ? ` (${proposal.changes.length})` : ""}</span>
          </button>
        </div>
        {visibleFiles.length > 1 && (
          <div className="file-strip" role="tablist" aria-label="Dosyalar">
            {visibleFiles.map((file) => (
              <button
                key={file.path}
                role="tab"
                aria-selected={view === "code" && source.path === file.path}
                className={`file-chip ${view === "code" && source.path === file.path ? "selected" : ""}`}
                onClick={() => {
                  setPath(file.path);
                  setView("code");
                }}
                title={file.path}
              >
                <Icon name={fileIcon(file)} />
                <span>{file.path.split("/").pop()}</span>
              </button>
            ))}
          </div>
        )}
        <div className="object-bar">
          <span className="object-badge">{badge}</span>
          <strong className="object-name" title={workspace.name}>
            {workspace.name}
          </strong>
          {modeLabel && <span className={`object-mode ${modeLabel.kind}`}>{modeLabel.text}</span>}
          <span
            className={`object-state ${dirty ? "unsaved" : published || sapMeta?.sourceAccess === "read-only" || workspace.serverRevision || localOnly ? "saved" : "muted"}`}
            title={stateText}
          >
            <span className="object-state-dot" aria-hidden="true" />
            <span className="object-state-text">{stateText}</span>
          </span>
          {isProgram && trInfo?.uri === trUri && (
            <span
              className={`object-transport${trInfo.info?.locked ? " locked" : ""}`}
              title={
                trInfo.error
                  ? trInfo.error
                  : trInfo.info?.locked
                    ? `${trInfo.info.locked.request} · ${trInfo.info.locked.text} · sahibi ${trInfo.info.locked.owner}${
                        trInfo.info.locked.tasks.length ? ` · görev ${trInfo.info.locked.tasks.map((t) => `${t.task} (${t.owner})`).join(", ")}` : ""
                      }`
                    : trInfo.info?.local
                      ? "Yerel paket: değişiklikler transport edilmez"
                      : "İlk Kaydet ya da Aktive et'te request seçilir"
              }
            >
              <Icon name="shipping-status" />
              <span className="object-transport-text">
                {trInfo.error
                  ? "Request okunamadı"
                  : !trInfo.info
                    ? "Request…"
                    : trInfo.info.local
                      ? `Yerel · ${trInfo.info.package}`
                      : trInfo.info.locked
                        ? `${trInfo.info.locked.request} · ${trInfo.info.locked.text}`
                        : "Request seçilmedi"}
              </span>
            </span>
          )}
            <div className="object-actions">
              {busy && !dialog && (
                <span className="object-busy" role="status">
                  <span className="spinner" />
                  {busy}…
                </span>
              )}
              {/* Fiori toolbar: actions that do not fit go to the overflow menu; Kaydet and the primary
                  action never do, the rarely used export always does */}
              <Toolbar className="object-toolbar" design="Transparent" alignContent="End">
                {(ddic || shlp || info) ? (
                  <ToolbarButton
                    design="Transparent"
                    icon={ddicJson ? "form" : "syntax"}
                    text={ddicJson ? "Görünüm" : source.language === "json" ? "JSON" : "Kaynak"}
                    onClick={() => setDdicJson((v) => !v)}
                  />
                ) : null}
                <ToolbarButton
                  design="Transparent"
                  icon="validate"
                  text="Sözdizimi"
                  overflowPriority="NeverOverflow"
                  tooltip="SAP sözdizimi kontrolü (Ctrl+F2); hiçbir şey kaydedilmez"
                  onClick={validate}
                  disabled={!!busy}
                />
                {source.language === "abap" && services.prettyPrint ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="text-align-left"
                    text="Pretty Print"
                    overflowPriority="AlwaysOverflow"
                    tooltip="SAP Pretty Printer (Shift+F1), SAP'deki kendi ayarlarınızla; kaydedilmez"
                    onClick={prettyPrint}
                    disabled={!!busy}
                  />
                ) : null}
                {sapMeta?.uri && !workcopyMeta && services.atcCheck ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="quality-issue"
                    text="ATC"
                    tooltip="ABAP Test Cockpit (Ctrl+Shift+F2): SAP'deki kayıtlı version, sistemin denetim varyantıyla"
                    onClick={runAtc}
                    disabled={!!busy}
                  />
                ) : null}
                {previewable && services.dataPreview ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="table-view"
                    text="Veri önizleme"
                    tooltip="Tablonun ilk satırları (F8), SAP'deki kendi yetkinizle; salt okunur"
                    onClick={() => setPreviewName(String(sapMeta?.name || info?.name || workspace.name).toUpperCase())}
                  />
                ) : null}
                {sapMeta?.sourceUri && !workcopyMeta && services.sourceVersions && source.language === "abap" ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="history"
                    text="Version'lar"
                    overflowPriority="AlwaysOverflow"
                    tooltip="Version geçmişi: SAP'deki version'ları (kim, ne zaman, hangi request) editördeki kodla karşılaştır"
                    onClick={openVersions}
                    disabled={!!busy}
                  />
                ) : null}
                {sapMeta?.uri && !workcopyMeta && services.unitRun &&
                /\/(programs\/programs|oo\/classes|functions\/groups)\//.test(String(sapMeta.uri)) ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="lab"
                    text="ABAP Unit"
                    tooltip="ABAP Unit testlerini çalıştır (Ctrl+Shift+F10): SAP'deki kayıtlı version"
                    onClick={runUnit}
                    disabled={!!busy}
                  />
                ) : null}
                <ToolbarButton
                  design="Transparent"
                  icon="undo"
                  text="Vazgeç"
                  tooltip="Kaydedilmemiş değişiklikleri at, son kaydedilen hale dön"
                  onClick={discardChanges}
                  disabled={!dirty || !savedSnapshot.current || !!busy}
                />
                <ToolbarButton
                  design={sapMeta && !workcopyMeta && sapMeta.sourceAccess !== "read-only" ? "Emphasized" : "Transparent"}
                  icon="save"
                  text={sapMeta && !workcopyMeta && sapMeta.sourceAccess !== "read-only" ? "SAP'ye Kaydet" : "Kaydet"}
                  overflowPriority="NeverOverflow"
                  onClick={() => void saveOrApprove()}
                  disabled={(!dirty && !Object.keys(approvals).length) || !!busy}
                  tooltip={
                    Object.keys(approvals).length
                      ? "monX beyin taslağını onayınızla SAP'ye yazar"
                      : sapMeta?.sourceAccess === "read-only"
                        ? "Kaydet (Ctrl+S) · SAP'ye yazma izni yok; yalnız çalışma kopyası kaydedilir"
                        : isProgram
                        ? "Kaydet (Ctrl+S) · SAP'ye inaktif kaydeder"
                        : "Kaydet (Ctrl+S)"
                  }
                />
                {workcopyMeta ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="edit"
                    text="Adı değiştir"
                    tooltip="Çalışma kopyasındaki bir nesnenin adını her yerde değiştir (kod yeniden yazılmaz)"
                    onClick={() => setDevTool("rename")}
                    disabled={!!busy}
                  />
                ) : null}
                {workcopyMeta && services.applyWorkcopy ? (
                  <ToolbarButton
                    design="Emphasized"
                    icon="upload-to-cloud"
                    text="Uygula"
                    tooltip="Çalışma kopyasını SAP'ye yaz: önce her nesne kontrol edilir, tek hata varsa hiçbir şey yazılmaz"
                    onClick={() => setApplyOpen(true)}
                    disabled={!!busy}
                  />
                ) : null}
                {isProgram && services.activateSapSource ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="activate"
                    text="Aktive et"
                    overflowPriority="NeverOverflow"
                    tooltip="Aktive et (Ctrl+F3)"
                    onClick={activateProgram}
                    disabled={!!busy}
                  />
                ) : null}
                {workspace.mode === "agent" ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="media-play"
                    text="Test et"
                    onClick={test}
                    disabled={!services.test || !!busy}
                    tooltip={!services.test ? "Deneme testi servisi bağlı değil" : undefined}
                  />
                ) : null}
                {workspace.mode === "agent" && services.dryRun && devPlanOn() ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="lab"
                    text="Kuru çalıştır"
                    onClick={dryRun}
                    disabled={!!busy}
                    tooltip="agent.py örnek veriyle (monx.samples.json) çalışır; SAP'ye, beyne ve modele gitmez"
                  />
                ) : null}
                {workspace.mode === "agent" && !planBlocksPublish ? (
                  <ToolbarButton
                    design="Emphasized"
                    text={planDone ? "Yayımla" : backendKind === "local" ? "Version oluştur" : "Yayınla"}
                    overflowPriority="NeverOverflow"
                    onClick={() => openDialog("publish")}
                    disabled={!services.publish || !workspace.serverRevision || dirty || !!busy}
                    tooltip={!services.publish ? "Yayın servisi bağlı değil" : dirty ? "Önce kaydedin" : undefined}
                  />
                ) : null}
                {onAskAssistant && services.validateNames ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="add-process"
                    text="Yeni geliştirme"
                    overflowPriority="AlwaysOverflow"
                    onClick={() => setDevTool("new")}
                  />
                ) : null}
                {services.namingRules ? (
                  <ToolbarButton
                    design="Transparent"
                    icon="list"
                    text="Adlandırma kuralları"
                    overflowPriority="AlwaysOverflow"
                    onClick={() => setDevTool("rules")}
                  />
                ) : null}
                <ToolbarButton
                  design="Transparent"
                  icon="download"
                  text="Dışa aktar"
                  overflowPriority="AlwaysOverflow"
                  onClick={() => void exportWorkspace()}
                  disabled={!!busy}
                />
              </Toolbar>
            </div>
        </div>
          {notice && (
            <div className="notice">
              <MessageStrip design="Critical" onClose={() => setNotice("")}>
                {notice}
              </MessageStrip>
            </div>
          )}
          {infoBand && (
            <div className="info-band" role="status">
              <MessageStrip design="Information" onClose={() => setInfoBand("")}>
                {infoBand}
              </MessageStrip>
            </div>
          )}
        <div className="editor-body">
          {view === "code" && ddic && !ddicJson && (
            <DdicView
              key={workspace.id}
              definition={ddic}
              canChange={
                !/^(?:[ZY]|\/)/.test(ddic.name)
                  ? "SAP standart nesnesi; yalnız Z/Y ve müşteri ad alanındaki nesneler değiştirilebilir."
                  : ddic.responsible === "SAP"
                    ? "Bu nesne SAP tarafından teslim edilmiş; değiştirilemez."
                    : !onAskAssistant
                      ? "MONX asistanı bağlı değil; değişiklik onaya gönderilemez."
                      : true
              }
              onSave={(json, summary) => saveDdic(ddic, json, summary)}
              onCreate={(json, pkg, tr) => createDdic(ddic, json, pkg, tr)}
              onRecreate={(json, pkg, tr) => recreateDdic(ddic, json, pkg, tr)}
              services={ddicServices}
            />
          )}
          {view === "code" && shlp && !ddicJson && (
            <ShlpView key={workspace.id} definition={shlp} openObject={ddicServices.openObject} />
          )}
          {view === "code" && info && !ddicJson && (
            <InfoView key={workspace.id} definition={info} openObject={ddicServices.openObject} />
          )}
          {view === "code" && ((!ddic && !shlp && !info) || ddicJson) && (
            <>
                  <div className="monaco-container">
                    {renderEditor ? (
                      renderEditor({
                        path: source.path,
                        value: source.content,
                        language: source.language,
                        onChange: updateFile,
                        onSave: () => saveOrApprove(),
                        onActivate: activateProgram,
                        onNavigate: navigate,
                        onCursor: (line, column) => setSelection({ line, column }),
                        markers: diagnostics
                          .filter((d) => (d.workspaceId ?? workspace.id) === workspace.id && d.path === source.path && d.line)
                          .map((d) => ({ line: d.line!, column: d.column, message: d.message, severity: d.severity })),
                        reveal: reveal?.workspaceId === workspace.id ? reveal : undefined,
                        // an SAP object's own source: completion and F2 asked of SAP (ADT)
                        ...(source.language === "abap" && sapMeta?.sourceUri && services.codeCompletion
                          ? { complete: (text: string, line: number, column: number) =>
                            services.codeCompletion!({ sourceUri: sapMeta.sourceUri!, source: text, line, column }, AbortSignal.timeout(20000)) }
                          : {}),
                        // Alt+Shift+R: SAP finds the places in the saved source; the editor checks them against its text
                        ...(source.language === "abap" && sapMeta?.sourceUri && services.renamePlaces
                          ? { rename: (line: number, column: number, endColumn: number) =>
                            services.renamePlaces!({ sourceUri: sapMeta.sourceUri!, line, column, endColumn }, AbortSignal.timeout(60000)) }
                          : {}),
                        ...(source.language === "abap" && sapMeta?.sourceUri && services.elementInfo
                          ? { elementInfo: (text: string, line: number, column: number) =>
                            services.elementInfo!({ sourceUri: sapMeta.sourceUri!, source: text, line, column }, AbortSignal.timeout(20000)) }
                          : {}),
                      })
                    ) : (
                      <Editor
                        path={`monx://${workspace.id}/${source.path}`}
                        language={source.language}
                        value={source.content}
                        theme="monx-fiori"
                        onChange={(value) => updateFile(value ?? "")}
                        loading={
                          <div className="editor-loading">
                            Editör hazırlanıyor…
                          </div>
                        }
                        options={{
                          fontSize: 13,
                          fontFamily: "'Cascadia Code', Consolas, monospace",
                          minimap: { enabled: false },
                          scrollBeyondLastLine: false,
                          automaticLayout: true,
                          padding: { top: 16 },
                          wordWrap: "on",
                          tabSize: 4,
                          renderLineHighlight: "all",
                          overviewRulerLanes: 0,
                          // no ruler edge line at the right of the code (27 Nov 2026: the lines tired the eyes)
                          overviewRulerBorder: false,
                          hideCursorInOverviewRuler: true,
                          showFoldingControls: "always",
                        }}
                        onMount={(editor, monaco) => {
                          editor.addAction({
                            id: "monx.save",
                            label: "MONX: Kaydet",
                            keybindings: [
                              monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
                            ],
                            run: () => saveRef.current(),
                          });
                          const sub = editor.onDidChangeCursorPosition((e) =>
                            setSelection({
                              line: e.position.lineNumber,
                              column: e.position.column,
                            }),
                          );
                          const open = (position: { lineNumber: number; column: number } | null | undefined) => {
                            const model = editor.getModel();
                            if (!position || !model) return;
                            const word = model.getWordAtPosition(position);
                            if (word)
                              navigateRef.current(word.word, model.getLineContent(position.lineNumber), {
                                line: position.lineNumber,
                                start: word.startColumn,
                                end: word.endColumn,
                              });
                          };
                          // Pointer events carry no click count: a second press on the same spot within 500 ms is a double-click.
                          let last = { at: 0, line: 0, column: 0 };
                          const click = editor.onMouseDown((e) => {
                            const position = e.target.position;
                            if (!position) return;
                            if (e.event.ctrlKey || e.event.metaKey) return open(position);
                            const now = Date.now();
                            if (now - last.at < 500 && last.line === position.lineNumber && Math.abs(last.column - position.column) <= 2) {
                              last = { at: 0, line: 0, column: 0 };
                              open(position);
                            } else last = { at: now, line: position.lineNumber, column: position.column };
                          });
                          editor.onDidDispose(() => {
                            sub.dispose();
                            click.dispose();
                          });
                        }}
                      />
                    )}
                  </div>
              </>
          )}
              {view === "diff" &&
                (proposal && selectedChange ? (
                  <>
                    <div className="diff-controls">
                      <label>
                        Dosya{" "}
                        <select
                          value={selectedChange.path}
                          onChange={(e) => setDiffPath(e.target.value)}
                        >
                          {proposal.changes.map((c) => (
                            <option key={c.path}>{c.path}</option>
                          ))}
                        </select>
                      </label>
                      <span>{proposal.summary}</span>
                    </div>
                    {!candidateMatches && (
                      <div className="inline-warning">
                        Kaynak değişti. Öneriyi uygulamadan önce güncel kodla
                        yeniden üretin.
                      </div>
                    )}
                    <div className="diff-caption">
                      <span>Çalışma kopyası</span>
                      <span>Önerilen · Düzenlenebilir</span>
                    </div>
                    <div className="monaco-container">
                      {renderDiffEditor ? (
                        renderDiffEditor({
                          path: selectedChange.path,
                          original: selectedChange.before ?? "",
                          modified: selectedChange.after,
                          language: selectedChange.language,
                          onChange: (value) =>
                            updateProposedFile(selectedChange.path, value),
                        })
                      ) : (
                        <DiffEditor
                          key={`${proposal.id}:${selectedChange.path}`}
                          original={selectedChange.before ?? ""}
                          modified={selectedChange.after}
                          language={selectedChange.language}
                          theme="monx-fiori"
                          options={{
                            automaticLayout: true,
                            readOnly: false,
                            originalEditable: false,
                            renderSideBySide: true,
                            minimap: { enabled: false },
                            scrollBeyondLastLine: false,
                            fontSize: 13,
                          }}
                          onMount={(editor) => {
                            const selectedPath = selectedChange.path;
                            const sub = editor
                              .getModifiedEditor()
                              .onDidChangeModelContent(() => {
                                const content = editor
                                  .getModifiedEditor()
                                  .getValue();
                                setProposal((current) =>
                                  current
                                    ? {
                                        ...current,
                                        changes: current.changes.map((c) =>
                                          c.path === selectedPath
                                            ? { ...c, after: content }
                                            : c,
                                        ),
                                      }
                                    : null,
                                );
                              });
                            editor.onDidDispose(() => sub.dispose());
                          }}
                        />
                      )}
                    </div>
                    <div className="diff-actions">
                      <Button
                        design="Emphasized"
                        onClick={acceptProposal}
                        disabled={!candidateMatches || !!busy}
                      >
                        Çalışma kopyasına uygula
                      </Button>
                      <Button
                        design="Transparent"
                        onClick={() => {
                          setProposal(null);
                          setView("code");
                          log("Kod önerisi reddedildi.");
                        }}
                      >
                        Reddet
                      </Button>
                    </div>
                  </>
                ) : versionView && versionView.wsId === workspace.id ? (
                  (() => {
                    // revision history: an SAP version (left) against the editor's code (right), read-only
                    const v = versionView;
                    const entry = v.list.find((x) => x.contentUri === v.pick);
                    const current = workspace.files.find((f) => f.path === v.path)?.content ?? "";
                    const when = (d: string) => {
                      const t = new Date(d);
                      return Number.isNaN(t.getTime()) ? d : t.toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
                    };
                    return (
                      <>
                        <div className="diff-controls">
                          <label>
                            Version{" "}
                            <select value={v.pick} onChange={(e) => loadVersion(v, e.target.value)}>
                              {v.list.map((x) => (
                                <option key={x.contentUri} value={x.contentUri}>
                                  {`${x.id} · ${when(x.date)} · ${x.author}${x.request ? ` · ${x.request}` : ""}${x.title ? ` · ${x.title}` : ""}`}
                                </option>
                              ))}
                            </select>
                          </label>
                          <span>{v.list.length} version</span>
                          <Button design="Transparent" disabled={v.original === null || !!busy} onClick={takeVersion}>
                            Bu version'ı editöre al
                          </Button>
                          <Button design="Transparent" onClick={() => { setVersionView(null); setView("code"); }}>
                            Koda dön
                          </Button>
                        </div>
                        <div className="diff-caption">
                          <span>{`SAP version ${entry?.id || ""} · ${entry ? when(entry.date) : ""}`}</span>
                          <span>Editördeki kod · salt okunur</span>
                        </div>
                        <div className="monaco-container">
                          {v.original === null ? (
                            <div className="object-busy" role="status"><span className="spinner" />Version okunuyor…</div>
                          ) : renderDiffEditor ? (
                            renderDiffEditor({
                              path: `version-${v.pick}`,
                              original: v.original,
                              modified: current,
                              language: "abap",
                              onChange: () => undefined,
                            })
                          ) : (
                            <DiffEditor
                              key={`version:${v.pick}`}
                              original={v.original}
                              modified={current}
                              language="abap"
                              theme="monx-fiori"
                              options={{ automaticLayout: true, readOnly: true, renderSideBySide: true, minimap: { enabled: false },
                                scrollBeyondLastLine: false, fontSize: 13 }}
                            />
                          )}
                        </div>
                      </>
                    );
                  })()
                ) : wcDiff && wcDiff.wsId === workspace.id && wcDiff.items.length ? (
                  (() => {
                    // a chat card's Diff Göster: SAP's active version against the working copy, read-only
                    const item = wcDiff.items.find((i) => i.path === wcDiff.pick) ?? wcDiff.items[0];
                    return (
                      <>
                        <div className="diff-controls">
                          <label>
                            Nesne{" "}
                            <select value={item.path} onChange={(e) => setWcDiff({ ...wcDiff, pick: e.target.value })}>
                              {wcDiff.items.map((i) => (
                                <option key={i.path} value={i.path}>{i.name}</option>
                              ))}
                            </select>
                          </label>
                          <span>{item.original ? "SAP'deki aktif version ↔ çalışma kopyası" : "Yeni nesne: SAP'de yok"}</span>
                          <Button design="Transparent" onClick={() => { setWcDiff(null); setView("code"); }}>
                            Koda dön
                          </Button>
                        </div>
                        <div className="diff-caption">
                          <span>SAP (aktif)</span>
                          <span>Çalışma kopyası · salt okunur</span>
                        </div>
                        <div className="monaco-container">
                          {renderDiffEditor ? (
                            renderDiffEditor({
                              path: `wcdiff-${item.path}`,
                              original: item.original,
                              modified: item.modified,
                              language: item.language,
                              onChange: () => undefined,
                            })
                          ) : (
                            <DiffEditor
                              key={`wcdiff:${wcDiff.wsId}:${item.path}`}
                              original={item.original}
                              modified={item.modified}
                              language={item.language}
                              theme="monx-fiori"
                              options={{ automaticLayout: true, readOnly: true, renderSideBySide: true, minimap: { enabled: false },
                                scrollBeyondLastLine: false, fontSize: 13 }}
                            />
                          )}
                        </div>
                      </>
                    );
                  })()
                ) : (
                  <EmptyState
                    size="Dialog"
                    kind="NoData"
                    title="Bekleyen değişiklik yok"
                    text="AI kod önerileri burada kaynak koduyla karşılaştırılır."
                  />
                ))}
        </div>
          <section
            ref={bottomRef}
            className={`bottom-panel ${bottomOpen ? "" : "collapsed"}`}
            style={bottomOpen ? { height: bottomHeight, minHeight: bottomHeight } : undefined}
            aria-label="Sorunlar ve işlem günlüğü"
          >
            {bottomOpen && (
              <div
                className="bottom-resizer"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Sorunlar panelinin yüksekliği"
                aria-valuenow={bottomHeight}
                tabIndex={0}
                title="Yukarı sürükleyerek büyütün · çift tık: varsayılan"
                onPointerDown={startBottomResize}
                onDoubleClick={() => {
                  setBottomHeight(BOTTOM_DEFAULT);
                  keepBottomHeight(BOTTOM_DEFAULT);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                  e.preventDefault();
                  const next = clampBottom(bottomHeight + (e.key === "ArrowUp" ? 24 : -24));
                  setBottomHeight(next);
                  keepBottomHeight(next);
                }}
              />
            )}
            <div className="bottom-title">
              <button
                onClick={() => setBottomOpen((v) => !v)}
                aria-expanded={bottomOpen}
              >
                <Icon name={bottomOpen ? "slim-arrow-down" : "slim-arrow-up"} />
                <strong>Sorunlar ({problemCount}) · İşlem günlüğü</strong>
              </button>
            </div>
            {bottomOpen && (
              <>
                <div className="bottom-tabs">
                  <button
                    className={bottomTab === "problems" ? "selected" : ""}
                    onClick={() => setBottomTab("problems")}
                  >
                    Sorunlar ({problemCount})
                  </button>
                  <button
                    className={bottomTab === "log" ? "selected" : ""}
                    onClick={() => setBottomTab("log")}
                  >
                    İşlem günlüğü
                  </button>
                </div>
                <div className="bottom-content" aria-live="polite">
                  {bottomTab === "problems" ? (
                    diagnostics.length ? (
                      diagnostics.map((d, i) => (
                        <div className="diagnostic-item" key={i}>
                        <button
                          className="diagnostic-row"
                          onClick={() => openProblem(d)}
                        >
                          <Icon
                            name={
                              d.severity === "error"
                                ? "error"
                                : d.severity === "warning"
                                  ? "alert"
                                  : "hint"
                            }
                            className={d.severity}
                          />
                          {d.line ? (
                            <span className="diagnostic-line">
                              Satır {d.line}
                              {d.column ? `, ${d.column}` : ""}
                            </span>
                          ) : null}
                          <span>{d.message}</span>
                          <small>{d.path || d.source}</small>
                        </button>
                        {d.severity === "error" && onAskAssistant && (
                          <button
                            className="diagnostic-fix"
                            title="Bu hatayı sohbete gönder; model düzeltsin"
                            onClick={() => askFix(d)}
                          >
                            monX düzeltsin
                          </button>
                        )}
                        </div>
                      ))
                    ) : (
                      <div className="empty-log">
                        {workspace.mode === "sap"
                          ? "Sorun yok. Denetlemek için Sözdizimi (Ctrl+F2), ATC (Ctrl+Shift+F2) ya da ABAP Unit (Ctrl+Shift+F10)."
                          : "Henüz kontrol çalıştırılmadı. Dosya ve manifest için Sözdizimi (Ctrl+F2)."}
                      </div>
                    )
                  ) : logs.length ? (
                    logs.map((row) => (
                      <div className={`log-row ${row.kind}`} key={row.id}>
                        <time>{row.time}</time>
                        <Icon
                          name={
                            row.kind === "error"
                              ? "error"
                              : row.kind === "success"
                                ? "accept"
                                : "hint"
                          }
                        />
                        <span>{row.message}</span>
                      </div>
                    ))
                  ) : (
                    <div className="empty-log">İşlemler burada görünecek.</div>
                  )}
                </div>
              </>
            )}
          </section>
      </main>
      {implAgent && services.engine && services.planStep && devPlanOn() && (
        // Geliştirici devri GD-4: the plan card instead of the step screens (off until the release, GD-8)
        <DevPlanCard agentId={implAgent} engine={services.engine} planStep={services.planStep} onClose={closeAgentMode}
          returnHandoff={services.returnAgentTemplate}
          onCode={(gen) => {
            // the plan's agent.py opens as the code agent (Test et, Yayımla), never over the developer's own code
            const made = codeAgentFromMode(null, gen);
            const existing = codeAgentOf(catalog, gen.agentId);
            closeAgentMode();
            if (existing) {
              openFrom(existing);
              receiveProposal(updateFromTemplate(existing, made, gen));
            } else replaceWorkspace(made.ws);
          }} />
      )}
      {implAgent && services.engine && !(services.planStep && devPlanOn()) && (
        <AgentMode agentId={implAgent} engine={services.engine} onClose={closeAgentMode}
          unitRun={services.unitRun} atcCheck={services.atcCheck}
          takeHandoff={services.takeAgentTemplate} returnHandoff={services.returnAgentTemplate}
          loadTemplate={services.agentTemplate}
          onCode={(gen, template) => {
            // Ajan modu's last step: the old code agent way from here (Test, Yayımla); an agent the developer already
            // writes gets the new agent.py as a proposal (Değişiklikler), never over their own code
            const made = codeAgentFromMode(template, gen);
            const existing = codeAgentOf(catalog, gen.agentId);
            closeAgentMode();
            if (existing) {
              openFrom(existing);
              receiveProposal(updateFromTemplate(existing, made, gen));
            } else replaceWorkspace(made.ws);
          }}
          onStep={(task, step) => {
            agentStep.current = { key: `${task.agentId}:${step.key}`, message: stepPrompt(task, step).message };
            setAgentName(task.name || "");
            onAgentContext?.(stepWorkspace(task, step));
          }}
          onAsk={onAskAssistant ? askAgentStep : undefined} />
      )}
            {(!externalChat || renderAssistant) && (
              <aside className="ai-pane" aria-label="MONX AI">
                <div
                  className="ai-pane-resizer"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Sohbet panelinin genişliği"
                  aria-valuenow={chatWidth}
                  tabIndex={0}
                  title="Sürükleyerek genişliği ayarlayın · çift tık: varsayılan"
                  onPointerDown={startChatResize}
                  onDoubleClick={() => {
                    setChatWidth(CHAT_DEFAULT);
                    keepChatWidth(CHAT_DEFAULT);
                    window.dispatchEvent(new Event("resize"));
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    const next = clampChat(chatWidth + (e.key === "ArrowLeft" ? 24 : -24));
                    setChatWidth(next);
                    keepChatWidth(next);
                  }}
                />
                {!renderAssistant && (
                  <>
                <div className="ai-header">
                  <Icon name="ai" />
                  <strong>MONX AI</strong>
                  <span
                    className={`connection-dot ${aiConnected ? "connected" : ""}`}
                    title={
                      connections.report?.ai.message ||
                      "Bağlantı henüz doğrulanmadı"
                    }
                  />
                </div>
                <div className="ai-context">
                  <span className="meta-label">GÖREV BAĞLAMI</span>
                  <strong>{workspace.name}</strong>
                  <span>{currentMode.label}</span>
                </div>
                  </>
                )}
                {renderAssistant ? (
                  <div className="native-assistant-slot">
                    {renderAssistant()}
                  </div>
                ) : (
                  <>
                    <div className="messages" aria-live="polite">
                      {messages.length ? (
                        messages.map((message, index) => (
                          <div
                            key={index}
                            className={`chat-message ${message.role}`}
                          >
                            <span>
                              {message.role === "user" ? "Siz" : "MONX AI"}
                            </span>
                            <p>{message.text}</p>
                          </div>
                        ))
                      ) : (
                        <div className="ai-empty">
                          <Icon name="source-code" />
                          <h2>monX Coder</h2>
                          <p>
                            SAP geliştirme asistanınız. Kod üretin,
                            değişiklikleri inceleyin ve çalışma kopyanıza
                            uygulayın.
                          </p>
                          <div className="ai-quick-actions">
                            <button
                              onClick={() =>
                                setPrompt(
                                  "Yeni bir ABAP sınıfı oluştur. Sınıf adı ve amacı: ",
                                )
                              }
                            >
                              Sınıf oluştur
                            </button>
                            <button
                              onClick={() =>
                                setPrompt(
                                  "Açık dosyadaki kodu davranışını koruyarak iyileştir. İstenen değişiklik: ",
                                )
                              }
                            >
                              Kodu iyileştir
                            </button>
                            <button
                              onClick={() =>
                                setPrompt(
                                  "Açık kaynak için birim test taslağı oluştur. Harici servisleri mock kullanarak ayır. ",
                                )
                              }
                            >
                              Test taslağı
                            </button>
                          </div>
                        </div>
                      )}
                      {proposal && (
                        <div className="proposal-summary">
                          <Icon name="pending" />
                          <strong>İnceleme bekliyor</strong>
                          <p>{proposal.changes.length} dosyada değişiklik</p>
                          <Button
                            design="Transparent"
                            onClick={() => setView("diff")}
                          >
                            Değişiklikleri incele
                          </Button>
                        </div>
                      )}
                    </div>
                    {busy && (
                      <div className="busy-row" role="status">
                        <span className="spinner" />
                        {busy}
                        <Button
                          design="Transparent"
                          icon="stop"
                          accessibleName="İşlemi durdur"
                          onClick={() => abortRef.current?.abort()}
                        />
                      </div>
                    )}
                    <div className="composer">
                      <textarea
                        aria-label="AI değişiklik isteği"
                        placeholder="Yapılacak değişikliği yazın…"
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            generate();
                          }
                        }}
                      />
                      <div className="composer-actions">
                        <span>
                          {services.generate
                            ? friendlyModel(modelName) || "MONX AI Gateway"
                            : "AI servisi bağlı değil"}
                        </span>
                        <Button
                          design="Transparent"
                          icon="paper-plane"
                          accessibleName="Kod önerisi iste"
                          disabled={
                            !services.generate || !prompt.trim() || !!busy
                          }
                          onClick={generate}
                        />
                      </div>
                    </div>
                    <div className="ai-note">
                      {services.generate
                        ? "AI önerilerini uygulamadan önce inceleyin."
                        : "AI, test ve yayın servislerini entegrasyon adaptörü etkinleştirir."}
                    </div>
                  </>
                )}
              </aside>
            )}
          <footer className="status-bar">
            <span
              className={dirty ? "status-unsaved" : undefined}
              title={localOnly ? undefined : `Revizyon: ${workspace.serverRevision || "Yeni"}`}
            >
              <Icon name={dirty ? "edit" : "document"} />
              {/* the same state as the editor header (27 Nov 2026: it said "Kaydedildi" while the header said "Kaydedilmedi") */}
              {dirty ? "Kaydedilmedi" : localOnly ? "Yerel taslak" : workspace.serverRevision ? "Kaydedildi" : "Yeni"}
            </span>
            <span>
              {LANGUAGE_NAMES[source.language] || source.language} · Satır {selection.line}, Sütun{" "}
              {selection.column}
            </span>
            <span>
              {workspace.system
                ? `${workspace.system.id} / ${workspace.system.client} · ${workspace.system.role}`
                : sapConnected
                  ? "SAP OData bağlı"
                  : "SAP bağlantısı doğrulanamadı"}
            </span>
          </footer>
      {creating && (
        <CreateModuleDialog
          mode={creating}
          onClose={() => setCreating(null)}
          onCreate={(next) => replaceWorkspace(next)}
        />
      )}
      {devTool === "new" && (
        <NewDevelopmentDialog
          services={services}
          onClose={() => setDevTool("")}
          onStart={(pkg, request) => {
            setDevTool("");
            onAskAssistant?.(
              `Yeni geliştirme. Paket: ${pkg}.\nİstek: ${request}\n` +
                "Kod yazmadan önce sap_dev_plan ile adımları ve nesne planını çıkar (paket bu).",
            );
          }}
        />
      )}
      {devTool === "rename" && workcopyMeta && (
        <RenameDialog
          objects={workcopyMeta.objects}
          pkg={workcopyMeta.package}
          services={services}
          files={workspace.files.filter((f) => f.path !== WORKCOPY_FILE)}
          onRename={renameWorkcopyObject}
          onClose={() => setDevTool("")}
        />
      )}
      {devTool === "rules" && <NamingRulesDialog services={services} onClose={() => setDevTool("")} />}
      {previewName && <DataPreviewDialog name={previewName} services={services} onClose={() => setPreviewName("")} />}
      {applyOpen && workcopyMeta && (
        <ApplyDialog
          objects={workcopyObjects()}
          summary={workcopyMeta.summary}
          services={services}
          onApplied={afterApply}
          onIssues={applyIssues}
          onClose={() => setApplyOpen(false)}
        />
      )}
      {dialog === "sapApprove" && approving?.kind === "program" && (
        <NewProgramDialog
          name={approving.name}
          title={approving.title}
          target={newTarget}
          onTarget={setNewTarget}
          pkg={newPackage}
          onPackage={(pkg) => {
            setNewPackage(pkg);
            setTransport("");
          }}
          info={newPkgInfo}
          request={transport}
          onRequest={setTransport}
          newText={newRequestText}
          onNewText={setNewRequestText}
          newRequestValue={NEW_REQUEST}
          busy={busy}
          error={dialogError}
          onCancel={() => !busy && setDialog(null)}
          onSubmit={() => {
            try {
              approveNewProgram(approving);
            } catch (e) {
              setDialogError(errorText(e));
            }
          }}
        />
      )}
      {dialog === "sapTransport" && trChoice && (
        <TransportDialog
          info={trChoice.info}
          allowNew={trChoice.allowNew !== false}
          objectName={String(sapMeta?.name || workspace.name)}
          action={trChoice.action}
          busy={busy}
          error={dialogError}
          onCancel={() => {
            if (busy) return;
            setDialog(null);
            setTrChoice(null);
            trThen.current = null;
          }}
          onPick={(request) => chooseTransport({ request })}
          onCreate={(text) => chooseTransport({ text })}
        />
      )}
      <dialog
        ref={formRef}
        className="monx-dialog"
        onCancel={() => setDialog(null)}
        onClose={() => setDialog(null)}
        aria-labelledby="dialog-heading"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitDialog();
          }}
        >
          <div className="dialog-title">
            <h2 id="dialog-heading">
              {
                (
                  {
                    file: "Dosya oluştur",
                    publish:
                      backendKind === "local"
                        ? "Yerel version oluştur"
                        : "Version yayınla",
                    help: "MONX Developer",
                    discard: "Kaydedilmemiş değişiklikler",
                    sapApprove:
                      approving?.kind === "delete"
                        ? "Nesneyi SAP'den sil"
                        : approving?.kind === "source"
                          ? "Transport seçin"
                          : "SAP'ye yaz",
                    syntaxWarning: "Sözdizimi hatası",
                  } as Record<string, string>
                )[dialog || "help"]
              }
            </h2>
            <Button
              design="Transparent"
              icon="decline"
              accessibleName="Kapat"
              onClick={() => setDialog(null)}
              disabled={!!busy}
            />
          </div>
          <div className="dialog-body">
            {busy && (
              <div className="busy-row" role="status">
                <span className="spinner" />
                {busy} sürüyor…
                <Button
                  design="Transparent"
                  icon="stop"
                  accessibleName="İşlemi durdur"
                  onClick={() => abortRef.current?.abort()}
                />
              </div>
            )}
            {dialogError && (
              <p className="form-error" role="alert">
                {dialogError}
              </p>
            )}
            {dialog === "discard" && (
              <p>
                Kaydedilmemiş değişiklikleriniz var. Yeni çalışma alanına
                geçerseniz bu değişiklikler mevcut ekrandan kaldırılır. Devam
                etmek istiyor musunuz?
              </p>
            )}
            {dialog === "file" && (
              <label>
                Dosya yolu *
                <input
                  autoFocus
                  value={dialogName}
                  onChange={(e) => setDialogName(e.target.value)}
                  placeholder="lib/modul.py"
                  required
                  maxLength={200}
                />
              </label>
            )}
            {dialog === "syntaxWarning" && (
              <>
                <p>
                  <strong>{workspace.name}</strong> kaynağında{" "}
                  <strong>{syntaxIssues.length} sözdizimi hatası</strong> var. Yine de kaydedilsin mi?
                </p>
                <ul className="syntax-issues">
                  {syntaxIssues.slice(0, 5).map((d, i) => (
                    <li key={i}>
                      <span className="diagnostic-line">
                        {d.path?.replace(/\.abap$/, "")} · Satır {d.line ?? "?"}
                      </span>
                      <span>{d.message}</span>
                    </li>
                  ))}
                  {syntaxIssues.length > 5 && <li className="muted">+{syntaxIssues.length - 5} hata daha (Sorunlar listesinde)</li>}
                </ul>
                <p className="muted">
                  Kod SE38'deki gibi SAP'ye hatalarıyla inaktif kaydedilir; program hatalar düzelip yeniden
                  kaydedilene kadar eski haliyle çalışır. Hatalar Sorunlar listesinde; satıra tıklayınca oraya gidilir.
                </p>
              </>
            )}
            {dialog === "sapApprove" && approving && (
              <>
                <p>
                  {approving.kind === "delete"
                    ? `Silinecek: ${approving.title.replace(/^DELETE\s*/, "")}`
                    : approving.kind === "program"
                      ? "Yeni nesne"
                      : approving.kind === "source"
                        ? "Program"
                        : "Nesne"}
                  :{" "}
                  <strong>{approving.name}</strong>
                  {" · Paket: "}
                  {approving.package || "—"}
                </p>
                {approving.kind !== "program" && approveOptions?.loading && (
                  <p className="muted" role="status">SAP request ve kilit bilgisini kontrol ediyor…</p>
                )}
                {approving.kind !== "program" && approveOptions?.state && blockedText(approveOptions) && (
                  <MessageStrip design="Negative" hideCloseButton>
                    {blockedText(approveOptions)}
                  </MessageStrip>
                )}
                {approving.kind !== "program" && approveOptions?.state === "H" && (
                  <MessageStrip design="Information" hideCloseButton>
                    Nesne yerel bir pakette ({approveOptions.pkg}); request gerekmez.
                  </MessageStrip>
                )}
                {approving.kind !== "program" && approveOptions?.state === "B" && (
                  <label>
                    Request
                    <input value={approveOptions.lock?.request || ""} readOnly aria-readonly="true" />
                    <small className="muted">
                      Kilitli: nesne {approveOptions.lock?.request}
                      {approveOptions.lock?.text ? ` (${approveOptions.lock.text})` : ""} request&apos;inde; değişiklik
                      yalnız buraya yazılır.
                    </small>
                  </label>
                )}
                {approving.kind !== "program" && approveOptions?.state && ["A", "D"].includes(approveOptions.state) && (
                  <>
                    <label>
                      Request *
                      <select value={transport} onChange={(e) => setTransport(e.target.value)} required>
                        <option value="">Seçin…</option>
                        {approveOptions.requests.map((r) => (
                          <option key={r.request} value={r.request}>
                            {requestLabel(r)}
                          </option>
                        ))}
                        {approveOptions.newAllowed && <option value={NEW_REQUEST}>Yeni request oluştur…</option>}
                      </select>
                    </label>
                    {transport === NEW_REQUEST && (
                      <label>
                        Yeni request açıklaması *
                        <input
                          value={approveNewText}
                          onChange={(e) => setApproveNewText(e.target.value)}
                          maxLength={60}
                          placeholder="ör. ZSD rapor düzeltmesi"
                        />
                      </label>
                    )}
                  </>
                )}
                {approving.kind !== "program" && !approveOptions?.state && !approveOptions?.loading && (
                <label>
                  Transport *
                  <input
                    value={transport}
                    onChange={(e) => setTransport(e.target.value)}
                    placeholder={approveRequests?.requests.length ? "Listeden seçin ya da yazın" : "ör. MBPK900123"}
                    maxLength={20}
                    required
                    list={approveRequests?.requests.length ? "sap-approve-requests" : undefined}
                    autoComplete="off"
                  />
                  {approveRequests?.requests.length ? (
                    <datalist id="sap-approve-requests">
                      {approveRequests.requests.map((r) => (
                        <option key={r.request} value={r.request}>
                          {`${r.text} · ${r.owner}`}
                        </option>
                      ))}
                    </datalist>
                  ) : null}
                </label>
                )}
                {approveRequests?.locked && (
                  <p className="muted">
                    Nesne <strong>{approveRequests.locked.request}</strong> isteğinde kilitli
                    {approveRequests.locked.text ? ` (${approveRequests.locked.text})` : ""}; değişiklik bu isteğe yazılır.
                  </p>
                )}
                <p className="muted">
                  {approving.kind === "delete"
                    ? "Nesne SAP'den silinir ve silme seçtiğiniz transporta kaydedilir. SAP silmeden önce yetkinizi, kilidi ve nesnenin SAP'ye ait olmadığını yeniden kontrol eder. Bu işlem için SAP'de YMONX_DEV yetkisi gerekir."
                    : approving.kind === "source"
                      ? "Kod SAP'ye kaydedilir ve aktive edilir; program bundan sonra bu haliyle çalışır. Transport bu paket için hatırlanır, sonraki Kaydet'lerde yeniden sorulmaz. SAP önce yetkinizi, kilidi, transportu ve sözdizimini kontrol eder; eski kaynak denetim kaydında (YMONX_T_DEVLOG) saklanır. Bu işlem için SAP'de YMONX_DEV yetkisi gerekir."
                      : approving.kind === "program"
                        ? "Program ekranda gördüğünüz haliyle SAP'de oluşturulur ve aktive edilir; bu sekme o program olur, sonraki Kaydet ve Aktive et doğrudan SAP'ye yazar. Bu işlem için SAP'de YMONX_DEV yetkisi gerekir."
                      : "monX beynin önerdiği kod, ekranda gördüğünüz haliyle SAP'ye yazılır. SAP aynı özeti yeniden hesaplar; kod değiştiyse yazmaz. Bu işlem için SAP'de YMONX_DEV yetkisi gerekir."}
                </p>
              </>
            )}
            {dialog === "publish" && (
              <>
                <p>
                  Yayınlanacak çalışma kopyası:{" "}
                  <strong>{workspace.name}</strong>
                </p>
                <label>
                  Version notu *
                  <textarea
                    value={releaseNote}
                    onChange={(e) => setReleaseNote(e.target.value)}
                    minLength={15}
                    required
                    rows={3}
                  />
                </label>
                {(!testResult || testResult.failed > 0) && (
                  <label>
                    Test muafiyeti gerekçesi *
                    <textarea
                      value={waiver}
                      onChange={(e) => setWaiver(e.target.value)}
                      minLength={15}
                      required
                      rows={3}
                    />
                  </label>
                )}
                <p className="muted">
                  Version, izin farkı ve gerekli yönetici onayları sunucuda
                  doğrulanır.
                </p>
              </>
            )}
            {dialog === "help" && (
              <>
                <p>monX Developer · Bağlantılar</p>
                <div className="connection-checks" aria-live="polite">
                  {(["sap", "ai"] as const).map((provider) => (
                    <div key={provider} className="connection-card">
                      <strong>
                        {provider === "sap"
                          ? "SAP OData"
                          : friendlyModel(modelName) || "MONX AI"}
                      </strong>
                      <span
                        className={
                          connections.report?.[provider].state === "connected"
                            ? "saved"
                            : "muted"
                        }
                      >
                        {connections.checking
                          ? "Kontrol ediliyor…"
                          : connections.report?.[provider].message ||
                            "Bağlantı henüz doğrulanmadı."}
                      </span>
                      {connections.report?.[provider].checkedAt && (
                        <small>
                          Son kontrol:{" "}
                          {new Date(
                            connections.report[provider].checkedAt,
                          ).toLocaleString("tr-TR")}
                        </small>
                      )}
                    </div>
                  ))}
                  {connections.error && <p role="alert">{connections.error}</p>}
                  <Button
                    design="Emphasized"
                    icon="refresh"
                    disabled={
                      !services.checkConnections || connections.checking
                    }
                    onClick={() => void connections.retry()}
                  >
                    Bağlantıları yeniden dene
                  </Button>
                </div>
                <dl>
                  <dt>Tasarım</dt>
                  <dd>SAP Fiori Horizon · Compact · Açık tema</dd>
                  <dt>Çalışma kopyası</dt>
                  <dd>
                    {services.saveWorkspace
                      ? backendKind === "local"
                        ? "Bu bilgisayarın sunucusu"
                        : "MONX kayıt adaptörü"
                      : "Bu tarayıcıda yerel taslak"}
                  </dd>
                  <dt>AI kod üretimi</dt>
                  <dd>
                    {aiConnected
                      ? "Yanıt doğrulandı"
                      : services.generate
                        ? "Yapılandırıldı; bağlantı sonucunu yukarıda inceleyin"
                        : "Entegrasyon bekleniyor"}
                  </dd>
                  <dt>Deneme testi / yayın</dt>
                  <dd>
                    {services.test ? "Test bağlı" : "Test bağlı değil"} ·{" "}
                    {services.publish
                      ? backendKind === "local"
                        ? "Yerel kaynak version'ı"
                        : "Yayın bağlı"
                      : "Yayın bağlı değil"}
                  </dd>
                </dl>
                <p className="muted">
                  Yerel kayıtlar oturum veya kullanıcı izolasyonu sağlamaz.
                  Üretim uygulamasında MONX backend kaydı kullanılmalıdır.
                </p>
              </>
            )}
          </div>
          <div className="dialog-footer">
            <Button
              design="Transparent"
              onClick={() => setDialog(null)}
              disabled={!!busy}
            >
              {dialog === "help" ? "Kapat" : "İptal"}
            </Button>
            {dialog !== "help" && (
              <Button design="Emphasized" type="Submit" disabled={!!busy}>
                {dialog === "syntaxWarning"
                  ? "Yine de kaydet"
                  : dialog === "file"
                      ? "Dosya oluştur"
                      : dialog === "discard"
                        ? "Değiştir"
                        : dialog === "sapApprove"
                          ? approving?.kind === "delete"
                            ? "SAP'den sil"
                            : approving?.kind === "source"
                              ? "Kaydet ve aktive et"
                              : "SAP'ye yaz"
                          : "Yayınla"}
              </Button>
            )}
          </div>
        </form>
      </dialog>
    </div>
  );
}
