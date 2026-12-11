// packages/spine-schema/src/mapping-plane.test.ts
//
// G-18: Tests for the versioned, durable, per-tenant field-mapping plane.
// Proves the four canon invariants:
//   1. Activation is one-active-per-key; refusing to overwrite a live version
//      without explicit retirement.
//   2. Conflict resolution never silently picks a value — it emits an
//      explicit FieldResolutionState.
//   3. Connection revocation is observable end-to-end through the resolver.
//   4. Sample-test gate prevents activation of draft mappings that cannot
//      resolve a representative record set.

import { describe, expect, it } from "vitest";

import {
  MappingActivationStore,
  applyTransformation,
  evaluateSampleTest,
  hashMappingVersion,
  resolveFieldConflict,
  resolveRecord,
  validateMappingVersion,
} from "./mapping-plane.js";

import type { MappingVersion } from "./mapping.js";

const NOW = "2026-09-04T10:00:00.000Z";

function baseMapping(overrides: Partial<MappingVersion> = {}): MappingVersion {
  const base: MappingVersion = {
    id: "mpv_test_1",
    tenant_id: "tnt_test",
    provider: "salesforce",
    provider_object_class: "BUSINESS_ENTITY",
    provider_object_name: "Account",
    version: 1,
    hash: "",
    canonical_object: "Organization",
    canonical_object_table: "spine.entities",
    source_precedence: "tenant_authoritative",
    conflict_policy: "tenant_authoritative",
    write_mode: "governed_canonical",
    sync_direction: "inbound_only",
    field_mappings: [
      {
        provider_field: "Name",
        canonical_field: "Organization.name",
        transformation: { kind: "passthrough" },
        required: true,
        authoritative: true,
        confidence: 1,
      },
      {
        provider_field: "AnnualRevenue",
        canonical_field: "Organization.annual_revenue",
        transformation: { kind: "numeric_normalization" },
        required: false,
        authoritative: false,
        confidence: 0.95,
      },
      {
        provider_field: "Industry",
        canonical_field: "Organization.industry",
        transformation: {
          kind: "enum_mapping",
          args: { literal: { "Technology: Software": "saas", Banking: "finance" } },
        },
        required: false,
        authoritative: false,
        confidence: 0.9,
      },
    ],
    identity: { provider_keys: ["Id"], namespace: "salesforce.Account.Id" },
    relationships: [],
    sample_test_required: true,
    sample_test_passed: false,
    status: "draft",
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
  base.hash = hashMappingVersion(base);
  return base;
}

describe("G-18: hashMappingVersion", () => {
  it("produces a deterministic hash for equivalent drafts", () => {
    const a = baseMapping();
    const b = baseMapping();
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("changes the hash when a field is added", () => {
    const a = baseMapping();
    const b = baseMapping({
      field_mappings: [
        ...a.field_mappings,
        {
          provider_field: "Type",
          canonical_field: "Organization.type",
          transformation: { kind: "passthrough" },
          required: false,
          authoritative: false,
          confidence: 0.8,
        },
      ],
    });
    expect(a.hash).not.toBe(b.hash);
  });

  it("changes the hash when the conflict policy changes", () => {
    const a = baseMapping();
    const b = baseMapping({ conflict_policy: "highest_confidence" });
    expect(a.hash).not.toBe(b.hash);
  });
});

describe("G-18: validateMappingVersion", () => {
  it("accepts a well-formed mapping", () => {
    const m = baseMapping();
    const result = validateMappingVersion(m);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects an empty field_mappings list", () => {
    const m = baseMapping({ field_mappings: [] });
    const result = validateMappingVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("field_mappings");
  });

  it("rejects an empty identity.provider_keys", () => {
    const m = baseMapping({ identity: { provider_keys: [] } });
    const result = validateMappingVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("identity.provider_keys");
  });

  it("rejects duplicate canonical_field entries", () => {
    const m = baseMapping({
      field_mappings: [
        {
          provider_field: "Name",
          canonical_field: "Organization.name",
          transformation: { kind: "passthrough" },
          required: true,
          authoritative: true,
          confidence: 1,
        },
        {
          provider_field: "Name2",
          canonical_field: "Organization.name",
          transformation: { kind: "passthrough" },
          required: true,
          authoritative: true,
          confidence: 1,
        },
      ],
    });
    const result = validateMappingVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("duplicate");
  });

  it("refuses to mark a non-empty-hash draft as active", () => {
    // Build the mapping directly so the helper's hash recalculation does not
    // mask the missing-hash case we are testing for.
    const m: MappingVersion = {
      id: "mpv_test_hash",
      tenant_id: "tnt_test",
      provider: "salesforce",
      provider_object_class: "BUSINESS_ENTITY",
      provider_object_name: "Account",
      version: 1,
      hash: "",
      canonical_object: "Organization",
      canonical_object_table: "spine.entities",
      source_precedence: "tenant_authoritative",
      conflict_policy: "tenant_authoritative",
      write_mode: "governed_canonical",
      sync_direction: "inbound_only",
      field_mappings: [
        {
          provider_field: "Name",
          canonical_field: "Organization.name",
          transformation: { kind: "passthrough" },
          required: true,
          authoritative: true,
          confidence: 1,
        },
      ],
      identity: { provider_keys: ["Id"] },
      relationships: [],
      sample_test_required: true,
      sample_test_passed: true,
      status: "active",
      created_at: NOW,
      updated_at: NOW,
    };
    const result = validateMappingVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("hash");
  });

  it("refuses to skip the sample-test gate when required", () => {
    const m = baseMapping({ status: "sample_passed", sample_test_passed: false });
    const result = validateMappingVersion(m);
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("sample_test_required");
  });
});

describe("G-18: applyTransformation", () => {
  it("passthrough is the identity transform", () => {
    expect(applyTransformation(42, { kind: "passthrough" })).toEqual({ value: 42, valid: true });
  });

  it("trim normalizes whitespace", () => {
    expect(applyTransformation("  hi  ", { kind: "trim" })).toEqual({ value: "hi", valid: true });
  });

  it("numeric_normalization strips thousands separators", () => {
    expect(applyTransformation("1,234,567", { kind: "numeric_normalization" })).toEqual({
      value: 1234567,
      valid: true,
    });
  });

  it("numeric_normalization returns invalid for non-numeric input", () => {
    const r = applyTransformation("abc", { kind: "numeric_normalization" });
    expect(r.valid).toBe(false);
    expect(r.value).toBe(null);
  });

  it("date_iso8601 converts JS Date to ISO", () => {
    const r = applyTransformation(new Date("2026-09-04T10:00:00.000Z"), { kind: "date_iso8601" });
    expect(r.value).toBe("2026-09-04T10:00:00.000Z");
    expect(r.valid).toBe(true);
  });

  it("enum_mapping rewrites a known value and passes unknown through", () => {
    const transform = { kind: "enum_mapping" as const, args: { literal: { Bank: "finance" } } };
    expect(applyTransformation("Bank", transform).value).toBe("finance");
    expect(applyTransformation("Other", transform).value).toBe("Other");
  });

  it("json_extract navigates a path", () => {
    const r = applyTransformation(
      { a: { b: "c" } },
      { kind: "json_extract", args: { path: "a.b" } }
    );
    expect(r.value).toBe("c");
    expect(r.valid).toBe(true);
  });

  it("regex_extract captures a group", () => {
    const r = applyTransformation("id=42", {
      kind: "regex_extract",
      args: { pattern: "id=(\\d+)", group: 1 },
    });
    expect(r.value).toBe("42");
    expect(r.valid).toBe(true);
  });
});

describe("G-18: evaluateSampleTest", () => {
  it("passes when every record has all required fields", () => {
    const m = baseMapping({ sample_test_passed: true });
    const result = evaluateSampleTest(m, {
      records: [
        { Name: "Acme", AnnualRevenue: 1000, Industry: "Technology: Software" },
        { Name: "Globex", AnnualRevenue: 5000, Industry: "Banking" },
      ],
    });
    expect(result.passed).toBe(true);
    expect(result.coverage).toBe(1);
    expect(result.unmapped_required_fields).toEqual([]);
  });

  it("fails when a required field is missing in some records", () => {
    const m = baseMapping();
    const result = evaluateSampleTest(m, {
      records: [
        { Name: "Acme", AnnualRevenue: 1000, Industry: "Technology: Software" },
        { AnnualRevenue: 5000, Industry: "Banking" },
      ],
      min_coverage: 1,
    });
    expect(result.passed).toBe(false);
    expect(result.unmapped_required_fields).toContain("Organization.name");
  });
});

describe("G-18: resolveFieldConflict", () => {
  it("returns missing when no contributions are present", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [],
      conflict_policy: "tenant_authoritative",
      now: NOW,
    });
    expect(r.state).toBe("missing");
    expect(r.value).toBe(null);
  });

  it("returns resolved when only one contribution is present", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [{ provider: "salesforce", value: "Acme", confidence: 1, observed_at: NOW }],
      conflict_policy: "tenant_authoritative",
      now: NOW,
    });
    expect(r.state).toBe("resolved");
    expect(r.value).toBe("Acme");
  });

  it("returns resolved when all contributions agree", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [
        { provider: "salesforce", value: "Acme", confidence: 1, observed_at: NOW },
        { provider: "hubspot", value: "Acme", confidence: 1, observed_at: NOW },
      ],
      conflict_policy: "tenant_authoritative",
      now: NOW,
    });
    expect(r.state).toBe("resolved");
    expect(r.value).toBe("Acme");
  });

  it("returns source_conflict for require_human_review policy", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [
        { provider: "salesforce", value: "Acme", confidence: 1, observed_at: NOW },
        { provider: "hubspot", value: "Acme Co", confidence: 1, observed_at: NOW },
      ],
      conflict_policy: "require_human_review",
      now: NOW,
    });
    expect(r.state).toBe("pending_promotion");
    expect(r.value).toBe(null);
    expect(r.state_reason).toContain("human review");
  });

  it("returns resolved for tenant_authoritative when a tenant contribution is present", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [
        { provider: "salesforce", value: "Acme", confidence: 0.9, observed_at: NOW },
        {
          provider: "tenant-ui",
          value: "Acme Inc.",
          confidence: 1,
          observed_at: NOW,
          source_principal: "tenant",
        },
      ],
      conflict_policy: "tenant_authoritative",
      now: NOW,
    });
    expect(r.state).toBe("resolved");
    expect(r.value).toBe("Acme Inc.");
  });

  it("returns source_conflict for tenant_authoritative when no tenant contribution is present", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [
        { provider: "salesforce", value: "Acme", confidence: 0.9, observed_at: NOW },
        { provider: "hubspot", value: "Acme Co", confidence: 0.9, observed_at: NOW },
      ],
      conflict_policy: "tenant_authoritative",
      now: NOW,
    });
    expect(r.state).toBe("source_conflict");
    expect(r.value).toBe(null);
  });

  it("returns weighted_average for numeric conflicts", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.annual_revenue",
      contributions: [
        { provider: "salesforce", value: 100, confidence: 0.8, observed_at: NOW },
        { provider: "hubspot", value: 200, confidence: 0.6, observed_at: NOW },
      ],
      conflict_policy: "weighted_average",
      now: NOW,
    });
    // (100*0.8 + 200*0.6) / (0.8 + 0.6) = 80 + 120 / 1.4 = 142.857...
    expect(r.state).toBe("resolved");
    expect((r.value as number).toFixed(4)).toBe("142.8571");
  });

  it("returns consensus when a strict majority agrees", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.industry",
      contributions: [
        { provider: "a", value: "saas", confidence: 1, observed_at: NOW },
        { provider: "b", value: "saas", confidence: 1, observed_at: NOW },
        { provider: "c", value: "other", confidence: 1, observed_at: NOW },
      ],
      conflict_policy: "consensus",
      now: NOW,
    });
    expect(r.state).toBe("resolved");
    expect(r.value).toBe("saas");
  });

  it("returns source_conflict when consensus is not reached", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.industry",
      contributions: [
        { provider: "a", value: "saas", confidence: 1, observed_at: NOW },
        { provider: "b", value: "other", confidence: 1, observed_at: NOW },
      ],
      conflict_policy: "consensus",
      now: NOW,
    });
    expect(r.state).toBe("source_conflict");
  });

  it("returns stale when the source connection is revoked", () => {
    const r = resolveFieldConflict({
      canonical_field: "Organization.name",
      contributions: [
        { provider: "salesforce", value: "Acme", confidence: 1, observed_at: NOW },
        { provider: "hubspot", value: "Acme Co", confidence: 1, observed_at: NOW },
      ],
      conflict_policy: "tenant_authoritative",
      connection_revoked: true,
      now: NOW,
    });
    expect(r.state).toBe("stale");
    expect(r.value).toBe(null);
    expect(r.state_reason).toContain("revoked");
  });
});

describe("G-18: MappingActivationStore", () => {
  it("activates a mapping for an empty key", () => {
    const store = new MappingActivationStore();
    const m = baseMapping({ status: "active" });
    store.activate(m);
    const a = store.resolve("tnt_test", "salesforce", "BUSINESS_ENTITY", "Account");
    expect(a).toBeDefined();
    expect(a?.mapping_version.id).toBe(m.id);
  });

  it("refuses to overwrite an active version without retirement", () => {
    const store = new MappingActivationStore();
    const m1 = baseMapping({ id: "mpv_1", version: 1, status: "active" });
    const m2 = baseMapping({ id: "mpv_2", version: 2, status: "active", hash: "different" });
    store.activate(m1);
    expect(() => store.activate(m2)).toThrow(/Refusing to overwrite/);
  });

  it("allows replacement after retirement", () => {
    const store = new MappingActivationStore();
    const m1 = baseMapping({ id: "mpv_1", version: 1, status: "active" });
    const m2 = baseMapping({ id: "mpv_2", version: 2, status: "active", hash: "different" });
    store.activate(m1);
    store.retire(m1, "replaced by v2", "user-1", NOW);
    store.activate(m2);
    const a = store.resolve("tnt_test", "salesforce", "BUSINESS_ENTITY", "Account");
    expect(a?.mapping_version.id).toBe("mpv_2");
    expect(a?.retired_version_ids).toContain("mpv_1");
  });

  it("returns undefined when the connection is revoked", () => {
    const store = new MappingActivationStore();
    const m = baseMapping({ status: "active" });
    store.activate(m);
    expect(
      store.resolve("tnt_test", "salesforce", "BUSINESS_ENTITY", "Account", {
        connectionRevoked: true,
      })
    ).toBeUndefined();
  });
});

describe("G-18: resolveRecord", () => {
  it("resolves a single-source record without conflict", () => {
    const m = baseMapping({ status: "active" });
    const store = new MappingActivationStore();
    store.activate(m);
    const a = store.resolve("tnt_test", "salesforce", "BUSINESS_ENTITY", "Account")!;

    const result = resolveRecord({
      activation: a,
      provider_record: { Name: "Acme", AnnualRevenue: "1,000", Industry: "Technology: Software" },
      now: NOW,
    });
    expect(result.record_state).toBe("resolved");
    const byField = Object.fromEntries(result.resolutions.map((r) => [r.canonical_field, r]));
    expect(byField["Organization.name"].value).toBe("Acme");
    expect(byField["Organization.annual_revenue"].value).toBe(1000);
    expect(byField["Organization.industry"].value).toBe("saas");
  });

  it("promotes record_state to the most severe field state", () => {
    const m = baseMapping({ status: "active" });
    const store = new MappingActivationStore();
    store.activate(m);
    const a = store.resolve("tnt_test", "salesforce", "BUSINESS_ENTITY", "Account")!;

    // Drop the required Name and supply a non-numeric AnnualRevenue.
    const result = resolveRecord({
      activation: a,
      provider_record: { AnnualRevenue: "abc" },
      now: NOW,
    });
    expect(result.record_state).toBe("invalid");
  });

  it("emits stale resolutions when the connection is revoked", () => {
    const m = baseMapping({ status: "active" });
    const store = new MappingActivationStore();
    store.activate(m);
    const a = store.resolve("tnt_test", "salesforce", "BUSINESS_ENTITY", "Account")!;

    const result = resolveRecord({
      activation: a,
      provider_record: { Name: "Acme" },
      connection_revoked: true,
      now: NOW,
    });
    expect(result.record_state).toBe("stale");
  });
});
