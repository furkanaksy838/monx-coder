import { WidgetManager } from "@theia/core/lib/browser/widget-manager";
import { MessageService } from "@theia/core/lib/common/message-service";
import { ChatViewWidget } from "@theia/ai-chat-ui/lib/browser/chat-view-widget";
import { ImageContextVariable } from "@theia/ai-chat/lib/common/image-context-variable";
import { MONX_FILE_VARIABLE, type MonxCodeContext } from "monx-ai/lib/browser/bridge";
import type { ChatService } from "@theia/ai-chat";
import { VoiceChat, type VoiceState } from "./voice-chat";

/** What the monX brain accepts (GET /v1/me limits.files); images go as Theia image chips, the rest as file chips. */
const ACCEPT = ".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.csv,.txt,.abap";
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const MAX_BYTES = 10 * 1024 * 1024;

export function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * The chat input's paperclip opens the computer's file picker (instead of Theia's workspace picker),
 * and a microphone button next to Send dictates into the input (the browser's speech recognition).
 * Returns the cleanup.
 */
export function enhanceChatInput(
  host: HTMLElement,
  widgets: WidgetManager,
  context: MonxCodeContext,
  messages: MessageService,
  chatService?: ChatService,
): () => void {
  const chat = () => widgets.getOrCreateWidget<ChatViewWidget>(ChatViewWidget.ID);

  // ---------- attachments
  const picker = document.createElement("input");
  picker.type = "file";
  picker.multiple = true;
  picker.accept = ACCEPT;
  picker.hidden = true;
  host.appendChild(picker);
  picker.addEventListener("change", async () => {
    await attach(Array.from(picker.files ?? []));
    picker.value = "";
  });
  async function attach(files: File[]) {
    const input = (await chat()).inputWidget;
    for (const file of files) {
      const extension = file.name.split(".").pop()?.toLowerCase() || "";
      if (!ACCEPT.split(",").includes(`.${extension}`)) {
        messages.warn(`${file.name}: bu dosya türü eklenemez (PNG, JPG, PDF, DOCX, XLSX, CSV, TXT, ABAP).`);
        continue;
      }
      if (file.size > MAX_BYTES) {
        messages.warn(`${file.name}: dosya en fazla 10 MB olabilir.`);
        continue;
      }
      const data = await base64(file);
      if (IMAGE_TYPES[extension])
        input.addContext(ImageContextVariable.createRequest({ name: file.name, data, mimeType: IMAGE_TYPES[extension] }));
      else {
        context.files.set(file.name, data);
        input.addContext({ variable: MONX_FILE_VARIABLE, arg: file.name });
      }
    }
  }
  // A pasted screenshot or a dropped file becomes a chip with a preview too, not Theia's "#imageContext:…" text.
  let pasted = 0;
  const filesOf = (data: DataTransfer | null, named: boolean) =>
    Array.from(data?.files ?? []).map((file) => {
      if (named && file.name && file.name !== "image.png") return file;
      const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] || "png";
      return new File([file], `ekran_goruntusu_${++pasted}.${extension}`, { type: file.type });
    });
  const onPaste = (e: ClipboardEvent) => {
    if (!(e.target as Element | null)?.closest?.(".theia-ChatInput")) return;
    const files = filesOf(e.clipboardData, false);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    void attach(files);
  };
  const onDrop = (e: DragEvent) => {
    if (!(e.target as Element | null)?.closest?.(".theia-ChatInput") || !e.dataTransfer?.files.length) return;
    e.preventDefault();
    e.stopPropagation();
    void attach(filesOf(e.dataTransfer, true));
  };
  host.addEventListener("paste", onPaste, true);
  host.addEventListener("drop", onDrop, true);
  const isPaperclip = (target: EventTarget | null) =>
    !!(target as Element | null)?.closest?.(".theia-ChatInputOptions-left .option")?.querySelector(".codicon-attach");
  const onClick = (e: Event) => {
    if (!isPaperclip(e.target)) return;
    if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    picker.click();
  };
  host.addEventListener("click", onClick, true);
  host.addEventListener("keydown", onClick, true);

  // ---------- dictation
  const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  let recognition: any;
  const mic = document.createElement("span");
  mic.className = "option monx-mic";
  mic.setAttribute("role", "button");
  mic.tabIndex = 0;
  mic.title = "Sesle yaz";
  mic.setAttribute("aria-label", "Sesle yaz");
  mic.innerHTML = '<span class="codicon codicon-mic"></span>';
  const stop = () => {
    recognition?.stop();
  };
  const start = async () => {
    if (!Recognition) {
      messages.warn("Bu tarayıcı sesle yazmayı desteklemiyor; Chrome ya da Edge kullanın.");
      return;
    }
    const control = (await chat()).inputWidget.editor?.getControl();
    if (!control) return;
    const before = control.getValue().replace(/\s*$/, "");
    let finals = "";
    recognition = new Recognition();
    recognition.lang = "tr-TR";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event: any) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const text = event.results[i][0].transcript;
        if (event.results[i].isFinal) finals += text;
        else interim += text;
      }
      const spoken = `${finals}${interim}`.trim();
      control.setValue(before && spoken ? `${before} ${spoken}` : before || spoken);
      const model = control.getModel();
      if (model) {
        const line = model.getLineCount();
        control.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
      }
    };
    recognition.onerror = (event: any) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed")
        messages.warn("Mikrofon izni yok. Adres çubuğundaki kilit simgesinden mikrofona izin verin.");
      else if (event.error !== "aborted" && event.error !== "no-speech")
        messages.warn(`Sesle yazma durdu (${event.error}).`);
    };
    recognition.onend = () => {
      recognition = undefined;
      mic.classList.remove("listening");
      mic.title = "Sesle yaz";
      control.focus();
    };
    recognition.start();
    mic.classList.add("listening");
    mic.title = "Dinliyor… durdurmak için tıklayın";
  };
  const toggle = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    if (recognition) stop();
    else void start();
  };
  mic.addEventListener("click", toggle);
  mic.addEventListener("keydown", toggle);
  // ---------- voice chat (trial): Gemini Live speaks, the monX brain answers SAP questions
  const voiceButton = document.createElement("span");
  voiceButton.className = "option monx-voice";
  voiceButton.setAttribute("role", "button");
  voiceButton.tabIndex = 0;
  voiceButton.title = "Sesli sohbet (deneme)";
  voiceButton.setAttribute("aria-label", "Sesli sohbet");
  voiceButton.innerHTML = '<span class="codicon codicon-radio-tower"></span>';
  const bar = document.createElement("div");
  bar.className = "monx-voice-bar";
  bar.hidden = true;
  bar.setAttribute("role", "status");
  bar.innerHTML =
    '<span class="monx-voice-dot"></span><span class="monx-voice-text"></span>' +
    '<button type="button" class="monx-voice-stop" title="Sesli sohbeti bitir">Bitir</button>';
  host.appendChild(bar);
  const STATE_TEXT: Record<VoiceState, string> = {
    off: "",
    connecting: "Bağlanıyor…",
    listening: "Dinliyorum, konuşabilirsiniz",
    speaking: "Konuşuyor",
    asking: "monX beyne soruluyor…",
  };
  let voice: VoiceChat | undefined;
  const showVoice = (state: VoiceState, caption?: string) => {
    bar.hidden = state === "off";
    bar.dataset.state = state;
    (bar.querySelector(".monx-voice-text") as HTMLElement).textContent = caption || STATE_TEXT[state];
    voiceButton.classList.toggle("listening", state !== "off");
    voiceButton.title = state === "off" ? "Sesli sohbet (deneme)" : "Sesli sohbeti bitir";
    if (state === "off") voice = undefined;
  };
  const toggleVoice = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    if (voice) return voice.stop();
    if (!chatService) return void messages.warn("Sesli sohbet bu ekranda kullanılamıyor.");
    if (recognition) stop();
    const session = new VoiceChat(chatService, showVoice, (text) => void messages.warn(text));
    voice = session;
    session.start().catch((err) => {
      voice = undefined;
      void messages.warn(err?.message || String(err));
    });
  };
  voiceButton.addEventListener("click", toggleVoice);
  voiceButton.addEventListener("keydown", toggleVoice);
  bar.querySelector(".monx-voice-stop")!.addEventListener("click", () => voice?.stop());

  // Theia re-renders the input; the buttons are put back next to Send whenever they go missing.
  const place = () => {
    const right = host.querySelector(".theia-ChatInputOptions-right");
    if (right && mic.parentElement !== right) right.prepend(mic);
    if (right && voiceButton.parentElement !== right) right.prepend(voiceButton);
  };
  const observer = new MutationObserver(place);
  observer.observe(host, { childList: true, subtree: true });
  place();

  return () => {
    observer.disconnect();
    stop();
    voice?.stop();
    mic.remove();
    voiceButton.remove();
    bar.remove();
    picker.remove();
    host.removeEventListener("click", onClick, true);
    host.removeEventListener("keydown", onClick, true);
    host.removeEventListener("paste", onPaste, true);
    host.removeEventListener("drop", onDrop, true);
  };
}
