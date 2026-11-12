import { ContainerModule, inject, injectable } from "@theia/core/shared/inversify";
import type { Application } from "express";
import {
  BackendApplicationContribution,
  EarlyExpressMiddleware,
} from "@theia/core/lib/node/backend-application";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { createApi } from "../../../../server/api";
import { serverEnvironment } from "../../../../server/environment";
import { identityMode } from "../../../../server/sap-session";

@injectable()
class MonxBackend implements BackendApplicationContribution {
  @inject(EarlyExpressMiddleware)
  protected readonly early!: EarlyExpressMiddleware;

  // The monX API (and its SSO gate on "/") must run before Theia serves index.html and static files
  initialize(): void {
    if (!process.env.MONX_PROJECT_ROOT)
      throw new Error(
        "MONX_PROJECT_ROOT gerekli; npm start komutuyla başlatın.",
      );
    const root = resolve(process.env.MONX_PROJECT_ROOT);
    this.early.handlers.push(createApi(serverEnvironment(root, "development"), root));
  }

  configure(app: Application): void {
    const root = resolve(process.env.MONX_PROJECT_ROOT!);
    const identity = identityMode(serverEnvironment(root, "development"));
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
        storage: "local-server-per-user",
        // SSO: every user signs in through SAP (launch ticket) and reaches SAP in their own session
        authentication: identity.authentication,
        sapIdentity: identity.sapIdentity,
        productionReady: false,
        sapWrites: false,
      }),
    );
  }
}
export default new ContainerModule((bind) => {
  bind(MonxBackend).toSelf().inSingletonScope();
  bind(BackendApplicationContribution).toService(MonxBackend);
});
