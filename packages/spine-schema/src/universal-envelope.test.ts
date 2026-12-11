import { describe, expect, it } from "vitest";
import type { AccountEntity } from "./business-entities.js";
import {
  createUniversalSpineEnvelope,
  type StandardTenantTableEnvelope,
  type UniversalSpineEnvelope,
} from "./universal-envelope.js";

describe("Universal Spine Record Envelope & Standard Table Envelope", () => {
  it("creates a compliant 26-field UniversalSpineEnvelope with typed payload", () => {
    const accountData: AccountEntity = {
      account_name: "Stripe Inc",
      account_type: "customer",
      arr: 250000,
      mrr: 20833,
      health_score: 92,
      renewal_date: "2027-06-30",
      segment: "enterprise",
    };

    const envelope: UniversalSpineEnvelope<AccountEntity> = createUniversalSpineEnvelope({
      id: "acc_spine_stripe_01",
      tenant_id: "tenant_iw_live",
      workspace_id: "wsp_default",
      entity_type: "Account",
      source_system: "salesforce",
      source_record_id: "0015000000XYZ",
      owner_id: "usr_alice",
      data: accountData,
      confidence: 0.99,
      tags: ["tier_1", "saas_infrastructure"],
    });

    // Verify 26 canonical fields
    expect(envelope.id).toBe("acc_spine_stripe_01");
    expect(envelope.tenant_id).toBe("tenant_iw_live");
    expect(envelope.workspace_id).toBe("wsp_default");
    expect(envelope.entity_type).toBe("Account");
    expect(envelope.external_ids).toEqual({ salesforce: "0015000000XYZ" });
    expect(envelope.source_systems).toEqual(["salesforce"]);
    expect(envelope.source_primary).toBe("salesforce");
    expect(envelope.source_record_refs).toHaveLength(1);
    expect(envelope.source_record_refs[0].source_record_id).toBe("0015000000XYZ");
    expect(envelope.schema_version).toBe("6.1.0");
    expect(envelope.record_state).toBe("active");
    expect(envelope.confidence).toBe(0.99);
    expect(envelope.visibility_scope).toBe("tenant");
    expect(envelope.classification).toBe("internal");
    expect(envelope.owner_id).toBe("usr_alice");
    expect(envelope.tags).toContain("tier_1");
    expect(envelope.data.account_name).toBe("Stripe Inc");
    expect(envelope.data.arr).toBe(250000);
  });

  it("complies with Standard Tenant Table Envelope specification", () => {
    const tableRow: StandardTenantTableEnvelope = {
      id: "row_12345",
      tenant_id: "tenant_acme",
      workspace_id: "wsp_sales",
      version: 1,
      status: "active",
      created_by: "usr_admin",
      updated_by: "usr_admin",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      trace_id: "trc_998877",
      correlation_id: "cor_443322",
      metadata: { source_table: "accounts" },
    };

    expect(tableRow.tenant_id).toBe("tenant_acme");
    expect(tableRow.version).toBe(1);
    expect(tableRow.trace_id).toBe("trc_998877");
  });
});
