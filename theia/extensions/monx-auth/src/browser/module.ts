import { ContainerModule } from "@theia/core/shared/inversify";
import { WebSocketConnectionProvider } from "@theia/core/lib/browser/messaging/ws-connection-provider";
import { MonxSession, MONX_SESSION_PATH } from "monx-auth/lib/common/protocol";
export default new ContainerModule((bind) => {
  bind(MonxSession)
    .toDynamicValue((ctx) =>
      WebSocketConnectionProvider.createProxy(ctx.container, MONX_SESSION_PATH),
    )
    .inSingletonScope();
});
