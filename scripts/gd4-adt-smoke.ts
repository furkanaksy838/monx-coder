/**
 * Geliştirici devri GD-4: ADT smoke on the development system (MBP-100), local package $TMP, no request.
 * The platform skeleton is written and activated, one method body (merged by the brain, devplan.merge_body) is checked
 * without saving and written, the local test class goes to the testclasses include, the class is read back, then
 * deleted. Usage: npx vite-node scripts/gd4-adt-smoke.ts <gd4.json>
 */
import { readFileSync } from "node:fs";
import { createSapRepository } from "../server/sap-repository.ts";

function loadEnv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const plan = JSON.parse(readFileSync(process.argv[2], "utf-8")) as
  { cls: string; skeleton: string; merged: string; test: string };
const repo = createSapRepository({ ...process.env, ...loadEnv(".env.local"), MONX_SSO: "0" });   // the dev credential, not a browser session
const signal = () => AbortSignal.timeout(180_000);
const uri = `/sap/bc/adt/oo/classes/${plan.cls.toLowerCase()}`;
const step = (name: string, ok: boolean, detail: unknown = "") =>
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? " · " + JSON.stringify(detail).slice(0, 300) : ""}`);

async function main() {
  let created = false;
  try {
    const before = await repo.classInfo(plan.cls, signal());
    step("sınıf SAP'de yok (ad kontrolü)", !before.exists, before.exists ? before.package : "");
    if (before.exists) return;
    // 5. the skeleton: the whole class, every method declared, empty bodies
    const sk = await repo.applyObjects({ objects: [{ seq: 1, type: "CLAS", name: plan.cls, kind: "N", package: "$TMP",
      title: "monX GD-4 duman testi", source: plan.skeleton, request: "" }], activate: true }, signal());
    created = true;
    const skOk = sk.results.every((r) => r.ok && !r.errors.length) && sk.activated;
    step("iskelet yazıldı ve etkinleştirildi", skOk, skOk ? "" : { results: sk.results, act: sk.activationErrors });
    if (!skOk) return;
    // 6. one method: the brain merged the body; ADT checks it without saving
    const check = await repo.syntaxCheck({ uri, sourceUri: `${uri}/source/main`, source: plan.merged }, signal());
    const errors = check.filter((m: any) => m.severity === "error");
    step("gövde kaydetmeden kontrol edildi", !errors.length, errors.slice(0, 3));
    if (errors.length) return;
    const body = await repo.applyObjects({ objects: [{ seq: 1, type: "CLAS", name: plan.cls, kind: "E", package: "$TMP",
      title: "monX GD-4 duman testi", source: plan.merged, request: "" }], activate: true }, signal());
    const bodyOk = body.results.every((r) => r.ok && !r.errors.length) && body.activated;
    step("gövde yazıldı ve etkinleştirildi", bodyOk, bodyOk ? "" : { results: body.results, act: body.activationErrors });
    if (!bodyOk) return;
    // quality: the test class in its own include
    const t = await repo.writeTestClasses({ name: plan.cls, source: plan.test, request: "" }, signal());
    step("test sınıfı testclasses include'una yazıldı", t.ok, t.errors);
    const after = await repo.classInfo(plan.cls, signal());
    step("sınıf etkin ve gövde SAP'de", after.active && /FROM snap/i.test(after.source),
      { active: after.active, package: after.package });
    step("test sınıfı ana kodda değil", !/FOR TESTING/i.test(after.source));
    const unit = await repo.unitRun({ uri }, signal()).catch((e: any) => ({ error: String(e?.message || e) }));
    step("ABAP Unit çalıştı", !("error" in unit), unit);
  } catch (e: any) {
    step("beklenmeyen hata", false, String(e?.message || e));
  } finally {
    if (created) {
      const back = await repo.takeBack({ objects: [{ seq: 1, type: "CLAS", name: plan.cls, action: "CREATED", request: "",
        old: "" }] }, signal()).catch((e: any) => ({ error: String(e?.message || e) }));
      const gone = !(await repo.classInfo(plan.cls, signal())).exists;
      step("test sınıfı silindi", gone, gone ? "" : back);
    }
  }
}
main();
