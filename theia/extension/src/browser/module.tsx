import React, { useEffect, useState } from "react";
import {
  ContainerModule,
  inject,
  injectable,
  postConstruct,
} from "@theia/core/shared/inversify";
import { ReactWidget } from "@theia/core/lib/browser/widgets/react-widget";
import {
  AbstractViewContribution,
  bindViewContribution,
} from "@theia/core/lib/browser/shell/view-contribution";
import { FrontendApplicationContribution } from "@theia/core/lib/browser/frontend-application-contribution";
import { CommandRegistry } from "@theia/core/lib/common/command";
import { KeybindingRegistry, KeybindingScope } from "@theia/core/lib/browser/keybinding";
import {
  WidgetFactory,
  WidgetManager,
} from "@theia/core/lib/browser/widget-manager";
import { ApplicationShell } from "@theia/core/lib/browser/shell/application-shell";
import { AIChatContribution } from "@theia/ai-chat-ui/lib/browser/ai-chat-ui-contribution";
import { ChatInputPasteContribution } from "@theia/ai-chat-ui/lib/browser/chat-input-paste-contribution";
import { InMemoryResources } from "@theia/core/lib/common/resource";
import { MonacoEditorProvider } from "@theia/monaco/lib/browser/monaco-editor-provider";
import * as monaco from "@theia/monaco-editor-core";
import { ThemeProvider } from "@ui5/webcomponents-react/ThemeProvider";
import { ThemeService } from "@theia/core/lib/browser/theming";
import { MonacoThemingService } from "@theia/monaco/lib/browser/monaco-theming-service";
import { startTheme } from "./coder-theme";
import "@ui5/webcomponents/dist/Assets.js";
import "@ui5/webcomponents-fiori/dist/Assets.js";
import "@ui5/webcomponents-icons/dist/AllIcons.js";
import {
  language as abapLanguage,
  conf as abapConfiguration,
} from "monaco-editor/esm/vs/basic-languages/abap/abap.js";
import { MonxDeveloper } from "../../../../src/MonxDeveloper";
import { scopedKey } from "../../../../src/user-scope";
import { LocalStorageService } from "@theia/core/lib/browser/storage-service";
import { createHttpServices } from "../../../../src/http-services";
import type { DeveloperServices } from "../../../../src/contracts";
import { TheiaCodeSlot, TheiaDiffSlot } from "./editor-slots";
import { MonxChatPanel, QUICK_PROMPTS, fillChatInput } from "./chat-panel";
import { MonxChatCardRenderer } from "./chat-cards";
import { ChatResponsePartRenderer } from "@theia/ai-chat-ui/lib/browser/chat-response-part-renderer";
import { QuickInputService } from "@theia/core/lib/browser/quick-input/quick-input-service";
import { MessageService } from "@theia/core/lib/common/message-service";
import { ChatAgentLocation, ChatService } from "@theia/ai-chat";
import monxLogo from "./monx-logo.png";
import {
  MonxApplicationShell,
  EmbeddedChatContribution,
  MonxCustomAgentContribution,
  MonxChatPaste,
} from "./product-shell";
import {AICustomAgentsFrontendApplicationContribution} from '@theia/ai-chat/lib/browser/custom-agent-frontend-application-contribution';
import { MonxSap } from "monx-sap/lib/common/protocol";
import { MonxCodeContext } from "monx-ai/lib/browser/bridge";
import { MonxSession } from "monx-auth/lib/common/protocol";
import {
  StatusBar,
  StatusBarAlignment,
} from "@theia/core/lib/browser/status-bar/status-bar";
import "./style.css";
import {SkillService} from '@theia/ai-core/lib/browser/skill-service';
import {Event} from '@theia/core';
import { ChatWelcomeMessageProvider } from "@theia/ai-chat-ui/lib/browser/chat-tree-view/chat-view-tree-widget";
import { nls } from "@theia/core/lib/common/nls";

/**
 * Theia's own chat texts that have no setting, in Turkish (26 Nov 2026): the chat input's "Ask a question". Theia
 * reads them through nls.localize at render time; the app runs without a language pack, so they are answered here.
 */
const TURKISH_TEXTS: Record<string, string> = {
  "theia/ai/chat-ui/askQuestion": "Bir soru sorun",
  "theia/ai/chat-ui/chat-view-tree-widget/you": "Siz",
  "theia/ai/chat-ui/chat-view-tree-widget/generating": "Yazıyor",
  "theia/ai/chat-ui/chat-view-tree-widget/waitingForInput": "Cevabınız bekleniyor",
  "theia/ai/chat-ui/chat-view-tree-widget/scrollToBottom": "Son mesaja git",
  "theia/ai/chat-ui/send": "Gönder (Enter)",
  "theia/ai/chat-ui/cancel": "Durdur (Esc)",
  "theia/ai/chat-ui/attachToContext": "Dosya ya da nesne ekle",
  "theia/ai/chat-ui/chatInputAriaLabel": "Mesajınızı yazın",
  "theia/ai/chat-ui/chatResponses": "Sohbet cevapları",
  "theia/ai/chat-ui/yourMessage": "Mesajınız",
  "theia/ai/chat-ui/edited": "düzenlendi",
  "theia/ai/chat-ui/responseFrom": "{0} cevabı",
  "theia/ai/chat-ui/modelBadgeTooltip": "Bu cevabı yazan model: {0}",
  "theia/ai/chat-ui/sessionModel": "Bu sohbetin modeli",
  "theia/ai/chat-ui/sessionModelDefault": "Bu sohbetin modeli ({0})",
  "theia/ai/chat-ui/manageModels": "Modelleri yönet…",
  "theia/ai/chat-ui/aiDisabled": "Yapay zekâ özellikleri kapalı",
  "theia/ai/chat-ui/unpinAgent": "Sabit ajanı kaldır",
  "theia/ai/chat-ui/toggleCapabilitiesConfig": "Yetenekleri göster / gizle",
  "theia/ai/chat-ui/chatRequestFailedWithDetail": "Sohbet isteği başarısız: {0}",
  "theia/ai/chat-ui/errorChatInvocation": "Sohbet sırasında bir hata oluştu.",
  "theia/ai/chat-ui/failedToRetry": "Mesaj yeniden gönderilemedi",
  "theia/ai/chat-ui/code-part-renderer/generatedCode": "Üretilen kod",
  "theia/ai/chat-ui/openImage": "Görseli aç",
  "theia/ai/chat-ui/modelUnavailable": "kullanılamıyor",
  "theia/ai/chat-ui/selectContextVariableQuickPickPlaceholder": "Mesaja eklenecek bağlamı seçin",
  "theia/ai/chat-ui/tokenUsageLabel": "Token kullanımı",
  "theia/ai/chat-ui/tokenUsageTooltipTotal": "Son çağrı: {0} / {1} (%{2})",
  "theia/ai/chat-ui/tokenUsageTooltipCacheRead": "Önbellekten: {0}",
  "theia/ai/chat-ui/tokenUsageTooltipCacheCreate": "Önbelleğe yazılan: {0}",
  "theia/ai/chat-ui/tokenUsageTooltipCumulative": "Bu sohbette toplam: {0}",
  "theia/ai/chat-ui/tokenUsageWarning": "Uyarı eşiğine ulaşıldı.",
  "theia/ai/chat-ui/tokenUsageOverflow": "Sınır aşıldı; yeni bir sohbet başlatın.",
  "theia/ai/chat-ui/removeChat": "Sohbeti sil",
  "theia/ai/chat-ui/selectChat": "Sohbet seçin",
  "theia/ai/chat-ui/enterChatName": "Sohbet adı",
  "theia/ai/chat-ui/persistedSession": "Kayıtlı sohbet (açmak için tıklayın)",
  "theia/ai/chat-ui/failedToLoadChats": "Sohbetler yüklenemedi",
  "theia/ai/chat-ui/failedToDeleteSession": "Sohbet silinemedi",
  "theia/ai/chat-ui/failedToRestoreSession": "Sohbet geri yüklenemedi",
  "theia/ai/chat-ui/toolcall-part-renderer/finished": "Çalıştı",
};
/** Theia texts it localizes by their English wording (nls.localizeByDefault): the chat's code blocks and dialogs. */
const TURKISH_DEFAULTS: Record<string, string> = {
  " ({0} for history)": " (geçmiş için {0})",
  Copy: "Kopyala",
  "Input: {0}": "Okunan: {0}",
  "Output: {0}": "Yazılan: {0}",
  Copied: "Kopyalandı",
  "Insert At Cursor": "İmlecin olduğu yere ekle",
  Cancel: "İptal",
  Close: "Kapat",
  Delete: "Sil",
  "Delete Chat": "Sohbeti sil",
  "Are you sure you want to delete this chat?": "Bu sohbet silinsin mi?",
  Edit: "Düzenle",
  Apply: "Uygula",
  Details: "Ayrıntılar",
  Error: "Hata",
  Expand: "Genişlet",
  Collapse: "Daralt",
  Dismiss: "Kapat",
  Allow: "İzin ver",
  Deny: "Reddet",
  "Always Allow": "Hep izin ver",
};
const fill = (text: string, args: unknown[]) => text.replace(/\{(\d+)\}/g, (m, i) => (args[+i] === undefined ? m : String(args[+i])));
(() => {
  const target = nls as unknown as { localize: (key: string, defaultValue: string, ...args: unknown[]) => string };
  const original = target.localize;
  target.localize = (key, defaultValue, ...args) =>
    key in TURKISH_TEXTS ? fill(TURKISH_TEXTS[key], args) : original(key, defaultValue, ...args);
  const byDefault = target as unknown as { localizeByDefault: (value: string, ...args: unknown[]) => string };
  const originalDefault = byDefault.localizeByDefault;
  byDefault.localizeByDefault = (value, ...args) =>
    value in TURKISH_DEFAULTS ? fill(TURKISH_DEFAULTS[value], args) : originalDefault(value, ...args);
})();

function Workbench({
  provider,
  resources,
  sap,
  context,
  widgets,
  chat,
  quick,
  messages,
  themes,
}: {
  provider: MonacoEditorProvider;
  resources: InMemoryResources;
  sap: MonxSap;
  context: MonxCodeContext;
  widgets: WidgetManager;
  chat: ChatService;
  quick: QuickInputService;
  messages: MessageService;
  themes: ThemeService;
}) {
  const [connection, setConnection] = useState<{
    services: DeveloperServices;
    modelName: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [proposal, setProposal] =
    useState<import("../../../../src/contracts").CodeProposal>();
  // one chat answer can hold several proposals (an ABAP class, then agent.py): each reaches MonxDeveloper in
  // its own render, in order, so none is lost to batched state updates
  const [proposalQueue, setProposalQueue] = useState<import("../../../../src/contracts").CodeProposal[]>([]);
  useEffect(() => {
    const listener = context.onProposal((p) => setProposalQueue((q) => [...q, p]));
    return () => listener.dispose();
  }, [context]);
  useEffect(() => {
    if (!proposalQueue.length) return;
    setProposal(proposalQueue[0]);
    setProposalQueue((q) => q.slice(1));
  }, [proposalQueue]);
  const [deletion, setDeletion] =
    useState<import("../../../../src/contracts").SapApproval & { id: string }>();
  useEffect(() => {
    const listener = context.onDeletion(setDeletion);
    return () => listener.dispose();
  }, [context]);
  const [plan, setPlan] = useState<import("../../../../src/contracts").DevPlan>();
  useEffect(() => {
    const listener = context.onPlan(setPlan);
    return () => listener.dispose();
  }, [context]);
  const [workcopy, setWorkcopy] = useState<import("../../../../src/contracts").DevWorkcopy>();
  useEffect(() => {
    const listener = context.onWorkcopy(setWorkcopy);
    return () => listener.dispose();
  }, [context]);
  const [cardCommand, setCardCommand] = useState<import("../../../../src/contracts").ChatCardCommand>();
  useEffect(() => {
    const listener = context.onCardCommand(setCardCommand);
    return () => listener.dispose();
  }, [context]);
  const [action, setAction] =
    useState<import("../../../../src/contracts").SapActionCard>();
  useEffect(() => {
    const listener = context.onAction(setAction);
    return () => listener.dispose();
  }, [context]);
  const [registration, setRegistration] =
    useState<import("../../../../src/contracts").SapActionRegistration>();
  useEffect(() => {
    const listener = context.onRegistration(setRegistration);
    return () => listener.dispose();
  }, [context]);
  useEffect(() => trackActiveFile(context), [context]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/monx/status", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          // SSO session gone: go back through the SAP launch instead of
          // leaving a bare error on screen (guarded against a redirect loop).
          const body = await response.json().catch(() => ({}));
          if (response.status === 401 && typeof body.launch === "string") {
            let recent = false;
            try {
              const last = Number(sessionStorage.getItem("monx.relaunch") || 0);
              recent = Date.now() - last < 60_000;
              sessionStorage.setItem("monx.relaunch", String(Date.now()));
            } catch { /* storage unavailable: still relaunch once */ }
            if (!recent) {
              window.location.assign(body.launch);
              return;
            }
          }
          throw new Error(
            typeof body.error === "string"
              ? body.error
              : "MONX servislerine ulaşılamadı. Sayfayı yenileyin.",
          );
        }
        const status = await response.json();
        const all = createHttpServices("/api/monx");
        if (!controller.signal.aborted)
          setConnection({
            modelName: status.modelName,
            services: {
              ...all,
              // Enhancements are opened from the OData handler over HTTP; ADT
              // objects stay on the connection-scoped Theia SAP service.
              searchSapObjects: (query, type) => sap.search(query, type),
              openSapObject: (uri, signal) =>
                uri.startsWith("enho:")
                  ? all.openSapObject!(uri, signal)
                  : sap.open(uri),
              generate: status.capabilities.generate ? all.generate : undefined,
              test: status.capabilities.test ? all.test : undefined,
              publish: status.capabilities.publish ? all.publish : undefined,
            },
          });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  if (error) return <div role="alert">{error}</div>;
  if (!connection)
    return (
      <div className="startup-message">
        Theia · MONX servisleri hazırlanıyor…
      </div>
    );
  return (
    <ThemeProvider>
      <MonxDeveloper
        services={connection.services}
        modelName={connection.modelName}
        backendKind="local"
        localDrafts={false}
        externalChat
        renderAssistant={() => (
          <MonxChatPanel
            widgets={widgets}
            chat={chat}
            quick={quick}
            context={context}
            messages={messages}
            themes={themes}
          />
        )}
        incomingProposal={proposal}
        incomingDeletion={deletion}
        incomingPlan={plan}
        incomingWorkcopy={workcopy}
        incomingCardCommand={cardCommand}
        incomingAction={action}
        incomingRegistration={registration}
        onAskAssistant={(text) => {
          // Only reached from an explicit user action (Save on the SE11 screen).
          const session =
            chat.getActiveSession() ??
            chat.createSession(ChatAgentLocation.Panel, { focus: true });
          void chat.sendRequest(session.id, { text });
        }}
        onAgentContext={(workspace) => {
          context.agentWorkspace = workspace ?? undefined;
        }}
        onWorkspaceChange={(workspace) => context.setWorkspace(workspace)}
        onProblemsChange={(problems) => {
          context.problems = problems;
        }}
        onActiveFileChange={(path) => {
          if (context.active?.path !== path) context.active = { path, line: 1, selection: "" };
        }}
        renderEditor={(props) => (
          <TheiaCodeSlot {...props} provider={provider} resources={resources} />
        )}
        renderDiffEditor={(props) => (
          <TheiaDiffSlot {...props} provider={provider} resources={resources} />
        )}
      />
    </ThemeProvider>
  );
}
/**
 * The file and selection the developer works on, for the chat: the last focused workspace editor
 * (monx://buffers/edit-N/<path>, editor-slots). Diff and other editors are ignored.
 */
function trackActiveFile(context: MonxCodeContext): () => void {
  const listeners: monaco.IDisposable[] = [];
  const watch = (editor: monaco.editor.ICodeEditor) => {
    const update = () => {
      const model = editor.getModel();
      const m = model && /^monx:\/\/buffers\/edit-\d+\/(.+)$/.exec(decodeURIComponent(model.uri.toString()));
      if (!model || !m) return;
      const sel = editor.getSelection();
      context.active = {
        path: m[1],
        line: sel?.positionLineNumber ?? 1,
        selection: sel && !sel.isEmpty() ? model.getValueInRange(sel).slice(0, 4000) : "",
      };
    };
    listeners.push(editor.onDidFocusEditorText(update),
      editor.onDidChangeCursorSelection(() => { if (editor.hasTextFocus()) update(); }));
  };
  monaco.editor.getEditors().forEach(watch);
  listeners.push(monaco.editor.onDidCreateEditor(watch));
  return () => listeners.forEach((l) => l.dispose());
}
/**
 * On some machines Chrome's EditContext text input (Monaco's default) drops the space key in every
 * editor while all other keys work. Monaco falls back to its textarea input when editContext is off;
 * as a second line of defence a space pressed in a focused editor is typed by Monaco itself.
 */
let spacesFixed = false;
function typeSpacesEverywhere() {
  if (spacesFixed) return;
  spacesFixed = true;
  const plainInput = (editor: monaco.editor.ICodeEditor) => editor.updateOptions({ editContext: false } as never);
  monaco.editor.getEditors().forEach(plainInput);
  monaco.editor.onDidCreateEditor(plainInput);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== " " || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
      if (!(e.target as Element | null)?.closest?.(".monaco-editor")) return;
      const editor = monaco.editor.getEditors().find((candidate) => candidate.hasTextFocus());
      if (!editor || editor.getOption(monaco.editor.EditorOption.readOnly)) return;
      e.preventDefault();
      e.stopPropagation();
      editor.trigger("keyboard", "type", { text: " " });
    },
    true,
  );
}
@injectable()
class MonxWidget extends ReactWidget {
  static readonly ID = "monx.theia.workbench";
  @inject(MonacoEditorProvider)
  protected readonly provider!: MonacoEditorProvider;
  @inject(InMemoryResources) protected readonly resources!: InMemoryResources;
  @inject(MonxSap) protected readonly sap!: MonxSap;
  @inject(MonxCodeContext) protected readonly context!: MonxCodeContext;
  @inject(WidgetManager) protected readonly widgets!: WidgetManager;
  @inject(QuickInputService) protected readonly quick!: QuickInputService;
  @inject(MessageService) protected readonly messages!: MessageService;
  @inject(ChatService) protected readonly chat!: ChatService;
  @inject(ThemeService) protected readonly themes!: ThemeService;
  @inject(MonacoThemingService) protected readonly monacoThemes!: MonacoThemingService;
  @postConstruct()
  protected initialize(): void {
    this.id = MonxWidget.ID;
    this.title.label = "monX Developer";
    this.title.caption = "Fiori çalışma alanı";
    this.title.closable = false;
    this.addClass("monx-theia-host");
    // Theia, SAP UI5 and monX styles together; the user's choice from the chat panel's theme menu
    startTheme(this.themes, this.monacoThemes);
    if (
      !monaco.languages
        .getLanguages()
        .some((language) => language.id === "abap")
    )
      monaco.languages.register({ id: "abap", extensions: [".abap"] });
    monaco.languages.setMonarchTokensProvider("abap", abapLanguage);
    monaco.languages.setLanguageConfiguration("abap", abapConfiguration);
    typeSpacesEverywhere();
    this.update();
  }
  protected render(): React.ReactNode {
    return (
      <Workbench
        provider={this.provider}
        resources={this.resources}
        sap={this.sap}
        context={this.context}
        widgets={this.widgets}
        chat={this.chat}
        quick={this.quick}
        messages={this.messages}
        themes={this.themes}
      />
    );
  }
}
@injectable()
class MonxContribution
  extends AbstractViewContribution<MonxWidget>
  implements FrontendApplicationContribution
{
  @inject(MonxSession) protected readonly session!: MonxSession;
  @inject(StatusBar) protected readonly status!: StatusBar;
  @inject(KeybindingRegistry) protected readonly keybindings!: KeybindingRegistry;
  constructor() {
    super({
      widgetId: MonxWidget.ID,
      widgetName: "monX Developer",
      defaultWidgetOptions: { area: "main" },
      toggleCommandId: "monx.openWorkbench",
    });
  }
  /**
   * Eclipse's keys for the SAP editor (27 Nov 2026). Theia takes keys on the document before the page, and Monaco's
   * own bindings (Ctrl+F2 change all occurrences, F3 find next, F2 rename) won, so the toolbar's keys did nothing.
   * Each key is a monx.sap.* command, sent to the Coder screen as a "monx-sap-key" event; enabled only there.
   */
  static readonly SAP_KEYS: { id: string; label: string; keybinding: string; editorOnly?: boolean }[] = [
    { id: "save", label: "SAP'ye Kaydet", keybinding: "ctrlcmd+s" },
    { id: "check", label: "Sözdizimi kontrolü", keybinding: "ctrlcmd+f2" },
    { id: "activate", label: "Aktive et", keybinding: "ctrlcmd+f3" },
    { id: "atc", label: "ATC", keybinding: "ctrlcmd+shift+f2" },
    { id: "unit", label: "ABAP Unit", keybinding: "ctrlcmd+shift+f10" },
    { id: "prettyPrint", label: "Pretty Print", keybinding: "shift+f1" },
    { id: "elementInfo", label: "Öğe bilgisi", keybinding: "f2", editorOnly: true },
    { id: "navigate", label: "Tanıma git", keybinding: "f3", editorOnly: true },
    { id: "rename", label: "Yeniden adlandır", keybinding: "alt+shift+r", editorOnly: true },
  ];
  registerCommands(commands: CommandRegistry): void {
    super.registerCommands(commands);
    for (const key of MonxContribution.SAP_KEYS) {
      commands.registerCommand({ id: `monx.sap.${key.id}`, label: `MONX: ${key.label}` }, {
        execute: () => window.dispatchEvent(new CustomEvent("monx-sap-key", { detail: key.id })),
        isEnabled: () => {
          const focus = document.activeElement;
          return !!focus?.closest?.(key.editorOnly ? ".monx-native-editor" : ".monx-ide") &&
            !focus.closest(".monx-native-chat");
        },
      });
    }
  }
  /** After every contribution registered its keys: Monaco's bindings of these keys give way to the SAP ones. */
  onDidInitializeLayout(): void {
    // compared resolved (Monaco registers "ctrl+f2" where these say "ctrlcmd+f2")
    const keysOf = (keybinding: string) => this.keybindings.resolveKeybinding({ command: "", keybinding }).map(String).join(" ");
    const ours = new Map(MonxContribution.SAP_KEYS.map((k) => [keysOf(k.keybinding), k]));
    for (const binding of this.keybindings.getKeybindingsByScope(KeybindingScope.DEFAULT)) {
      if (ours.has(keysOf(binding.keybinding))) this.keybindings.unregisterKeybinding(binding);
    }
    for (const key of MonxContribution.SAP_KEYS)
      this.keybindings.registerKeybinding({ command: `monx.sap.${key.id}`, keybinding: key.keybinding });
  }
  async initializeLayout(): Promise<void> {
    await this.openView({ activate: true });
    // The main area's hidden tab strip may be measured before the stylesheet applies; lay it out again.
    const refit = () => this.shell.mainPanel.fit();
    window.requestAnimationFrame(refit);
    window.addEventListener("load", refit, { once: true });
    window.setTimeout(refit, 1500);
    const context = await this.session.getContext();
    // StatusBar waits for initialized_layout; awaiting here would block that
    // very phase and leave the Theia loading overlay covering the Fiori UI.
    void this.status.setElement("monx.runtime", {
      text: "$(code) MONX · Theia 1.76.0",
      alignment: StatusBarAlignment.LEFT,
      priority: 100,
      tooltip:
        context.authentication === "sap-sso"
          ? `SAP oturumu (SSO)${context.user ? ` · ${context.user}` : ""} · bağlantı ${context.connectionId.slice(0, 8)}`
          : `Yerel geliştirme oturumu · bağlantı ${context.connectionId.slice(0, 8)}. SSO kapalı (MONX_SSO).`,
    });
  }
}
/** Theia's layout and other browser state per SAP user, so users of one browser do not mix. */
@injectable()
class UserLocalStorage extends LocalStorageService {
  prefix(key: string): string {
    return super.prefix(scopedKey(key));
  }
}
export default new ContainerModule((bind, unbind, isBound, rebind) => {
  rebind(LocalStorageService).to(UserLocalStorage).inSingletonScope();
  rebind(ApplicationShell).to(MonxApplicationShell).inSingletonScope();
  // Product skills will come from MONX, never the host's .agents or config disk.
  rebind(SkillService).toConstantValue({ready:Promise.resolve(),onSkillsChanged:Event.None,getSkills:()=>[],getSkill:()=>undefined});
  rebind(AIChatContribution).to(EmbeddedChatContribution).inSingletonScope();
  rebind(ChatInputPasteContribution).to(MonxChatPaste).inSingletonScope();
  rebind(AICustomAgentsFrontendApplicationContribution).to(MonxCustomAgentContribution).inSingletonScope();
  bind(ChatWelcomeMessageProvider).toDynamicValue((ctx) => {
    const widgets = ctx.container.get(WidgetManager);
    return {
      priority: 100,
      defaultAgent: "MONX",
      // MONX answers through the monX brain over the SAP relay; no Theia language model is registered.
      modelRequirementBypassed: true,
      renderWelcomeMessage: () => (
        <div className="ai-empty">
          <img className="monx-coder-logo" src={monxLogo} alt="monX" />
          <h2>
            mon<span className="brand-x">X</span> Coder
          </h2>
          <p>
            Yapay zekâ destekli SAP ABAP geliştirme. SAP sisteminiz hakkında
            soru sorun ya da kod değişikliği isteyin.
          </p>
          <div className="ai-quick-actions">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt.label}
                onClick={() => void fillChatInput(widgets, prompt.text)}
              >
                {prompt.label}
              </button>
            ))}
          </div>
        </div>
      ),
    };
  }).inSingletonScope();
  // chat cards: the object plan inside the chat answer (26 Nov 2026)
  bind(MonxChatCardRenderer).toSelf().inSingletonScope();
  bind(ChatResponsePartRenderer).toService(MonxChatCardRenderer);
  bind(MonxWidget).toSelf().inSingletonScope();
  bind(WidgetFactory)
    .toDynamicValue((context) => ({
      id: MonxWidget.ID,
      createWidget: () => context.container.get(MonxWidget),
    }))
    .inSingletonScope();
  bindViewContribution(bind, MonxContribution);
  bind(FrontendApplicationContribution).toService(MonxContribution);
});
