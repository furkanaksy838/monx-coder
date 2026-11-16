import type { VoiceState } from "./voice-chat";

/**
 * The voice chat's orb: a soft sphere whose outline ripples with the voice. It swells with the user's
 * microphone while listening and with Gemini's voice while it speaks; while the monX brain is asked a
 * ring turns around it. Colours come from the Coder theme (focus colour), so every theme fits.
 * Returns the cleanup.
 */
export function startOrb(
  canvas: HTMLCanvasElement,
  state: () => VoiceState,
  levels: () => { mic: number; out: number },
): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => undefined;
  const ctx = context;
  let frame = 0;
  let level = 0;
  let spin = 0;
  const started = performance.now();
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Theme colours come as #rgb, #rrggbb(aa) or rgb(a)(); the canvas normalises them to r,g,b.
  const rgb = (colour: string, fallback: string) => {
    ctx.fillStyle = fallback;
    ctx.fillStyle = colour || fallback;
    const value = String(ctx.fillStyle);
    const hex = value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
    if (hex) return hex.slice(1, 4).map((h) => parseInt(h, 16)).join(",");
    return value.match(/rgba?\(([^)]+)\)/)?.[1].split(",").slice(0, 3).map((v) => v.trim()).join(",") || "10,110,209";
  };
  const colours = () => {
    const css = getComputedStyle(canvas);
    const pick = (name: string, fallback: string) => rgb(css.getPropertyValue(name).trim(), fallback);
    const main = pick("--theia-focusBorder", "#0a6ed1");
    const deep = pick("--theia-button-background", "#0854a0");
    const glow = pick("--theia-textLink-foreground", "#5aa9ff");
    return {
      main: `rgb(${main})`,
      deep: `rgb(${deep})`,
      glow: `rgb(${glow})`,
      glowSoft: `rgba(${glow},0.33)`,
      glowNone: `rgba(${glow},0)`,
    };
  };
  let palette = colours();
  const repaint = window.setInterval(() => (palette = colours()), 2000); // theme switches while open

  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    const t = (now - started) / 1000;
    // The drawing buffer follows the element's real box (the panel may squeeze it); the orb is drawn in
    // the middle at the smaller side, so it stays round whatever the box.
    const w = canvas.clientWidth || 220;
    const h = canvas.clientHeight || w;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, (w - Math.min(w, h)) * dpr / 2, (h - Math.min(w, h)) * dpr / 2);
    const size = Math.min(w, h);
    ctx.clearRect(-w, -h, w * 3, h * 3);

    const s = state();
    const { mic, out } = levels();
    const target =
      s === "listening" ? mic : s === "speaking" ? Math.max(out, 0.12) : s === "asking" ? 0.08 : s === "connecting" ? 0.05 : 0;
    // quick to rise, slow to fall: it breathes with the voice instead of flickering
    level += (target - level) * (target > level ? 0.35 : 0.08);

    const c = size / 2;
    const base = size * 0.27;
    const breathe = reduce ? 0 : Math.sin(t * (s === "connecting" ? 2.2 : 1.1)) * 0.025;
    const radius = base * (1 + breathe + level * 0.24);

    // outer glow, kept inside the canvas
    const glow = Math.min(radius * 1.6, c - 1);
    const halo = ctx.createRadialGradient(c, c, radius * 0.6, c, c, glow);
    halo.addColorStop(0, palette.glowSoft);
    halo.addColorStop(1, palette.glowNone);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(c, c, glow, 0, Math.PI * 2);
    ctx.fill();

    // the sphere: an outline that ripples with the voice
    const points = 96;
    const wobble = reduce ? 0 : 0.012 + level * 0.075;
    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const a = (i / points) * Math.PI * 2;
      const r =
        radius *
        (1 +
          wobble *
            (Math.sin(a * 3 + t * 2.1) * 0.5 + Math.sin(a * 5 - t * 1.6) * 0.3 + Math.sin(a * 7 + t * 3.3) * 0.2));
      const x = c + Math.cos(a) * r;
      const y = c + Math.sin(a) * r;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    const body = ctx.createRadialGradient(c - radius * 0.35, c - radius * 0.4, radius * 0.1, c, c, radius * 1.1);
    body.addColorStop(0, "#ffffff");
    body.addColorStop(0.25, palette.glow);
    body.addColorStop(0.7, palette.main);
    body.addColorStop(1, palette.deep);
    ctx.fillStyle = body;
    ctx.fill();

    // a soft light that drifts over the surface
    ctx.save();
    ctx.clip();
    const lx = c + Math.cos(t * 0.7) * radius * 0.35;
    const ly = c + Math.sin(t * 0.9) * radius * 0.3;
    const light = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius * 0.9);
    light.addColorStop(0, "rgba(255,255,255,0.35)");
    light.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = light;
    ctx.fillRect(c - radius * 1.3, c - radius * 1.3, radius * 2.6, radius * 2.6);
    ctx.restore();

    // asking the monX brain: a ring turns around the sphere
    if (s === "asking" || s === "connecting") {
      spin += reduce ? 0 : 0.045;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.strokeStyle = palette.main;
      ctx.beginPath();
      ctx.arc(c, c, radius * 1.28, spin, spin + Math.PI * 0.6);
      ctx.stroke();
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.arc(c, c, radius * 1.28, spin + Math.PI, spin + Math.PI * 1.35);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  };
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    window.clearInterval(repaint);
  };
}
