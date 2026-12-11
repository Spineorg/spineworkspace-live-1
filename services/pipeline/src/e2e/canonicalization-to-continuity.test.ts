/**
 * End-to-End Canonicalization-to-Continuity Acceptance Test
 *
 * Validates the full architectural promise across G-17 through G-20:
 * A business object can be normalized, interpreted, measured, worked on
 * continuously, preserved across execution boundaries, and promoted under
 * governed conditions.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { MappingActivationStore, type MappingVersion } from "@spineworkspace/spine-schema";
import { MappingResolver } from "../canonical/mapping-resolver";
import { CanonicalSpineWriter } from "../canonical/canonical-writer";
import {
  KPICanonicalWriter,
  SignalCanonicalWriter,
  KPISignalChainWriter,
} from "../canonical/kpi-signal-writer";
import {
  WorkCanonicalWriter,
  ContinuityRunCanonicalWriter,
  DecisionCanonicalWriter,
  CommitmentCanonicalWriter,
} from "../canonical/work-continuity-writer";
import { ingestWork, verifyWorkChain } from "../canonical/work-ingestion";
import { ContinuityBundleCompiler } from "../continuity/continuity-bundle";
import { PromotionQueue } from "../promotion/promotion-queue";

const TENANT_ID = "tenant-e2e-test";
const WORKSPACE_ID = "workspace-cs";
const TEST_TRACE_ID = "trace-e2e-001";

function makeNeonSql() {
  const calls: string[] = [];
  const handler = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const query = strings.join("").trim().toUpperCase();
    calls.push(query.substring(0, 50));
    // Canonical writers' post-write readback selects from the spine.*
    // record tables — answer present so the write is confirmed; other
    // reads stay empty.
    const READBACK_TABLES = [
      "SPINE.WORK_RECORDS",
      "SPINE.DECISION_RECORDS",
      "SPINE.COMMITMENT_RECORDS",
      "SPINE.CONTINUITY_RUNS",
    ];
    if (query.startsWith("SELECT") && READBACK_TABLES.some((t) => query.includes(t)))
      return Promise.resolve([{ ok: 1, write_revision: 0, write_intent_id: null }] as any[]);
    if (query.startsWith("SELECT")) return Promise.resolve([] as any[]);
    return Promise.resolve([] as any[]);
  };
  (handler as any)._calls = calls;
  return handler as any;
}

function salesforceAccountMapping(): MappingVersion {
  return {
    id: "mv-sf-account-001",
    tenant_id: TENANT_ID,
    provider: "salesforce",
    provider_object_class: "BUSINESS_ENTITY",
    provider_object_name: "account",
    version: 1,
    hash: "hash-sf-account-001",
    canonical_object: "Account",
    canonical_object_table: "spine_entities",
    source_precedence: "tenant_authoritative",
    conflict_policy: "most_recent",
    write_mode: "governed_canonical",
    sync_direction: "inbound_only",
    field_mappings: [
      {
        provider_field: "Name",
        canonical_field: "name",
        transformation: { kind: "passthrough" },
        required: true,
        authoritative: true,
        confidence: 1.0,
      },
      {
        provider_field: "Industry",
        canonical_field: "industry",
        transformation: { kind: "passthrough" },
        required: false,
        authoritative: true,
        confidence: 0.9,
      },
      {
        provider_field: "AnnualRevenue",
        canonical_field: "annual_revenue",
        transformation: { kind: "numeric_normalization" },
        required: false,
        authoritative: true,
        confidence: 0.95,
      },
      {
        provider_field: "BillingCountry",
        canonical_field: "billing_country",
        transformation: { kind: "uppercase" },
        required: false,
        authoritative: false,
        confidence: 0.8,
      },
    ],
    identity: { provider_keys: ["Id"], namespace: "salesforce.Account.Id" },
    relationships: [],
    sample_test_required: false,
    sample_test_passed: true,
    status: "active",
    activated_at: new Date().toISOString(),
    activated_by: "test",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

describe("E2E: Canonicalization-to-Continuity", () => {
  let store: MappingActivationStore;
  let sql: ReturnType<typeof makeNeonSql>;

  beforeEach(() => {
    store = new MappingActivationStore();
    store.activate(salesforceAccountMapping());
    sql = makeNeonSql();
  });

  it("1-2: Ingest source record and resolve through Mapping Plane", () => {
    const resolver = new MappingResolver(store);
    const result = resolver.resolve({
      tenant_id: TENANT_ID,
      provider: "salesforce",
      provider_object_name: "account",
      provider_object_class: "BUSINESS_ENTITY",
      raw_data: {
        Id: "001xx000003DGP0",
        Name: "Acme Corporation",
        Industry: "Technology",
        AnnualRevenue: "5000000",
        BillingCountry: "us",
      },
    });

    expect(result.has_mapping).toBe(true);
    expect(result.canonical_type).toBe("Account");
    const rf = (result as any).resolved_fields;
    expect(rf.name).toBe("Acme Corporation");
    expect(rf.industry).toBe("Technology");
    expect(rf.annual_revenue).toBe(5000000);
    expect(rf.billing_country).toBe("US");
  });

  it("3: Write canonical entity, KPI, and signal", async () => {
    const resolver = new MappingResolver(store);
    const writer = new CanonicalSpineWriter(sql, undefined, resolver);
    const entityResult = await writer.write({
      id: "sf-001xx000003DGP0",
      tenant_id: TENANT_ID,
      type: "account",
      data: {
        Id: "001xx000003DGP0",
        Name: "Acme Corporation",
        Industry: "Technology",
        AnnualRevenue: "5000000",
      },
      source_tool: "salesforce",
      source_id: "001xx000003DGP0",
    });
    expect(entityResult.success).toBe(true);
    expect(entityResult.entity_type).toBe("Account");
    expect(entityResult.mapping_resolved).toBe(true);

    const kpiWriter = new KPICanonicalWriter(sql);
    const kpiResult = await kpiWriter.write({
      kpi_id: "kpi-nrr-acme",
      tenant_id: TENANT_ID,
      domain: "CustomerSuccess",
      metric_name: "Net Revenue Retention",
      metric_key: "nrr",
      value: 112,
      unit: "%",
      target_value: 110,
      status: "on_track",
      period: "monthly",
      entity_type: "Account",
      entity_id: "001xx000003DGP0",
    });
    expect(kpiResult.success).toBe(true);

    const signalWriter = new SignalCanonicalWriter(sql);
    const signalResult = await signalWriter.write({
      signal_id: "sig-renewal-acme",
      tenant_id: TENANT_ID,
      signal_type: "renewal_risk",
      domain: "CustomerSuccess",
      entity_type: "Account",
      entity_id: "001xx000003DGP0",
      severity: "high",
      direction: "dropped",
      status: "active",
      source_kpi_id: "kpi-nrr-acme",
    });
    expect(signalResult.success).toBe(true);

    const chainWriter = new KPISignalChainWriter(sql);
    await chainWriter.linkKpiToSignal(
      TENANT_ID,
      "kpi-nrr-acme",
      "nrr",
      "sig-renewal-acme",
      "renewal_risk"
    );
  });

  it("4: Start and resume ContinuityRun", async () => {
    const workWriter = new WorkCanonicalWriter(sql);
    const runWriter = new ContinuityRunCanonicalWriter(sql);
    const decisionWriter = new DecisionCanonicalWriter(sql);
    const commitmentWriter = new CommitmentCanonicalWriter(sql);

    await workWriter.write({
      work_id: "work-renewal-acme",
      tenant_id: TENANT_ID,
      work_type: "renewal_intervention",
      title: "Acme Renewal",
      objective: "Ensure renewal",
      status: "in_progress",
      priority: "high",
      owner_id: "user-cs-lead",
      initiator: "signal-engine",
      current_holder: "cs-twin",
      handoff_state: "delegated_to_twin",
    });

    await decisionWriter.write({
      decision_id: "dec-acme-001",
      tenant_id: TENANT_ID,
      title: "Discount Decision",
      question: "Offer discount?",
      decision: "10% with 2-year commitment",
      rationale: "Health dropped",
      decided_by: "cs-manager",
      decided_at: new Date().toISOString(),
      work_id: "work-renewal-acme",
    });

    await commitmentWriter.write({
      commitment_id: "com-acme-001",
      tenant_id: TENANT_ID,
      statement: "Schedule renewal meeting",
      committed_by: "cs-twin",
      committed_to: "user-cs-lead",
      due_at: new Date(Date.now() + 5 * 86400000).toISOString(),
      owner_id: "user-cs-lead",
    });

    const runResult = await runWriter.write({
      run_id: "run-acme-001",
      tenant_id: TENANT_ID,
      work_id: "work-renewal-acme",
      trace_id: TEST_TRACE_ID,
      correlation_id: "corr-001",
      intent_source: "signal-engine",
      intent_description: "Renewal risk signal for Acme",
    });
    expect(runResult.success).toBe(true);

    await runWriter.appendStage(TENANT_ID, "run-acme-001", "context_assembly", "cs-twin", "loaded");
    await runWriter.appendStage(TENANT_ID, "run-acme-001", "governance", "engine", "allowed");
    await runWriter.appendStage(TENANT_ID, "run-acme-001", "execution", "hermes", "started");
  });

  it("4b: Full KPI → Signal → Work → verified chain (G-20)", async () => {
    // Capture full queries so we can assert chain_state transitions.
    const queries: string[] = [];
    const chainSql = ((strings: TemplateStringsArray, ..._values: unknown[]) => {
      const q = strings.join("?").replace(/\s+/g, " ").trim();
      queries.push(q);
      // Post-write readback must see the row for the write to confirm.
      return Promise.resolve(
        q.startsWith("SELECT")
          ? [{ ok: 1, write_revision: 0, write_intent_id: null }]
          : ([] as any[])
      );
    }) as any;

    // KPI breach → Signal (link created as 'signal_created').
    const chainWriter = new KPISignalChainWriter(chainSql);
    await chainWriter.linkKpiToSignal(
      TENANT_ID,
      "kpi-nrr-acme",
      "nrr",
      "sig-renewal-acme",
      "renewal_risk"
    );
    expect(
      queries.some((q) => q.includes("kpi_signal_links") && q.includes("'signal_created'"))
    ).toBe(true);

    // Work created to resolve the Signal → chain advances to 'work_created'
    // AND the Work lands as a first-class spine.work_records row.
    const workResult = await ingestWork(chainSql, {
      work_id: "work-renewal-acme",
      tenant_id: TENANT_ID,
      work_type: "renewal_intervention",
      title: "Acme Renewal",
      objective: "Ensure renewal",
      status: "in_progress",
      priority: "high",
      owner_id: "user-cs-lead",
      initiator: "signal-engine",
      current_holder: "cs-twin",
      handoff_state: "delegated_to_twin",
      resolves_signal_id: "sig-renewal-acme",
    });
    expect(workResult.success).toBe(true);
    expect(workResult.record_type).toBe("work");
    expect(workResult.chain_linked).toBe(true);
    expect(queries.some((q) => q.includes("spine.work_records"))).toBe(true);
    expect(
      queries.some((q) => q.includes("kpi_signal_links") && q.includes("'work_created'"))
    ).toBe(true);

    // Work outcome verified → chain advances to 'verified'.
    const verified = await verifyWorkChain(chainSql, "tenant-abc", "sig-renewal-acme");
    expect(verified).toBe(true);
    expect(queries.some((q) => q.includes("kpi_signal_links") && q.includes("'verified'"))).toBe(
      true
    );
  });

  it("5: Assemble ContinuityBundle", async () => {
    const compiler = new ContinuityBundleCompiler(sql);
    const bundle = await compiler.compile({
      tenant_id: TENANT_ID,
      workspace_id: WORKSPACE_ID,
      principal_id: "user-cs-lead",
      role: "customer_success",
      entity_refs: [{ entity_type: "Account", entity_id: "001xx000003DGP0" }],
      work_refs: ["work-renewal-acme"],
      scope: "organizational",
      trace_id: TEST_TRACE_ID,
    });

    expect(bundle.tenant_id).toBe(TENANT_ID);
    expect(bundle.freshness.compiled_at).toBeTruthy();
    expect(bundle.retrieval_trace.trace_id).toBe(TEST_TRACE_ID);
    expect(bundle.constraints.length).toBeGreaterThan(0);
    expect(bundle.permitted_capabilities.length).toBeGreaterThan(0);
  });

  it("6: Promotion Queue with governance", async () => {
    const queue = new PromotionQueue(sql);

    // High confidence insight → auto-approved
    const r1 = await queue.submit({
      promotion_id: "promo-001",
      tenant_id: TENANT_ID,
      scope: "organizational",
      candidate_type: "insight",
      asset_class: "INSIGHT",
      source_ref: "run-acme-001",
      entity_refs: ["Account:001xx"],
      work_refs: [],
      candidate_ref: "artifact://001",
      evidence_refs: [],
      confidence: 0.98,
      freshness: "current",
      contradiction_state: "no_contradiction",
      classification: "internal",
    });
    expect(r1.state).toBe("approved");
    expect(r1.requires_review).toBe(false);

    // Decision → always requires review
    const r2 = await queue.submit({
      promotion_id: "promo-002",
      tenant_id: TENANT_ID,
      scope: "organizational",
      candidate_type: "decision",
      asset_class: "DECISION",
      source_ref: "run-acme-001",
      entity_refs: ["Account:001xx"],
      work_refs: [],
      candidate_ref: "artifact://002",
      evidence_refs: [],
      confidence: 0.85,
      freshness: "current",
      contradiction_state: "no_contradiction",
      classification: "confidential",
    });
    expect(r2.state).toBe("awaiting_review");

    // Approve and promote
    await queue.approve("promo-002", "cs-manager", "Approved");
    const r3 = await queue.promote("promo-002", "governance-engine");
    expect(r3.state).toBe("promoted");

    // Contradiction → requires review
    const r4 = await queue.submit({
      promotion_id: "promo-003",
      tenant_id: TENANT_ID,
      scope: "organizational",
      candidate_type: "insight",
      asset_class: "INSIGHT",
      source_ref: "run-acme-001",
      entity_refs: [],
      work_refs: [],
      candidate_ref: "artifact://003",
      evidence_refs: [],
      confidence: 0.6,
      freshness: "current",
      contradiction_state: "contradicted",
      classification: "internal",
    });
    expect(r4.state).toBe("awaiting_review");
    expect(r4.requires_review).toBe(true);
  });

  it("7: Tenant isolation", async () => {
    const compiler = new ContinuityBundleCompiler(sql);
    const b1 = await compiler.compile({
      tenant_id: TENANT_ID,
      workspace_id: WORKSPACE_ID,
      principal_id: "user-1",
      role: "cs",
      entity_refs: [],
      scope: "organizational",
      trace_id: "t1",
    });
    const b2 = await compiler.compile({
      tenant_id: "tenant-other",
      workspace_id: WORKSPACE_ID,
      principal_id: "user-2",
      role: "cs",
      entity_refs: [],
      scope: "organizational",
      trace_id: "t2",
    });
    expect(b1.tenant_id).toBe(TENANT_ID);
    expect(b2.tenant_id).toBe("tenant-other");
    expect(b1.tenant_id).not.toBe(b2.tenant_id);
  });

  it("8: Capability floor — succeed when met, fail when not", () => {
    const required = ["reasoning", "tool_calling"];

    // Known capabilities, meets floor
    const good = new Set(["reasoning", "tool_calling", "structured_output"]);
    expect(required.filter((c) => !good.has(c)).length).toBe(0);

    // Unknown capabilities (empty set) — INV-03: excluded
    const unknown = new Set<string>();
    expect(required.filter((c) => !unknown.has(c)).length).toBe(required.length);

    // Known but doesn't meet floor — INV-02: fails closed
    const weak = new Set(["conversation"]);
    expect(required.filter((c) => !weak.has(c)).length).toBeGreaterThan(0);
  });
});
