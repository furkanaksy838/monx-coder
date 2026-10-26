import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpServices } from "./http-services";
import { createWorkspace } from "./domain";

afterEach(() => vi.unstubAllGlobals());
describe("host HTTP boundary", () => {
  it("rejects cross-origin and protocol-relative backend addresses", () => {
    expect(() => createHttpServices("https://other.example/api")).toThrow();
    expect(() => createHttpServices("//other.example/api")).toThrow();
    expect(() => createHttpServices("/v1/dev?token=anything")).toThrow();
  });
  it("passes expected revision and same-origin session without adding credentials to DTOs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ revision: "r2" }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const workspace = createWorkspace();
    const result = await createHttpServices().saveWorkspace!(workspace, {
      expectedRevision: "r1",
      signal: new AbortController().signal,
    });
    expect(result.revision).toBe("r2");
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain(encodeURIComponent(workspace.id));
    expect(options.credentials).toBe("same-origin");
    expect(JSON.parse(options.body)).toEqual({
      workspace,
      expectedRevision: "r1",
    });
  });
  it("surfaces revision conflicts without echoing server payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("private server text", { status: 409 }),
        ),
    );
    await expect(
      createHttpServices().saveWorkspace!(createWorkspace(), {
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("sunucuda değişti");
  });
  it("rejects malformed test results instead of showing success", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({
              runId: "x",
              passed: -1,
              failed: 0,
              skipped: 0,
              summary: "done",
              diagnostics: [],
            }),
          ),
        ),
    );
    await expect(
      createHttpServices().test!(
        createWorkspace(),
        new AbortController().signal,
      ),
    ).rejects.toThrow("geçersiz test");
  });
  it("requires a real version digest in publication response", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ version: "1.0", digest: "not-a-digest" }),
          ),
        ),
    );
    await expect(
      createHttpServices().publish!({
        workspaceId: "w",
        expectedRevision: "r",
        releaseNote: "Sürüm açıklaması",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("SHA-256");
  });
});
