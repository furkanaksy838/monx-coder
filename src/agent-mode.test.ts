import { describe, expect, it } from "vitest";
import { businessClass, cronTime, currentStep, dailyCron, earlierBlocks, earlierOutputs, flowOrder, joinBody, splitBody, nextStep, readMethod, stepPrompt, steps, stepWorkspace, type AgentTask } from "./agent-mode";

/** "Geciken siparişler": every morning the late purchase orders to the buyer (the walk-through example, 10 Dec 2026). */
function task(over: Partial<AgentTask> = {}): AgentTask {
  return {
    agentId: "agt_6479aa4d756b4e92b2d1",
    name: "Geciken siparişler",
    owner: "AYSE",
    businessRev: 3,
    handoff: { id: "tpl_1", status: "new", sentBy: "AYSE", note: "Acil değil" },
    reads: [{ blockId: "b_read", name: "Geciken siparişler", text: "Vadesi 3 gün içinde dolan", fields: ["sipariş no", "satınalmacı"],
      clarifications: ["Teslim alınmamış: GR yok"], implKind: "none" }],
    developerPoints: [{ id: "p1", block: "b_mail", text: "Alıcı kim?" }],
    implKinds: { start: ["trigger"], sap_read: ["catalog_source", "class_method"], notify: ["notify"] },
    document: {
      // deliberately out of flow order: the screen follows the arrows
      blocks: [
        { id: "end", type: "end", business: { name: "Bitiş" }, implStatus: "ready" },
        { id: "b_mail", type: "notify", business: { name: "Satınalmacıya mail", text: "Satınalmacıya listeyi gönder" }, implStatus: "none" },
        { id: "start", type: "start", business: { name: "Başlangıç", text: "Her sabah 08:00" }, implStatus: "ready",
          impl: { kind: "trigger", config: {} } },
        { id: "b_read", type: "sap_read", business: { name: "Geciken siparişler", text: "Vadesi 3 gün içinde dolan" }, implStatus: "none" },
        { id: "n1", type: "note", business: { name: "Not" }, implStatus: "ready" },
      ],
      edges: [{ from: "start", to: "b_read" }, { from: "b_read", outcome: "found", to: "b_mail" }, { from: "b_mail", to: "end" }],
    },
    ...over,
  };
}

describe("Ajan modu", () => {
  it("follows the arrows from Başlangıç; Bitiş and Not are no steps", () => {
    expect(flowOrder(task()).map((b) => b.id)).toEqual(["start", "b_read", "b_mail", "end", "n1"]);
    expect(steps(task()).map((s) => s.key)).toEqual(["anla", "start", "b_read", "b_mail", "teslim"]);
  });

  it("opens on Anla until the request is taken, then on the first step not done", () => {
    expect(currentStep(steps(task()))).toBe("anla");
    const taken = task({ handoff: { id: "tpl_1", status: "taken", sentBy: "AYSE", takenBy: "MCELEN" } });
    expect(currentStep(steps(taken))).toBe("b_read");              // Başlangıç is ready already
    expect(nextStep(steps(taken), "b_read")).toBe("b_mail");
    expect(nextStep(steps(taken), "b_mail")).toBe("teslim");
  });

  it("an agent without a request (opened from Fiori) skips Anla", () => {
    expect(currentStep(steps(task({ handoff: null })))).toBe("b_read");
  });

  it("names the business class once per agent and the read's method in ABAP letters", () => {
    expect(businessClass(task())).toBe("YCL_MONX_A6479AA4D_V1");
    expect(businessClass(task()).length).toBeLessThanOrEqual(30);
    expect(readMethod({ id: "x", type: "sap_read", business: { name: "Geciken siparişler (açık)" } })).toBe("read_geciken_siparisler_acik");
    const known = task();
    known.document!.blocks.push({ id: "b2", type: "sap_action", business: {}, impl: { kind: "class_method", config: { class: "ycl_monx_a000123_v2" } } });
    expect(businessClass(known)).toBe("YCL_MONX_A000123_V2");
  });

  it("the read step asks for the method in one short sentence; the file carries the business words and the template", () => {
    const t = task();
    const read = steps(t).find((s) => s.key === "b_read")!;
    const p = stepPrompt(t, read);
    expect(p.message).toBe('"Geciken siparişler" okuması için YCL_MONX_A6479AA4D_V1 sınıfına read_geciken_siparisler metodunu yaz.');
    expect(p.file).toContain("Gereken bilgiler: sipariş no, satınalmacı");
    expect(p.file).toContain("Teslim alınmamış: GR yok");
    expect(p.file).toContain("1. Başlangıç · Başlangıç: Her sabah 08:00");
    expect(p.file).not.toContain("table_read kullan");
    const ws = stepWorkspace(t, read);
    expect(ws.files.map((f) => f.path)).toEqual(["ajan-adimi.md", "is-sinifi-sablonu.abap"]);
    expect(ws.files[1].content).toContain("INTERFACES yif_monx_agent_ops.");
  });

  it("other steps: the developer's open points go to the assistant, no class template", () => {
    const t = task();
    const mail = steps(t).find((s) => s.key === "b_mail")!;
    expect(stepPrompt(t, mail).file).toContain("- Alıcı kim?");
    expect(stepWorkspace(t, mail).files).toHaveLength(1);
  });
});

import { codeAgentFromMode, codeAgentOf, type AgentModeCodegen } from "./module-domain";

describe("Ajan modu > agent.py", () => {
  const gen: AgentModeCodegen = {
    agentId: "agt_6479aa4d756b4e92b2d1", name: "Geciken siparişler", owner: "AYSE",
    files: { "agent.py": "import monx\n# monx.agents.call(\"monx-dispatch-read\", ...)\n" },
    permissions: { sap_read: [], sap_actions: ["monx-dispatch-read"] },
    trigger: { type: "cron", schedule: "0 8 * * *" }, todo: [],
    spec: { schema: "monx.agent/1", name: "Geciken siparişler", nodes: [{ id: "start", type: "start" }], edges: [] },
  };

  it("writes a code agent with the generated agent.py, its permissions and the drawn agent's link", () => {
    const made = codeAgentFromMode(null, gen);
    const file = (p: string) => made.ws.files.find((f) => f.path === p)!.content;
    expect(made.ws.mode).toBe("agent");
    expect(file("agent.py")).toContain("monx-dispatch-read");
    expect(file("monx.agent.yaml")).toContain("monx-dispatch-read");
    expect(file("monx.agent.yaml")).toContain("fioriId: agt_6479aa4d756b4e92b2d1");
    expect(file("monx.agent.yaml")).toContain("0 8 * * *");
    expect(JSON.parse(file("design.json")).specFormat).toBe("monx.agent/1");   // a later version updates it the old way
    expect(codeAgentOf([made.ws], gen.agentId)).toBe(made.ws);
    expect(codeAgentOf([made.ws], "agt_other")).toBeUndefined();
  });

  it("with the request it keeps the handoff id, so Hazır and Yayımla reach the business user", () => {
    const t = { id: "tpl_1", title: "Geciken siparişler", description: "", trigger: "manual", schedule: "", event: "",
      note: "", sourceId: gen.agentId, status: "taken", sentBy: "AYSE", sentAt: "2026-12-10T08:00:00Z",
      takenBy: "MCELEN", takenAt: null, returnedNote: null } as any;
    const made = codeAgentFromMode(t, gen);
    const yaml = made.ws.files.find((f) => f.path === "monx.agent.yaml")!.content;
    expect(yaml).toContain("id: tpl_1");
    expect(yaml).toContain("fioriId: agt_6479aa4d756b4e92b2d1");
  });
});

describe("Ajan modu: adımlar arası bağ", () => {
  // Dumpları oku › HTML tablo oluştur › E-posta gönder (Mert3, 10 Dec 2026)
  const dumps: AgentTask = {
    agentId: "agt_2bca4413f2b544e3b0c6",
    document: {
      blocks: [
        { id: "start", type: "start", business: { name: "Her akşam 17:00" } },
        { id: "read", type: "sap_read", business: { name: "Dumpları oku" } },
        { id: "gen", type: "ai", business: { name: "HTML tablo oluştur" }, impl: { kind: "ai_task", config: { task: "summarize" } } },
        { id: "mail", type: "notify", business: { name: "E-posta gönder" } },
        { id: "end", type: "end", business: { name: "Bitiş" } },
      ],
      edges: [{ from: "start", to: "read" }, { from: "read", outcome: "found", to: "gen" }, { from: "read", outcome: "empty", to: "end" },
        { from: "gen", outcome: "result", to: "mail" }, { from: "gen", outcome: "low_confidence", to: "mail" }, { from: "mail", to: "end" }],
    },
  };

  it("finds the blocks before a step along the arrows, nearest first", () => {
    expect(earlierBlocks(dumps, "mail").map((b) => b.id)).toEqual(["gen", "read", "start"]);
    expect(earlierBlocks(dumps, "gen").map((b) => b.id)).toEqual(["read", "start"]);
  });

  it("offers the AI step's result to the mail text", () => {
    expect(earlierOutputs(dumps, "mail")).toEqual([{ label: "HTML tablo oluştur – sonucu", ref: "{{steps.gen.summary}}" }]);
  });

  it("shows the mail's own text and the result it sends apart", () => {
    const refs = ["{{steps.gen.summary}}"];
    expect(splitBody("Merhaba,\n\n{{steps.gen.summary}}", refs)).toEqual({ text: "Merhaba,", ref: "{{steps.gen.summary}}", inline: false });
    expect(splitBody("Merhaba,", refs)).toEqual({ text: "Merhaba,", ref: "", inline: false });
    expect(splitBody("Tablo: {{steps.gen.summary}} bitti", refs).inline).toBe(true);
    expect(joinBody("Merhaba,", "{{steps.gen.summary}}")).toBe("Merhaba,\n\n{{steps.gen.summary}}");
    expect(joinBody("Merhaba,", "")).toBe("Merhaba,");
  });

  it("writes a daily start time as cron and reads it back", () => {
    expect(dailyCron("17:00", false)).toBe("0 17 * * *");
    expect(dailyCron("08:30", true)).toBe("30 8 * * 1-5");
    expect(cronTime("30 8 * * 1-5")).toEqual({ time: "08:30", weekdays: true });
    expect(cronTime("*/5 * * * *")).toBeNull();
  });
});
