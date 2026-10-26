import { createHash, randomUUID } from "node:crypto";
import type { Workspace } from "../src/contracts.ts";
import { createODataClient, ODataActionError } from "./odata-client.ts";
import { normalizeSource } from "../src/domain.ts";

/** Enhancements are reached through the YMINRA OData handler, not ADT. */
export const ENHO_URI = "enho:";
const ENHO_NAME = /^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/;


export function sourceHash(source: string) {
  return createHash("sha256").update(normalizeSource(source)).digest("hex");
}
function sapMessage(error: unknown) {
  if (!(error instanceof ODataActionError)) return undefined;
  const raw = error.message.replace(/^SAP işlemi reddetti \(Rc=\d+\): /, "");
  try {
    const parsed = JSON.parse(raw);
    const summary = [parsed.summary, ...(parsed.errors ?? []).map((e: any) => e?.summary)]
      .filter((item) => typeof item === "string" && item)
      .join(" · ");
    if (summary) return summary.slice(0, 1500);
  } catch {}
  return raw.slice(0, 1500);
}
export function enhancementError(error: unknown) {
  const message = sapMessage(error);
  return message ? `SAP enhancement işlemi reddetti: ${message}` : undefined;
}

export function createEnhancementRepository(env: Record<string, string | undefined>) {
  const call = createODataClient(env);
  async function readHooks(name: string, signal: AbortSignal) {
    const { result } = await call("read_enho", { object_name: name }, signal);
    if (result?.tool_type !== "HOOK_IMPL")
      throw new Error(
        `Bu enhancement türü (${result?.tool_type || "bilinmiyor"}) yazma için desteklenmiyor; yalnız HOOK_IMPL açılabilir.`,
      );
    const hooks = (Array.isArray(result.hooks) ? result.hooks : []).filter(
      (hook: any) => typeof hook?.full_name === "string" && hook.full_name,
    );
    if (!hooks.length) throw new Error("Bu enhancement içinde düzenlenebilir kod öğesi bulunamadı.");
    return { result, hooks };
  }
  function checkName(name: string) {
    const upper = name.trim().toUpperCase();
    if (!ENHO_NAME.test(upper)) throw new Error("Geçersiz enhancement adı.");
    return upper;
  }
  return {
    async open(uri: string, signal: AbortSignal): Promise<Workspace> {
      // ADT search issues `enho:NAME?package=PKG`; the package only decides
      // whether the UI asks for a transport, SAP enforces it either way.
      const [rawName, query = ""] = uri.slice(ENHO_URI.length).split("?");
      const name = checkName(rawName);
      const packageName = new URLSearchParams(query).get("package")?.toUpperCase() || "";
      const { result, hooks } = await readHooks(name, signal);
      const safe = name.replace(/[^A-Za-z0-9_]/g, "_");
      const files = hooks.map((hook: any, index: number) => ({
        path: hooks.length === 1 ? `${safe}.abap` : `${safe}_${index + 1}.abap`,
        language: "abap" as const,
        content: String(hook.source ?? ""),
      }));
      return {
        schemaVersion: 1,
        id: randomUUID(),
        name,
        mode: "sap",
        files: [
          ...files,
          {
            path: "sap-object.json",
            language: "json",
            content: JSON.stringify(
              {
                kind: "ENHO",
                name,
                packageName: /^[A-Z0-9_$\/]{0,30}$/.test(packageName) ? packageName : "",
                spot: result.spot || "",
                hostProgram: result.orig_program || hooks[0].programname || "",
                hooks: hooks.map((hook: any, index: number) => ({
                  path: files[index].path,
                  fullName: hook.full_name,
                  programName: hook.programname || "",
                  baselineHash: sourceHash(String(hook.source ?? "")),
                })),
                importedAt: new Date().toISOString(),
                sourceAccess: "enhancement-write",
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  };
}
