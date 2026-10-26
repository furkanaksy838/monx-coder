import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  app = resolve(root, "theia");
const fingerprint = createHash("sha256")
  .update(process.platform === "win32" ? root.toLowerCase() : root)
  .digest("hex")
  .slice(0, 16);
const children = [];
async function inspect(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/monx/runtime`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok ? await response.json() : { occupied: true };
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") return undefined;
    throw new Error(
      `${port} portundaki uygulama doğrulanamadı; başka bir projeye bağlanılmadı.`,
    );
  }
}
function matches(runtime) {
  return (
    runtime?.framework === "Eclipse Theia" &&
    runtime.workspaceFingerprint === fingerprint
  );
}
function stop() {
  for (const child of children) if (child.exitCode === null) child.kill();
}
function launch(args, cwd, env = process.env) {
  const child = spawn(process.execPath, ["--use-system-ca", ...args], {
    cwd,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(error.message);
    stop();
    process.exitCode = 1;
  });
  child.on("exit", (code) => {
    if (code) {
      stop();
      process.exitCode = code;
    }
  });
  return child;
}
process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});
try {
  const backend = await inspect(3000);
  if (backend && !matches(backend))
    throw new Error(
      "3000 portu bu proje için doğrulanamadı. Diğer uygulama durdurulmadı.",
    );
  if (!backend) {
    if (!existsSync(resolve(app, "lib/frontend/bundle.js")))
      throw new Error(
        "Önce theia klasöründe npm ci ve npm run build çalıştırın.",
      );
    launch(
      [
        resolve(app, "src-gen/backend/main.js"),
        "--hostname=127.0.0.1",
        "--port=3000",
      ],
      app,
      {
        ...process.env,
        MONX_PROJECT_ROOT: root,
        THEIA_CONFIG_DIR: resolve(app, ".config"),
      },
    );
    let ready = false;
    for (let attempt = 0; attempt < 480; attempt++) {
      await delay(250);
      if (matches(await inspect(3000))) {
        ready = true;
        break;
      }
    }
    if (!ready) throw new Error("Theia başlatılamadı.");
  }
  const frontend = await inspect(5174);
  if (frontend && !matches(frontend))
    throw new Error(
      "5174 portu başka bir uygulamaya ait; uygulama durdurulmadı.",
    );
  if (!frontend)
    launch(
      [resolve(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1"],
      root,
    );
  console.log(
    "monX Coder · gerçek Theia: http://127.0.0.1:5174/ (doğrudan backend: http://127.0.0.1:3000/)",
  );
} catch (error) {
  console.error(error.message);
  stop();
  process.exitCode = 1;
}
