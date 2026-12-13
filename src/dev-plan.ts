/** Geliştirici devri: the plan card is on for a developer who turned it on in this browser (localStorage
 *  monx.devPlan = "1") until the release; at the release (GD-8) the brain's /v1/me flags.devPlan turns it on for all. */
let brainDevPlan = false;

export function setBrainDevPlan(on: boolean) {
  brainDevPlan = on;
}

export function devPlanOn(): boolean {
  if (brainDevPlan) return true;
  try {
    return window.localStorage.getItem("monx.devPlan") === "1";
  } catch {
    return false;
  }
}

/** API-3 (dev-status) as one short badge, the same five states Fiori shows (Mert, F-0 12.12): no badge before Başla. */
export function devBadge(d: { stage?: string; sapHalf?: unknown[] | number } | null | undefined): { text: string; warn: boolean } | null {
  if (!d) return null;
  const half = Array.isArray(d.sapHalf) ? d.sapHalf.length : Number(d.sapHalf) || 0;
  const text = ({ running: "Geliştiriliyor", waiting_approval: "Geliştiriliyor", interrupted: "Geliştiriliyor",
    paused: "Duraklatıldı", ready: "Hazır", published: "Yayımlandı" } as Record<string, string>)[d.stage || ""] || "";
  if (!text && !half) return null;
  return { text: [text, half ? "⚠ SAP'de yarım" : ""].filter(Boolean).join(" · "), warn: half > 0 };
}
