import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { serverEnvironment } from "./environment";

it("preserves literal OData $metadata and password dollar signs", async () => {
  const root = await mkdtemp(join(tmpdir(), "monx-env-"));
  try {
    await writeFile(
      join(root, ".env.local"),
      'MONX_TEST_ODATA=https://sap.example.test/$metadata?sap-client=100\nMONX_TEST_SECRET="test$literal"\n',
    );
    const result = serverEnvironment(root, "development");
    expect(result.MONX_TEST_ODATA).toBe(
      "https://sap.example.test/$metadata?sap-client=100",
    );
    expect(result.MONX_TEST_SECRET).toBe("test$literal");
  } finally {
    await unlink(join(root, ".env.local"));
    await rmdir(root);
  }
});
