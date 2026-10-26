import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(
  process.execPath,
  [
    "--use-system-ca",
    resolve(app, "src-gen/backend/main.js"),
    "--hostname=127.0.0.1",
    `--port=${process.env.PORT || 3000}`,
  ],
  {
    cwd: app,
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      MONX_PROJECT_ROOT: resolve(app, ".."),
      THEIA_CONFIG_DIR: resolve(app, ".config"),
    },
  },
);
child.on("exit", (code) => process.exit(code || 0));
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
