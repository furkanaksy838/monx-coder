import React, { useEffect, useRef, useState } from "react";
import { WidgetManager } from "@theia/core/lib/browser/widget-manager";
import { QuickInputService } from "@theia/core/lib/browser/quick-input/quick-input-service";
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
import monxLogo from "./monx-logo.png";

type Me = { user: string; system?: { id: string; name?: string; role?: string } };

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

type Conversation = { id: string; title?: string; updated?: string; created?: string };
type Message = { role: "user" | "assistant"; text?: string };

async function minraGet<T>(path: string): Promise<T> {
  const response = await fetch(`/api/monx/minra/${path}`, { credentials: "same-origin" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "monX beyin yanıt vermedi.");
  return body;
}

/**
 * The monX brain keeps the user's chats (behind the SAP relay). A picked chat is
 * replayed into a new Theia session and linked to the same monX brain conversation, so
 * the next message continues it instead of starting over.
 */
async function openFromHistory(
  quick: QuickInputService,
  chat: ChatService,
  context: MonxCodeContext,
  messages: MessageService,
) {
  try {
    const list = await minraGet<Conversation[]>("conversations");
    const picked = await quick.showQuickPick(
      list.map((item) => ({
        id: item.id,
        label: item.title || "Başlıksız sohbet",
        description: item.updated || item.created
          ? new Date(item.updated || item.created!).toLocaleString("tr-TR")
          : undefined,
      })),
      { placeholder: list.length ? "monX beyin sohbet geçmişi" : "monX beyinde kayıtlı sohbet yok" },
    );
    if (!picked?.id) return;
    const conversation = await minraGet<Conversation & { messages: Message[] }>(
      `conversations/${picked.id}`,
    );
    const session = chat.createSession(ChatAgentLocation.Panel, { focus: true });
    session.title = conversation.title || picked.label;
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
  } catch (e) {
    messages.error(`Sohbet geçmişi açılamadı: ${e instanceof Error ? e.message : e}`);
  }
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
  quick,
  context,
  messages,
}: {
  widgets: WidgetManager;
  chat: ChatService;
  quick: QuickInputService;
  context: MonxCodeContext;
  messages: MessageService;
}) {
  const [me, setMe] = useState<Me | null>(null);
  const [meError, setMeError] = useState("");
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
  // Paperclip = the computer's files, microphone = dictation; both live in Theia's chat input.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => (body.current ? enhanceChatInput(body.current, widgets, context, messages) : undefined), [widgets, context, messages]);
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
          onClick={() => chat.createSession(ChatAgentLocation.Panel, { focus: true })}
        >
          <span className="codicon codicon-add" aria-hidden="true" />
          Yeni
        </button>
        <button
          className="chat-icon-button"
          title="monX beyindeki sohbet geçmişi"
          onClick={() => void openFromHistory(quick, chat, context, messages)}
        >
          <span className="codicon codicon-history" aria-hidden="true" />
          Geçmiş
        </button>
      </header>
      <div className="chat-context">
        <span
          className={`chat-system ${role ? `role-${role.toLowerCase()}` : ""}`}
          title={me?.system?.name || meError || "Sistem bilgisi bekleniyor"}
        >
          <span className="dot" />
          {me?.system ? `${me.system.id}${role ? ` · ${role}` : ""}` : meError ? "Sistem okunamadı" : "Bağlanıyor…"}
        </span>
        {me?.user && (
          <span className="chat-user" title="SAP kullanıcısı">
            <span className="avatar">{me.user.replace(/[^A-Z0-9]/gi, "").slice(0, 2).toUpperCase()}</span>
            {me.user}
          </span>
        )}
        <span className="chat-model" title="Yanıtlar SAP üzerinden monX beyinden gelir">
          monX beyin
        </span>
      </div>
      <div className="chat-body" ref={body}>
        <TheiaChatSlot manager={widgets} />
      </div>
    </div>
  );
}
