import { describe, expect, it } from "vitest";
import { decideIdentityResolution } from "./identity-resolution-policy";

const crm = {
  tenantId: "tenant-a",
  entityType: "account",
  sourceSystem: "hubspot",
  externalId: "company-101",
  domain: "acme.example",
  email: "ops@acme.example",
  name: "Acme Corporation",
};

describe("decideIdentityResolution", () => {
  it("links only an existing tenant-scoped source record deterministically", () => {
    expect(decideIdentityResolution(crm, { ...crm })).toMatchObject({
      kind: "deterministic_link",
      confidence: 1,
      matchedFields: ["source_record"],
    });
  });

  it("sends strong cross-source evidence to review instead of auto-merging", () => {
    expect(
      decideIdentityResolution(crm, {
        ...crm,
        sourceSystem: "zendesk",
        externalId: "organization-501",
      })
    ).toMatchObject({
      kind: "review",
      matchedFields: ["email", "domain"],
    });
  });

  it("does not merge matching names", () => {
    expect(
      decideIdentityResolution(crm, {
        ...crm,
        sourceSystem: "stripe",
        externalId: "cus_1",
        email: undefined,
        domain: undefined,
      })
    ).toMatchObject({
      kind: "distinct",
      reason: "insufficient_deterministic_evidence",
      matchedFields: [],
    });
  });

  it("never compares identities across tenants", () => {
    expect(
      decideIdentityResolution(crm, {
        ...crm,
        tenantId: "tenant-b",
        sourceSystem: "zendesk",
      })
    ).toMatchObject({ kind: "distinct", reason: "tenant_scope_mismatch" });
  });
});
