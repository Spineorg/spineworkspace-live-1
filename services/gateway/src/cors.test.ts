import { describe, expect, it } from "vitest";

import { applyCorsHeaders, configuredOrigins, corsHeadersFor, resolveAllowedOrigin } from "./cors";

const env = { ALLOWED_ORIGINS: "https://app.spineworkspace.com,https://admin.spineworkspace.com" };

describe("configuredOrigins", () => {
  it("normalizes configured entries to exact origins", () => {
    expect([...configuredOrigins("https://app.spineworkspace.com/")]).toEqual([
      "https://app.spineworkspace.com",
    ]);
  });

  it("ignores wildcards and malformed configuration rather than widening policy", () => {
    expect([...configuredOrigins("*")]).toEqual([]);
    expect([...configuredOrigins("https://*.spineworkspace.com")]).toEqual([]);
    expect([...configuredOrigins("not-a-url, ,https://ok.spineworkspace.com")]).toEqual([
      "https://ok.spineworkspace.com",
    ]);
  });
});

describe("resolveAllowedOrigin", () => {
  it("admits explicitly configured origins", () => {
    expect(resolveAllowedOrigin("https://app.spineworkspace.com", env)).toBe(
      "https://app.spineworkspace.com"
    );
  });

  it("admits https projection entry hosts by grammar", () => {
    expect(resolveAllowedOrigin("https://sales.spineworkspace.com", env)).toBe(
      "https://sales.spineworkspace.com"
    );
    expect(resolveAllowedOrigin("https://acme--sales.spineworkspace.com", env)).toBe(
      "https://acme--sales.spineworkspace.com"
    );
  });

  it("fails closed instead of falling back to the first configured origin", () => {
    expect(resolveAllowedOrigin("https://evil.example", env)).toBeNull();
    expect(resolveAllowedOrigin("https://sales.evil.example", env)).toBeNull();
    expect(resolveAllowedOrigin(null, env)).toBeNull();
    expect(resolveAllowedOrigin("", env)).toBeNull();
  });

  it("refuses non-https projection hosts and credentialed or path-bearing origins", () => {
    expect(resolveAllowedOrigin("http://sales.spineworkspace.com", env)).toBeNull();
    expect(resolveAllowedOrigin("https://user:pass@app.spineworkspace.com", env)).toBeNull();
    expect(resolveAllowedOrigin("https://app.spineworkspace.com/path", env)).toBeNull();
  });

  it("never echoes an origin other than the one requested", () => {
    for (const candidate of ["https://evil.example", "https://app.spineworkspace.com"]) {
      const resolved = resolveAllowedOrigin(candidate, env);
      expect(resolved === null || resolved === candidate).toBe(true);
    }
  });
});

describe("cors headers", () => {
  it("varies on Origin even when the origin is denied", () => {
    expect(corsHeadersFor(null)).toEqual({ Vary: "Origin" });
  });

  it("emits credentialed headers only for an admitted origin", () => {
    expect(corsHeadersFor("https://app.spineworkspace.com")).toEqual({
      "Access-Control-Allow-Origin": "https://app.spineworkspace.com",
      "Access-Control-Allow-Credentials": "true",
      Vary: "Origin",
    });
  });

  it("applies headers in place and omits ACAO when denied", () => {
    const denied = applyCorsHeaders(new Response("{}"), null);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(denied.headers.get("Vary")).toBe("Origin");

    const allowed = applyCorsHeaders(new Response("{}"), "https://sales.spineworkspace.com");
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://sales.spineworkspace.com"
    );
    expect(allowed.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  });
});
