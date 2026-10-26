import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
await mkdir("extension/lib/browser", { recursive: true });
await mkdir("extension/lib/node", { recursive: true });
const tsconfigRaw = {
  compilerOptions: {
    experimentalDecorators: true,
    useDefineForClassFields: true,
  },
};
await build({
  entryPoints: ["extension/src/browser/module.tsx"],
  outfile: "extension/lib/browser/module.js",
  bundle: true,
  packages: "external",
  platform: "browser",
  format: "cjs",
  jsx: "automatic",
  sourcemap: true,
  target: "es2022",
  tsconfigRaw,
  loader: { ".css": "css", ".png": "dataurl" },
  banner: { js: 'require("./module.css");' },
});
await build({
  entryPoints: ["extension/src/node/module.ts"],
  outfile: "extension/lib/node/module.js",
  bundle: true,
  packages: "external",
  platform: "node",
  format: "cjs",
  sourcemap: true,
  target: "node24",
  tsconfigRaw,
});
const entries = [
  ["monx-auth", "common/protocol", "neutral"],
  ["monx-auth", "browser/module", "browser"],
  ["monx-auth", "node/module", "node"],
  ["monx-sap", "common/protocol", "neutral"],
  ["monx-sap", "browser/module", "browser"],
  ["monx-sap", "node/module", "node"],
  ["monx-ai", "common/protocol", "neutral"],
  ["monx-ai", "browser/bridge", "browser"],
  ["monx-ai", "browser/module", "browser"],
  ["monx-ai", "node/module", "node"],
  ["monx-agents", "browser/module", "browser"],
];
await Promise.all(
  entries.map(([name, path, platform]) =>
    build({
      entryPoints: [`extensions/${name}/src/${path}.ts`],
      outfile: `extensions/${name}/lib/${path}.js`,
      bundle: true,
      packages: "external",
      platform,
      format: "cjs",
      target: "es2022",
      tsconfigRaw,
      sourcemap: true,
    }),
  ),
);
