import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withAllowlistedCors } from "./cors-policy";
import gateway from "./index";

const ALLOWED = "https://account-success.test.spineworkspace.com";
const FOREIGN = "https://evil.example";

function env(overrides: Record<string, unknown> = {}) {
  return {
    ALLOWED_ORIGINS: `${ALLOWED},http://localhost:3099`,
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    SESSIONS: { get: vi.fn(async () => null), put: vi.fn(async () => undefined) },
    TENANTS: { fetch: vi.fn(async () => new Response("{}", { status: 404 })) },
    ...overrides,
  } as any;
}
const ctx = { waitUntil() {}, passThroughOnException() {} } as any;
const call = (path: string, init: RequestInit & { origin?: string } = {}) => {
  const headers = new Headers(init.headers);
  if (init.origin) headers.set("Origin", init.origin);
  return gateway.fetch(
    new Request(`https://gateway.test.spineworkspace.com${path}`, { ...init, headers }),
    env(),
    ctx
  );
};

beforeEach(() => {
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
});
afterEach(() => vi.restoreAllMocks());

describe("public auth route CORS — allowlist only, per lane", () => {
  it("preflight reflects an exact allowlisted origin with credentials", async () => {
    const res = await call("/api/v1/auth/me", {
      method: "OPTIONS",
      origin: ALLOWED,
      headers: { "Access-Control-Request-Method": "GET" },
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ALLOWED);
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  });

  it("preflight from a foreign origin gets no ACAO and no credentials (never `*`)", async () => {
    const res = await call("/api/v1/auth/me", {
      method: "OPTIONS",
      origin: FOREIGN,
      headers: { "Access-Control-Request-Method": "GET" },
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("actual auth response: allowed origin keeps credentialed CORS", async () => {
    const res = await call("/api/v1/auth/me", { origin: ALLOWED });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ALLOWED);
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  });

  it("actual auth response: foreign origin is never echoed and gets no credentials", async () => {
    for (const path of ["/api/v1/auth/me", "/api/v1/auth/login"]) {
      const res = await call(path, {
        method: path.endsWith("login") ? "POST" : "GET",
        origin: FOREIGN,
        headers: { "content-type": "application/json" },
        body: path.endsWith("login") ? "{}" : undefined,
      });
      expect(res.headers.get("Access-Control-Allow-Origin"), path).toBeNull();
      expect(res.headers.get("Access-Control-Allow-Credentials"), path).toBeNull();
    }
  });

  it("unknown API path (404) from a foreign origin gets no CORS grant", async () => {
    const res = await call("/api/v1/definitely-not-a-route", { origin: FOREIGN });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

describe("withAllowlistedCors", () => {
  const req = (origin?: string) =>
    new Request("https://gateway.test.spineworkspace.com/x", { headers: origin ? { Origin: origin } : {} });

  it("replaces an upstream wildcard/echo with the allowlist decision", () => {
    const upstream = new Response("{}", {
      headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Credentials": "true" },
    });
    const denied = withAllowlistedCors(upstream, req(FOREIGN), [ALLOWED]);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(denied.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(denied.headers.get("Vary")).toBe("Origin");

    const allowed = withAllowlistedCors(new Response("{}"), req(ALLOWED), [ALLOWED]);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(ALLOWED);
    expect(allowed.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  });
});
