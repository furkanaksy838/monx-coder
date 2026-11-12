import { ApplicationPackageManager } from "@theia/application-manager";
import { writeFile, readFile } from "node:fs/promises";
import {execFileSync} from 'node:child_process';
const manager = new ApplicationPackageManager({ projectPath: process.cwd() });
// AI chat depends on file-search, which brings process transitively. These
// modules must never enter the product, even when npm installs their sources.
const forbidden =
  /^@theia\/(?:terminal|process|task|debug|git|scm|plugin-ext|plugin-ext-vscode)\//;
const packages = manager.pck.extensionPackages.filter(
  (item) => !forbidden.test(`${item.name}/`),
);
Object.defineProperty(manager.pck, "extensionPackages", { value: packages });
const replaced = new Set([
  "@theia/file-search/lib/node/file-search-backend-module",
  "@theia/filesystem/lib/node/filesystem-backend-module",
  "@theia/filesystem/lib/node/download/file-download-backend-module",
  "@theia/workspace/lib/node/workspace-backend-module",
]);
for (const property of ["frontendModules", "backendModules"]) {
  const filtered = new Map(
    [...manager.pck[property]].filter(
      ([, path]) => !forbidden.test(path) && !replaced.has(path),
    ),
  );
  Object.defineProperty(manager.pck, property, { value: filtered });
}
// Production: minified bundles plus .gz copies, which Theia's backend serves to browsers that accept gzip.
// Users reach monX Coder over a home upload line (Tailscale Funnel): ~64 MB unminified took minutes to load.
// MONX_THEIA_DEV=1 builds the readable development bundle for debugging.
const development = process.env.MONX_THEIA_DEV === "1";
await manager.build(
  development ? ["--mode", "development", "--no-static-compression"] : ["--mode", "production"],
  { mode: development ? "development" : "production" },
);
const modules = [
  ...manager.pck.frontendModules.values(),
  ...manager.pck.backendModules.values(),
];
if (modules.some((path) => forbidden.test(path) || replaced.has(path)))
  throw new Error("MONX ürün modülü sınırı ihlal edildi.");
await writeFile(
  "lib/product-modules.json",
  JSON.stringify({ theia: "1.76.0", modules }, null, 2),
);
for (const file of ["src-gen/backend/main.js", "src-gen/frontend/index.js"]) {
  const source = await readFile(file, "utf8");
  if (
    /@theia\/(?:terminal|process|task|debug|git|scm|plugin-ext)(?:\/|['"])/.test(
      source,
    )
  )
    throw new Error(`Yasak modül üretildi: ${file}`);
}
console.log(
  "MONX ürün modülleri doğrulandı: terminal/process/task/debug/git/scm/plugin-ext yüklenmiyor.",
);
execFileSync(process.execPath,['--check','lib/frontend/bundle.js'],{stdio:'inherit'});
