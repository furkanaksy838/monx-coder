import type { ThemeService } from "@theia/core/lib/browser/theming";
import type { MonacoThemingService } from "@theia/monaco/lib/browser/monaco-theming-service";
import { setTheme } from "@ui5/webcomponents-base/dist/config/Theme.js";
import { scopedKey } from "../../../../src/user-scope";
import { PALETTES, type Palette } from "../../../../src/theme-palettes";

/**
 * monX Coder's colour theme. One choice switches all three layers together: Theia (shell, chat,
 * Monaco editor), SAP UI5 (the Fiori screens) and monX's own styles (src/theme-tokens.css).
 * Kept per SAP user in this browser. The palette themes (Nord, Dracula ...) come from
 * scripts/theme-tokens.py and are registered with Theia as VS Code-style themes.
 */
export type CoderTheme = string;

type Layer = { theia: string; ui5: string };
const BASE: Record<"light" | "dark" | "hc" | "bluesides", Layer> = {
  light: { theia: "light", ui5: "sap_horizon" },
  dark: { theia: "dark", ui5: "sap_horizon_dark" },
  hc: { theia: "hc-theia", ui5: "sap_horizon_hcb" },
  // the light theme; theme-bluesides.css paints the side and chat columns blue (27 Nov 2026)
  bluesides: { theia: "light", ui5: "sap_horizon" },
};

export const CODER_THEMES: { id: CoderTheme; label: string; note: string; group: "Temel" | "Editör temaları"; swatch?: string[] }[] = [
  { id: "system", label: "Bilgisayarla eşle", note: "İşletim sisteminin açık/koyu ayarını izler", group: "Temel" },
  { id: "light", label: "Açık", note: "SAP Horizon açık zemin", group: "Temel" },
  { id: "dark", label: "Koyu", note: "Uzun süreli kullanım için koyu zemin", group: "Temel" },
  { id: "hc", label: "Yüksek kontrast", note: "Siyah zemin, güçlü renkler", group: "Temel" },
  { id: "bluesides", label: "Mavi kenarlar", note: "Gezgin ve sohbet mavi, kod alanı beyaz", group: "Temel" },
  ...Object.entries(PALETTES).map(([id, p]) => ({
    id,
    label: p.label,
    note: p.note,
    group: "Editör temaları" as const,
    swatch: [p.bg, p.bg2, p.accents.blue, p.accents.green, p.accents.purple],
  })),
];

const KEY = "monx.coder.theme";
const media = () => window.matchMedia?.("(prefers-color-scheme: dark)");

function layerOf(resolved: string): Layer {
  const palette = PALETTES[resolved];
  if (palette) return { theia: `monx-${resolved}`, ui5: palette.type === "dark" ? "sap_horizon_dark" : "sap_horizon" };
  return BASE[resolved as keyof typeof BASE] ?? BASE.light;
}

export function savedTheme(): CoderTheme {
  try {
    const value = localStorage.getItem(scopedKey(KEY));
    if (value && CODER_THEMES.some((t) => t.id === value)) return value;
  } catch {}
  return "light";
}

export function resolveTheme(choice: CoderTheme): string {
  return choice === "system" ? (media()?.matches ? "dark" : "light") : choice;
}

export function applyTheme(choice: CoderTheme, themes: ThemeService, save = true): void {
  const resolved = resolveTheme(choice);
  const layer = layerOf(resolved);
  if (save) {
    // a picked theme fades in instead of switching at once
    const html = document.documentElement;
    html.classList.add("monx-theme-fade");
    window.clearTimeout((applyTheme as any).fade);
    (applyTheme as any).fade = window.setTimeout(() => html.classList.remove("monx-theme-fade"), 450);
  }
  document.documentElement.dataset.monxTheme = resolved;
  void setTheme(layer.ui5);
  // Not persisted by Theia: there is no user preference file; the choice lives in this browser.
  if (themes.getCurrentTheme().id !== layer.theia) themes.setCurrentTheme(layer.theia, false);
  if (save)
    try {
      localStorage.setItem(scopedKey(KEY), choice);
    } catch {}
}

function mixHex(a: string, b: string, t: number): string {
  const n = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [n(a), n(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** A palette as a VS Code colour theme: workbench colours for Theia, token colours for the ABAP editor. */
function vscodeTheme(p: Palette) {
  const a = p.accents;
  const muted = mixHex(p.fg, p.bg, 0.45);
  const onAccent = p.type === "dark" ? p.bg : "#ffffff";
  return {
    type: p.type,
    colors: {
      foreground: p.fg,
      descriptionForeground: muted,
      focusBorder: a.blue,
      "widget.shadow": "#00000055",
      "editor.background": p.bg,
      "editor.foreground": p.fg,
      "editorGutter.background": p.bg,
      "editorLineNumber.foreground": muted,
      "editorLineNumber.activeForeground": p.fg,
      "editor.lineHighlightBackground": p.bg2,
      "editor.selectionBackground": p.sel,
      "editor.inactiveSelectionBackground": p.sel,
      "editorCursor.foreground": a.blue,
      "editorWidget.background": p.bg2,
      "editorSuggestWidget.background": p.bg2,
      "editorHoverWidget.background": p.bg2,
      "editorIndentGuide.background1": p.sel,
      "sideBar.background": p.bg2,
      "sideBar.foreground": p.fg,
      "panel.background": p.bg,
      "panel.border": p.sel,
      "activityBar.background": p.bg2,
      "activityBar.foreground": p.fg,
      "statusBar.background": p.bg2,
      "statusBar.foreground": p.fg,
      "titleBar.activeBackground": p.bg2,
      "tab.activeBackground": p.bg,
      "tab.inactiveBackground": p.bg2,
      "input.background": p.bg2,
      "input.foreground": p.fg,
      "input.border": p.sel,
      "input.placeholderForeground": muted,
      "dropdown.background": p.bg2,
      "dropdown.foreground": p.fg,
      "dropdown.border": p.sel,
      "button.background": a.blue,
      "button.foreground": onAccent,
      "button.hoverBackground": a.cyan,
      "button.secondaryBackground": p.sel,
      "button.secondaryForeground": p.fg,
      "list.hoverBackground": p.sel,
      "list.focusBackground": p.sel,
      "list.activeSelectionBackground": p.sel,
      "list.activeSelectionForeground": p.fg,
      "list.inactiveSelectionBackground": p.sel,
      "quickInput.background": p.bg2,
      "quickInput.foreground": p.fg,
      "menu.background": p.bg2,
      "menu.foreground": p.fg,
      "menu.selectionBackground": p.sel,
      "badge.background": a.blue,
      "badge.foreground": onAccent,
      "textLink.foreground": a.blue,
      "scrollbarSlider.background": `${p.sel}99`,
      "scrollbarSlider.hoverBackground": `${p.sel}cc`,
      "errorForeground": a.red,
    },
    tokenColors: [
      { scope: "comment", settings: { foreground: muted, fontStyle: "italic" } },
      { scope: "keyword", settings: { foreground: a.purple } },
      { scope: "string", settings: { foreground: a.green } },
      { scope: "number", settings: { foreground: a.orange } },
      { scope: "type", settings: { foreground: a.yellow } },
      { scope: "delimiter", settings: { foreground: p.fg } },
      { scope: "identifier", settings: { foreground: p.fg } },
    ],
  };
}

/** Applies the saved theme and follows the operating system while "Bilgisayarla eşle" is chosen. */
export function startTheme(themes: ThemeService, monacoThemes?: MonacoThemingService): void {
  if (monacoThemes)
    for (const [id, palette] of Object.entries(PALETTES))
      monacoThemes.registerParsedTheme({
        id: `monx-${id}`,
        label: `monX · ${palette.label}`,
        uiTheme: palette.type === "dark" ? "vs-dark" : "vs",
        json: vscodeTheme(palette),
      });
  applyTheme(savedTheme(), themes, false);
  media()?.addEventListener("change", () => {
    if (savedTheme() === "system") applyTheme("system", themes, false);
  });
}
