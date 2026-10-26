import "reflect-metadata";
import { describe, it, expect } from "vitest";
import URI from "@theia/core/lib/common/uri";
import { VirtualFiles } from "./virtual-files";
import type { Workspace } from "../../../../../src/contracts";
const workspace: Workspace = {
  schemaVersion: 1,
  id: "a-private-object",
  name: "Source",
  mode: "sap",
  files: [
    {
      path: "source.abap",
      content: "REPORT z_connection_scope.",
      language: "abap",
    },
  ],
};
describe("Theia connection-owned SAP filesystem", () => {
  it("keeps one connection’s opened source outside the other connection", async () => {
    const first = new VirtualFiles(),
      second = new VirtualFiles();
    first.adopt(workspace);
    const uri = new URI("monx://workspace/a-private-object/source.abap");
    expect(new TextDecoder().decode(await first.readFile(uri))).toBe(
      workspace.files[0].content,
    );
    await expect(second.readFile(uri)).rejects.toMatchObject({
      code: "EntryNotFound",
    });
    first.dispose();
    second.dispose();
  });
  it("rejects disk URIs and prevents writes to SAP snapshots", async () => {
    const files = new VirtualFiles();
    await expect(
      files.readFile(new URI("file:///C:/private/.env.local")),
    ).rejects.toMatchObject({ code: "NoPermissions" });
    await expect(
      files.readFile(new URI("monx://another-connection/source.abap")),
    ).rejects.toMatchObject({ code: "NoPermissions" });
    await expect(files.writeFile()).rejects.toMatchObject({
      code: "NoPermissions",
    });
    files.dispose();
  });
});
