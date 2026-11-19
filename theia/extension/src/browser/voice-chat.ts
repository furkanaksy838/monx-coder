import { ChatAgentLocation, ChatService } from "@theia/ai-chat";

/**
 * Voice chat (trial): Gemini Live listens and speaks; SAP questions go to the monX brain.
 *
 * The browser gets a one-use token from Coder (the Google key stays on the server) and talks to Gemini
 * directly. When Gemini calls monx_sor, the question is sent as an ordinary message of the open chat, so
 * the monX brain answers it in the user's own SAP session and the exchange stays in the chat; the written
 * answer goes back to Gemini, which sums it up aloud.
 */
export type VoiceState = "off" | "connecting" | "listening" | "speaking" | "asking";

// Microphone frames out of the audio thread, as they come (the capture context runs at 16 kHz).
const WORKLET =
  "class P extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}" +
  "registerProcessor('monx-pcm',P);";
const FRAME = 1600; // 100 ms at 16 kHz

function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export class VoiceChat {
  private ws?: WebSocket;
  private mic?: MediaStream;
  private capture?: AudioContext;
  private play?: AudioContext;
  private nextAt = 0;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private buffer = new Int16Array(FRAME);
  private filled = 0;
  private closed = false;
  private turnDone = false;
  private heard = "";
  private said = "";
  private analyser?: AnalyserNode;
  private micLevel = 0;
  /** The user muted the microphone (nothing is sent to Gemini). */
  muted = false;
  /** monx_sor questions the monX brain is still answering. */
  private asking = 0;
  private askingText = "";
  /** Between turns: still "asking" while the monX brain works, else listening. */
  private idle() {
    if (this.closed) return;
    if (this.asking) this.onState("asking", this.askingText);
    else this.onState("listening");
  }

  constructor(
    private readonly chat: ChatService,
    private readonly onState: (state: VoiceState, caption?: string) => void,
    private readonly onError: (message: string) => void,
  ) {}

  async start() {
    this.onState("connecting");
    // Both audio contexts are made in the click itself: made after the awaits below (token, microphone) Chrome may
    // keep them suspended under its autoplay rule, and Gemini's words then show as text with no sound.
    this.capture = new AudioContext({ sampleRate: 16000 });
    this.play = new AudioContext({ sampleRate: 24000 });
    void this.play.resume().catch(() => undefined);
    void this.capture.resume().catch(() => undefined);
    try {
      const response = await fetch("/api/monx/voice/token", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const grant = await response.json();
      if (!response.ok) throw new Error(grant.error || "Sesli asistan açılamadı.");
      this.mic = await navigator.mediaDevices.getUserMedia({
        // the browser's noise suppression smears consonants; Gemini copes with room noise itself
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
      });
      const capture = this.capture!, play = this.play!;
      if (capture.state === "suspended") await capture.resume().catch(() => undefined);
      if (play.state === "suspended") await play.resume().catch(() => undefined);
      // Gemini's voice goes through an analyser, so the orb can move with it
      this.analyser = this.play.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.play.destination);
      const module = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
      await this.capture.audioWorklet.addModule(module);
      URL.revokeObjectURL(module);
      const ws = new WebSocket(`${grant.socket}?access_token=${encodeURIComponent(grant.token)}`);
      this.ws = ws;
      await new Promise<void>((ok, fail) => {
        ws.onopen = () => ok();
        ws.onerror = () => fail(new Error("Gemini'ye bağlanılamadı."));
      });
      ws.onmessage = (e) => void this.receive(e.data);
      ws.onclose = (e) => {
        if (this.closed) return;
        this.onError(`Sesli sohbet kapandı${e.reason ? `: ${e.reason}` : ""}.`);
        this.stop();
      };
      ws.send(JSON.stringify({ setup: grant.setup }));
    } catch (e: any) {
      this.stop();
      const denied = e?.name === "NotAllowedError" || e?.name === "SecurityError";
      throw new Error(
        denied ? "Mikrofon izni yok. Adres çubuğundaki kilit simgesinden mikrofona izin verin." : e?.message || String(e),
      );
    }
  }

  stop() {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {}
    this.mic?.getTracks().forEach((t) => t.stop());
    this.flush();
    void this.capture?.close().catch(() => undefined);
    void this.play?.close().catch(() => undefined);
    this.ws = this.mic = this.capture = this.play = this.analyser = undefined;
    this.micLevel = 0;
    this.onState("off");
  }

  private listen() {
    const capture = this.capture!;
    const source = capture.createMediaStreamSource(this.mic!);
    const node = new AudioWorkletNode(capture, "monx-pcm");
    const mute = capture.createGain();
    mute.gain.value = 0; // the graph must reach the output for the worklet to run; nothing is heard
    source.connect(node).connect(mute).connect(capture.destination);
    node.port.onmessage = (e) => this.frame(e.data as Float32Array);
    this.onState("listening");
  }

  /** Microphone samples, 100 ms at a time. While Gemini speaks the microphone is not sent (no echo). */
  private frame(samples: Float32Array) {
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    this.micLevel = this.muted ? 0 : Math.min(1, Math.sqrt(sum / (samples.length || 1)) * 5);
    if (this.closed || this.ws?.readyState !== WebSocket.OPEN) return;
    if (this.playing() || this.muted) {
      this.filled = 0;
      return;
    }
    for (const sample of samples) {
      const s = Math.max(-1, Math.min(1, sample));
      this.buffer[this.filled++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.filled === FRAME) {
        this.send({
          realtimeInput: {
            audio: { data: toBase64(new Uint8Array(this.buffer.buffer)), mimeType: "audio/pcm;rate=16000" },
          },
        });
        this.filled = 0;
      }
    }
  }

  /** How loud the user (mic) and Gemini (out) are right now, 0..1: what the orb moves with. */
  levels() {
    let out = 0;
    if (this.analyser && this.playing()) {
      const data = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += v * v;
      out = Math.min(1, Math.sqrt(sum / data.length) * 4);
    }
    return { mic: this.micLevel, out };
  }

  private playing() {
    // a suspended context never advances its clock: not "playing", or the microphone would stay shut for good
    return !!this.play && this.play.state === "running" && this.play.currentTime < this.nextAt;
  }

  private send(message: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private async receive(data: string | Blob) {
    const msg = JSON.parse(typeof data === "string" ? data : await data.text());
    if (msg.setupComplete) return this.listen();
    if (msg.toolCall) {
      for (const call of msg.toolCall.functionCalls || []) void this.answer(call);
      return;
    }
    if (msg.goAway) this.onError("Gemini oturumu birazdan kapatacak; yeniden başlatmanız gerekebilir.");
    const content = msg.serverContent;
    if (!content) return;
    if (content.interrupted) this.flush();
    if (content.inputTranscription?.text) {
      this.heard += content.inputTranscription.text;
      this.onState("listening", `Siz: ${this.heard.trim()}`);
    }
    if (content.outputTranscription?.text) {
      this.said += content.outputTranscription.text;
      this.onState("speaking", this.said.trim());
    }
    for (const part of content.modelTurn?.parts || []) {
      const audio = part.inlineData?.data;
      if (audio) this.speak(audio);
    }
    if (content.turnComplete) {
      this.turnDone = true;
      this.heard = this.said = "";
      if (!this.playing()) this.idle();
    }
  }

  private speak(b64: string) {
    const play = this.play;
    if (!play) return;
    if (play.state === "suspended") void play.resume().catch(() => undefined);
    this.turnDone = false;
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    const audio = play.createBuffer(1, pcm.length, 24000);
    const channel = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 0x8000;
    const source = play.createBufferSource();
    source.buffer = audio;
    source.connect(this.analyser ?? play.destination);
    const at = Math.max(this.nextAt, play.currentTime + 0.05);
    source.start(at);
    this.nextAt = at + audio.duration;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      if (!this.sources.size && this.turnDone) this.idle();
    };
    if (!this.closed) this.onState("speaking", this.said.trim() || undefined);
  }

  private flush() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    this.sources.clear();
    this.nextAt = 0;
  }

  /** monx_sor: the question goes to the open chat (the monX brain answers it); the text goes back to Gemini. */
  private async answer(call: { id?: string; name?: string; args?: { soru?: string } }) {
    let result: string;
    let counted = false;
    try {
      if (call.name !== "monx_sor") throw new Error(`Bilinmeyen araç: ${call.name}`);
      const question = String(call.args?.soru || "").trim();
      if (!question) throw new Error("Soru anlaşılamadı.");
      this.asking++;
      counted = true;
      this.askingText = `Soru: ${question}`;
      this.onState("asking", this.askingText);
      const session = this.chat.getActiveSession() ?? this.chat.createSession(ChatAgentLocation.Panel, { focus: true });
      const invocation = await this.chat.sendRequest(session.id, { text: question });
      if (!invocation) throw new Error("Soru sohbete gönderilemedi.");
      const response = await invocation.responseCompleted;
      result = response.response.asString().trim().slice(0, 6000) || "monX beyin boş cevap verdi.";
    } catch (e: any) {
      result = `Hata: ${e?.message || e}`;
    }
    if (counted) this.asking--;
    if (this.closed) return;
    if (!this.asking && !this.playing()) this.onState("listening");
    this.send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { cevap: result } }] } });
  }
}
