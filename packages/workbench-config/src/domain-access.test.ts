import { describe, expect, it } from "vitest";
import {
  domainAccessPolicy,
  effectiveDomainAccess,
  membershipDomainGrant,
  permissionsForDomain,
} from "./domain-access";
const decision = (role: "viewer" | "contributor" | "revoked") => ({
  role,
  decisionId: "decision-a",
  changedAt: "2026-11-11T09:00:00Z",
  changedBy: "admin-a",
});
const metadata = {
  work_profile: { role: "sales-rep" },
  allowed_domains: ["sales", "finance"],
  domain_roles: {
    version: 1,
    grants: { sales: decision("viewer"), finance: decision("contributor") },
  },
};
describe("explicit domain authority over retained membership", () => {
  it("preserves default membership and work profile behavior before explicit decisions", () => {
    expect(membershipDomainGrant("owner", {}).departments).toEqual(["personal"]);
    expect(
      membershipDomainGrant("member", {
        work_profile: { role: "sales-rep" },
        allowed_domains: ["sales"],
      }).departments
    ).toEqual(["sales", "personal"]);
  });
  it("adds granted domains independently of the presentation profile and revokes even owner access", () => {
    expect(membershipDomainGrant("member", metadata).departments).toContain("finance");
    const revoked = {
      ...metadata,
      domain_roles: { version: 1, grants: { sales: decision("revoked") } },
    };
    expect(membershipDomainGrant("owner", revoked).departments).not.toContain("sales");
    expect(effectiveDomainAccess("owner", revoked, "sales")).toBe("revoked");
  });
  it("never unions one domain's contributor rights into another domain or the global grant", () => {
    const grant = membershipDomainGrant("owner", metadata);
    expect(grant.permissions).not.toContain("work:write");
    expect(permissionsForDomain(grant.permissions, "sales")).toEqual(["work:read"]);
    expect(permissionsForDomain(grant.permissions, "finance")).toContain("work:write");
    expect(permissionsForDomain(grant.permissions, "finance")).not.toContain("proposal:approve");
    expect(permissionsForDomain(grant.permissions, null)).not.toContain("work:write");
  });
  it.each([
    null,
    { version: 2, grants: {} },
    { version: 1, grants: { sales: { role: "owner" } } },
    { version: 1, grants: { brandstore: decision("contributor") } },
  ])("fails closed on malformed explicit policy %j", (domain_roles) => {
    expect(domainAccessPolicy({ domain_roles })).toBe("invalid");
    expect(membershipDomainGrant("owner", { ...metadata, domain_roles }).departments).toEqual([
      "personal",
    ]);
  });
});

it.each(["{", "[]", "false"])(
  "does not fall back to legacy grants after corrupt membership metadata %s",
  (metadata) => {
    expect(domainAccessPolicy(metadata)).toBe("invalid");
    expect(membershipDomainGrant("owner", metadata).departments).toEqual(["personal"]);
  }
);

it("retains exact inherited contributor controls when another domain is narrowed, without changing Personal Work", () => {
  const original = { work_profile: { role: "sales-rep" } };
  const next = {
    ...original,
    domain_roles: { version: 1, grants: { finance: decision("viewer") } },
  };
  const grant = membershipDomainGrant("owner", next);
  expect(effectiveDomainAccess("owner", next, "sales")).toBe("contributor");
  expect(permissionsForDomain(grant.permissions, "sales")).toContain("work:write");
  expect(permissionsForDomain(grant.permissions, "sales")).not.toContain("proposal:approve");
  expect(permissionsForDomain(grant.permissions, "finance")).toEqual(["work:read"]);
  expect(permissionsForDomain(grant.permissions, null)).not.toContain("work:write");
  expect(permissionsForDomain(grant.permissions, "personal")).toEqual(
    membershipDomainGrant("owner", original).permissions
  );
});
