/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 */
import { browserOptions, watch } from "./gen-esbuild.browser.mjs";
import { nodeOptions } from "./gen-esbuild.node.mjs";

import esbuild from "esbuild";
import { createRequire } from "node:module";
import { dirname } from "node:path";
const require = createRequire(import.meta.url);
// The Fiori source resolves UI5 from the parent project; all widgets must share
// Theia's React instance, including JSX runtimes and react-dom/client.
browserOptions.alias = {
  ...browserOptions.alias,
  "react-dom/server": require.resolve("react-dom/server.browser"),
  react: dirname(require.resolve("react/package.json")),
  "react-dom": dirname(require.resolve("react-dom/package.json")),
};
browserOptions.sourcemap = false;
nodeOptions.sourcemap = false;
// Do not let extension/tsconfig.json's type-check-only path mappings resolve
// compiled package imports back to TypeScript sources or duplicate DI classes.
browserOptions.tsconfigRaw={compilerOptions:{experimentalDecorators:true,useDefineForClassFields:true}};
nodeOptions.tsconfigRaw=browserOptions.tsconfigRaw;
browserOptions.target='es2022';

const browserContext = await esbuild.context(browserOptions);
const nodeContext = await esbuild.context(nodeOptions);

if (watch) {
  await Promise.all([browserContext.watch(), nodeContext.watch()]);
} else {
  try {
    await browserContext.rebuild();
    await browserContext.dispose();
    await nodeContext.rebuild();
    await nodeContext.dispose();
  } catch {
    process.exit(1);
  }
}
