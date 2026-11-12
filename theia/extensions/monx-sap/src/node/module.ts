import {
  ContainerModule,
  inject,
  injectable,
} from "@theia/core/shared/inversify";
import { ConnectionContainerModule } from "@theia/core/lib/node/messaging/connection-container-module";
import { MainChannel } from "@theia/core/lib/node/messaging/default-messaging-service";
import { ConnectionHandler, RpcConnectionHandler } from "@theia/core";
import { EncodingService } from "@theia/core/lib/common/encoding-service";
import { EnvVariablesServer } from "@theia/core/lib/common/env-variables";
import { EnvVariablesServerImpl } from "@theia/core/lib/node/env-variables/env-variables-server";
import URI from "@theia/core/lib/common/uri";
import { FileSystemProvider } from "@theia/filesystem/lib/common/files";
import {
  FileSystemProviderServer,
  remoteFileSystemPath,
  RemoteFileSystemProxyFactory,
} from "@theia/filesystem/lib/common/remote-file-system-provider";
import type { RemoteFileSystemClient } from "@theia/filesystem/lib/common/remote-file-system-provider";
import { FileSystemWatcherServer } from "@theia/filesystem/lib/common/filesystem-watcher-protocol";
import { DiskFileSystemProvider } from "@theia/filesystem/lib/node/disk-file-system-provider";
import { bindFileSystemPreferences } from "@theia/filesystem/lib/common/filesystem-preferences";
import {
  WorkspaceServer,
  workspacePath,
  bindWorkspacePreferences,
} from "@theia/workspace/lib/common";
import {
  FileSearchService,
  fileSearchServicePath,
} from "@theia/file-search/lib/common/file-search-service";
import { resolve, relative, isAbsolute } from "node:path";
import { createSapRepository } from "../../../../../server/sap-repository";
import { serverEnvironment } from "../../../../../server/environment";
import { currentSession, withRequestSession } from "../../../../../server/sap-session";
import { MonxSap, MONX_SAP_PATH } from "monx-sap/lib/common/protocol";
import { VirtualFiles } from "./virtual-files";

/**
 * The browser connection's SAP user. The session is looked up on every call from the cookie of the
 * connection's current socket (a reconnect brings a new socket), so an expired or ended session stops
 * at once. With MONX_SSO=1 a connection without a session never reaches SAP.
 */
@injectable()
class ConnectionIdentity {
  @inject(MainChannel) protected readonly channel!: unknown;
  private readonly env = serverEnvironment(resolve(process.env.MONX_PROJECT_ROOT!), "development");
  async run<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    // ReconnectableSocketChannel keeps the Socket.IO socket; its handshake request carries the cookies.
    const cookie = (this.channel as any)?.socket?.request?.headers?.cookie;
    const started = Date.now();
    let user = "-";
    // Outcome and SAP user only: no ticket, cookie or object content in the log.
    const trace = (outcome: string) =>
      console.log(`[monx] SAP Gezgini ${operation} (${user}) ${outcome} ${Date.now() - started} ms`);
    try {
      const result = await withRequestSession(this.env, typeof cookie === "string" ? cookie : undefined, () => {
        user = currentSession()?.user || "geliştirme kullanıcısı";
        return fn();
      });
      trace("ok");
      return result;
    } catch (e: any) {
      trace(e?.code === "SSO_REQUIRED" || e?.message === "SSO_REQUIRED" ? "oturum yok" : "hata");
      throw e;
    }
  }
}
@injectable()
class SapConnection implements MonxSap {
  @inject(VirtualFiles) protected readonly files!: VirtualFiles;
  @inject(ConnectionIdentity) protected readonly identity!: ConnectionIdentity;
  private readonly repository = createSapRepository(
    serverEnvironment(resolve(process.env.MONX_PROJECT_ROOT!), "development"),
  );
  async search(query: string, type: string) {
    return this.identity.run("arama", () =>
      this.repository.search(query, type, AbortSignal.timeout(30000)),
    );
  }
  async open(uri: string) {
    const workspace = await this.identity.run("açma", () =>
      this.repository.open(uri, AbortSignal.timeout(30000)),
    );
    this.files.adopt(workspace);
    return workspace;
  }
}
@injectable()
class VirtualWorkspace implements WorkspaceServer {
  async getMostRecentlyUsedWorkspace() {
    return "monx://workspace/";
  }
  async setMostRecentlyUsedWorkspace(uri: string) {
    if (uri !== "" && uri !== "monx://workspace/" && uri !== "monx://workspace")
      throw new Error("Yerel çalışma alanları kapalı.");
  }
  async removeRecentWorkspace() {}
  async getRecentWorkspaces() {
    return ["monx://workspace/"];
  }
}
@injectable()
class VirtualSearch implements FileSearchService {
  @inject(VirtualFiles) protected readonly files!: VirtualFiles;
  async find(query: string, options: FileSearchService.Options) {
    return this.files
      .uris()
      .filter((uri) =>
        uri.toLowerCase().includes(query.toLowerCase().replaceAll("*", "")),
      )
      .slice(0, Math.min(options?.limit || 40, 100));
  }
}
// Internal Theia preferences are the only disk consumer. No disk provider is
// registered with the remote file service or the browser.
@injectable()
class InternalPreferencesDisk extends DiskFileSystemProvider {
  protected toFilePath(uri: URI): string {
    const path = super.toFilePath(uri),
      root = resolve(process.env.THEIA_CONFIG_DIR!);
    const rel = relative(root, path);
    if (
      rel === ".." ||
      rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) ||
      isAbsolute(rel)
    )
      throw new Error("Theia tercih klasörü dışına erişim kapalı.");
    return path;
  }
}
@injectable()
class RestrictedEnvironment extends EnvVariablesServerImpl {
  async getVariables() {
    return [];
  }
  async getValue() {
    return undefined;
  }
  async getDrives() {
    return [];
  }
  async getHomeDirUri() {
    return "monx://workspace/";
  }
  async getExecPath() {
    return "";
  }
}
const connection = ConnectionContainerModule.create(
  ({ bind, bindBackendService }) => {
    bind(ConnectionIdentity).toSelf().inSingletonScope();
    bind(VirtualFiles).toSelf().inSingletonScope();
    bind(FileSystemProvider).toService(VirtualFiles);
    bind(SapConnection).toSelf().inSingletonScope();
    bind(MonxSap).toService(SapConnection);
    bindBackendService(MONX_SAP_PATH, MonxSap);
    bind(WorkspaceServer).to(VirtualWorkspace).inSingletonScope();
    bindBackendService(workspacePath, WorkspaceServer);
    bind(FileSearchService).to(VirtualSearch).inSingletonScope();
    bindBackendService(fileSearchServicePath, FileSearchService);
    bind(FileSystemProviderServer).toSelf().inSingletonScope();
    bind(ConnectionHandler)
      .toDynamicValue(
        (ctx) =>
          new RpcConnectionHandler<RemoteFileSystemClient>(
            remoteFileSystemPath,
            (client) => {
              const server = ctx.container.get(FileSystemProviderServer);
              server.setClient(client);
              client.onDidCloseConnection(() => {
                server.dispose();
                ctx.container.get(VirtualFiles).dispose();
              });
              return server;
            },
            RemoteFileSystemProxyFactory,
          ),
      )
      .inSingletonScope();
  },
);
export default new ContainerModule((bind, unbind, isBound, rebind) => {
  bind(EncodingService).toSelf().inSingletonScope();
  bind(FileSystemWatcherServer).toConstantValue({
    setClient() {},
    dispose() {},
    async watchFileChanges() {
      return 0;
    },
    async unwatchFileChanges() {},
  });
  bind(DiskFileSystemProvider).to(InternalPreferencesDisk).inSingletonScope();
  rebind(EnvVariablesServer).to(RestrictedEnvironment).inSingletonScope();
  bindFileSystemPreferences(bind);
  bindWorkspacePreferences(bind);
  bind(ConnectionContainerModule).toConstantValue(connection);
});
