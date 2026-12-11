import { describe, expect, it } from "vitest";
import {
  assertTenantAuthority,
  isForbiddenPrincipalFallback,
  isForbiddenTenantFallback,
  membershipTenantIdsFromClaims,
  requireBoundPrincipalId,
  requireBoundTenantId,
  resolveActiveTenantFromMembership,
} from "./tenant-authority";

describe("assertTenantAuthority membership pair", () => {
  it("returns 401 when unauthenticated even if tenant and user headers are present", () => {
    const result = assertTenantAuthority({
      authenticated: false,
      headerTenantId: "iw-customer-zero",
      headerPrincipalId: "user-attacker",
    });
    expect(result).toEqual({
      ok: false,
      code: "UNAUTHENTICATED",
      httpStatus: 401,
      message: "Unauthorized",
    });
  });

  it("returns 401 when authenticated with no session principal", () => {
    const result = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "",
      sessionTenantId: "tenant-acme",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PRINCIPAL_REQUIRED");
      expect(result.httpStatus).toBe(401);
    }
  });

  it("returns 403 when authenticated with a principal but no tenant membership", () => {
    const result = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-ada",
      sessionTenantId: "",
      headerTenantId: "iw-customer-zero",
    });
    expect(result).toEqual({
      ok: false,
      code: "TENANT_REQUIRED",
      httpStatus: 403,
      message: "No tenant context",
    });
  });

  it("allows a principal without tenant when requireTenant is false (entry / onboarding)", () => {
    const result = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-ada",
      sessionTenantId: "",
      requireTenant: false,
    });
    expect(result).toEqual({ ok: true, principalId: "user-ada", tenantId: "" });
  });

  it("returns 403 when the user header does not match the session principal", () => {
    const result = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-ada",
      sessionTenantId: "tenant-acme",
      headerPrincipalId: "user-attacker",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PRINCIPAL_MISMATCH");
      expect(result.httpStatus).toBe(403);
    }
  });

  it("returns 403 when the tenant header does not match membership", () => {
    const result = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-ada",
      sessionTenantId: "tenant-acme",
      headerTenantId: "tenant-other",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TENANT_MISMATCH");
      expect(result.httpStatus).toBe(403);
    }
  });

  it("maps many users onto one tenant without deriving tenant from user id", () => {
    const ada = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-ada",
      sessionTenantId: "tenant-acme",
    });
    const lin = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-lin",
      sessionTenantId: "tenant-acme",
    });
    expect(ada).toEqual({ ok: true, principalId: "user-ada", tenantId: "tenant-acme" });
    expect(lin).toEqual({ ok: true, principalId: "user-lin", tenantId: "tenant-acme" });
  });

  it("accepts matching headers as confirmation only", () => {
    const result = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: "user-ada",
      sessionTenantId: "tenant-acme",
      headerPrincipalId: "user-ada",
      headerTenantId: "tenant-acme",
    });
    expect(result).toEqual({ ok: true, principalId: "user-ada", tenantId: "tenant-acme" });
  });
});

describe("requireBound* ", () => {
  it("throws when a runtime has no tenant or principal binding", () => {
    expect(() => requireBoundTenantId(undefined, "twin")).toThrow(/TENANT_REQUIRED/);
    expect(() => requireBoundPrincipalId("", "agent")).toThrow(/PRINCIPAL_REQUIRED/);
  });

  it("returns verified bindings", () => {
    expect(requireBoundTenantId(" tenant-acme ")).toBe("tenant-acme");
    expect(requireBoundPrincipalId(" user-ada ")).toBe("user-ada");
  });
});

describe("resolveActiveTenantFromMembership", () => {
  it("does not grant Customer Zero when membership is empty", () => {
    expect(
      resolveActiveTenantFromMembership({
        membershipTenantIds: [],
        selectedTenantId: "iw-customer-zero",
      })
    ).toEqual({ tenantId: null, needsTenantSelection: false });
  });

  it("uses Customer Zero only when it is the verified membership", () => {
    expect(
      resolveActiveTenantFromMembership({ membershipTenantIds: ["iw-customer-zero"] })
    ).toEqual({ tenantId: "iw-customer-zero", needsTenantSelection: false });
  });

  it("does not pick a default when the user belongs to many tenants", () => {
    expect(
      resolveActiveTenantFromMembership({
        membershipTenantIds: ["tenant-acme", "iw-customer-zero"],
      })
    ).toEqual({ tenantId: null, needsTenantSelection: true });
  });

  it("accepts a selected tenant only when it is in the membership set", () => {
    expect(
      resolveActiveTenantFromMembership({
        membershipTenantIds: ["tenant-acme", "tenant-beta"],
        selectedTenantId: "tenant-beta",
      })
    ).toEqual({ tenantId: "tenant-beta", needsTenantSelection: false });
    expect(
      resolveActiveTenantFromMembership({
        membershipTenantIds: ["tenant-acme", "tenant-beta"],
        selectedTenantId: "iw-customer-zero",
      })
    ).toEqual({ tenantId: null, needsTenantSelection: true });
  });
});

describe("membershipTenantIdsFromClaims", () => {
  it("reads Descope object maps and arrays", () => {
    expect(membershipTenantIdsFromClaims({ tenants: { "tenant-acme": {}, "tenant-beta": {} } })).toEqual([
      "tenant-acme",
      "tenant-beta",
    ]);
    expect(membershipTenantIdsFromClaims({ tenants: [{ id: "tenant-acme" }, "tenant-beta"] })).toEqual([
      "tenant-acme",
      "tenant-beta",
    ]);
  });

  it("uses tenant_id only when the tenants claim is absent", () => {
    expect(membershipTenantIdsFromClaims({ tenant_id: "tenant-acme" })).toEqual(["tenant-acme"]);
    expect(membershipTenantIdsFromClaims({ tenants: [], tenant_id: "iw-customer-zero" })).toEqual([]);
  });
});

describe("forbidden fallbacks", () => {
  it("flags Customer Zero, demo tenants, and invented principals", () => {
    expect(isForbiddenTenantFallback("iw-customer-zero")).toBe(true);
    expect(isForbiddenTenantFallback("tenant-demo")).toBe(true);
    expect(isForbiddenTenantFallback("tenant-acme")).toBe(false);
    expect(isForbiddenPrincipalFallback("system")).toBe(true);
    expect(isForbiddenPrincipalFallback("principal-demo")).toBe(true);
    expect(isForbiddenPrincipalFallback("user-ada")).toBe(false);
  });
});
