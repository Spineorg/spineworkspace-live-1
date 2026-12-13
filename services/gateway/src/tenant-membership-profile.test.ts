import { describe, expect, it } from "vitest";
import { profileFromMembershipRows } from "./tenant-membership-profile";

describe("profileFromMembershipRows", () => {
  it("does not grant Customer Zero when the person has no membership", () => {
    expect(profileFromMembershipRows([])).toMatchObject({
      tenant_id: null,
      needsTenantSelection: false,
    });
  });

  it("uses Customer Zero only when it is the verified membership", () => {
    expect(
      profileFromMembershipRows([{ tenant_id: "iw-customer-zero", role: "admin" }])
    ).toMatchObject({
      tenant_id: "iw-customer-zero",
      role: "admin",
      needsTenantSelection: false,
    });
  });

  it("does not pick the first D1 row when the person belongs to many tenants", () => {
    const profile = profileFromMembershipRows([
      { tenant_id: "iw-customer-zero", role: "admin" },
      { tenant_id: "tenant-acme", role: "member" },
    ]);
    expect(profile.tenant_id).toBeNull();
    expect(profile.needsTenantSelection).toBe(true);
  });

  it("uses a selected tenant only when it is in the membership set", () => {
    expect(
      profileFromMembershipRows(
        [
          { tenant_id: "iw-customer-zero", role: "admin" },
          { tenant_id: "tenant-acme", role: "member" },
        ],
        "tenant-acme"
      )
    ).toMatchObject({ tenant_id: "tenant-acme", role: "member" });
    expect(
      profileFromMembershipRows([{ tenant_id: "tenant-acme" }], "iw-customer-zero")
    ).toMatchObject({ tenant_id: "tenant-acme", needsTenantSelection: false });
  });
});
