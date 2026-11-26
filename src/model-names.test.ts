import { describe, expect, it } from "vitest";
import { friendlyModel } from "./model-names";

describe("friendlyModel", () => {
  it.each([
    ["claude-sonnet-4-5", "Claude Sonnet 4.5"],
    ["claude-sonnet-4-5-20250929", "Claude Sonnet 4.5"],
    ["us.anthropic.claude-opus-4-1-20250805-v1:0", "Claude Opus 4.1"],
    ["claude-opus-4", "Claude Opus 4"],
    ["claude-3-5-sonnet-20241022", "Claude Sonnet 3.5"],
    ["claude-haiku-4-5[1m]", "Claude Haiku 4.5"],
    ["gpt-4o", "GPT-4o"],
    ["gpt-4o-mini", "GPT-4o mini"],
    ["azure/gpt-4.1-mini", "GPT-4.1 mini"],
    ["gpt-5", "GPT-5"],
    ["o3-mini", "o3 mini"],
    ["gemini-2.5-pro", "Gemini 2.5 Pro"],
    ["gemini-2.0-flash-lite", "Gemini 2.0 Flash Lite"],
    ["nvidia/nemotron-3-ultra-253b-v1", "Nemotron 3 Ultra 253B"],
    ["meta-llama/llama-3.3-70b-instruct", "Llama 3.3 70B"],
  ])("%s → %s", (raw, name) => expect(friendlyModel(raw)).toBe(name));
  it("keeps display names and unknown ids", () => {
    expect(friendlyModel("Claude Sonnet 5.5")).toBe("Claude Sonnet 5.5");
    expect(friendlyModel("monx-local-7b")).toBe("monx-local-7b");
    expect(friendlyModel("")).toBe("");
    expect(friendlyModel(undefined)).toBe("");
  });
});
