import { describe, expect, it } from "vitest";

import {
  ALL_DEPARTMENTS,
  CREDENTIAL_FIELD_IDS,
  allowedDomainsForRole,
  fieldPolicyForRole,
  isInternalCompanyTenant,
  requestedDomainFromRequest,
  roleGrantFor,
} from "./domain-grants";

describe("One Access role → domain grants", () => {
  it("keeps membership-v1 semantics (owner/admin = listed departments, member = account-success + personal)", () => {
    expect(roleGrantFor("owner").departments).toEqual([...ALL_DEPARTMENTS]);
    expect(roleGrantFor("admin").departments).toEqual([...ALL_DEPARTMENTS]);
    expect(roleGrantFor("member").departments).toEqual(["account-success", "personal"]);
    expect(roleGrantFor("member").permissions).toEqual(["work:read"]);
  });

  it("unknown or prototype-key roles fall back to member", () => {
    for (const role of ["guest", "constructor", "__proto__", "toString", null, undefined, ""]) {
      expect(roleGrantFor(role).departments).toEqual(["account-success", "personal"]);
    }
  });

  it("returns copies, so callers cannot mutate the shared grant", () => {
    roleGrantFor("member").departments.push("legal");
    expect(roleGrantFor("member").departments).not.toContain("legal");
  });

  it("allowed domains are canonical and de-duplicated", () => {
    const owner = allowedDomainsForRole("owner");
    expect(owner).toContain("account-success");
    expect(owner).toContain("operations"); // businessops alias collapsed
    expect(owner).not.toContain("businessops");
    expect(owner).toContain("technical-account-success");
    expect(new Set(owner).size).toBe(owner.length);
    expect(allowedDomainsForRole("member")).toEqual(["account-success", "personal"]);
  });

  it("a saved work role does not split an owner or admin account", () => {
    for (const role of ["owner", "admin"] as const) {
      const grant = roleGrantFor(role, { work_profile: { role: "sales-rep" } });
      expect(grant.departments).toEqual([...ALL_DEPARTMENTS]);
      expect(grant.permissions).toEqual(roleGrantFor(role).permissions);
    }
  });

  it("role selection cannot add a domain absent from verified membership grants", () => {
    const grant = roleGrantFor("member", { work_profile: { role: "founder" } });
    expect(grant.departments).toEqual(["personal"]);
    expect(grant.permissions).toEqual(["work:read"]);
  });

  it("missing or malformed work profiles expose only Personal before role selection", () => {
    for (const metadata of [null, {}, { work_profile: { role: "__proto__" } }, "bad json"]) {
      expect(roleGrantFor("owner", metadata).departments).toEqual(["personal"]);
    }
  });

  it("ignores a client-supplied projection id and keeps the owner's complete account", () => {
    expect(roleGrantFor("owner", { work_profile: { role: "cs-manager", projectionId: "finance" } }).departments)
      .toEqual([...ALL_DEPARTMENTS]);
  });

  it("a member stays inside the membership grant when a projection id is posted", () => {
    expect(roleGrantFor("member", { work_profile: { role: "cs-manager", projectionId: "finance" } }).departments)
      .toEqual(["account-success", "personal"]);
  });
});

describe("requestedDomainFromRequest", () => {
  it("reads ?domain=, x-spine-domain, the web host hint, then the Origin host", () => {
    const u = "https://gateway.test.spineworkspace.com/api/v1/entry";
    expect(requestedDomainFromRequest(new Request(`${u}?domain=sales`)).domain).toBe("sales");
    expect(requestedDomainFromRequest(new Request(u, { headers: { "x-spine-domain": "legal" } })).domain).toBe("legal");
    expect(requestedDomainFromRequest(new Request(u, { headers: { "x-iw-projection-hint": "cs" } })).domain).toBe(
      "account-success"
    );
    expect(
      requestedDomainFromRequest(new Request(u, { headers: { Origin: "https://finance.spineworkspace.com" } })).domain
    ).toBe("finance");
    expect(requestedDomainFromRequest(new Request(u, { headers: { Origin: "not a url" } })).domain).toBeNull();
    expect(requestedDomainFromRequest(new Request(u)).domain).toBeNull();
  });
});

describe("isInternalCompanyTenant", () => {
  it("is configured only, never inferred", () => {
    expect(isInternalCompanyTenant({}, "iw-customer-zero")).toBe(false);
    expect(isInternalCompanyTenant(undefined, "t")).toBe(false);
    expect(isInternalCompanyTenant({ INTERNAL_COMPANY_TENANT_IDS: " a , b " }, "b")).toBe(true);
    expect(isInternalCompanyTenant({ INTERNAL_COMPANY_TENANT_IDS: "a,b" }, "ab")).toBe(false);
    expect(isInternalCompanyTenant({ INTERNAL_COMPANY_TENANT_IDS: "a" }, null)).toBe(false);
  });
});

describe("membership-v1 field policy", () => {
  it("allows canonical entity fields for every role, never department ids", () => {
    for (const role of ["owner", "admin", "member", "guest", null]) {
      const policy = fieldPolicyForRole(role);
      expect(policy.allowedFieldIds).toEqual(["*"]);
      for (const dept of ALL_DEPARTMENTS) expect(policy.allowedFieldIds).not.toContain(dept);
    }
  });

  it("always redacts credential-shaped fields", () => {
    const policy = fieldPolicyForRole("owner");
    for (const id of ["password", "access_token", "refresh_token", "api_key", "client_secret", "private_key"]) {
      expect(policy.deniedFieldIds).toContain(id);
    }
    expect(policy.deniedFieldIds).toEqual([...CREDENTIAL_FIELD_IDS]);
  });

  it("returns copies, so callers cannot widen the shared policy", () => {
    fieldPolicyForRole("member").deniedFieldIds.length = 0;
    expect(fieldPolicyForRole("member").deniedFieldIds.length).toBe(CREDENTIAL_FIELD_IDS.length);
  });
});
