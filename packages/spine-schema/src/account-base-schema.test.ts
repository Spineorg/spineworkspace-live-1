import { describe, it, expect } from "vitest";
import {
  createBaseAccount,
  validateBaseAccountInvariants,
  SchemaInvarianceViolationError,
} from "./account-base-schema.js";
import { DomainInteractionEngine, DomainEvent } from "./domain-interaction-graph.js";
import {
  AdaptiveSchemaManager,
  BASE_SPINE_ENTITY_TYPES,
  BASE_SPINE_SCHEMA_VERSION,
  createInitialBaseTenantSchema,
  propagateDataAndAdaptTenantSchema,
} from "./adaptive-schema-manager.js";

describe("Fixed Base Account Schema & Invariants", () => {
  it("creates a valid BaseAccount conforming to all invariants", () => {
    const account = createBaseAccount({
      id: "acc_001",
      tenant_id: "ten_alpha",
      name: "Acme Corporation",
      domain: "acme.com",
      lifecycle_stage: "customer",
      external_ids: {
        salesforce_id: "sf_12345",
        zendesk_id: "zd_67890",
      },
      kpis: {
        arr: 120000,
        health_score: 85,
      },
    });

    expect(account.id).toBe("acc_001");
    expect(account.tenant_id).toBe("ten_alpha");
    expect(account.domain).toBe("acme.com");
    expect(account.kpis.open_tickets_count).toBe(0);
    expect(account.kpis.unresolved_critical_incidents).toBe(0);
    expect(account.external_ids.salesforce_id).toBe("sf_12345");
    expect(account.relations.contact_ids).toEqual([]);
    expect(account.extensions).toEqual({});

    const validation = validateBaseAccountInvariants(account);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toHaveLength(0);
  });

  it("fails validation when required invariant fields are missing", () => {
    // Missing tenant_id and name
    const invalidAccount: any = {
      id: "acc_bad",
      domain: "bad.com",
      lifecycle_stage: "customer",
    };

    const validation = validateBaseAccountInvariants(invalidAccount);
    expect(validation.valid).toBe(false);
    expect(validation.errors.some((e) => e.includes("tenant_id"))).toBe(true);
    expect(validation.errors.some((e) => e.includes("name"))).toBe(true);
  });
});

describe("Adaptive Schema Growth & Extension Registry", () => {
  it("attaches connector-specific domain extensions without breaking base invariants", () => {
    const account = createBaseAccount({
      id: "acc_002",
      tenant_id: "ten_alpha",
      name: "Beta Global",
      domain: "betaglobal.com",
      lifecycle_stage: "customer",
    });

    // Attach Gong call intelligence extension
    const withGong = AdaptiveSchemaManager.attachExtension(account, {
      namespace: "gong_calls",
      connector_source: "gong-v2",
      schema_version: "1.0.0",
      attributes: {
        average_sentiment: 0.82,
        competitor_mentions: ["CompetitorX", "CompetitorY"],
        last_call_at: "2026-09-04T10:00:00Z",
      },
    });

    // Attach Mixpanel product telemetry extension
    const withBoth = AdaptiveSchemaManager.attachExtension(withGong, {
      namespace: "mixpanel_telemetry",
      connector_source: "mixpanel",
      schema_version: "2.1.0",
      attributes: {
        weekly_active_queries: 450,
        feature_flags_enabled: ["v2_dashboard", "ai_copilot"],
      },
    });

    // Base invariants remain intact
    expect(withBoth.id).toBe("acc_002");
    expect(withBoth.name).toBe("Beta Global");
    expect(validateBaseAccountInvariants(withBoth).valid).toBe(true);

    // Extensions are cleanly retrievable
    const gongExt = AdaptiveSchemaManager.getExtension(withBoth, "gong_calls");
    expect(gongExt).toBeDefined();
    expect(gongExt?.attributes.average_sentiment).toBe(0.82);

    const queries = AdaptiveSchemaManager.getExtensionAttribute<number>(
      withBoth,
      "mixpanel_telemetry",
      "weekly_active_queries"
    );
    expect(queries).toBe(450);
  });

  it("rejects extensions that attempt to collide with invariant base field names", () => {
    const account = createBaseAccount({
      id: "acc_003",
      tenant_id: "ten_alpha",
      name: "Gamma Tech",
      domain: "gamma.io",
      lifecycle_stage: "customer",
    });

    expect(() => {
      AdaptiveSchemaManager.attachExtension(account, {
        namespace: "kpis", // Collides with base field
        connector_source: "rogue-connector",
        schema_version: "1.0.0",
        attributes: { fake: 123 },
      });
    }).toThrow(SchemaInvarianceViolationError);

    expect(() => {
      AdaptiveSchemaManager.attachExtension(account, {
        namespace: "tenant_id", // Collides with base field
        connector_source: "rogue-connector",
        schema_version: "1.0.0",
        attributes: { tenant_id: "stolen" },
      });
    }).toThrow(SchemaInvarianceViolationError);
  });

  it("binds external system IDs smoothly", () => {
    const account = createBaseAccount({
      id: "acc_004",
      tenant_id: "ten_alpha",
      name: "Delta Systems",
      domain: "deltasystems.com",
      lifecycle_stage: "customer",
    });

    const updated = AdaptiveSchemaManager.bindExternalId(
      account,
      "stripe_customer_id",
      "cus_abc123"
    );
    expect(updated.external_ids.stripe_customer_id).toBe("cus_abc123");
  });
});

describe("Inter-Domain Interaction & Cascading Signal Contracts", () => {
  it("propagates Support ticket escalations to CS churn risk and Revenue renewal forecast", () => {
    const engine = new DomainInteractionEngine();
    const account = createBaseAccount({
      id: "acc_005",
      tenant_id: "ten_alpha",
      name: "Epsilon Analytics",
      domain: "epsilon.com",
      lifecycle_stage: "customer",
      kpis: {
        health_score: 90,
      },
    });

    const supportEscalationEvent: DomainEvent = {
      event_id: "evt_sup_999",
      source_domain: "Support",
      account_id: "acc_005",
      event_type: "SUPPORT_TICKET_ESCALATED",
      timestamp: new Date().toISOString(),
      payload: {
        ticket_id: "zd_ticket_54321",
        priority: "urgent",
        issue: "Production data pipeline stopped processing",
      },
    };

    const result = engine.processEvent(account, supportEscalationEvent);

    // Account level changes
    expect(result.updated_account.kpis.open_tickets_count).toBe(1);
    expect(result.updated_account.kpis.unresolved_critical_incidents).toBe(1);
    expect(result.updated_account.kpis.health_score).toBe(65); // 90 - 25
    expect(result.updated_account.kpis.churn_risk_score).toBe(0.35);

    // Cascading signals generated for other domains
    expect(result.cascading_signals).toHaveLength(2);

    const csSignal = result.cascading_signals.find((s) => s.target_domain === "CustomerSuccess");
    expect(csSignal).toBeDefined();
    expect(csSignal?.signal_name).toBe("CS_CHURN_RISK_ELEVATED");
    expect(csSignal?.severity).toBe("critical");

    const revSignal = result.cascading_signals.find((s) => s.target_domain === "Revenue");
    expect(revSignal).toBeDefined();
    expect(revSignal?.signal_name).toBe("REVENUE_RENEWAL_FORECAST_RISK");
    expect(revSignal?.severity).toBe("warning");
  });

  it("propagates Product feature releases to CS and Support deflection", () => {
    const engine = new DomainInteractionEngine();
    const account = createBaseAccount({
      id: "acc_006",
      tenant_id: "ten_alpha",
      name: "Zeta Networks",
      domain: "zeta.net",
      lifecycle_stage: "customer",
      kpis: {
        product_adoption_rate: 0.6,
      },
    });

    const featureShippedEvent: DomainEvent = {
      event_id: "evt_prod_101",
      source_domain: "ProductEngineering",
      account_id: "acc_006",
      event_type: "PRODUCT_FEATURE_SHIPPED",
      timestamp: new Date().toISOString(),
      payload: {
        feature_name: "Automated CSV Export",
      },
    };

    const result = engine.processEvent(account, featureShippedEvent);

    expect(result.updated_account.kpis.product_adoption_rate).toBeCloseTo(0.75);

    const csSignal = result.cascading_signals.find((s) => s.target_domain === "CustomerSuccess");
    expect(csSignal?.signal_name).toBe("FEATURE_RELEASE_ADOPTION_OPPORTUNITY");

    const supSignal = result.cascading_signals.find((s) => s.target_domain === "Support");
    expect(supSignal?.signal_name).toBe("SUPPORT_BACKLOG_DEFLECTION");
  });
});

describe("Two-Phase Adaptive Spine Tenant Lifecycle", () => {
  it("provisions the exact same Base Spine Schema v1 for every newly created user or org", () => {
    const userTenant = createInitialBaseTenantSchema({
      tenantId: "ten_user_1",
      workspaceId: "ws_1",
      ownerType: "user",
      now: "2026-11-27T00:00:00Z",
    });
    const orgTenant = createInitialBaseTenantSchema({
      tenantId: "ten_org_2",
      workspaceId: "ws_2",
      ownerType: "organization",
      now: "2026-11-27T00:00:00Z",
    });

    expect(userTenant.schemaVersion).toBe(BASE_SPINE_SCHEMA_VERSION);
    expect(orgTenant.schemaVersion).toBe(BASE_SPINE_SCHEMA_VERSION);
    expect(userTenant.adaptationStage).toBe("base_v1");
    expect(orgTenant.adaptationStage).toBe("base_v1");
    expect(userTenant.entityTypes).toEqual([...BASE_SPINE_ENTITY_TYPES]);
    expect(orgTenant.entityTypes).toEqual([...BASE_SPINE_ENTITY_TYPES]);
    expect(userTenant.domains).toEqual(orgTenant.domains);
    expect(userTenant.capabilities).toEqual(orgTenant.capabilities);
  });

  it("adapts tenant schema dynamically as data propagates while protecting base invariants", () => {
    const initial = createInitialBaseTenantSchema({
      tenantId: "ten_org_adapt",
      workspaceId: "ws_adapt",
      now: "2026-11-27T00:00:00Z",
    });

    const afterHubSpot = propagateDataAndAdaptTenantSchema(initial, {
      connectorId: "hubspot",
      entityTypes: ["Deal", "Opportunity", "Company"],
      domains: ["Sales", "CustomerSuccess"],
      capabilities: ["crm-sync", "deal-stage-update"],
      industryVertical: "saas",
      attributes: { pipeline_count: 3 },
      rawPayloadId: "hs_evt_1",
      confidenceScore: 0.96,
      propagatedAt: "2026-11-27T01:00:00Z",
    });

    expect(afterHubSpot.adaptationStage).toBe("adapted");
    expect(afterHubSpot.adaptationCount).toBe(1);
    expect(afterHubSpot.schemaVersion).toBe("1.0.1");
    expect(afterHubSpot.entityTypes).toEqual(
      expect.arrayContaining([...BASE_SPINE_ENTITY_TYPES, "company", "deal", "opportunity"])
    );
    expect(afterHubSpot.domains).toEqual(
      expect.arrayContaining(["personal", "sales", "customer-success"])
    );
    expect(afterHubSpot.propagatedConnectors).toEqual(["hubspot"]);
    expect(afterHubSpot.extensions.hubspot?.attributes.pipeline_count).toBe(3);

    expect(() =>
      propagateDataAndAdaptTenantSchema(afterHubSpot, {
        connectorId: "bad-connector",
        namespace: "tenant_id",
      })
    ).toThrow(SchemaInvarianceViolationError);
  });
});
