import { describe, expect, it } from "vitest";
import { buildMeResponse } from "./auth";
import { ALL_DEPARTMENTS } from "./domain-grants";

describe("buildMeResponse", () => {
  it("exposes tenant_id shapes that resolvePostAuthReturnTo reads", () => {
    const body = buildMeResponse({
      user: { id: "U1", email: "a@example.com", name: "Ada", role: "owner" },
      tenant: { id: "tenant-ada", name: "Ada", slug: "tenant-ada", plan: "free" },
      tenantId: "tenant-ada",
    });
    expect(body.tenant_id).toBe("tenant-ada");
    expect((body.profile as { tenant_id: string }).tenant_id).toBe("tenant-ada");
    expect((body.tenant as { id: string }).id).toBe("tenant-ada");
    expect(body.needsTenantSelection).toBe(false);
  });

  it("returns null tenant_id for authenticated users without a workspace yet", () => {
    const body = buildMeResponse({
      user: { id: "U2", email: "new@example.com", role: "member" },
      tenant: null,
      tenantId: null,
    });
    expect(body.tenant_id).toBeNull();
    expect((body.profile as { tenant_id: null }).tenant_id).toBeNull();
    expect(body.tenant).toBeNull();
    expect(body.needsTenantSelection).toBe(false);
  });

  it("does not default a multi-tenant user onto Customer Zero", () => {
    const body = buildMeResponse({
      user: { id: "U3", email: "ada@spineworkspace.com", role: "member" },
      tenant: null,
      tenantId: null,
      needsTenantSelection: true,
    });
    expect(body.tenant_id).toBeNull();
    expect(body.needsTenantSelection).toBe(true);
  });

  it("reports durable work role, scoped domains and unscoped role choices separately", () => {
    const body = buildMeResponse({
      user: { id: "U4", role: "owner" }, tenant: { id: "t4" }, tenantId: "t4",
      membershipMetadata: JSON.stringify({ work_profile: { role: "sales-manager" } }),
    });
    expect(body.work_profile).toEqual({ role: "sales-manager", projectionId: "sales" });
    expect(body.allowed_domains).toEqual([...ALL_DEPARTMENTS]);
    expect(body.needs_work_profile).toBe(false);
    expect(body.available_work_roles).toEqual(expect.arrayContaining([expect.objectContaining({ role: "finance" })]));
  });

  it("does not launch a departmental projection before a role has been chosen", () => {
    const body = buildMeResponse({ user: { id: "U5", role: "owner" }, tenant: { id: "t5" }, tenantId: "t5" });
    expect(body.work_profile).toBeNull();
    expect(body.allowed_domains).toEqual(["personal"]);
    expect(body.needs_work_profile).toBe(true);
  });
});
