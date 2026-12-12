import { describe, it, expect } from "vitest";
import {
  authorizeTenantRequest,
  bearerToken,
  isFlagEnabled,
  parseApiKeys,
} from "./api-keys";

const keys = parseApiKeys(
  JSON.stringify({
    "key_acme": "tenant_acme",
    "key_globex": { tenantId: "tenant_globex", label: "Globex production" },
  })
);

describe("parseApiKeys", () => {
  it("accepts both string and object forms", () => {
    expect(keys.get("key_acme")).toEqual({ tenantId: "tenant_acme" });
    expect(keys.get("key_globex")).toEqual({
      tenantId: "tenant_globex",
      label: "Globex production",
    });
  });

  it("yields no keys for malformed input", () => {
    expect(parseApiKeys(undefined).size).toBe(0);
    expect(parseApiKeys("").size).toBe(0);
    expect(parseApiKeys("not json").size).toBe(0);
    expect(parseApiKeys("[]").size).toBe(0);
    expect(parseApiKeys(JSON.stringify({ k: "" })).size).toBe(0);
    expect(parseApiKeys(JSON.stringify({ k: { label: "no tenant" } })).size).toBe(0);
  });
});

describe("authorizeTenantRequest", () => {
  it("authorizes the tenant bound to the key", () => {
    expect(
      authorizeTenantRequest({
        requireKey: true,
        keys,
        presentedKey: "key_acme",
        claimedTenant: "tenant_acme",
      })
    ).toEqual({ ok: true, tenantId: "tenant_acme", source: "api-key" });
  });

  it("rejects a key used against another tenant", () => {
    // The whole point: a credential for one organization must not read another.
    const decision = authorizeTenantRequest({
      requireKey: true,
      keys,
      presentedKey: "key_acme",
      claimedTenant: "tenant_globex",
    });
    expect(decision).toEqual({
      ok: false,
      status: 403,
      error: "API key does not authorize the claimed tenant",
    });
  });

  it("rejects an unknown key", () => {
    const decision = authorizeTenantRequest({
      requireKey: false,
      keys,
      presentedKey: "key_forged",
      claimedTenant: "tenant_acme",
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.status).toBe(401);
  });

  it("requires a key when configured to", () => {
    const decision = authorizeTenantRequest({
      requireKey: true,
      keys,
      claimedTenant: "tenant_acme",
    });
    expect(decision).toEqual({ ok: false, status: 401, error: "API key required" });
  });

  it("fails closed when a key is required but none are configured", () => {
    const decision = authorizeTenantRequest({
      requireKey: true,
      keys: new Map(),
      presentedKey: "anything",
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.status).toBe(401);
  });

  it("preserves first-party behaviour when no key is presented or required", () => {
    expect(
      authorizeTenantRequest({ requireKey: false, keys, claimedTenant: "tenant_acme" })
    ).toEqual({ ok: true, tenantId: "tenant_acme", source: "claimed-tenant" });

    expect(authorizeTenantRequest({ requireKey: false, keys })).toEqual({
      ok: true,
      tenantId: "",
      source: "claimed-tenant",
    });
  });
});

describe("credential parsing", () => {
  it("reads bearer tokens", () => {
    expect(bearerToken("Bearer key_acme")).toBe("key_acme");
    expect(bearerToken("bearer  key_acme ")).toBe("key_acme");
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });

  it("reads boolean flags", () => {
    expect(isFlagEnabled("1")).toBe(true);
    expect(isFlagEnabled("true")).toBe(true);
    expect(isFlagEnabled(" TRUE ")).toBe(true);
    expect(isFlagEnabled("0")).toBe(false);
    expect(isFlagEnabled(undefined)).toBe(false);
  });
});
