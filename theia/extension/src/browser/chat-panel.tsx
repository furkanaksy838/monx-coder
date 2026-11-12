import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WidgetManager } from "@theia/core/lib/browser/widget-manager";
import { QuickInputService } from "@theia/core/lib/browser/quick-input/quick-input-service";
import type { ThemeService } from "@theia/core/lib/browser/theming";
import { MessageService } from "@theia/core/lib/common/message-service";
import {
  ChatAgentLocation,
  ChatService,
  MarkdownChatResponseContentImpl,
  MutableChatModel,
  ParsedChatRequestTextPart,
} from "@theia/ai-chat";
import type { MonxCodeContext } from "monx-ai/lib/browser/bridge";
import { ChatViewWidget } from "@theia/ai-chat-ui/lib/browser/chat-view-widget";
import { TheiaChatSlot } from "./chat-slot";
import { enhanceChatInput } from "./chat-input-extras";
import { applyTheme, CODER_THEMES, savedTheme, type CoderTheme } from "./coder-theme";
import monxLogo from "./monx-logo.png";

type Me = {
  user: string;
  system?: { id: string; name?: string; role?: string };
  admin_scope?: { systems?: string[] };
};

/** Puts a prompt into the chat input for the user to complete; nothing is sent. */
export async function fillChatInput(widgets: WidgetManager, text: string) {
  const chat = await widgets.getOrCreateWidget<ChatViewWidget>(ChatViewWidget.ID);
  const editor = chat.inputWidget.editor;
  if (!editor) return;
  const control = editor.getControl();
  control.setValue(text);
  const model = control.getModel();
  if (model) {
    const line = model.getLineCount();
    control.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
  }
  control.focus();
}

type Conversation = {
  id: string;
  title?: string;
  updated?: string;
  created?: string;
  pinned?: boolean;
  folder_id?: string | null;
  has_uploads?: boolean;
  has_outputs?: boolean;
};
type Folder = { id: string; name: string };
type Message = { role: "user" | "assistant"; text?: string };

async function brain<T>(path: string, init?: { method: "DELETE" | "PATCH"; body?: unknown }): Promise<T> {
  const response = await fetch(`/api/monx/minra/${path}`, {
    credentials: "same-origin",
    method: init?.method || "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "monX beyin yanıt vermedi.");
  return body;
}

/**
 * The monX brain keeps the user's chats (behind the SAP relay). A picked chat is
 * replayed into a new Theia session and linked to the same monX brain conversation, so
 * the next message continues it instead of starting over.
 */
async function openConversation(id: string, chat: ChatService, context: MonxCodeContext) {
  // Already open in this tab: just switch to it
  for (const session of chat.getSessions())
    if (context.conversations.get(session.id) === id) {
      chat.setActiveSession(session.id, { focus: true });
      return;
    }
  const conversation = await brain<Conversation & { messages: Message[] }>(`conversations/${id}`);
  const session = chat.createSession(ChatAgentLocation.Panel, { focus: true });
  session.title = conversation.title || "Sohbet";
  context.conversations.set(session.id, conversation.id);
  const model = session.model as MutableChatModel;
  const rows = conversation.messages || [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].role !== "user") continue;
    const text = String(rows[i].text || "");
    const request = model.addRequest(
      {
        request: { text },
        parts: [new ParsedChatRequestTextPart({ start: 0, endExclusive: text.length }, text)],
        toolRequests: new Map(),
        variables: [],
      },
      "MONX",
    );
    const answer = rows[i + 1]?.role === "assistant" ? String(rows[i + 1].text || "") : "";
    if (answer) request.response.response.addContent(new MarkdownChatResponseContentImpl(answer));
    request.response.complete();
  }
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
function dayLabel(iso: string | undefined) {
  if (!iso) return "Tarihsiz";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Tarihsiz";
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (dayKey(d) === dayKey(today)) return "Bugün";
  if (dayKey(d) === dayKey(yesterday)) return "Dün";
  return d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" });
}
function timeLabel(iso: string | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}
function ago(iso: string | undefined) {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (Number.isNaN(minutes)) return "";
  if (minutes < 60) return `${minutes} dk`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} sa`;
  return `${Math.round(minutes / 1440)} g`;
}

/** The user's chat history in the monX brain, inside the chat panel: search, filter, pin, delete. */
function HistoryPanel({
  chat,
  context,
  messages,
  onClose,
}: {
  chat: ChatService;
  context: MonxCodeContext;
  messages: MessageService;
  onClose: () => void;
}) {
  const [items, setItems] = useState<Conversation[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    search.current?.focus();
    brain<Conversation[]>("conversations")
      .then(setItems)
      .catch((e) => setError(e.message));
    brain<Folder[]>("folders")
      .then(setFolders)
      .catch(() => setFolders([]));
  }, []);
  const active = context.conversations.get(chat.getActiveSession()?.id || "");
  const groups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("tr-TR");
    const shown = (items || []).filter(
      (c) =>
        (!needle || (c.title || "").toLocaleLowerCase("tr-TR").includes(needle)) &&
        (filter === "all" ||
          (filter === "pinned" && c.pinned) ||
          (filter === "files" && (c.has_uploads || c.has_outputs)) ||
          c.folder_id === filter),
    );
    const out: { label: string; rows: Conversation[] }[] = [];
    const pinned = shown.filter((c) => c.pinned);
    if (pinned.length && filter !== "pinned") out.push({ label: "Sabitlenenler", rows: pinned });
    const rest = filter === "pinned" ? shown : shown.filter((c) => !c.pinned);
    rest
      .slice()
      .sort((a, b) => String(b.updated || b.created).localeCompare(String(a.updated || a.created)))
      .forEach((c) => {
        const label = dayLabel(c.updated || c.created);
        const group = out.find((g) => g.label === label);
        if (group) group.rows.push(c);
        else out.push({ label, rows: [c] });
      });
    return out;
  }, [items, query, filter]);
  const folderName = (id?: string | null) => folders.find((f) => f.id === id)?.name;

  async function open(c: Conversation) {
    try {
      setBusy(c.id);
      await openConversation(c.id, chat, context);
      onClose();
    } catch (e) {
      messages.error(`Sohbet açılamadı: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy("");
    }
  }
  async function pin(c: Conversation) {
    try {
      await brain(`conversations/${c.id}`, { method: "PATCH", body: { pinned: !c.pinned } });
      setItems((list) => (list || []).map((x) => (x.id === c.id ? { ...x, pinned: !c.pinned } : x)));
    } catch (e) {
      messages.error(`Sabitlenemedi: ${e instanceof Error ? e.message : e}`);
    }
  }
  async function remove(c: Conversation) {
    try {
      await brain(`conversations/${c.id}`, { method: "DELETE" });
      setItems((list) => (list || []).filter((x) => x.id !== c.id));
      // An open tab of the deleted chat starts a new conversation with its next message
      for (const [session, id] of context.conversations) if (id === c.id) context.conversations.delete(session);
    } catch (e) {
      messages.error(`Silinemedi: ${e instanceof Error ? e.message : e}`);
    } finally {
      setConfirm("");
    }
  }

  return (
    <section className="chat-history" aria-label="Sohbet geçmişi">
      <header className="chat-history-head">
        <strong>Sohbet geçmişi</strong>
        <button className="chat-history-close" title="Kapat (Esc)" onClick={onClose}>
          <span className="codicon codicon-close" aria-hidden="true" />
        </button>
      </header>
      <div className="chat-history-tools">
        <label className="chat-history-search">
          <span className="codicon codicon-search" aria-hidden="true" />
          <input
            ref={search}
            value={query}
            placeholder="Sohbetlerde ara…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && onClose()}
          />
        </label>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} title="Filtre">
          <option value="all">Tümü</option>
          <option value="pinned">Sabitlenenler</option>
          <option value="files">Dosyalı</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </div>
      <div className="chat-history-list">
        {error && <p className="chat-history-note error">{error}</p>}
        {!error && !items && <p className="chat-history-note">Yükleniyor…</p>}
        {items && !groups.length && (
          <p className="chat-history-note">
            {items.length ? "Aramaya uyan sohbet yok." : "monX beyinde kayıtlı sohbetiniz yok."}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.label} className="chat-history-group">
            <div className="chat-history-day">{group.label}</div>
            {group.rows.map((c) => (
              <div
                key={c.id}
                className={`chat-history-item${c.id === active ? " active" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() => void open(c)}
                onKeyDown={(e) => e.key === "Enter" && void open(c)}
              >
                <div className="chat-history-title">
                  {c.pinned && <span className="codicon codicon-pinned" aria-label="Sabit" />}
                  {c.title || "Başlıksız sohbet"}
                </div>
                <div className="chat-history-meta">
                  <span title={c.updated ? new Date(c.updated).toLocaleString("tr-TR") : undefined}>
                    {ago(c.updated || c.created)} · {timeLabel(c.updated || c.created)}
                  </span>
                  {folderName(c.folder_id) && <span className="chat-history-tag">{folderName(c.folder_id)}</span>}
                  {(c.has_uploads || c.has_outputs) && (
                    <span className="chat-history-tag" title="Dosya eki ya da çıktı var">
                      <span className="codicon codicon-file" aria-hidden="true" /> dosya
                    </span>
                  )}
                  {busy === c.id && <span className="chat-history-tag">açılıyor…</span>}
                </div>
                <div className="chat-history-actions" onClick={(e) => e.stopPropagation()}>
                  {confirm === c.id ? (
                    <>
                      <button className="danger" onClick={() => void remove(c)}>
                        Sil
                      </button>
                      <button onClick={() => setConfirm("")}>Vazgeç</button>
                    </>
                  ) : (
                    <>
                      <button title={c.pinned ? "Sabitlemeyi kaldır" : "Sabitle"} onClick={() => void pin(c)}>
                        <span className={`codicon codicon-${c.pinned ? "pinned" : "pin"}`} aria-hidden="true" />
                      </button>
                      <button title="Sil" onClick={() => setConfirm(c.id)}>
                        <span className="codicon codicon-trash" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

const ROLE_TEXT: Record<string, string> = {
  DEV: "Geliştirme sistemi: kod okuma, sözdizimi kontrolü ve Kaydet bu sistemde çalışır.",
  SANDBOX: "Deneme sistemi: kod işlemleri bu sistemde çalışır.",
  QAS: "Test sistemi: kayıtlar yalnız yetkili rollerle yapılır.",
  PRD: "Üretim sistemi: değişiklikler normalde transport ile gelir.",
};

/** Closes a popover when the user clicks elsewhere or presses Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);
  return ref;
}

type Models = { active: string | null; chosen: string | null; options: { id: string; name: string; model: string }[] };

/**
 * Model menu in the chat input. The models are the monX brain portal's chat models; the pick applies only to this
 * SAP user's chats (kept by the Coder server, sent with each question). Nothing changes in the portal: without a
 * pick the portal's active model answers.
 */
function ModelPicker({ messages }: { messages: MessageService }) {
  const [models, setModels] = useState<Models | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null | undefined>(undefined);
  const [place, setPlace] = useState<{ left: number; bottom: number }>({ left: 0, bottom: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const load = () =>
    brain<Models>("models")
      .then(setModels)
      .catch(() => setModels({ active: null, chosen: null, options: [] }));
  useEffect(() => {
    void load();
  }, []);
  // The input clips its children, so the menu opens in <body>, right above the button
  useEffect(() => {
    if (!open) return;
    const r = button.current?.getBoundingClientRect();
    if (r) setPlace({ left: Math.max(8, Math.min(r.left, window.innerWidth - 268)), bottom: window.innerHeight - r.top + 6 });
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", () => setOpen(false), { once: true });
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const name = (id: string | null) => models?.options.find((o) => o.id === id)?.name;
  const current = models?.chosen ?? null;
  async function pick(id: string | null) {
    if (id === current) return setOpen(false);
    try {
      setSaving(id);
      const response = await fetch("/api/monx/minra/models", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Model seçilemedi.");
      setModels((m) => (m ? { ...m, chosen: body.chosen } : m));
      setOpen(false);
    } catch (e) {
      messages.error(`Model seçilemedi: ${e instanceof Error ? e.message : e}`);
      void load();
    } finally {
      setSaving(undefined);
    }
  }
  const option = (id: string | null, title: string, sub: string) => (
    <button
      key={id ?? "default"}
      role="menuitemradio"
      aria-checked={id === current}
      className={`monx-model-option${id === current ? " selected" : ""}`}
      disabled={saving !== undefined}
      onClick={() => void pick(id)}
    >
      <span className="monx-model-option-text">
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </span>
      {saving === id ? (
        <span className="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" />
      ) : (
        id === current && <span className="codicon codicon-check" aria-hidden="true" />
      )}
    </button>
  );
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`monx-model-button${current ? " chosen" : ""}`}
        title={current ? "Sizin seçtiğiniz model (yalnız sizin sohbetleriniz)" : "Portalda aktif model"}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="codicon codicon-sparkle" aria-hidden="true" />
        <span className="monx-model-name">{name(current) || name(models?.active ?? null) || "monX beyin"}</span>
        <span className={`codicon codicon-chevron-${open ? "down" : "up"}`} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="monx-model-menu"
            role="menu"
            aria-label="Model"
            style={{ left: place.left, bottom: place.bottom }}
          >
            <div className="chat-popover-label">Model</div>
            {option(null, "Portal varsayılanı", name(models?.active ?? null) || "monX portalında aktif olan")}
            {(models?.options || []).map((o) => option(o.id, o.name, o.model))}
            {models && !models.options.length && <p className="chat-popover-hint">Seçilebilir model yok.</p>}
            <p className="chat-popover-hint">
              Seçim yalnız sizin sohbetlerinizde geçerlidir; portaldaki aktif model değişmez.
            </p>
          </div>,
          document.body,
        )}
    </>
  );
}

export const QUICK_PROMPTS = [
  { label: "Sınıf oluştur", text: "Yeni bir ABAP sınıfı oluştur. Sınıf adı ve amacı: " },
  { label: "Kaynak kodu oku", text: "Şu programın kaynak kodunu oku ve ne yaptığını özetle: " },
  { label: "Birim test yaz", text: "Açık nesne için ABAP Unit test sınıfı taslağı yaz. Test edilecek davranış: " },
  { label: "Nesne ara", text: "SAP'de şu ada veya amaca uyan nesneleri bul: " },
];

export function MonxChatPanel({
  widgets,
  chat,
  quick: _quick,
  context,
  messages,
  themes,
}: {
  widgets: WidgetManager;
  chat: ChatService;
  quick: QuickInputService;
  context: MonxCodeContext;
  messages: MessageService;
  themes: ThemeService;
}) {
  const [me, setMe] = useState<Me | null>(null);
  const [meError, setMeError] = useState("");
  const [history, setHistory] = useState(false);
  const [popover, setPopover] = useState<"" | "system" | "theme">("");
  const [theme, setThemeChoice] = useState<CoderTheme>(savedTheme);
  const close = React.useCallback(() => setPopover(""), []);
  const systemRef = useDismiss(popover === "system", close);
  const themeRef = useDismiss(popover === "theme", close);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/monx/minra/me", { signal: controller.signal, credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Kullanıcı bilgisi alınamadı.");
        setMe(body);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setMeError(e.message);
      });
    return () => controller.abort();
  }, []);
  const role = me?.system?.role;
  const others = (me?.admin_scope?.systems || []).filter((id) => id !== me?.system?.id);
  // Paperclip = the computer's files, microphone = dictation; both live in Theia's chat input.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => (body.current ? enhanceChatInput(body.current, widgets, context, messages) : undefined), [widgets, context, messages]);
  // The model menu lives in Theia's chat input (left of its options); Theia re-renders it, so it is put back.
  const [modelHost] = useState(() => {
    const el = document.createElement("span");
    el.className = "monx-model-host";
    return el;
  });
  useEffect(() => {
    const host = body.current;
    if (!host) return;
    const place = () => {
      const left = host.querySelector(".theia-ChatInputOptions-left");
      if (left && modelHost.parentElement !== left) left.prepend(modelHost);
    };
    const observer = new MutationObserver(place);
    observer.observe(host, { childList: true, subtree: true });
    place();
    return () => {
      observer.disconnect();
      modelHost.remove();
    };
  }, [modelHost]);
  const pickTheme = (id: CoderTheme) => {
    applyTheme(id, themes);
    setThemeChoice(id);
    setPopover("");
  };
  return (
    <div className="monx-chat-panel">
      <header className="chat-header">
        <div className="chat-brand">
          <img src={monxLogo} alt="" />
          <strong>monX Coder</strong>
        </div>
        <button
          className="chat-new"
          title="Yeni sohbet"
          onClick={() => {
            setHistory(false);
            chat.createSession(ChatAgentLocation.Panel, { focus: true });
          }}
        >
          <span className="codicon codicon-add" aria-hidden="true" />
          Yeni
        </button>
        <button
          className={`chat-icon-button${history ? " pressed" : ""}`}
          title="monX beyindeki sohbet geçmişi"
          aria-pressed={history}
          onClick={() => setHistory((v) => !v)}
        >
          <span className="codicon codicon-history" aria-hidden="true" />
          Geçmiş
        </button>
      </header>
      <div className="chat-context">
        <div className="chat-pop-anchor" ref={systemRef}>
          <button
            className={`chat-system ${role ? `role-${role.toLowerCase()}` : ""}`}
            title={me?.system?.name || meError || "Sistem bilgisi bekleniyor"}
            aria-expanded={popover === "system"}
            onClick={() => setPopover((p) => (p === "system" ? "" : "system"))}
          >
            <span className="dot" />
            {me?.system ? `${me.system.id}${role ? ` · ${role}` : ""}` : meError ? "Sistem okunamadı" : "Bağlanıyor…"}
            <span className="codicon codicon-chevron-down" aria-hidden="true" />
          </button>
          {popover === "system" && (
            <div className="chat-popover" role="dialog" aria-label="SAP sistemi">
              <div className="chat-popover-title">
                {me?.system?.id || "SAP sistemi"}
                {role && <span className={`chat-role role-${role.toLowerCase()}`}>{role}</span>}
              </div>
              {me?.system?.name && <div className="chat-popover-sub">{me.system.name}</div>}
              <p>{(role && ROLE_TEXT[role.toUpperCase()]) || "Kod ve veri işlemleri bu sistemde çalışır."}</p>
              <div className="chat-popover-label">Veri sistemi</div>
              <div className="chat-popover-value">{me?.system?.id || "-"} (bu oturum)</div>
              <p className="chat-popover-hint">
                Tablo okumaları ve asistanın SAP araçları da bu sistemde çalışır.{" "}
                {others.length
                  ? `Tanımlı diğer sistemler: ${others.join(", ")}. Asistanın hangi sisteme bağlanacağı beyin portalında ayarlanır.`
                  : "Bu kurulumda başka SAP sistemi tanımlı değil."}
              </p>
              {meError && <p className="chat-popover-hint error">{meError}</p>}
            </div>
          )}
        </div>
        {me?.user && (
          <span className="chat-user" title="SAP kullanıcısı (SSO)">
            <span className="avatar">{me.user.replace(/[^A-Z0-9]/gi, "").slice(0, 2).toUpperCase()}</span>
            {me.user}
          </span>
        )}
        <div className="chat-pop-anchor right" ref={themeRef}>
          <button
            className="chat-theme-button"
            title="Coder teması"
            aria-expanded={popover === "theme"}
            onClick={() => setPopover((p) => (p === "theme" ? "" : "theme"))}
          >
            <span className="codicon codicon-color-mode" aria-hidden="true" />
          </button>
          {popover === "theme" && (
            <div className="chat-popover chat-theme-menu" role="menu" aria-label="Coder teması">
              <div className="chat-popover-label">monX Coder teması</div>
              {CODER_THEMES.map((t) => (
                <button
                  key={t.id}
                  role="menuitemradio"
                  aria-checked={theme === t.id}
                  className={`chat-theme-option${theme === t.id ? " selected" : ""}`}
                  onClick={() => pickTheme(t.id)}
                >
                  <span className={`chat-theme-swatch swatch-${t.id}`} aria-hidden="true" />
                  <span className="chat-theme-text">
                    <strong>{t.label}</strong>
                    <small>{t.note}</small>
                  </span>
                  {theme === t.id && <span className="codicon codicon-check" aria-hidden="true" />}
                </button>
              ))}
              <p className="chat-popover-hint">Seçim SAP kullanıcınız için bu tarayıcıda saklanır.</p>
            </div>
          )}
        </div>
        <span className="chat-model" title="Yanıtlar SAP üzerinden monX beyinden gelir; model, giriş kutusundaki menüden ya da portaldan seçilir">
          monX beyin
        </span>
      </div>
      <div className="chat-body" ref={body}>
        <TheiaChatSlot manager={widgets} />
        {createPortal(<ModelPicker messages={messages} />, modelHost)}
        {history && (
          <HistoryPanel chat={chat} context={context} messages={messages} onClose={() => setHistory(false)} />
        )}
      </div>
    </div>
  );
}
