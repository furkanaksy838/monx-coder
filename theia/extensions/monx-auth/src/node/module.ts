import { ContainerModule, injectable } from "@theia/core/shared/inversify";
import { ConnectionContainerModule } from "@theia/core/lib/node/messaging/connection-container-module";
import { randomUUID } from "node:crypto";
import { MonxSession, MONX_SESSION_PATH } from "monx-auth/lib/common/protocol";
// Development identity is deliberately not presented as Entra authentication.
@injectable()
class DevelopmentSession implements MonxSession {
  private readonly connectionId = randomUUID();
  async getContext() {
    return {
      connectionId: this.connectionId,
      authentication: "local-development" as const,
      sapIdentity: "development-credential" as const,
    };
  }
}
const sessions = ConnectionContainerModule.create(
  ({ bind, bindBackendService }) => {
    bind(MonxSession).to(DevelopmentSession).inSingletonScope();
    bindBackendService(MONX_SESSION_PATH, MonxSession);
  },
);
export default new ContainerModule((bind) =>
  bind(ConnectionContainerModule).toConstantValue(sessions),
);
