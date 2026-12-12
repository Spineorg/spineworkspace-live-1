import { afterEach, describe, expect, it, vi } from "vitest";
import gateway from "./index";
import { resolveAuthHostBrowserRedirect } from "./auth-host-browser-entry";

afterEach(() => vi.unstubAllGlobals());

const context = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;
const deployment = (test = false) => {
  const suffix = test ? "test.spineworkspace.com" : "spineworkspace.com";
  return {
    ENVIRONMENT: test ? "test" : "prod",
    OAUTH_ISSUER: `https://auth.${suffix}`,
    OAUTH_RESOURCE: `https://mcp.${suffix}`,
    MCP_EXTERNAL_OAUTH_ENABLED: "true",
    MCP_OAUTH_REQUIRED: "true",
    GATEWAY_CONNECTOR_AUTH_SECRET: "routing-test-only",
    ALLOWED_ORIGINS: "https://spineworkspace.com",
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    MCP_CONNECTOR: { fetch: vi.fn(async () => Response.json({ forwarded: true })) },
  } as any;
};

const redirect = (href: string, method = "GET") => resolveAuthHostBrowserRedirect(new URL(href), method);

describe("auth host browser entry", () => {
  it.each([
    ["https://auth.spineworkspace.com/", "https://app.spineworkspace.com/login"],
    ["https://auth.spineworkspace.com/login", "https://app.spineworkspace.com/login"],
    ["https://auth.spineworkspace.com/login/", "https://app.spineworkspace.com/login"],
    ["https://auth.spineworkspace.com/sign-in", "https://app.spineworkspace.com/login"],
    ["https://auth.spineworkspace.com/signup", "https://app.spineworkspace.com/signup"],
    ["https://auth.test.spineworkspace.com/login", "https://app.test.spineworkspace.com/login"],
  ])("sends %s to the Workbench entry %s", (from, to) => {
    expect(redirect(from)).toBe(to);
  });

  it("keeps a same-origin relative next path", () => {
    expect(redirect("https://auth.spineworkspace.com/login?next=%2Fworkspace%2Fmy-work"))
      .toBe("https://app.spineworkspace.com/login?next=%2Fworkspace%2Fmy-work");
  });

  it.each(["https://evil.example/x", "//evil.example/x", "/\\evil.example", "javascript:alert(1)"])(
    "drops an unsafe next value %s",
    (next) => {
      expect(redirect(`https://auth.spineworkspace.com/login?next=${encodeURIComponent(next)}`))
        .toBe("https://app.spineworkspace.com/login");
    },
  );

  it.each([
    "https://auth.spineworkspace.com/oauth/authorize",
    "https://auth.spineworkspace.com/admin",
    "https://auth.evil.example/login",
    "https://auth.spineworkspace.com.evil.example/login",
  ])("does not redirect %s", (href) => {
    expect(redirect(href)).toBeNull();
  });

  it("ignores non-navigation methods", () => {
    expect(redirect("https://auth.spineworkspace.com/login", "POST")).toBeNull();
  });
});

describe("gateway auth host routing", () => {
  it.each([false, true])("redirects browser sign-in on the auth host (TEST=%s)", async (test) => {
    const env = deployment(test);
    const response = await gateway.fetch(new Request(`${env.OAUTH_ISSUER}/login`), env, context);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${env.OAUTH_ISSUER.replace("auth.", "app.")}/login`);
  });

  it("still serves OAuth discovery from the auth host", async () => {
    const env = deployment();
    const response = await gateway.fetch(
      new Request(`${env.OAUTH_ISSUER}/.well-known/oauth-authorization-server`), env, context,
    );
    expect(response.status).toBe(200);
    const body = await response.json() as { issuer: string };
    expect(body.issuer).toBe(env.OAUTH_ISSUER);
  });

  it("keeps unknown auth host paths closed", async () => {
    const env = deployment();
    const response = await gateway.fetch(new Request(`${env.OAUTH_ISSUER}/anything-else`), env, context);
    expect(response.status).toBe(404);
  });
});
