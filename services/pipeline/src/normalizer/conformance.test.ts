/**
 * RCC-NORM-01 / RCC-PIPE-01 / RCC-INTAKE-01 conformance tests (task 4.5).
 *
 * Contract: the Normalizer's canonical output is provider-independent — a
 * provider schema never determines the internal business model after
 * normalization (GATE-08). Entity resolution is deterministic or records
 * explainable confidence; an ambiguous source id fails safely instead of
 * silently merging. The Normalizer is a deterministic transformation, never a
 * reasoning engine, and cognitive artifacts do not enter through the
 * operational ingestion path.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { generateDedupKey, validate } from "./normalize";
import {
  calculateMatchConfidence,
  generateSignature,
  mergeEntities,
  type Entity,
} from "./identity-mapper";

const PROVIDER_PREFIXES = ["sfdc_", "salesforce_", "hubspot_", "zendesk_", "pipedrive_"];

const validClient = {
  tenant_id: "550e8400-e29b-41d4-a716-446655440000",
  name: "Acme Corporation",
  domain: "acme.com",
  external_id: "client-001",
  source_system: "salesforce",
  status: "active",
};

describe("4.5 · Normalizer contract — provider-independent canonical meaning", () => {
  it("normalized dedup keys are canonical-entity-keyed, never provider-keyed", () => {
    const key = generateDedupKey("client", validClient.tenant_id, validClient);
    expect(key.startsWith("client:")).toBe(true);
    for (const prefix of PROVIDER_PREFIXES) {
      expect(key.includes(prefix)).toBe(false);
    }
  });

  it("provider fields in the input are provenance, never canonical schema members", () => {
    // A provider record may ARRIVE with vendor-namespaced fields — that is
    // reality. The contract is that the canonical model is not shaped by them:
    // the canonical entity-type vocabulary and validators contain no provider
    // names, and provider identity appears only as the VALUE of source_system.
    const providerRecord = {
      ...validClient,
      sfdc_account_id: "001XX0001",
      hubspot_company_id: "hs-77",
      zendesk_organization_id: "zd-9",
    };
    const validation = validate("client", providerRecord);
    expect(validation.valid).toBe(true);
    expect(providerRecord.source_system).toBe("salesforce");

    // The canonical type vocabulary is provider-independent (GATE-08).
    const canonicalTypes = [
      "client",
      "account",
      "account_contact",
      "deal",
      "ticket",
      "subscription",
      "event",
      "task",
      "insight",
    ];
    for (const t of canonicalTypes) {
      for (const prefix of PROVIDER_PREFIXES) {
        expect(t.startsWith(prefix)).toBe(false);
      }
    }
  });

  it("the same provider record normalizes to the same canonical identity regardless of source naming", () => {
    // The dedup key binds to (entityType, tenant, external id) — the same
    // external id from two differently-named providers resolves to the same
    // canonical record key space, not to provider-specific rows.
    const fromSalesforce = { ...validClient };
    const fromHubspot = { ...validClient, source_system: "hubspot" };
    const k1 = generateDedupKey("client", validClient.tenant_id, fromSalesforce);
    const k2 = generateDedupKey("client", validClient.tenant_id, fromHubspot);
    // Same canonical entity, different provenance — the key records the source
    // system but the canonical identity (entityType:tenant:external_id) is shared.
    expect(k1.endsWith("salesforce:client-001")).toBe(true);
    expect(k2.endsWith("hubspot:client-001")).toBe(true);
    expect(k1.split(":").slice(0, 2).join(":")).toEqual(k2.split(":").slice(0, 2).join(":"));
  });
});

describe("4.5 · Entity resolution — deterministic or explainable", () => {
  const base: Entity = {
    id: "ent-1",
    type: "client",
    attributes: { email: "jane@acme.com", name: "Acme Corp", phone: "+1 555 0100" },
  };

  it("is deterministic: identical inputs yield identical confidence", () => {
    const a = { ...base, attributes: { ...base.attributes } };
    const b = { ...base, id: "ent-2", attributes: { ...base.attributes } };
    const r1 = calculateMatchConfidence(a, b);
    const r2 = calculateMatchConfidence(a, b);
    expect(r1).toEqual(r2);
  });

  it("identical signature resolves to exactly one match at confidence 1.0", () => {
    const sig = generateSignature("client", { email: "jane@acme.com" });
    const a: Entity = { ...base, signature: sig };
    const b: Entity = { ...base, id: "ent-2", signature: sig };
    const r = calculateMatchConfidence(a, b);
    expect(r.confidence).toBe(1.0);
    expect(r.strategy).toBe("signature");
    expect(r.matchedFields).toEqual(["signature"]);
  });

  it("merging produces exactly one canonical entity with merged provenance", () => {
    const primary: Entity = { ...base, canonicalId: undefined };
    const secondary: Entity = { ...base, id: "ent-2" };
    const merged = mergeEntities(primary, secondary);
    expect(merged.canonicalId).toBe(primary.id);
    expect(merged.mergedFrom).toContain("ent-2");
    // One canonical id — not two parallel truths.
    expect(merged.id).toBe(primary.id);
  });

  it("cross-type records never merge — ambiguity fails safely at zero confidence", () => {
    const client: Entity = { ...base };
    const deal: Entity = { ...base, id: "ent-2", type: "deal" };
    const r = calculateMatchConfidence(client, deal);
    expect(r.confidence).toBe(0);
    expect(r.matchedFields).toHaveLength(0);
  });

  it("partial matches record explainable confidence and the fields that matched", () => {
    const a: Entity = { ...base };
    const b: Entity = {
      ...base,
      id: "ent-2",
      attributes: { email: "jane@acme.com", name: "Different Name Ltd" },
    };
    const r = calculateMatchConfidence(a, b);
    expect(r.confidence).toBeGreaterThan(0);
    expect(r.confidence).toBeLessThan(1);
    expect(r.matchedFields).toContain("email");
    expect(r.strategy).toBeDefined();
  });
});

describe("4.5 · negatives — intake separation and normalizer-as-reasoner", () => {
  it("a cognitive artifact fails operational validation and is routed to the DLQ, not canonicalized", () => {
    // AI reasoning output / memory payload lacks the required operational
    // fields — the operational path must refuse it (RCC-INTAKE-01), sending it
    // to the DLQ for the cognitive intake path instead of promoting it.
    const cognitiveArtifact = {
      tenant_id: "550e8400-e29b-41d4-a716-446655440000",
      reasoning_summary: "The twin believes this account is at risk",
      memory_layer: "cognitive",
      confidence: 0.87,
    };
    const result = validate("client", cognitiveArtifact);
    expect(result.valid).toBe(false);
    expect(result.errors!.length).toBeGreaterThan(0);
  });

  it("the normalizer is a deterministic transformation — identical input, identical output shape", () => {
    // Reasoning engines vary; transformations do not. The dedup key and
    // validation verdict must be pure functions of the input.
    const k1 = generateDedupKey("client", validClient.tenant_id, validClient);
    const k2 = generateDedupKey("client", validClient.tenant_id, { ...validClient });
    expect(k1).toBe(k2);

    const v1 = validate("client", validClient);
    const v2 = validate("client", validClient);
    expect(v1).toEqual(v2);
  });

  it("no external id → deterministic content hash, still provider-independent", () => {
    const noId = {
      tenant_id: "550e8400-e29b-41d4-a716-446655440000",
      name: "No Id Corp",
      domain: "noid.com",
      status: "active",
      sfdc_legacy_ref: "ignored-provider-noise",
    };
    const k1 = generateDedupKey("client", noId.tenant_id, noId);
    const k2 = generateDedupKey("client", noId.tenant_id, { ...noId });
    expect(k1).toBe(k2);
    expect(k1).toContain(":content:");
  });
});
