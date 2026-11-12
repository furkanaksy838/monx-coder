import type { ThemeService } from "@theia/core/lib/browser/theming";
import { setTheme } from "@ui5/webcomponents-base/dist/config/Theme.js";
import { scopedKey } from "../../../../src/user-scope";

/**
 * monX Coder's colour theme. One choice switches all three layers together: Theia (shell, chat,
 * Monaco editor), SAP UI5 (the Fiori screens) and monX's own styles (src/theme-tokens.css).
 * Kept per SAP user in this browser.
 */
export type CoderTheme = "system" | "light" | "dark" | "hc";
type Resolved = Exclude<CoderTheme, "system">;

export const CODER_THEMES: { id: CoderTheme; label: string; note: string }[] = [
  { id: "system", label: "Bilgisayarla eşle", note: "İşletim sisteminin açık/koyu ayarını izler" },
  { id: "light", label: "Açık", note: "SAP Horizon açık zemin" },
  { id: "dark", label: "Koyu", note: "Uzun süreli kullanım için koyu zemin" },
  { id: "hc", label: "Yüksek kontrast", note: "Siyah zemin, güçlü renkler" },
];

const KEY = "monx.coder.theme";
const LAYERS: Record<Resolved, { theia: string; ui5: string }> = {
  light: { theia: "light", ui5: "sap_horizon" },
  dark: { theia: "dark", ui5: "sap_horizon_dark" },
  hc: { theia: "hc-theia", ui5: "sap_horizon_hcb" },
};
const media = () => window.matchMedia?.("(prefers-color-scheme: dark)");

export function savedTheme(): CoderTheme {
  try {
    const value = localStorage.getItem(scopedKey(KEY));
    if (CODER_THEMES.some((t) => t.id === value)) return value as CoderTheme;
  } catch {}
  return "light";
}

export function resolveTheme(choice: CoderTheme): Resolved {
  return choice === "system" ? (media()?.matches ? "dark" : "light") : choice;
}

export function applyTheme(choice: CoderTheme, themes: ThemeService, save = true): void {
  const resolved = resolveTheme(choice);
  document.documentElement.dataset.monxTheme = resolved;
  void setTheme(LAYERS[resolved].ui5);
  // Not persisted by Theia: there is no user preference file; the choice lives in this browser.
  if (themes.getCurrentTheme().id !== LAYERS[resolved].theia) themes.setCurrentTheme(LAYERS[resolved].theia, false);
  if (save)
    try {
      localStorage.setItem(scopedKey(KEY), choice);
    } catch {}
}

/** Applies the saved theme and follows the operating system while "Bilgisayarla eşle" is chosen. */
export function startTheme(themes: ThemeService): void {
  applyTheme(savedTheme(), themes, false);
  media()?.addEventListener("change", () => {
    if (savedTheme() === "system") applyTheme("system", themes, false);
  });
}
