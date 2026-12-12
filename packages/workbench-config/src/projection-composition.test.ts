import { describe, expect, it } from "vitest";
import { MANAGED_DOMAIN_CATALOG } from "./domain-access";
import {
  PROJECTION_ENGINE_DIMENSIONS,
  WORKBENCH_PROJECTION_LAYERS,
  composeProjection,
  validateProjectionComposition,
  type ComposedProjectionManifest,
  type ProjectionCompositionAuthority,
  type ProjectionCompositionRequest,
  type RoleProjectionContract,
} from "./projection-composition";
import { WORK_ROLE_OPTIONS } from "./work-profile";

// Worked examples from the founder direction of 2026-11-13. They are fixtures,
// not the product's role registry.

const csm: RoleProjectionContract = {
  role: "cs-manager",
  primaryDomains: ["account-success"],
  crossDomains: {
    sales: { visibility: ["opportunity", "stakeholders", "commercial_history"] },
    support: { visibility: ["open_cases", "escalations", "sla"] },
    finance: { visibility: ["invoice_status", "payment_risk", "arr"] },
    productengineering: { visibility: ["customer_blocking_bugs", "release_dependencies"] },
    legal: { visibility: ["contract", "renewal_terms"] },
  },
  capabilities: {
    allow: [
      "task.create",
      "note.create",
      "success_plan.update",
      "renewal.prepare",
      "customer.follow_up",
    ],
    approvalRequired: ["renewal.commit", "service_credit.issue", "executive_escalation.send"],
    deny: ["invoice.modify", "production.deploy", "pricing.change"],
  },
};

const salesManager: RoleProjectionContract = {
  role: "sales-manager",
  primaryDomains: ["sales"],
  crossDomains: {
    "account-success": { visibility: ["health", "renewal"] },
    support: { visibility: ["escalations"] },
    finance: { visibility: ["payment_status"] },
    productengineering: { visibility: ["roadmap_dependency"] },
  },
  capabilities: {
    allow: ["opportunity.update", "quote.prepare", "task.create"],
    approvalRequired: ["pricing.change"],
    deny: ["invoice.modify"],
  },
};

const finance: RoleProjectionContract = {
  role: "finance",
  primaryDomains: ["finance"],
  crossDomains: {
    sales: { visibility: ["commercial_commitment"] },
    "account-success": { visibility: ["renewal_risk"] },
    legal: { visibility: ["contract_terms"] },
    support: { visibility: ["service_credit_exposure"] },
  },
  capabilities: {
    allow: ["invoice.modify", "task.create"],
    approvalRequired: ["service_credit.issue"],
    deny: ["production.deploy"],
  },
};

const account360Csm: ComposedProjectionManifest = {
  id: "account_360_csm",
  primaryDomain: "account-success",
  roles: ["cs-manager"],
  workTypes: [],
  entities: ["account"],
  include: {
    "account-success": ["health", "success_plan", "outcomes", "renewal", "risks"],
    sales: ["opportunity", "commercial_history", "stakeholders"],
    support: ["open_cases", "escalations", "sla"],
    productengineering: ["customer_blocking_bugs", "release_dependencies"],
    finance: ["arr", "invoice_status", "payment_risk"],
  },
  actions: ["task.create", "note.create", "success_plan.update"],
  governedActions: [],
};

const accountRenewalCsm: ComposedProjectionManifest = {
  id: "account_renewal_csm",
  primaryDomain: "account_success",
  roles: ["cs-manager"],
  workTypes: ["renewal"],
  entities: ["account", "opportunity", "contract"],
  include: {
    account_success: ["health", "success_plan", "risks"],
    sales: ["opportunity", "stakeholders", "commercial_history"],
    finance: ["invoice_status", "arr", "payment_risk"],
    legal: ["contract", "renewal_terms"],
    support: ["open_cases"],
  },
  actions: ["renewal.prepare", "customer.follow_up", "success_plan.update"],
  governedActions: ["renewal.commit", "pricing.change"],
};

const accountRenewalSales: ComposedProjectionManifest = {
  id: "account_renewal_sales",
  primaryDomain: "sales",
  roles: ["sales-manager"],
  workTypes: ["renewal"],
  entities: ["account", "opportunity"],
  include: {
    sales: ["opportunity", "quote", "buyer_committee", "commercial_risk"],
    "account-success": ["health", "renewal"],
    finance: ["payment_status"],
    support: ["escalations"],
  },
  actions: ["opportunity.update", "quote.prepare"],
  governedActions: ["pricing.change"],
};

const accountRenewalFinance: ComposedProjectionManifest = {
  id: "account_renewal_finance",
  primaryDomain: "finance",
  roles: ["finance"],
  workTypes: ["renewal"],
  entities: ["account"],
  include: {
    finance: ["arr", "invoices", "payment", "collections"],
    sales: ["commercial_commitment"],
    "account-success": ["renewal_risk"],
    legal: ["contract_terms"],
  },
  actions: ["invoice.modify"],
  governedActions: ["service_credit.issue"],
};

const CONTRACTS = [csm, salesManager, finance];
const MANIFESTS = [account360Csm, accountRenewalCsm, accountRenewalSales, accountRenewalFinance];

const acme = { id: "acct_acme", type: "account" };
const renewAcme = {
  id: "work_renew_acme",
  type: "renewal",
  primaryDomain: "account-success",
  participatingDomains: ["sales", "finance", "legal", "support", "founderops"],
};

const everything: ProjectionCompositionAuthority = {
  domainVisibility: {
    "account-success": ["*"],
    sales: ["*"],
    support: ["*"],
    finance: ["*"],
    legal: ["*"],
    productengineering: ["*"],
  },
  effectiveCapabilities: ["*"],
  approvalRequiredCapabilities: [],
};

const request = (
  overrides: Partial<ProjectionCompositionRequest> = {}
): ProjectionCompositionRequest => ({
  tenantId: "tenant_001",
  workspaceId: "ws_001",
  principalId: "user_csm",
  roleIds: ["cs-manager"],
  primaryDomain: "account-success",
  entity: acme,
  work: null,
  ...overrides,
});

const sectionsOf = (projection: ReturnType<typeof composeProjection>) =>
  Object.fromEntries(projection.sections.map((entry) => [entry.domain, entry.sections]));

describe("the frozen composition", () => {
  it("composes thirteen layers, with cross-domain between role and entity", () => {
    expect(WORKBENCH_PROJECTION_LAYERS).toEqual([
      "base_workbench",
      "tenant",
      "workspace",
      "primary_domain",
      "role",
      "cross_domain",
      "entity",
      "work",
      "connection",
      "capability",
      "governance",
      "continuity",
      "user_preferences",
    ]);
  });

  it("names the fifteen dimensions the engine composes from", () => {
    expect(PROJECTION_ENGINE_DIMENSIONS).toHaveLength(15);
    expect(PROJECTION_ENGINE_DIMENSIONS).toContain("participating_domains");
    expect(PROJECTION_ENGINE_DIMENSIONS).toContain("primary_domain");
  });

  it("keeps the worked examples consistent with the role and domain registries", () => {
    const domains = MANAGED_DOMAIN_CATALOG.map((entry) => entry.id);
    expect(validateProjectionComposition(CONTRACTS, MANIFESTS, domains)).toEqual([]);
    for (const contract of CONTRACTS) {
      const option = WORK_ROLE_OPTIONS.find((entry) => entry.role === contract.role);
      expect(option?.projectionId).toBe(contract.primaryDomains[0]);
    }
  });
});

describe("one projection, not six dashboards", () => {
  it("gives a CSM the account with bounded context from adjacent domains", () => {
    const projection = composeProjection(request(), everything, CONTRACTS, MANIFESTS);
    expect(projection).toMatchObject({
      status: "composed",
      projectionId: "account_360_csm",
      role: "cs-manager",
      primaryDomain: "account-success",
      entity: acme,
    });
    expect(projection.sections[0]).toEqual({
      domain: "account-success",
      origin: "primary",
      sections: ["health", "success_plan", "outcomes", "renewal", "risks"],
    });
    expect(projection.sections.slice(1).map((entry) => [entry.domain, entry.origin])).toEqual([
      ["sales", "cross_domain"],
      ["support", "cross_domain"],
      ["productengineering", "cross_domain"],
      ["finance", "cross_domain"],
    ]);
    expect(projection.withheld).toEqual([]);
  });

  it("shows the same account differently to Sales and to Finance", () => {
    const work = renewAcme;
    const asCsm = composeProjection(request({ work }), everything, CONTRACTS, MANIFESTS);
    const asSales = composeProjection(
      request({ work, roleIds: ["sales-manager"], primaryDomain: "sales" }),
      everything,
      CONTRACTS,
      MANIFESTS
    );
    const asFinance = composeProjection(
      request({ work, roleIds: ["finance"], primaryDomain: "finance" }),
      everything,
      CONTRACTS,
      MANIFESTS
    );

    expect([asCsm.projectionId, asSales.projectionId, asFinance.projectionId]).toEqual([
      "account_renewal_csm",
      "account_renewal_sales",
      "account_renewal_finance",
    ]);
    expect(sectionsOf(asCsm)["account-success"]).toEqual(["health", "success_plan", "risks"]);
    expect(sectionsOf(asSales).sales).toEqual([
      "opportunity",
      "quote",
      "buyer_committee",
      "commercial_risk",
    ]);
    expect(sectionsOf(asSales)["account-success"]).toEqual(["health", "renewal"]);
    expect(sectionsOf(asFinance).finance).toEqual(["arr", "invoices", "payment", "collections"]);

    // The hostname is an entry point. The Account and the Work are the same ones.
    for (const projection of [asCsm, asSales, asFinance]) {
      expect(projection.entity).toEqual(acme);
      expect(projection.work).toEqual({ id: "work_renew_acme", type: "renewal" });
      expect(projection.tenantId).toBe("tenant_001");
    }
  });

  it("accepts either spelling of a domain id", () => {
    const projection = composeProjection(
      request({ primaryDomain: "account_success", work: renewAcme }),
      everything,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection.projectionId).toBe("account_renewal_csm");
    expect(projection.primaryDomain).toBe("account-success");
  });
});

describe("cross-domain context is bounded", () => {
  it("is driven by the Work: a domain outside the Work adds nothing", () => {
    const work = { ...renewAcme, participatingDomains: ["sales", "finance"] };
    const projection = composeProjection(request({ work }), everything, CONTRACTS, MANIFESTS);
    expect(Object.keys(sectionsOf(projection))).toEqual(["account-success", "sales", "finance"]);
    expect(projection.withheld.filter((item) => item.kind === "section")).toEqual([
      { kind: "section", id: "contract", domain: "legal", reason: "not_participating" },
      { kind: "section", id: "renewal_terms", domain: "legal", reason: "not_participating" },
      { kind: "section", id: "open_cases", domain: "support", reason: "not_participating" },
    ]);
  });

  it("is capped by the role: a manifest cannot show what the role does not see", () => {
    const narrow: RoleProjectionContract = {
      ...csm,
      crossDomains: { sales: { visibility: ["opportunity"] } },
    };
    const projection = composeProjection(request(), everything, [narrow], MANIFESTS);
    expect(sectionsOf(projection)).toEqual({
      "account-success": ["health", "success_plan", "outcomes", "renewal", "risks"],
      sales: ["opportunity"],
    });
    expect(projection.withheld.every((item) => item.reason === "outside_role")).toBe(true);
  });

  it("never widens what the authority boundary granted", () => {
    const authority: ProjectionCompositionAuthority = {
      ...everything,
      domainVisibility: {
        "account-success": ["*"],
        sales: ["opportunity"],
        support: ["*"],
      },
    };
    const projection = composeProjection(request(), authority, CONTRACTS, MANIFESTS);
    expect(sectionsOf(projection)).toEqual({
      "account-success": ["health", "success_plan", "outcomes", "renewal", "risks"],
      sales: ["opportunity"],
      support: ["open_cases", "escalations", "sla"],
    });
    expect(
      projection.withheld.filter((item) => item.domain === "finance").map((item) => item.reason)
    ).toEqual(["not_authorized", "not_authorized", "not_authorized"]);
  });

  it("discloses nothing when the primary domain itself is not visible", () => {
    const authority = { ...everything, domainVisibility: { sales: ["*"] } };
    const projection = composeProjection(request(), authority, CONTRACTS, MANIFESTS);
    expect(projection).toMatchObject({
      status: "forbidden",
      projectionId: null,
      sections: [],
      actions: [],
      withheld: [],
    });
  });
});

describe("a role is a responsibility lens, not a second system", () => {
  it("has no projection of a domain that is not the role's own", () => {
    // A CSM arriving on the Sales host does not become a Sales user.
    const projection = composeProjection(
      request({ primaryDomain: "sales" }),
      everything,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection).toMatchObject({ status: "no_projection", sections: [], actions: [] });
    expect(projection.entity).toEqual(acme);
  });

  it("has no projection of Work its domain takes no part in", () => {
    const work = { ...renewAcme, participatingDomains: ["sales"] };
    const projection = composeProjection(
      request({ work, roleIds: ["finance"], primaryDomain: "finance" }),
      everything,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection.status).toBe("no_projection");
  });

  it("prefers the projection declared for the current Work", () => {
    expect(composeProjection(request(), everything, CONTRACTS, MANIFESTS).projectionId).toBe(
      "account_360_csm"
    );
    expect(
      composeProjection(request({ work: renewAcme }), everything, CONTRACTS, MANIFESTS).projectionId
    ).toBe("account_renewal_csm");
  });

  it("falls back to the standing projection when the Work has no projection of its own", () => {
    const work = { ...renewAcme, type: "onboarding" };
    expect(
      composeProjection(request({ work }), everything, CONTRACTS, MANIFESTS).projectionId
    ).toBe("account_360_csm");
  });
});

describe("actions follow role, capability and governance", () => {
  it("separates what the role may do from what needs approval", () => {
    const projection = composeProjection(
      request({ work: renewAcme }),
      everything,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection.actions).toEqual([
      { id: "renewal.prepare", mode: "allowed" },
      { id: "customer.follow_up", mode: "allowed" },
      { id: "success_plan.update", mode: "allowed" },
      { id: "renewal.commit", mode: "approval_required" },
    ]);
    expect(projection.withheld.filter((item) => item.kind === "action")).toEqual([
      { kind: "action", id: "pricing.change", reason: "denied_for_role" },
    ]);
  });

  it("gives Sales the pricing change the CSM is denied, under approval", () => {
    const projection = composeProjection(
      request({ work: renewAcme, roleIds: ["sales-manager"], primaryDomain: "sales" }),
      everything,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection.actions).toEqual([
      { id: "opportunity.update", mode: "allowed" },
      { id: "quote.prepare", mode: "allowed" },
      { id: "pricing.change", mode: "approval_required" },
    ]);
  });

  it("drops an action the principal has no effective capability for", () => {
    const authority = {
      ...everything,
      effectiveCapabilities: ["renewal.*", "success_plan.update"],
    };
    const projection = composeProjection(
      request({ work: renewAcme }),
      authority,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection.actions.map((action) => action.id)).toEqual([
      "renewal.prepare",
      "success_plan.update",
      "renewal.commit",
    ]);
    expect(projection.withheld).toContainEqual({
      kind: "action",
      id: "customer.follow_up",
      reason: "not_authorized",
    });
  });

  it("lets policy add approval but never remove it", () => {
    const authority = { ...everything, approvalRequiredCapabilities: ["success_plan.update"] };
    const projection = composeProjection(
      request({ work: renewAcme }),
      authority,
      CONTRACTS,
      MANIFESTS
    );
    expect(projection.actions).toContainEqual({
      id: "success_plan.update",
      mode: "approval_required",
    });
    expect(projection.actions).toContainEqual({ id: "renewal.commit", mode: "approval_required" });
  });

  it("refuses an action the role contract does not mention", () => {
    const manifest = { ...account360Csm, actions: ["production.deploy", "forecast.submit"] };
    const projection = composeProjection(request(), everything, CONTRACTS, [manifest]);
    expect(projection.actions).toEqual([]);
    expect(projection.withheld).toEqual([
      { kind: "action", id: "production.deploy", reason: "denied_for_role" },
      { kind: "action", id: "forecast.submit", reason: "outside_role" },
    ]);
  });
});

describe("declared contracts are checked", () => {
  it("reports contracts and manifests that contradict each other", () => {
    const badRole: RoleProjectionContract = {
      role: "cs-manager",
      primaryDomains: ["account-success"],
      crossDomains: { "account-success": { visibility: ["health"] }, moon: { visibility: ["x"] } },
      capabilities: { allow: ["task.create"], approvalRequired: [], deny: ["task.create"] },
    };
    const badManifest: ComposedProjectionManifest = {
      id: "bad",
      primaryDomain: "sales",
      roles: ["cs-manager", "ghost"],
      workTypes: [],
      entities: [],
      include: { finance: ["arr"] },
      actions: ["task.create"],
      governedActions: ["task.create"],
    };
    expect(
      validateProjectionComposition(
        [badRole],
        [badManifest],
        MANAGED_DOMAIN_CATALOG.map((entry) => entry.id)
      )
    ).toEqual([
      "role cs-manager: unknown domain moon",
      "role cs-manager: account-success is both primary and cross-domain",
      "role cs-manager: task.create is both permitted and denied",
      "projection bad: includes nothing from its primary domain",
      "projection bad: sales is not a primary domain of cs-manager",
      "projection bad: role ghost has no contract",
      "projection bad: task.create is listed as both free and governed",
    ]);
  });
});
