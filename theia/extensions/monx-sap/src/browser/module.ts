import { ContainerModule, injectable } from "@theia/core/shared/inversify";
import { WebSocketConnectionProvider } from "@theia/core/lib/browser/messaging/ws-connection-provider";
import { RemoteFileServiceContribution } from "@theia/filesystem/lib/browser/remote-file-service-contribution";
import type { FileService } from "@theia/filesystem/lib/browser/file-service";
import { MonxSap, MONX_SAP_PATH } from "monx-sap/lib/common/protocol";
@injectable()
class VirtualFiles extends RemoteFileServiceContribution {
  registerFileSystemProviders(service: FileService): void {
    const ready = this.provider.ready.then(() =>
      service.registerProvider("monx", this.provider),
    );
    service.onWillActivateFileSystemProvider((event) => {
      if (event.scheme === "monx") event.waitUntil(ready);
    });
  }
}
export default new ContainerModule((bind, unbind, isBound, rebind) => {
  rebind(RemoteFileServiceContribution).to(VirtualFiles).inSingletonScope();
  bind(MonxSap)
    .toDynamicValue((ctx) =>
      WebSocketConnectionProvider.createProxy(ctx.container, MONX_SAP_PATH),
    )
    .inSingletonScope();
});
