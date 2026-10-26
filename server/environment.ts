import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

/** SAP URLs and passwords are literals; `$metadata` must never be expanded. */
export function serverEnvironment(root: string, mode: string) {
  const env: Record<string, string | undefined> = {};
  for (const name of [
    ".env",
    ".env.local",
    `.env.${mode}`,
    `.env.${mode}.local`,
  ]) {
    const path = resolve(root, name);
    if (existsSync(path))
      Object.assign(env, parseEnv(readFileSync(path, "utf8")));
  }
  return { ...env, ...process.env };
}
