import { describe, expect, it } from "vitest";
import { descopeAudienceAllowed, isTrustedIssuer } from "./jwt";

const expected = "https://auth.dev.example.test/neondb/auth";

describe("isTrustedIssuer", () => {
  it("accepts the configured issuer, tolerating a trailing slash", () => {
    expect(isTrustedIssuer(expected, expected)).toBe(true);
    expect(isTrustedIssuer(`${expected}/`, expected)).toBe(true);
  });

  it("accepts only explicitly allowlisted extra issuers", () => {
    const other = "https://other.example.test/auth";
    expect(isTrustedIssuer(other, expected)).toBe(false);
    expect(isTrustedIssuer(other, expected, [other])).toBe(true);
  });

  it.each([
    "https://evil.example/spineworkspace",
    "https://spineworkspace.com.evil.example",
    "https://evilspineworkspace.com",
    "https://anything.spineworkspace.com",
    "http://auth.dev.example.test/neondb/auth",
    "https://user:pw@auth.dev.example.test/neondb/auth",
    "https://auth.dev.example.test/neondb/auth?x=1",
    "https://auth.dev.example.test/other",
    "not a url",
    "",
  ])("rejects %s", (iss) => {
    expect(isTrustedIssuer(iss, expected)).toBe(false);
  });

  it("rejects a missing or non-string issuer", () => {
    expect(isTrustedIssuer(undefined, expected)).toBe(false);
    expect(isTrustedIssuer(42, expected)).toBe(false);
  });
});

describe("descopeAudienceAllowed", () => {
  it("rejects a missing audience", () => {
    expect(descopeAudienceAllowed(undefined, undefined, expected)).toBe(false);
    expect(descopeAudienceAllowed([], undefined, expected)).toBe(false);
  });

  it("accepts the expected or an explicitly trusted audience", () => {
    expect(descopeAudienceAllowed(expected, undefined, expected)).toBe(true);
    expect(descopeAudienceAllowed(["x", "y"], undefined, expected, ["y"])).toBe(true);
  });

  it("rejects look-alike audiences", () => {
    expect(descopeAudienceAllowed("https://evil.example/spineworkspace", undefined, expected)).toBe(false);
    expect(descopeAudienceAllowed("descope-evil", undefined, expected)).toBe(false);
  });
});
