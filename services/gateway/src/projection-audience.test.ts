import { describe, expect, it } from "vitest";
import { AudienceResolver, projectionAuthorityPorts, type Env } from "./index";
import { configuredProjectionAudience } from "./projection-audience";

const CS = "https://cs.preview.example";
const TAM = "https://tam.preview.example";
const config = { ENVIRONMENT: "test", ALLOWED_ORIGINS: `${CS}, ${TAM}, http://localhost:3099` };
const identity = { tenantId: "tenant-fixture", workspaceId: "workspace-fixture", principalId: "person-fixture" };

describe("configured frontend projection audiences", () => {
  it.each([CS, TAM])("admits the exact configured origin %s through the serving resolver", async (origin) => {
    const ports = projectionAuthorityPorts(config as Env, origin);
    expect(await ports.audience.resolve(identity)).toEqual({ hostname: new URL(origin).hostname });
  });

  it.each([
    "https://unregistered.preview.example", `${CS}.attacker.test`, `${CS}:444`,
    "http://cs.preview.example", `${CS}/page`, `${CS}/`, `${CS}?next=evil`,
    "https://person@cs.preview.example", "null", "", "invalid",
  ])("rejects the unregistered or malformed origin %s", (origin) => {
    expect(configuredProjectionAudience(origin, config)).toBeNull();
  });

  it("does not turn wildcard or malformed configuration into a grant", () => {
    expect(configuredProjectionAudience(CS, { ALLOWED_ORIGINS: "*,https://*.preview.example,https://cs.preview.example/page" })).toBeNull();
    expect(configuredProjectionAudience(CS, {})).toBeNull();
  });

  it("permits an explicitly registered local origin only outside production", () => {
    expect(configuredProjectionAudience("http://localhost:3099", config)).toEqual({ hostname: "localhost" });
    for (const environment of ["production", "prod", undefined]) {
      expect(configuredProjectionAudience("http://localhost:3099", { ...config, ENVIRONMENT: environment })).toBeNull();
    }
  });

  it("keeps server calls on the Gateway audience and does not accept host headers as registration", async () => {
    const ports = projectionAuthorityPorts(config as Env);
    expect(await ports.audience.resolve(identity)).toEqual({ hostname: "gateway.spineworkspace.com" });
    expect(await projectionAuthorityPorts(config as Env, "").audience.resolve(identity)).toBeNull();
    const resolver = new AudienceResolver({} as ExecutionContext, config as Env);
    const response = await resolver.fetch(new Request("https://attacker.test/resolve", {
      method: "POST", headers: { host: "attacker.test", "x-request-origin": "https://attacker.test" }, body: JSON.stringify(identity),
    }));
    expect(await response.json()).toBeNull();
  });
});
