import { describe, expect, it } from "vitest";
import {
  DEFAULT_RESOLUTION_POLICY,
  RESOLUTION_EVIDENCE_LADDER,
  applyResolution,
  confirmSourceLink,
  confirmedAccountFor,
  decideResolution,
  evidenceRank,
  projectAccountForWorkspace,
  readAccountFact,
  rejectSourceLink,
  rejectedAccountsFor,
  sourceRecordKey,
  validateCanonicalAccountIdentity,
  validateSourceLinks,
  type AccountFact,
  type AccountSourceLink,
  type AccountSourceRecord,
  type CanonicalAccountIdentity,
  type WorkspaceSourceAccess,
} from "./account-entity-fabric.js";

const TENANT = "tenant_001";
const AT = "2026-11-13T00:00:00.000Z";

const salesforce: AccountSourceRecord = {
  provider: "salesforce",
  provider_account_id: "00D000000000001",
  connection_binding_id: "cb_sf",
  source_type: "account",
  source_id: "001ABC",
};
const hubspot: AccountSourceRecord = {
  provider: "hubspot",
  provider_account_id: "portal_4411",
  connection_binding_id: "cb_hs",
  source_type: "company",
  source_id: "99821",
};
const stripe: AccountSourceRecord = {
  provider: "stripe",
  provider_account_id: "acct_1Spine",
  connection_binding_id: "cb_stripe",
  source_type: "customer",
  source_id: "cus_123",
};
const zendesk: AccountSourceRecord = {
  provider: "zendesk",
  provider_account_id: "spine.zendesk.com",
  connection_binding_id: "cb_zd",
  source_type: "organization",
  source_id: "7712",
};

function link(
  source: AccountSourceRecord,
  overrides: Partial<AccountSourceLink> = {}
): AccountSourceLink {
  return {
    account_id: "acct_acme",
    tenant_id: TENANT,
    source,
    state: "confirmed",
    resolution_method: "verified_external_id",
    confidence: 0.99,
    evidence: [{ kind: "verified_external_id" }],
    resolved_at: AT,
    ...overrides,
  };
}

function acme(source_links: AccountSourceLink[]): CanonicalAccountIdentity {
  return {
    account_id: "acct_acme",
    tenant_id: TENANT,
    identity: { canonical_name: "Acme Corporation", primary_domain: "acme.com" },
    classifications: { lifecycle_stage: "customer", segment: "enterprise", region: "APAC" },
    relationships: { subsidiary_account_ids: [], stakeholder_ids: [] },
    source_links,
    provenance: { created_from: salesforce, last_resolved_at: AT },
    status: { active: true },
  };
}

describe("three identities stay apart", () => {
  it("keys a source record by its provider account, not by the binding that reached it", () => {
    const viaOtherBinding = { ...salesforce, connection_binding_id: "cb_sf_host" };
    expect(sourceRecordKey(viaOtherBinding)).toBe(sourceRecordKey(salesforce));
  });

  it("keeps records apart when the provider account is unknown", () => {
    const a = { ...salesforce, provider_account_id: undefined };
    const b = { ...a, connection_binding_id: "cb_sf_other" };
    expect(sourceRecordKey(a)).not.toBe(sourceRecordKey(b));
  });

  it("does not fold case-sensitive provider ids together", () => {
    expect(sourceRecordKey({ ...salesforce, source_id: "001abc" })).not.toBe(
      sourceRecordKey(salesforce)
    );
  });

  it("refuses the tenant's own provider account as a customer record", () => {
    const own = link({ ...hubspot, source_id: "portal_4411" });
    expect(validateSourceLinks([own])).toEqual([
      "hubspot:company:portal_4411: a provider account is not a customer record",
    ]);
  });
});

describe("resolution uses the evidence ladder", () => {
  it("orders evidence from an explicit mapping down to probabilistic similarity", () => {
    expect(RESOLUTION_EVIDENCE_LADDER).toHaveLength(9);
    expect(evidenceRank("explicit_mapping")).toBe(1);
    expect(evidenceRank("probabilistic_similarity")).toBe(9);
    expect(evidenceRank("canonical_domain")).toBeLessThan(evidenceRank("email_domain"));
  });

  it("confirms a strong match that meets the policy threshold", () => {
    const decision = decideResolution([
      {
        account_id: "acct_acme",
        confidence: 0.96,
        evidence: [{ kind: "canonical_domain", detail: "domain:acme.com" }],
      },
    ]);
    expect(decision).toMatchObject({
      state: "confirmed",
      account_id: "acct_acme",
      resolution_method: "canonical_domain",
    });
  });

  it("never confirms a weak match silently, however confident", () => {
    const decision = decideResolution([
      {
        account_id: "acct_acme",
        confidence: 0.99,
        evidence: [{ kind: "normalized_name_address" }, { kind: "probabilistic_similarity" }],
      },
    ]);
    expect(decision).toMatchObject({ state: "suggested", account_id: "acct_acme" });
  });

  it("sends a strong match below the threshold to review", () => {
    const decision = decideResolution([
      { account_id: "acct_acme", confidence: 0.9, evidence: [{ kind: "canonical_domain" }] },
    ]);
    expect(decision.state).toBe("suggested");
  });

  it("lets a tenant policy widen what may confirm without review", () => {
    const decision = decideResolution(
      [{ account_id: "acct_acme", confidence: 0.96, evidence: [{ kind: "email_domain" }] }],
      { ...DEFAULT_RESOLUTION_POLICY, weakest_auto_confirm_evidence: "email_domain" }
    );
    expect(decision.state).toBe("confirmed");
  });

  it("is ambiguous when two accounts fit about equally well", () => {
    const decision = decideResolution([
      { account_id: "acct_acme", confidence: 0.96, evidence: [{ kind: "canonical_domain" }] },
      { account_id: "acct_acme_eu", confidence: 0.95, evidence: [{ kind: "canonical_domain" }] },
    ]);
    expect(decision.state).toBe("ambiguous");
    expect(decision.state === "ambiguous" && decision.candidates.map((c) => c.account_id)).toEqual([
      "acct_acme",
      "acct_acme_eu",
    ]);
  });

  it("does not let weaker evidence unseat a stronger match", () => {
    const decision = decideResolution([
      { account_id: "acct_acme", confidence: 0.97, evidence: [{ kind: "verified_external_id" }] },
      {
        account_id: "acct_acme_holdings",
        confidence: 0.93,
        evidence: [{ kind: "normalized_name_address" }],
      },
    ]);
    expect(decision).toMatchObject({ state: "confirmed", account_id: "acct_acme" });
  });

  it("confirms an administrator's mapping and holds two conflicting ones for a person", () => {
    const mapped = { kind: "explicit_mapping", asserted_by: "user_admin" } as const;
    expect(
      decideResolution([{ account_id: "acct_acme", confidence: 0.2, evidence: [mapped] }])
    ).toMatchObject({ state: "confirmed", resolution_method: "explicit_mapping", confidence: 1 });
    expect(
      decideResolution([
        { account_id: "acct_acme", confidence: 1, evidence: [mapped] },
        { account_id: "acct_other", confidence: 1, evidence: [mapped] },
      ]).state
    ).toBe("ambiguous");
  });

  it("ignores an explicit mapping nobody asserted", () => {
    expect(
      decideResolution([
        { account_id: "acct_acme", confidence: 1, evidence: [{ kind: "explicit_mapping" }] },
      ])
    ).toEqual({ state: "unmatched" });
  });

  it("never proposes an account a person already rejected", () => {
    const candidates = [
      { account_id: "acct_acme", confidence: 0.99, evidence: [{ kind: "canonical_domain" }] },
    ] as const;
    expect(decideResolution(candidates, DEFAULT_RESOLUTION_POLICY, ["acct_acme"])).toEqual({
      state: "unmatched",
    });
  });

  it("reports no match rather than guessing", () => {
    expect(decideResolution([])).toEqual({ state: "unmatched" });
    expect(
      decideResolution([
        { account_id: "acct_acme", confidence: 0.4, evidence: [{ kind: "canonical_domain" }] },
        { account_id: "acct_x", confidence: Number.NaN, evidence: [{ kind: "canonical_domain" }] },
      ])
    ).toEqual({ state: "unmatched" });
  });
});

describe("unifying keeps every source record", () => {
  const confirmedDecision = (account_id: string) =>
    decideResolution([
      { account_id, confidence: 0.97, evidence: [{ kind: "verified_external_id" }] },
    ]);

  it("links several tools' records to one canonical account", () => {
    let links: AccountSourceLink[] = [];
    for (const source of [salesforce, hubspot, stripe, zendesk]) {
      links = applyResolution(links, TENANT, source, confirmedDecision("acct_acme"), AT);
    }
    expect(links).toHaveLength(4);
    expect(links.map((l) => l.source.source_id)).toEqual(["001ABC", "99821", "cus_123", "7712"]);
    expect(new Set(links.map((l) => l.account_id))).toEqual(new Set(["acct_acme"]));
    expect(validateSourceLinks(links)).toEqual([]);
  });

  it("does not move a confirmed link; a contrary strong match asks for a split", () => {
    const standing = [link(stripe)];
    const next = applyResolution(standing, TENANT, stripe, confirmedDecision("acct_other"), AT);
    expect(next.map((l) => [l.account_id, l.state])).toEqual([
      ["acct_acme", "split_required"],
      ["acct_other", "suggested"],
    ]);
    expect(confirmedAccountFor(next, TENANT, stripe)).toBeNull();
    expect(validateSourceLinks(next)).toEqual([]);
  });

  it("leaves a confirmed link alone when the contrary match is only a suggestion", () => {
    const suggested = decideResolution([
      { account_id: "acct_other", confidence: 0.8, evidence: [{ kind: "email_domain" }] },
    ]);
    const next = applyResolution([link(stripe)], TENANT, stripe, suggested, AT);
    expect(next.map((l) => [l.account_id, l.state])).toEqual([
      ["acct_acme", "confirmed"],
      ["acct_other", "suggested"],
    ]);
  });

  it("records every candidate of an ambiguous match for review", () => {
    const ambiguous = decideResolution([
      { account_id: "acct_acme", confidence: 0.96, evidence: [{ kind: "canonical_domain" }] },
      { account_id: "acct_acme_eu", confidence: 0.95, evidence: [{ kind: "canonical_domain" }] },
    ]);
    const next = applyResolution([], TENANT, hubspot, ambiguous, AT);
    expect(next.map((l) => l.state)).toEqual(["ambiguous", "ambiguous"]);
    expect(confirmedAccountFor(next, TENANT, hubspot)).toBeNull();
  });

  it("makes a re-point two recorded human decisions", () => {
    const standing = [link(stripe)];
    expect(confirmSourceLink(standing, TENANT, stripe, "acct_other", "user_admin", AT)).toEqual({
      ok: false,
      reason: "confirmed_to_another_account",
      account_id: "acct_acme",
    });

    const rejected = rejectSourceLink(standing, TENANT, stripe, "acct_acme", "user_admin", AT);
    expect(rejected.ok).toBe(true);
    const afterReject = rejected.ok ? rejected.links : [];
    expect(rejectedAccountsFor(afterReject, TENANT, stripe)).toEqual(["acct_acme"]);

    const confirmed = confirmSourceLink(
      afterReject,
      TENANT,
      stripe,
      "acct_other",
      "user_admin",
      AT
    );
    const final = confirmed.ok ? confirmed.links : [];
    expect(confirmedAccountFor(final, TENANT, stripe)).toBe("acct_other");
    // The rejected link is kept as a decision; the source record is never deleted.
    expect(final).toHaveLength(2);
    expect(validateSourceLinks(final)).toEqual([]);
  });

  it("keeps a rejection when the matcher proposes the same pair again", () => {
    const rejected = rejectSourceLink([], TENANT, hubspot, "acct_acme", "user_admin", AT);
    const links = rejected.ok ? rejected.links : [];
    const next = applyResolution(links, TENANT, hubspot, confirmedDecision("acct_acme"), AT);
    expect(next.map((l) => l.state)).toEqual(["rejected"]);
  });

  it("requires a named actor for a human decision", () => {
    expect(confirmSourceLink([], TENANT, hubspot, "acct_acme", " ", AT)).toEqual({
      ok: false,
      reason: "actor_required",
    });
    expect(rejectSourceLink([], TENANT, hubspot, "acct_acme", "", AT)).toEqual({
      ok: false,
      reason: "actor_required",
    });
  });

  it("flags one source record confirmed to two accounts", () => {
    expect(validateSourceLinks([link(stripe), link(stripe, { account_id: "acct_other" })])).toEqual(
      ["stripe:customer:cus_123: one source record is confirmed to two accounts"]
    );
  });

  it("allows the same provider id in a different tenant", () => {
    expect(
      validateSourceLinks([
        link(stripe),
        link(stripe, { tenant_id: "tenant_002", account_id: "acct_elsewhere" }),
      ])
    ).toEqual([]);
  });
});

describe("the canonical account identity", () => {
  it("accepts the Acme account with links to four tools", () => {
    const account = acme([link(salesforce), link(hubspot), link(stripe), link(zendesk)]);
    expect(validateCanonicalAccountIdentity(account)).toEqual([]);
  });

  it("refuses links that belong to another account or tenant, and self-parenting", () => {
    const account = {
      ...acme([link(hubspot, { account_id: "acct_other" })]),
      relationships: {
        parent_account_id: "acct_acme",
        subsidiary_account_ids: ["acct_acme"],
        stakeholder_ids: [],
      },
    };
    expect(validateCanonicalAccountIdentity(account)).toEqual([
      "an account is not its own parent",
      "an account is not its own subsidiary",
      "hubspot:99821: link belongs to another account or tenant",
    ]);
  });
});

describe("facts keep their source", () => {
  const fact = (
    field: string,
    value: AccountFact["value"],
    source: AccountSourceRecord,
    observed_at = AT
  ): AccountFact => ({
    account_id: "acct_acme",
    tenant_id: TENANT,
    field,
    value,
    source,
    observed_at,
    ...(typeof value === "number" ? { currency: "USD" } : {}),
  });
  const account = acme([link(salesforce), link(stripe), link(hubspot, { state: "suggested" })]);

  it("shows each value with the source that reported it", () => {
    const facts = [
      fact("annual_recurring_revenue", 250000, salesforce),
      fact("outstanding_balance", 18000, stripe),
    ];
    const arr = readAccountFact(account, "annual_recurring_revenue", facts);
    const balance = readAccountFact(account, "outstanding_balance", facts);
    expect(arr.current).toMatchObject({ value: 250000, source: { provider: "salesforce" } });
    expect(balance.current).toMatchObject({ value: 18000, source: { provider: "stripe" } });
    expect(arr.conflict).toBe(false);
  });

  it("takes no fact from a source that is only suggested", () => {
    const reading = readAccountFact(account, "annual_recurring_revenue", [
      fact("annual_recurring_revenue", 999999, hubspot),
    ]);
    expect(reading).toEqual({
      field: "annual_recurring_revenue",
      current: null,
      alternates: [],
      conflict: false,
    });
  });

  it("keeps disagreeing sources side by side and marks the conflict", () => {
    const facts = [
      fact("annual_recurring_revenue", 250000, salesforce, "2026-11-01T00:00:00.000Z"),
      fact("annual_recurring_revenue", 240000, stripe, "2026-11-12T00:00:00.000Z"),
    ];
    const latest = readAccountFact(account, "annual_recurring_revenue", facts);
    expect(latest.current?.source.provider).toBe("stripe");
    expect(latest.alternates.map((f) => f.source.provider)).toEqual(["salesforce"]);
    expect(latest.conflict).toBe(true);

    const governed = readAccountFact(account, "annual_recurring_revenue", facts, {
      annual_recurring_revenue: "salesforce",
    });
    expect(governed.current?.value).toBe(250000);
    expect(governed.alternates.map((f) => f.value)).toEqual([240000]);
  });

  it("does not substitute another source for the authoritative one", () => {
    const reading = readAccountFact(
      account,
      "payment_status",
      [fact("payment_status", "current", salesforce)],
      { payment_status: "stripe" }
    );
    expect(reading.current).toBeNull();
    expect(reading.alternates).toHaveLength(1);
  });

  it("does not call a source's own history a conflict", () => {
    const reading = readAccountFact(account, "annual_recurring_revenue", [
      fact("annual_recurring_revenue", 200000, salesforce, "2026-10-01T00:00:00.000Z"),
      fact("annual_recurring_revenue", 250000, salesforce, "2026-11-01T00:00:00.000Z"),
    ]);
    expect(reading.current?.value).toBe(250000);
    expect(reading.alternates).toEqual([]);
    expect(reading.conflict).toBe(false);
  });
});

describe("workspace permissions differ; account identity does not", () => {
  const account = acme([link(salesforce), link(hubspot), link(stripe), link(zendesk)]);
  const facts: AccountFact[] = [
    {
      account_id: "acct_acme",
      tenant_id: TENANT,
      field: "open_ticket_count",
      value: 4,
      source: zendesk,
      observed_at: AT,
    },
    {
      account_id: "acct_acme",
      tenant_id: TENANT,
      field: "annual_recurring_revenue",
      value: 250000,
      currency: "USD",
      source: salesforce,
      observed_at: AT,
    },
  ];
  const sales: WorkspaceSourceAccess[] = [
    { connection_binding_id: "cb_sf", provider: "salesforce" },
    { connection_binding_id: "cb_hs", provider: "hubspot" },
  ];
  const accountSuccess: WorkspaceSourceAccess[] = [
    // A different binding into the same Salesforce org.
    {
      connection_binding_id: "cb_sf_as",
      provider: "salesforce",
      provider_account_id: "00D000000000001",
    },
    { connection_binding_id: "cb_zd", provider: "zendesk" },
  ];

  it("resolves the same account in both workspaces with different sources", () => {
    const inSales = projectAccountForWorkspace(account, facts, sales);
    const inSuccess = projectAccountForWorkspace(account, facts, accountSuccess);

    expect(inSales.account_id).toBe("acct_acme");
    expect(inSuccess.account_id).toBe(inSales.account_id);
    expect(inSuccess.identity).toEqual(inSales.identity);

    expect(inSales.source_links.map((l) => l.source.provider)).toEqual(["salesforce", "hubspot"]);
    expect(inSuccess.source_links.map((l) => l.source.provider)).toEqual(["salesforce", "zendesk"]);
    expect(inSales.facts.map((f) => f.field)).toEqual(["annual_recurring_revenue"]);
    expect(inSuccess.facts.map((f) => f.field)).toEqual([
      "open_ticket_count",
      "annual_recurring_revenue",
    ]);
  });

  it("shows nothing from a tool the workspace has no connection to", () => {
    const view = projectAccountForWorkspace(account, facts, []);
    expect(view.account_id).toBe("acct_acme");
    expect(view.source_links).toEqual([]);
    expect(view.facts).toEqual([]);
  });
});
