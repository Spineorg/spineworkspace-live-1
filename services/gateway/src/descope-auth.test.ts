import { describe, it, expect } from "vitest";
import { mapDescopePrincipal, classifyTenantFromDescope } from "./descope-auth";

describe("Descope auth adapter", () => {
  it("does not map Customer Zero email to a tenant without a tenants claim", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "user-nirmal-cz",
        email: "nirmal@spineworkspace.com",
        name: "Nirmal",
        roles: ["founder"],
      },
      { surface: "spineworkspace-web" }
    );

    expect(principal.tenantId).toBe("");
    expect(principal.organizationId).toBeUndefined();
    expect(principal.roles).toEqual(["founder"]);
  });

  it("does not fabricate a tenant from an external email (deny-by-default)", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "user-123",
        email: "operator@example.com",
        name: "Operator",
      },
      { surface: "spineworkspace-web" }
    );

    expect(principal.tenantId).toBe("");
    expect(principal.organizationId).toBeUndefined();
    expect(principal.roles).toEqual([]);
  });

  it("uses a single membership tenant from the Descope tenants payload", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "user-123",
        email: "operator@example.com",
        tenants: [{ id: "tenant-abc" }],
      },
      { surface: "spineworkspace-api" }
    );

    expect(principal.tenantId).toBe("tenant-abc");
  });

  it("does not default a multi-tenant session onto the first tenant or Customer Zero", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "user-123",
        email: "operator@example.com",
        tenants: ["tenant-abc", { id: "iw-customer-zero" }],
      },
      { surface: "spineworkspace-api" }
    );

    expect(principal.tenantId).toBe("");
    expect(principal.needsTenantSelection).toBe(true);
    expect(principal.membershipTenantIds).toEqual(["tenant-abc", "iw-customer-zero"]);
  });

  it("uses a selected tenant only when it is in the membership set", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "user-123",
        email: "operator@example.com",
        tenants: ["tenant-abc", { id: "tenant-xyz" }],
        selectedTenantId: "tenant-xyz",
      },
      { surface: "spineworkspace-api" }
    );

    expect(principal.tenantId).toBe("tenant-xyz");
  });

  it("resolves Customer Zero only from the verified tenants claim", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "user-nirmal-cz",
        email: "nirmal@spineworkspace.com",
        tenants: [{ id: "iw-customer-zero" }],
        roles: ["owner"],
      },
      { surface: "spineworkspace-web" }
    );
    expect(principal.tenantId).toBe("iw-customer-zero");
    expect(principal.organizationId).toBeUndefined();
  });

  it("resolves tenant binding for host access keys without email (canon 26)", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "K3JtshKyoK4xLkBggqbwYv2j0clQ",
        name: "iw-host-devin",
        roles: ["host"],
        tenants: [{ id: "iw-customer-zero" }],
      },
      { surface: "spineworkspace-api" }
    );

    expect(principal.tenantId).toBe("iw-customer-zero");
    expect(principal.organizationId).toBeUndefined();
    expect(principal.roles).toEqual(["host"]);
  });

  it("assigns the 'host' identity class to access-key principals carrying no roles", () => {
    const principal = mapDescopePrincipal(
      {
        userId: "K3JtshKyoK4xLkBggqbwYv2j0clQ",
        name: "iw-host-devin",
        tenants: [{ id: "iw-customer-zero" }],
      },
      { surface: "spineworkspace-api" }
    );

    expect(principal.tenantId).toBe("iw-customer-zero");
    expect(principal.roles).toEqual(["host"]);
  });

  it("does not assign 'host' to a human session that simply lacks email", () => {
    const principal = mapDescopePrincipal(
      { userId: "u-1", email: "nirmal@spineworkspace.com", tenants: [] },
      { surface: "spineworkspace-web" }
    );
    expect(principal.roles).toEqual([]);
    expect(principal.tenantId).toBe("");
  });

  it("does not classify a tenant from email", () => {
    expect(classifyTenantFromDescope("nirmal@spineworkspace.com")).toEqual({
      tenantId: "",
      roles: [],
    });
  });

  it("returns empty classification for missing email", () => {
    expect(classifyTenantFromDescope(undefined)).toEqual({ tenantId: "", roles: [] });
  });
});
