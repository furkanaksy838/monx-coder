import { injectable } from "@theia/core/shared/inversify";
import { Disposable, Emitter, Event } from "@theia/core";
import URI from "@theia/core/lib/common/uri";
import {
  FileType,
  FileSystemProviderError,
  FileSystemProviderErrorCode,
} from "@theia/filesystem/lib/common/files";
import type {
  FileChange,
  FileSystemProvider,
  Stat,
} from "@theia/filesystem/lib/common/files";
import type { Workspace } from "../../../../../src/contracts";

/** Connection-owned, read-only SAP snapshots. No host filesystem access. */
@injectable()
export class VirtualFiles implements FileSystemProvider {
  readonly capabilities = 2 | 1024 | 2048; // FileReadWrite | PathCaseSensitive | Readonly
  readonly onDidChangeCapabilities = Event.None;
  readonly onFileWatchError = Event.None;
  private readonly changes = new Emitter<readonly FileChange[]>();
  readonly onDidChangeFile = this.changes.event;
  private readonly files = new Map<string, Uint8Array>();
  private readonly created = Date.now();
  constructor() {
    this.files.set(
      "/README.md",
      new TextEncoder().encode(
        "MONX sanal SAP çalışma alanı. SAP Gezgini ile bir nesne açın. Kaynaklar bu bağlantının belleğinde tutulur; yerel disk açılmaz.",
      ),
    );
  }
  private path(uri: URI): string {
    if (
      uri.scheme !== "monx" ||
      uri.authority !== "workspace" ||
      uri.query ||
      uri.fragment ||
      uri.path
        .toString()
        .split("/")
        .some((p) => p === "..")
    )
      throw new FileSystemProviderError(
        "Yalnız bu bağlantının monx://workspace dosyaları açılabilir.",
        FileSystemProviderErrorCode.NoPermissions,
      );
    return uri.path.toString().replace(/\/$/, "") || "/";
  }
  adopt(workspace: Workspace): void {
    const changes: FileChange[] = [];
    for (const file of workspace.files) {
      const path = `/${encodeURIComponent(workspace.id)}/${file.path}`;
      this.files.set(path, new TextEncoder().encode(file.content));
      changes.push({ resource: new URI(`monx://workspace${path}`), type: 1 });
    }
    this.changes.fire(changes);
  }
  uris(): string[] {
    return [...this.files.keys()].map((path) => `monx://workspace${path}`);
  }
  async stat(uri: URI): Promise<Stat> {
    const path = this.path(uri),
      file = this.files.get(path);
    if (file)
      return {
        type: FileType.File,
        ctime: this.created,
        mtime: this.created,
        size: file.byteLength,
      };
    if (
      path === "/" ||
      [...this.files.keys()].some((key) => key.startsWith(`${path}/`))
    )
      return {
        type: FileType.Directory,
        ctime: this.created,
        mtime: this.created,
        size: 0,
      };
    throw new FileSystemProviderError(
      "Sanal dosya bulunamadı.",
      FileSystemProviderErrorCode.FileNotFound,
    );
  }
  async readFile(uri: URI): Promise<Uint8Array> {
    const file = this.files.get(this.path(uri));
    if (!file)
      throw new FileSystemProviderError(
        "Sanal dosya bulunamadı.",
        FileSystemProviderErrorCode.FileNotFound,
      );
    return file.slice();
  }
  async readdir(uri: URI): Promise<[string, FileType][]> {
    const path = this.path(uri);
    await this.stat(uri);
    const prefix = path === "/" ? "/" : `${path}/`;
    const entries = new Map<string, FileType>();
    for (const key of this.files.keys())
      if (key.startsWith(prefix)) {
        const rest = key.slice(prefix.length);
        const [name, ...parts] = rest.split("/");
        if (name)
          entries.set(name, parts.length ? FileType.Directory : FileType.File);
      }
    return [...entries];
  }
  private denied(): never {
    throw new FileSystemProviderError(
      "Bu sağlayıcı SAP kaynaklarını salt okunur açar. SAP kaydı ayrı onaylı işlem gerektirir.",
      FileSystemProviderErrorCode.NoPermissions,
    );
  }
  async writeFile(): Promise<void> {
    this.denied();
  }
  async mkdir(): Promise<void> {
    this.denied();
  }
  async delete(): Promise<void> {
    this.denied();
  }
  async rename(): Promise<void> {
    this.denied();
  }
  watch(): Disposable {
    return Disposable.NULL;
  }
  dispose(): void {
    this.files.clear();
    this.changes.dispose();
  }
}
