import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { adapterSecretRefs, declaredSecretRefs, isKnownAdapter, resolveSecretRefs } from "./infisical";

const ADAPTERS = {
  adapters: [
    { id: "devin", requiredSecretRefs: ["DESCOPE_HOST_KEY_DEVIN"] },
    { id: "jules", requiredSecretRefs: ["JULES_API_KEY", "SHARED_REF"] },
    { id: "codex" },
  ],
};

const DECLARED = declaredSecretRefs(ADAPTERS);

function envWith(tokenValue = "st.test") {
  return {
    INFISICAL_TOKEN: { get: async () => tokenValue },
    INFISICAL_PROJECT_ID: "proj-1",
    INFISICAL_ENV: "prod",
  };
}

describe("declaredSecretRefs", () => {
  it("unions every adapter's requiredSecretRefs", () => {
    expect([...DECLARED].sort()).toEqual(["DESCOPE_HOST_KEY_DEVIN", "JULES_API_KEY", "SHARED_REF"]);
  });
});

describe("adapter scoping", () => {
  it("adapterSecretRefs returns only the named adapter's declared refs", () => {
    expect([...adapterSecretRefs(ADAPTERS, "devin")]).toEqual(["DESCOPE_HOST_KEY_DEVIN"]);
    expect(adapterSecretRefs(ADAPTERS, "devin").has("JULES_API_KEY")).toBe(false);
    expect(adapterSecretRefs(ADAPTERS, "nonexistent").size).toBe(0);
  });
  it("isKnownAdapter gates the registry", () => {
    expect(isKnownAdapter(ADAPTERS, "jules")).toBe(true);
    expect(isKnownAdapter(ADAPTERS, "aws")).toBe(false);
  });
});

describe("resolveSecretRefs", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("refuses refs not declared in host-adapters.json — before any vault call", async () => {
    const out = await resolveSecretRefs(envWith(), ["AWS_ROOT_KEY", "DESCOPE_HOST_KEY_DEVIN"], DECLARED);
    expect(out.refused).toEqual(["AWS_ROOT_KEY"]);
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the declared ref is fetched
  });

  it("returns missing when no token/project is bound (fail-safe, no values)", async () => {
    const out = await resolveSecretRefs({ INFISICAL_PROJECT_ID: "p" }, ["JULES_API_KEY"], DECLARED);
    expect(out.missing).toEqual(["JULES_API_KEY"]);
    expect(out.secrets).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves declared refs via the v3 raw-secrets endpoint", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ secret: { secretKey: "JULES_API_KEY", secretValue: "v-redacted" } }), { status: 200 })
    );
    const out = await resolveSecretRefs(envWith(), ["JULES_API_KEY"], DECLARED);
    expect(out.resolved).toEqual(["JULES_API_KEY"]);
    expect(out.secrets["JULES_API_KEY"]).toBe("v-redacted");
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/api/v3/secrets/raw/JULES_API_KEY");
    expect(url).toContain("workspaceId=proj-1");
    expect(url).toContain("environment=prod");
  });

  it("marks non-2xx refs as missing, keeps resolving the rest", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("nope", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ secret: { secretValue: "ok" } }), { status: 200 }));
    const out = await resolveSecretRefs(envWith(), ["DESCOPE_HOST_KEY_DEVIN", "SHARED_REF"], DECLARED);
    expect(out.missing).toEqual(["DESCOPE_HOST_KEY_DEVIN"]);
    expect(out.resolved).toEqual(["SHARED_REF"]);
  });
});
