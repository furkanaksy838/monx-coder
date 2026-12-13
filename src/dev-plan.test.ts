import { describe, expect, it } from "vitest";
import { devBadge } from "./dev-plan";

describe("API-3 badge in Coder's request list (same five states as Fiori)", () => {
  it("no badge before Başla, nor with no plan", () => {
    expect(devBadge({ stage: "none", sapHalf: [] })).toBeNull();
    expect(devBadge({ stage: "plan_open", sapHalf: 0 })).toBeNull();
    expect(devBadge(null)).toBeNull();
  });
  it("the four badges and ⚠ over any of them", () => {
    expect(devBadge({ stage: "running" })!.text).toBe("Geliştiriliyor");
    expect(devBadge({ stage: "paused" })!.text).toBe("Duraklatıldı");
    expect(devBadge({ stage: "ready" })!.text).toBe("Hazır");
    expect(devBadge({ stage: "published" })!.text).toBe("Yayımlandı");
    expect(devBadge({ stage: "paused", sapHalf: [{}] })).toEqual({ text: "Duraklatıldı · ⚠ SAP'de yarım", warn: true });
    expect(devBadge({ stage: "none", sapHalf: 1 })).toEqual({ text: "⚠ SAP'de yarım", warn: true });
  });
});
