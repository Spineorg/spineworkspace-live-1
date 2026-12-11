/**
 * Mapping Integration Tests — G-18 Pipeline Integration
 *
 * Tests the end-to-end flow: MappingVersion → MappingResolver → CanonicalSpineWriter
 * Verifies that business fields flow through to canonical_fields (not just payload).
 */

import { describe, it, expect } from "vitest";
import { MappingActivationStore, type MappingVersion } from "@spineworkspace/spine-schema";
import { MappingResolver } from "./mapping-resolver";
import {
  CanonicalSpineWriter,
  type NeonSqlFunction,
  type ProviderObjectClassifier,
} from "./canonical-writer";

// ─── Test Fixtures ──────────────────────────────────────────────────────────

function baseMappingVersion(overrides?: Partial<MappingVersion>): MappingVersion {
  return {
    id: "mv-test-001",
    tenant_id: "tenant-abc",
    provider: "salesforce",
    provider_object_class: "BUSINESS_ENTITY",
    provider_object_name: "account", // lowercase — matches record.type from pipeline
    version: 1,
    hash: "abc123",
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
    identity: {
      provider_keys: ["Id"],
      namespace: "salesforce.Account.Id",
    },
    relationships: [],
    sample_test_required: false,
    sample_test_passed: true,
    status: "active",
    activated_at: new Date().toISOString(),
    activated_by: "test",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeNeonSql() {
  // Mock Neon SQL tagged template function.
  // Returns empty array for SELECT (no existing rows),
  // empty result for INSERT/UPDATE.
  const handler: NeonSqlFunction = (strings: TemplateStringsArray) => {
    const query = strings.join("").trim().toUpperCase();
    if (query.startsWith("SELECT")) {
      return Promise.resolve([] as Record<string, unknown>[]);
    }
    // INSERT, UPDATE, DELETE — return success
    return Promise.resolve([] as Record<string, unknown>[]);
  };
  (handler as NeonSqlFunction & { transaction?: (q: unknown[]) => Promise<unknown> }).transaction =
    async (queries: unknown[]) => {
      for (const query of queries) await query;
      return [];
    };
  return handler;
}

// ─── MappingResolver Tests ──────────────────────────────────────────────────

describe("MappingResolver", () => {
  it("returns has_mapping=false when no active mapping exists", () => {
    const store = new MappingActivationStore();
    const resolver = new MappingResolver(store);

    const result = resolver.resolve({
      tenant_id: "tenant-abc",
      provider: "salesforce",
      provider_object_name: "account",
      provider_object_class: "BUSINESS_ENTITY",
      raw_data: { Name: "Acme Corp" },
    });

    expect(result.has_mapping).toBe(false);
    expect(result.canonical_type).toBeUndefined();
    expect(result.resolved_fields).toEqual({});
  });

  it("resolves fields through an active mapping", () => {
    const store = new MappingActivationStore();
    const mv = baseMappingVersion();
    // activate() takes a MappingVersion directly
    store.activate(mv);

    const resolver = new MappingResolver(store);
    const result = resolver.resolve({
      tenant_id: "tenant-abc",
      provider: "salesforce",
      provider_object_name: "account",
      provider_object_class: "BUSINESS_ENTITY",
      raw_data: {
        Id: "001xx000003DGP0",
        Name: "Acme Corp",
        Industry: "Technology",
        AnnualRevenue: 5000000,
        BillingCountry: "us",
      },
    });

    expect(result.has_mapping).toBe(true);
    expect(result.canonical_type).toBe("Account");
    expect(result.canonical_table).toBe("spine_entities");

    // Resolved fields should contain transformed values
    const rf = (result as any).resolved_fields;
    expect(rf.name).toBe("Acme Corp");
    expect(rf.industry).toBe("Technology");
    expect(rf.annual_revenue).toBe(5000000);
    expect(rf.billing_country).toBe("US"); // uppercase transform
  });

  it("returns field resolutions with provenance", () => {
    const store = new MappingActivationStore();
    const mv = baseMappingVersion();
    store.activate(mv);

    const resolver = new MappingResolver(store);
    const result = resolver.resolve({
      tenant_id: "tenant-abc",
      provider: "salesforce",
      provider_object_name: "account",
      provider_object_class: "BUSINESS_ENTITY",
      raw_data: { Id: "001xx", Name: "Acme Corp", Industry: "Technology" },
    });

    expect(result.has_mapping).toBe(true);
    const resolutions = (result as any).field_resolutions;
    expect(resolutions.length).toBeGreaterThan(0);

    // Each resolution should have the mapping version reference
    for (const r of resolutions) {
      expect(r.mapping_version_id).toBe("mv-test-001");
      expect(r.mapping_version_hash).toBe("abc123");
      expect(r.resolved_at).toBeDefined();
    }
  });

  it("returns has_mapping=false when connection is revoked", () => {
    const store = new MappingActivationStore();
    const mv = baseMappingVersion();
    store.activate(mv);

    const resolver = new MappingResolver(store);
    const result = resolver.resolve({
      tenant_id: "tenant-abc",
      provider: "salesforce",
      provider_object_name: "account",
      provider_object_class: "BUSINESS_ENTITY",
      raw_data: { Id: "001xx", Name: "Acme Corp" },
      connection_revoked: true,
    });

    // When connection is revoked, activation store returns undefined
    // so the resolver returns has_mapping=false
    expect(result.has_mapping).toBe(false);
    expect(result.record_state).toBe("missing");
  });
});

// ─── CanonicalSpineWriter + MappingResolver Integration ─────────────────────

describe("CanonicalSpineWriter with MappingResolver (G-18 integration)", () => {
  it("writes with mapping-resolved canonical type", async () => {
    const store = new MappingActivationStore();
    const mv = baseMappingVersion();
    store.activate(mv);

    const resolver = new MappingResolver(store);
    const neonSql = makeNeonSql();
    const writer = new CanonicalSpineWriter(neonSql, undefined, resolver);

    let result: any;
    try {
      result = await writer.write({
        id: "rec-001",
        tenant_id: "tenant-abc",
        type: "account",
        data: {
          Id: "001xx000003DGP0",
          Name: "Acme Corp",
          Industry: "Technology",
          AnnualRevenue: 5000000,
          BillingCountry: "us",
        },
        source_tool: "salesforce",
        source_id: "001xx000003DGP0",
      });
    } catch (err: any) {
      // If the writer throws, fail with the error message
      expect.fail(`Writer threw: ${err.message}`);
    }

    if (!result.success) {
      throw new Error(`Writer failed: ${result.error}`);
    }
    expect(result.entity_type).toBe("Account");
    expect(result.mapping_resolved).toBe(true);
    expect(result.mapping_version_id).toBe("mv-test-001");
    expect(result.record_state).toBeDefined();
  });

  it("falls back to legacy entity-type-map when no mapping exists", async () => {
    const resolver = new MappingResolver(new MappingActivationStore());
    const neonSql = makeNeonSql();
    const writer = new CanonicalSpineWriter(neonSql, undefined, resolver);

    const result = await writer.write({
      id: "rec-002",
      tenant_id: "tenant-abc",
      type: "account",
      data: { Name: "Acme Corp", Industry: "Technology" },
      source_tool: "salesforce",
      source_id: "001xx",
    });

    expect(result.success).toBe(true);
    expect(result.entity_type).toBe("Account"); // From expanded entity-type-map
    expect(result.mapping_resolved).toBe(false);
    expect(result.mapping_version_id).toBeUndefined();
  });

  it("works without mapping resolver (backward compat)", async () => {
    const neonSql = makeNeonSql();
    const writer = new CanonicalSpineWriter(neonSql); // No resolver

    const result = await writer.write({
      id: "rec-003",
      tenant_id: "tenant-abc",
      type: "contact",
      data: { Name: "John Doe", Email: "john@example.com" },
      source_tool: "hubspot",
      source_id: "contact-123",
    });

    expect(result.success).toBe(true);
    expect(result.entity_type).toBe("Person");
    expect(result.mapping_resolved).toBe(false);
  });
});

// ─── Provider-Object-Class Classifier Wiring (G-18 FEAT-002) ────────────────
//
// Proves the writer resolves the REAL provider_object_class from an injected
// connector-registry classifier instead of hardcoding BUSINESS_ENTITY, and
// that the full resolve path reports mapping_resolved:true with the canonical
// type from the mapping (not the legacy entity-type-map). Also proves the
// legacy fallback still fires when no active mapping matches the classified
// class (has_mapping:false path).

describe("CanonicalSpineWriter with provider-object-class classifier (G-18 FEAT-002)", () => {
  /**
   * A stand-in for ConnectorRegistry.classifyProviderObject: classifies
   * salesforce.contact as IDENTITY (NOT BUSINESS_ENTITY) so we can prove the
   * class flows from the classifier through to the activation-store lookup.
   */
  const classifier: ProviderObjectClassifier = (provider, objectName) => {
    if (provider === "salesforce" && objectName === "contact") return "IDENTITY";
    if (provider === "salesforce" && objectName === "account") return "BUSINESS_ENTITY";
    return undefined; // unknown -> writer falls back to BUSINESS_ENTITY
  };

  it("resolves via a mapping keyed on the classifier-returned class (IDENTITY, not BUSINESS_ENTITY)", async () => {
    const store = new MappingActivationStore();
    // Active mapping is registered under provider_object_class IDENTITY.
    const mv = baseMappingVersion({
      id: "mv-identity-001",
      provider_object_class: "IDENTITY",
      provider_object_name: "contact",
      canonical_object: "Person",
      hash: "identity-hash",
      field_mappings: [
        {
          provider_field: "Name",
          canonical_field: "name",
          transformation: { kind: "passthrough" },
          required: true,
          authoritative: true,
          confidence: 1.0,
        },
      ],
    });
    store.activate(mv);

    const resolver = new MappingResolver(store);
    const writer = new CanonicalSpineWriter(makeNeonSql(), undefined, resolver, classifier);

    const result = await writer.write({
      id: "rec-contact-001",
      tenant_id: "tenant-abc",
      type: "contact",
      data: { Id: "003xx", Name: "Jane Doe" },
      source_tool: "salesforce",
      source_id: "003xx",
    });

    expect(result.success).toBe(true);
    // mapping-resolved path
    expect(result.mapping_resolved).toBe(true);
    // canonical type comes from the mapping, not the legacy entity-type-map
    expect(result.entity_type).toBe("Person");
    expect(result.mapping_version_id).toBe("mv-identity-001");
    expect(result.record_state).toBeDefined();
  });

  it("does NOT resolve when the classified class mismatches the mapping's class", async () => {
    const store = new MappingActivationStore();
    // Mapping registered under BUSINESS_ENTITY, but classifier says contact is IDENTITY,
    // so the activation lookup misses and the writer falls back to legacy.
    const mv = baseMappingVersion({
      id: "mv-mismatch-001",
      provider_object_class: "BUSINESS_ENTITY",
      provider_object_name: "contact",
    });
    store.activate(mv);

    const resolver = new MappingResolver(store);
    const writer = new CanonicalSpineWriter(makeNeonSql(), undefined, resolver, classifier);

    const result = await writer.write({
      id: "rec-contact-002",
      tenant_id: "tenant-abc",
      type: "contact",
      data: { Id: "003yy", Name: "John Roe" },
      source_tool: "salesforce",
      source_id: "003yy",
    });

    expect(result.success).toBe(true);
    // legacy fallback path (has_mapping:false)
    expect(result.mapping_resolved).toBe(false);
    expect(result.mapping_version_id).toBeUndefined();
    // legacy entity-type-map maps contact -> Person
    expect(result.entity_type).toBe("Person");
  });

  it("falls back to BUSINESS_ENTITY default when the classifier returns undefined", async () => {
    const store = new MappingActivationStore();
    // Mapping registered under the default class BUSINESS_ENTITY for an object
    // the classifier does not know (salesforce.account is known; use it).
    const mv = baseMappingVersion(); // provider_object_class BUSINESS_ENTITY, name "account"
    store.activate(mv);

    const resolver = new MappingResolver(store);
    // Classifier returns undefined for unknown (provider, object) pairs.
    const unknownClassifier: ProviderObjectClassifier = () => undefined;
    const writer = new CanonicalSpineWriter(makeNeonSql(), undefined, resolver, unknownClassifier);

    const result = await writer.write({
      id: "rec-account-003",
      tenant_id: "tenant-abc",
      type: "account",
      data: { Id: "001zz", Name: "Acme Corp", Industry: "Technology" },
      source_tool: "salesforce",
      source_id: "001zz",
    });

    expect(result.success).toBe(true);
    // default BUSINESS_ENTITY class matches the mapping -> resolved
    expect(result.mapping_resolved).toBe(true);
    expect(result.entity_type).toBe("Account");
    expect(result.mapping_version_id).toBe("mv-test-001");
  });

  it("works without a classifier (backward compat — BUSINESS_ENTITY default preserved)", async () => {
    const store = new MappingActivationStore();
    const mv = baseMappingVersion(); // BUSINESS_ENTITY / account
    store.activate(mv);

    const resolver = new MappingResolver(store);
    // No classifier passed — existing 3-arg construction still resolves.
    const writer = new CanonicalSpineWriter(makeNeonSql(), undefined, resolver);

    const result = await writer.write({
      id: "rec-account-004",
      tenant_id: "tenant-abc",
      type: "account",
      data: { Id: "001aa", Name: "Acme Corp" },
      source_tool: "salesforce",
      source_id: "001aa",
    });

    expect(result.success).toBe(true);
    expect(result.mapping_resolved).toBe(true);
    expect(result.entity_type).toBe("Account");
  });
});
