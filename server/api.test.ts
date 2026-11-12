import { afterEach, describe, it, expect, vi } from "vitest";
import { checkConnections, parseMetadata } from "./api";
afterEach(() => vi.unstubAllGlobals());
describe("OData schema inspection", () => {
  it("uses entity/property/key names from returned EDMX instead of invented fields", () => {
    const result = parseMetadata(
      '<edmx:Edmx xmlns:edmx="urn:edmx"><edmx:DataServices><Schema Namespace="N"><EntityType Name="Thing"><Key><PropertyRef Name="Action"/></Key><Property Name="Action" Type="Edm.String"/><Property Name="Data" Type="Edm.String"/></EntityType><EntityContainer Name="C"><EntitySet Name="Things" EntityType="N.Thing"/></EntityContainer></Schema></edmx:DataServices></edmx:Edmx>',
    );
    expect(result).toEqual([
      {
        name: "Things",
        entityType: "N.Thing",
        keys: ["Action"],
        properties: [
          { name: "Action", type: "Edm.String" },
          { name: "Data", type: "Edm.String" },
        ],
      },
    ]);
  });
  it("refuses HTML login pages or invalid metadata", () => {
    expect(() => parseMetadata("<html><body>Login</body></html>")).toThrow(
      /EDMX/,
    );
  });
});
describe("real connection checks", () => {
  const env = {
    SAP_ODATA_METADATA_URL: "https://sap.example.test/metadata",
  };
  it("does not report a configured provider as connected when TLS or authentication fails", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith("https://sap.example.test"))
        throw Object.assign(new Error("fetch failed"), {
          cause: { code: "ERR_TLS_CERT_ALTNAME_INVALID" },
        });
      return new Response("private provider error", { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await checkConnections(env, new AbortController().signal);
    expect(result.sap.state).toBe("error");
    expect(result.sap.message).toContain("sertifikasının adı");
    // The monX brain is reached through the same SAP, so the same TLS failure is reported.
    expect(result.ai.state).toBe("error");
    expect(result.ai.message).toContain("sertifikasının adı");
    expect(JSON.stringify(result)).not.toContain("private provider error");
    for (const [, options] of fetchMock.mock.calls)
      expect(options.redirect).toBe("error");
  });
  it("requires actual valid EDMX and model content before reporting success", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(
          async (url: string) =>
            new Response(
              String(url).includes("/sap/bc/ymonx/")
                ? JSON.stringify({ user: "TEST", features: ["chat"] })
                : '<Edmx><DataServices><Schema Namespace="N"><EntityContainer Name="C"/></Schema></DataServices></Edmx>',
              { status: 200 },
            ),
        ),
    );
    const result = await checkConnections(env, new AbortController().signal);
    expect(result.sap.state).toBe("connected");
    expect(result.ai.state).toBe("connected");
    expect(result.ai.checkedAt).toMatch(/^\d{4}-/);
  });
  it("does not send requests when provider settings are absent", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await checkConnections({}, new AbortController().signal);
    expect(result.sap.state).toBe("unconfigured");
    expect(result.ai.state).toBe("unconfigured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
