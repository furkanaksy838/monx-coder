import { describe, expect, it } from "vitest";
import { dryCall, samplesOf, SAMPLES_FILE } from "./agent-runner.ts";

const ws = (content?: string) => ({ files: content === undefined ? [] : [{ path: SAMPLES_FILE, content }] });

describe("kuru çalıştırma (dry run)", () => {
  it("reads monx.samples.json; no file is no samples, broken JSON is an error", () => {
    expect(samplesOf(ws())).toEqual({});
    expect(samplesOf(ws('{"sap.read": {"VBAK": []}}'))).toEqual({ "sap.read": { VBAK: [] } });
    expect(() => samplesOf(ws("{bozuk"))).toThrow(/monx.samples.json/);
    expect(samplesOf(ws("[1,2]"))).toEqual({});
  });

  it("answers every SDK call from the samples and never leaves Coder", async () => {
    const call = dryCall({
      trigger: { type: "mail", mail: { subject: "Sipariş" } },
      "sap.read": { VBAK: [{ VBELN: "1" }, { VBELN: "2" }, { VBELN: "3" }] },
      "agent.call": { ymonx_so_create: { status: "done", outputs: { vbeln: "9" } } },
      "ai.ask": { answer: "evet" },
    });
    expect(await call("trigger", {})).toEqual({ type: "mail", mail: { subject: "Sipariş" } });
    expect((await call("sap.read", { table: "vbak", maxRows: 2 })).rows).toEqual([{ VBELN: "1" }, { VBELN: "2" }]);
    expect((await call("sap.read", { table: "EKKO" })).rows).toEqual([]);
    expect(await call("agent.call", { id: "YMONX_SO_CREATE", params: {} })).toMatchObject({ status: "done", dry: true });
    expect(await call("agent.call", { id: "other", params: { a: 1 } })).toMatchObject({ status: "dry", params: { a: 1 } });
    expect(await call("ai.ask", { instruction: "?" })).toMatchObject({ output: { answer: "evet" }, tokens: 0 });
    expect(await call("approval", {})).toMatchObject({ decision: "approve" });
    expect(await call("notify", { subject: "x" })).toMatchObject({ sent: false, dry: true });
    expect(await call("report", { title: "T", rows: [{}, {}] })).toMatchObject({ rows: 2, dry: true });
    await expect(call("bilinmeyen", {})).rejects.toThrow(/Kuru çalıştırmada/);
  });

  it("an agent.call with no sample never comes back as an approval card", async () => {
    const out = await dryCall({})("agent.call", { id: "ymonx_x" });
    expect(out.status).not.toBe("approval");
  });
});
