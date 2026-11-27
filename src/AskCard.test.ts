import { describe, expect, it } from "vitest";
import { askAnswerText, type AskField } from "./AskCard";

describe("askAnswerText", () => {
  it("sends one line per field, empty ones marked", () => {
    const fields: AskField[] = [
      { key: "name", label: "Ad", kind: "text", required: true, placeholder: "", options: [] },
      { key: "params", label: "Parametreler", kind: "multiselect", required: false, placeholder: "", options: ["MATNR", "MTART"] },
      { key: "note", label: "Not", kind: "text", required: false, placeholder: "", options: [] },
    ];
    expect(askAnswerText("Arama yardımı", fields, { name: ["ZSH_X"], params: ["MATNR", "MTART"], note: [] }))
      .toBe("Arama yardımı:\n- Ad: ZSH_X\n- Parametreler: MATNR, MTART\n- Not: (boş)");
  });
});
