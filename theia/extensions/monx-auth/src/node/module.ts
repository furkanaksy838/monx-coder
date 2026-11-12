import { ContainerModule, inject, injectable } from "@theia/core/shared/inversify";
import { ConnectionContainerModule } from "@theia/core/lib/node/messaging/connection-container-module";
import { MainChannel } from "@theia/core/lib/node/messaging/default-messaging-service";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { MonxSession, MONX_SESSION_PATH } from "monx-auth/lib/common/protocol";
import { serverEnvironment } from "../../../../../server/environment";
import { identityMode, sessionFor, ssoEnabled } from "../../../../../server/sap-session";
// With MONX_SSO=1 the connection's user comes from its SAP session (cookie of the websocket handshake).
// Without it this is the development credential, deliberately not presented as SSO or Entra.
@injectable()
class ConnectionSession implements MonxSession {
  @inject(MainChannel) protected readonly channel!: unknown;
  private readonly connectionId = randomUUID();
  private readonly env = serverEnvironment(resolve(process.env.MONX_PROJECT_ROOT!), "development");
  async getContext() {
    const cookie = (this.channel as any)?.socket?.request?.headers?.cookie;
    const session = ssoEnabled(this.env) ? sessionFor(typeof cookie === "string" ? cookie : undefined) : undefined;
    return {
      connectionId: this.connectionId,
      ...identityMode(this.env),
      ...(session && !session.expired ? { user: session.user } : {}),
    };
  }
}
const sessions = ConnectionContainerModule.create(
  ({ bind, bindBackendService }) => {
    bind(MonxSession).to(ConnectionSession).inSingletonScope();
    bindBackendService(MONX_SESSION_PATH, MonxSession);
  },
);
export default new ContainerModule((bind) =>
  bind(ConnectionContainerModule).toConstantValue(sessions),
);
