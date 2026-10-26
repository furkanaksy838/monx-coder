import { ContainerModule, injectable } from "@theia/core/shared/inversify";
import type { Application } from "express";
import { BackendApplicationContribution } from "@theia/core/lib/node/backend-application";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { createApi } from "../../../../server/api";
import { serverEnvironment } from "../../../../server/environment";

@injectable()
class MonxBackend implements BackendApplicationContribution {
  configure(app: Application): void {
    if (!process.env.MONX_PROJECT_ROOT)
      throw new Error(
        "MONX_PROJECT_ROOT gerekli; npm start komutuyla başlatın.",
      );
    const root = resolve(process.env.MONX_PROJECT_ROOT);
    app.get("/api/monx/runtime", (_req, res) =>
      res.json({
        framework: "Eclipse Theia",
        workspaceFingerprint: createHash("sha256")
          .update(process.platform === "win32" ? root.toLowerCase() : root)
          .digest("hex")
          .slice(0, 16),
        version: "1.76.0",
        extensions: [
          "monx-auth",
          "monx-sap",
          "monx-ai",
          "monx-agents",
          "monx-branding",
        ],
        editor: "MonacoEditorProvider",
        chat: "Theia AI",
        storage: "local-server-development",
        authentication: "local-development",
        productionReady: false,
        sapWrites: false,
      }),
    );
    app.use(createApi(serverEnvironment(root, "development"), root));
  }
}
export default new ContainerModule((bind) => {
  bind(MonxBackend).toSelf().inSingletonScope();
  bind(BackendApplicationContribution).toService(MonxBackend);
});
