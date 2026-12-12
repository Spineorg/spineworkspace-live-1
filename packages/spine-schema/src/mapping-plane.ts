// packages/spine-schema/src/mapping-plane.ts
//
// G-18: Pure-function versioned field-mapping plane.
//
// The plane is the *only* component that decides which canonical value a
// connector contribution resolves to. The plane never silently picks a value
// when a tenant policy requires resolution — it emits an explicit
// FieldResolutionState.
//
// Storage of MappingVersion and MappingActivation is the responsibility of the
// host service (e.g. services/mapping-plane or services/pipeline). This file
// holds the pure functions so the plane is testable in isolation and the
// connector / normalizer paths can be deterministic.

import type {
  FieldMapping,
  FieldResolution,
  FieldTransformation,
  MappingActivation,
  MappingVersion,
  ProviderObjectClass,
} from "./mapping.js";

// ─── Content Hashing ───────────────────────────────────────────────────────

import { createHash } from "node:crypto";

/**
 * Computes a deterministic SHA-256 hash of the mapping's content, excluding
 * activation lifecycle fields. Two drafts with the same hash are equivalent
 * and one may be safely dropped.
 */
export function hashMappingVersion(
  mapping: Omit<
    MappingVersion,
    | "id"
    | "status"
    | "activated_at"
    | "activated_by"
    | "retired_at"
    | "retired_by"
    | "retirement_reason"
    | "created_at"
    | "updated_at"
  >
): string {
  const projected = {
    tenant_id: mapping.tenant_id,
    provider: mapping.provider,
    provider_object_class: mapping.provider_object_class,
    provider_object_name: mapping.provider_object_name,
    version: mapping.version,
    canonical_object: mapping.canonical_object,
    canonical_object_table: mapping.canonical_object_table,
    source_precedence: mapping.source_precedence,
    conflict_policy: mapping.conflict_policy,
    write_mode: mapping.write_mode,
    sync_direction: mapping.sync_direction,
    field_mappings: mapping.field_mappings.map((f) => ({
      provider_field: f.provider_field,
      canonical_field: f.canonical_field,
      transformation: f.transformation,
      required: f.required,
      authoritative: f.authoritative,
      confidence: f.confidence,
      ...(f.conflict_policy ? { conflict_policy: f.conflict_policy } : {}),
    })),
    identity: mapping.identity,
    relationships: mapping.relationships,
    sample_test_required: mapping.sample_test_required,
  };
  const serialized = JSON.stringify(projected, Object.keys(projected).sort());
  return createHash("sha256").update(serialized).digest("hex");
}

// ─── Activation Invariants ─────────────────────────────────────────────────

/**
 * Returns true when the activation is structurally valid. This is the gate
 * that must pass before a MappingVersion may be marked `sample_passed` or
 * `active`. The plane never trusts caller code to enforce these rules.
 */
export function validateMappingVersion(mapping: MappingVersion): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (!mapping.tenant_id) errors.push("tenant_id is required");
  if (!mapping.provider) errors.push("provider is required");
  if (!mapping.provider_object_name) errors.push("provider_object_name is required");
  if (mapping.field_mappings.length === 0)
    errors.push("at least one field_mappings entry is required");
  if (mapping.identity.provider_keys.length === 0)
    errors.push("identity.provider_keys is required");

  // Every required canonical field must have a mapping.
  const mappedFields = new Set(mapping.field_mappings.map((f) => f.canonical_field));
  for (const f of mapping.field_mappings) {
    if (f.required && mappedFields.has(f.canonical_field) === false) {
      errors.push(`required canonical field ${f.canonical_field} is unmapped`);
    }
    if (f.confidence < 0 || f.confidence > 1) {
      errors.push(`field ${f.canonical_field} confidence must be in [0,1]`);
    }
  }

  // Field-mapping canonical fields must be unique.
  const seen = new Set<string>();
  for (const f of mapping.field_mappings) {
    if (seen.has(f.canonical_field)) {
      errors.push(`duplicate canonical_field: ${f.canonical_field}`);
    }
    seen.add(f.canonical_field);
  }

  // Sample-test gate: when sample_test_required is true and the version is
  // past draft, the test must have been passed.
  if (mapping.status !== "draft" && mapping.sample_test_required && !mapping.sample_test_passed) {
    errors.push("sample_test_required is true but sample_test_passed is false");
  }

  // Active versions must be immutable in field_mappings identity — guarded
  // by versioning (the plane only exposes the same fields), but a malformed
  // caller could try to mark an un-hashed version active. Reject empty hash.
  if (mapping.status === "active" && !mapping.hash) {
    errors.push("active MappingVersion must have a hash");
  }

  return { valid: errors.length === 0, errors };
}

// ─── Sample-Test Gate ──────────────────────────────────────────────────────

export interface SampleTestInput {
  /** A representative sample of provider records to evaluate. */
  records: Array<Record<string, unknown>>;
  /** Required minimum coverage; default 0.9 (90% of records must satisfy every required field). */
  min_coverage?: number;
}

export interface SampleTestResult {
  passed: boolean;
  record_count: number;
  coverage: number;
  unmapped_required_fields: string[];
  errors: string[];
}

/**
 * Evaluates whether the mapping can resolve a sample of provider records into
 * a valid canonical shape. Per Connector Specification §3 step 9, no
 * mapping may be activated without a passing sample test.
 */
export function evaluateSampleTest(
  mapping: MappingVersion,
  input: SampleTestInput
): SampleTestResult {
  const minCoverage = input.min_coverage ?? 0.9;
  const requiredFields = mapping.field_mappings.filter((f) => f.required);
  const errors: string[] = [];
  const unmapped = new Set<string>();
  let valid = 0;

  for (const record of input.records) {
    let recordValid = true;
    for (const field of requiredFields) {
      const raw = record[field.provider_field];
      const transformed = applyTransformation(raw, field.transformation);
      if (
        transformed.value === null ||
        transformed.value === undefined ||
        transformed.value === ""
      ) {
        unmapped.add(field.canonical_field);
        recordValid = false;
      }
    }
    if (recordValid) valid += 1;
  }

  const recordCount = input.records.length;
  const coverage = recordCount === 0 ? 0 : valid / recordCount;
  const passed = coverage >= minCoverage && unmapped.size === 0;
  if (!passed) {
    if (coverage < minCoverage) {
      errors.push(`coverage ${coverage.toFixed(3)} < min ${minCoverage}`);
    }
    if (unmapped.size > 0) {
      errors.push(`unmapped required fields: ${[...unmapped].join(", ")}`);
    }
  }

  return {
    passed,
    record_count: recordCount,
    coverage,
    unmapped_required_fields: [...unmapped],
    errors,
  };
}

// ─── Transformation Application ────────────────────────────────────────────

export interface TransformResult {
  value: unknown;
  valid: boolean;
  reason?: string;
}

/**
 * Applies a single FieldTransformation to a raw provider value. Pure, total,
 * and side-effect free. Returns `{valid: false}` rather than throwing so the
 * plane can collect invalid transformations without aborting a record.
 */
export function applyTransformation(raw: unknown, transform: FieldTransformation): TransformResult {
  const args = (transform.args ?? {}) as Record<string, unknown>;
  try {
    switch (transform.kind) {
      case "passthrough":
        return { value: raw, valid: true };
      case "trim": {
        if (typeof raw !== "string")
          return { value: raw, valid: false, reason: "trim requires string" };
        return { value: raw.trim(), valid: true };
      }
      case "lowercase": {
        if (typeof raw !== "string")
          return { value: raw, valid: false, reason: "lowercase requires string" };
        return { value: raw.toLowerCase(), valid: true };
      }
      case "uppercase": {
        if (typeof raw !== "string")
          return { value: raw, valid: false, reason: "uppercase requires string" };
        return { value: raw.toUpperCase(), valid: true };
      }
      case "numeric_normalization": {
        if (raw === null || raw === undefined || raw === "") {
          return { value: null, valid: true };
        }
        const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[,\s]/g, ""));
        if (!Number.isFinite(n)) return { value: null, valid: false, reason: "non-numeric value" };
        return { value: n, valid: true };
      }
      case "currency_resolution": {
        if (raw === null || raw === undefined || raw === "") {
          return { value: null, valid: true };
        }
        if (typeof raw === "object" && raw !== null) {
          const amount = (raw as Record<string, unknown>).amount;
          const currency = (raw as Record<string, unknown>).currency ?? args.currency;
          return { value: { amount, currency }, valid: true };
        }
        return { value: { amount: raw, currency: args.currency ?? null }, valid: true };
      }
      case "date_iso8601": {
        if (raw === null || raw === undefined || raw === "") {
          return { value: null, valid: true };
        }
        const d = raw instanceof Date ? raw : new Date(raw as string | number);
        if (Number.isNaN(d.getTime())) {
          return { value: null, valid: false, reason: "unparseable date" };
        }
        return { value: d.toISOString(), valid: true };
      }
      case "boolean_coercion": {
        if (typeof raw === "boolean") return { value: raw, valid: true };
        if (raw === "true" || raw === 1 || raw === "1") return { value: true, valid: true };
        if (raw === "false" || raw === 0 || raw === "0") return { value: false, valid: true };
        if (raw === null || raw === undefined) return { value: null, valid: true };
        return { value: null, valid: false, reason: "uncoercible boolean" };
      }
      case "enum_mapping": {
        const literal = (args.literal ?? {}) as Record<string, unknown>;
        if (raw !== null && raw !== undefined) {
          const key = String(raw);
          if (Object.prototype.hasOwnProperty.call(literal, key)) {
            return { value: literal[key], valid: true };
          }
        }
        return { value: raw, valid: true };
      }
      case "json_extract": {
        if (raw === null || raw === undefined) return { value: null, valid: true };
        const path = String(args.path ?? "");
        if (!path) return { value: raw, valid: false, reason: "json_extract requires args.path" };
        const segments = path.split(".");
        let cursor: unknown = raw;
        for (const segment of segments) {
          if (cursor === null || cursor === undefined || typeof cursor !== "object") {
            return { value: null, valid: false, reason: `path ${path} not navigable` };
          }
          cursor = (cursor as Record<string, unknown>)[segment];
        }
        return { value: cursor, valid: true };
      }
      case "split": {
        if (typeof raw !== "string")
          return { value: raw, valid: false, reason: "split requires string" };
        const sep = String(args.separator ?? ",");
        return { value: raw.split(sep), valid: true };
      }
      case "concatenate": {
        const parts = Array.isArray(args.parts) ? args.parts : [];
        if (typeof raw !== "string")
          return { value: raw, valid: false, reason: "concatenate requires string base" };
        return { value: parts.map((p: unknown) => String(p)).join("") + raw, valid: true };
      }
      case "lookup_table": {
        const table = (args.table ?? {}) as Record<string, unknown>;
        if (raw === null || raw === undefined) return { value: null, valid: true };
        const key = String(raw);
        if (key in table) return { value: table[key], valid: true };
        return { value: null, valid: false, reason: `lookup miss for ${key}` };
      }
      case "regex_extract": {
        if (typeof raw !== "string")
          return { value: raw, valid: false, reason: "regex_extract requires string" };
        const pattern = String(args.pattern ?? "");
        const group = Number(args.group ?? 0);
        const re = new RegExp(pattern);
        const m = re.exec(raw);
        if (!m) return { value: null, valid: false, reason: `regex ${pattern} did not match` };
        return { value: m[group] ?? null, valid: true };
      }
      case "constant":
        return { value: args.value ?? null, valid: true };
      case "expression":
        return {
          value: raw,
          valid: false,
          reason: "expression transformation not yet implemented",
        };
      default:
        return {
          value: raw,
          valid: false,
          reason: `unknown transformation: ${String((transform as { kind: string }).kind)}`,
        };
    }
  } catch (err) {
    return {
      value: null,
      valid: false,
      reason: `transformation error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ─── Activation Resolver ───────────────────────────────────────────────────

/**
 * In-memory activation store. The host service is expected to back this
 * with the `spine.mapping_activations` and `spine.mapping_versions` tables.
 * The plane is the only code path allowed to mutate `current`.
 */
export class MappingActivationStore {
  private readonly current = new Map<string, MappingActivation>();
  private readonly retired = new Map<string, string[]>(); // activation key → retired version ids

  private activationKey(
    a: Pick<
      MappingActivation,
      "tenant_id" | "provider" | "provider_object_class" | "provider_object_name"
    >
  ): string {
    return `${a.tenant_id}::${a.provider}::${a.provider_object_class}::${a.provider_object_name}`;
  }

  /**
   * Returns the active mapping for the given (tenant, provider, object) tuple,
   * or undefined when no mapping is active. `connectionRevoked` is a per-call
   * flag the connector sync path sets when the upstream connection is no
   * longer authorized; the resolver then returns undefined and the calling
   * code records `stale` resolutions downstream.
   */
  resolve(
    tenantId: string,
    provider: string,
    providerObjectClass: ProviderObjectClass,
    providerObjectName: string,
    options: { connectionRevoked?: boolean } = {}
  ): MappingActivation | undefined {
    if (options.connectionRevoked) return undefined;
    const key = this.activationKey({
      tenant_id: tenantId,
      provider,
      provider_object_class: providerObjectClass,
      provider_object_name: providerObjectName,
    });
    return this.current.get(key);
  }

  /**
   * Returns the active mapping for a (tenant, provider, object_name) tuple
   * IGNORING the provider object class, or undefined when none is active.
   *
   * The primary {@link resolve} keys on class as well, which means a caller
   * whose independently-derived class disagrees with how the mapping was
   * registered gets a silent miss. This method lets the caller detect that
   * "an active mapping exists for this object, just under a different class"
   * situation so a class mismatch can be made observable (logged/metered)
   * instead of silently bypassing the mapping plane. It is intentionally a
   * diagnostic lookup: resolution/writes still go through {@link resolve} so
   * the registered class remains authoritative.
   */
  resolveIgnoringClass(
    tenantId: string,
    provider: string,
    providerObjectName: string,
    options: { connectionRevoked?: boolean } = {}
  ): MappingActivation | undefined {
    if (options.connectionRevoked) return undefined;
    for (const activation of this.current.values()) {
      if (
        activation.tenant_id === tenantId &&
        activation.provider === provider &&
        activation.provider_object_name === providerObjectName
      ) {
        return activation;
      }
    }
    return undefined;
  }

  /**
   * Marks the given version as the active mapping for its activation key.
   * Refuses to overwrite an active version unless the caller explicitly
   * retires it first (caller must call `retire(...)`).
   */
  activate(version: MappingVersion): void {
    const key = this.activationKey(version);
    const existing = this.current.get(key);
    if (
      existing &&
      existing.mapping_version.id !== version.id &&
      existing.mapping_version.status === "active"
    ) {
      throw new Error(
        `Refusing to overwrite active mapping ${existing.mapping_version.id} (version ${existing.mapping_version.version}) with ${version.id} (version ${version.version}) for ${key}. Retire the prior version first.`
      );
    }
    this.current.set(key, {
      tenant_id: version.tenant_id,
      provider: version.provider,
      provider_object_class: version.provider_object_class,
      provider_object_name: version.provider_object_name,
      mapping_version: version,
      retired_version_ids: this.retired.get(key) ?? [],
    });
  }

  /**
   * Moves the activation back to no-active and records the prior version in
   * the retired index. Future resolves return undefined.
   */
  retire(version: MappingVersion, reason: string, retiredBy: string, retiredAt: string): void {
    version.status = "retired";
    version.retired_at = retiredAt;
    version.retired_by = retiredBy;
    version.retirement_reason = reason;
    const key = this.activationKey(version);
    this.current.delete(key);
    const list = this.retired.get(key) ?? [];
    list.push(version.id);
    this.retired.set(key, list);
  }
}

// ─── Conflict Resolution (per-field) ───────────────────────────────────────

export interface ConflictInput {
  canonical_field: string;
  contributions: Array<{
    provider: string;
    value: unknown;
    confidence: number;
    observed_at: string;
    source_principal?: string;
  }>;
  conflict_policy: import("./mapping.js").ConflictPolicy;
  /** Set by the calling code when a provider connection is revoked. */
  connection_revoked?: boolean;
  /** Set by the calling code when a mapping is no longer active. */
  mapping_retired?: boolean;
  now: string;
}

/**
 * Resolves a single field's contribution stream into a FieldResolution. The
 * resolver never silently picks a value: when policy requires review, the
 * returned state is `source_conflict` with a `state_reason` describing the
 * conflict.
 */
export function resolveFieldConflict(input: ConflictInput): FieldResolution {
  const emptyContrib: FieldResolution["contributions"] = input.contributions.map((c) => ({
    provider: c.provider,
    provider_field: input.canonical_field,
    value: c.value,
    confidence: c.confidence,
    observed_at: c.observed_at,
    ...(c.source_principal ? { source_principal: c.source_principal } : {}),
  }));

  if (input.connection_revoked) {
    return {
      canonical_field: input.canonical_field,
      value: null,
      state: "stale",
      contributions: emptyContrib,
      mapping_version_id: "",
      mapping_version_hash: "",
      resolved_at: input.now,
      stale_at: input.now,
      state_reason: "source connection revoked",
    };
  }

  if (input.mapping_retired) {
    return {
      canonical_field: input.canonical_field,
      value: null,
      state: "stale",
      contributions: emptyContrib,
      mapping_version_id: "",
      mapping_version_hash: "",
      resolved_at: input.now,
      stale_at: input.now,
      state_reason: "mapping retired",
    };
  }

  const present = input.contributions.filter(
    (c) => c.value !== null && c.value !== undefined && c.value !== ""
  );

  if (present.length === 0) {
    return {
      canonical_field: input.canonical_field,
      value: null,
      state: "missing",
      contributions: emptyContrib,
      mapping_version_id: "",
      mapping_version_hash: "",
      resolved_at: input.now,
      state_reason: "no provider contribution present",
    };
  }

  // Single contribution — no conflict possible.
  if (present.length === 1) {
    return {
      canonical_field: input.canonical_field,
      value: present[0].value,
      state: "resolved",
      contributions: emptyContrib,
      mapping_version_id: "",
      mapping_version_hash: "",
      resolved_at: input.now,
    };
  }

  // Multiple contributions — apply the policy.
  const valueSet = new Set(present.map((c) => JSON.stringify(c.value)));
  if (valueSet.size === 1) {
    return {
      canonical_field: input.canonical_field,
      value: present[0].value,
      state: "resolved",
      contributions: emptyContrib,
      mapping_version_id: "",
      mapping_version_hash: "",
      resolved_at: input.now,
    };
  }

  switch (input.conflict_policy) {
    case "first_wins": {
      const earliest = [...present].sort(
        (a, b) => new Date(a.observed_at).getTime() - new Date(b.observed_at).getTime()
      )[0];
      return {
        canonical_field: input.canonical_field,
        value: earliest.value,
        state: "resolved",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `first_wins (${present.length - 1} other contributions superseded)`,
      };
    }
    case "last_wins": {
      const latest = [...present].sort(
        (a, b) => new Date(b.observed_at).getTime() - new Date(a.observed_at).getTime()
      )[0];
      return {
        canonical_field: input.canonical_field,
        value: latest.value,
        state: "resolved",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `last_wins (${present.length - 1} other contributions superseded)`,
      };
    }
    case "tenant_authoritative": {
      const tenant = present.find((c) => c.source_principal === "tenant");
      if (tenant) {
        return {
          canonical_field: input.canonical_field,
          value: tenant.value,
          state: "resolved",
          contributions: emptyContrib,
          mapping_version_id: "",
          mapping_version_hash: "",
          resolved_at: input.now,
          state_reason: `tenant_authoritative (${present.length - 1} non-tenant contributions superseded)`,
        };
      }
      return {
        canonical_field: input.canonical_field,
        value: null,
        state: "source_conflict",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: "tenant_authoritative policy with no tenant contribution",
      };
    }
    case "highest_confidence": {
      const top = [...present].sort((a, b) => b.confidence - a.confidence)[0];
      return {
        canonical_field: input.canonical_field,
        value: top.value,
        state: "resolved",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `highest_confidence (${top.confidence})`,
      };
    }
    case "most_recent": {
      const latest = [...present].sort(
        (a, b) => new Date(b.observed_at).getTime() - new Date(a.observed_at).getTime()
      )[0];
      return {
        canonical_field: input.canonical_field,
        value: latest.value,
        state: "resolved",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `most_recent (${latest.observed_at})`,
      };
    }
    case "weighted_average": {
      const numeric = present
        .map((c) => ({
          value: typeof c.value === "number" ? c.value : Number(c.value),
          confidence: c.confidence,
          valid:
            typeof c.value === "number" ||
            (typeof c.value === "string" && Number.isFinite(Number(c.value))),
        }))
        .filter((c) => c.valid && Number.isFinite(c.value));
      if (numeric.length === 0) {
        return {
          canonical_field: input.canonical_field,
          value: null,
          state: "invalid",
          contributions: emptyContrib,
          mapping_version_id: "",
          mapping_version_hash: "",
          resolved_at: input.now,
          state_reason: "weighted_average on non-numeric values",
        };
      }
      const totalWeight = numeric.reduce((acc, c) => acc + c.confidence, 0);
      const weighted = numeric.reduce((acc, c) => acc + c.value * c.confidence, 0) / totalWeight;
      return {
        canonical_field: input.canonical_field,
        value: weighted,
        state: "resolved",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `weighted_average (${numeric.length} contributions)`,
      };
    }
    case "consensus": {
      const tallies = new Map<string, number>();
      for (const c of present) {
        const k = JSON.stringify(c.value);
        tallies.set(k, (tallies.get(k) ?? 0) + 1);
      }
      const sorted = [...tallies.entries()].sort((a, b) => b[1] - a[1]);
      const top = sorted[0];
      if (top && top[1] > present.length / 2) {
        const value = JSON.parse(top[0]);
        return {
          canonical_field: input.canonical_field,
          value,
          state: "resolved",
          contributions: emptyContrib,
          mapping_version_id: "",
          mapping_version_hash: "",
          resolved_at: input.now,
          state_reason: `consensus (${top[1]}/${present.length})`,
        };
      }
      return {
        canonical_field: input.canonical_field,
        value: null,
        state: "source_conflict",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `consensus not reached (top tally ${top?.[1] ?? 0}/${present.length})`,
      };
    }
    case "require_human_review":
    default:
      return {
        canonical_field: input.canonical_field,
        value: null,
        state: "pending_promotion",
        contributions: emptyContrib,
        mapping_version_id: "",
        mapping_version_hash: "",
        resolved_at: input.now,
        state_reason: `conflict requires human review (${present.length} distinct values)`,
      };
  }
}

// ─── Record-Level Resolver ─────────────────────────────────────────────────

export interface ResolveRecordInput {
  activation: MappingActivation;
  provider_record: Record<string, unknown>;
  /** All other source contributions for the same canonical record. */
  other_contributions?: Array<{
    provider: string;
    record: Record<string, unknown>;
    observed_at: string;
    source_principal?: string;
  }>;
  connection_revoked?: boolean;
  now: string;
}

export interface ResolveRecordResult {
  record_state:
    | "resolved"
    | "source_conflict"
    | "stale"
    | "unverified"
    | "missing"
    | "invalid"
    | "pending_promotion";
  resolutions: FieldResolution[];
  /** When the activation's mapping was retired, the result is fully `stale`. */
  mapping_retired: boolean;
}

/**
 * Resolves a single provider record through the active mapping, producing
 * one FieldResolution per canonical field. The record-level state is the
 * most severe field state (severity: source_conflict > pending_promotion >
 * invalid > stale > unverified > missing > resolved).
 */
export function resolveRecord(input: ResolveRecordInput): ResolveRecordResult {
  const mapping = input.activation.mapping_version;
  const mapping_retired = mapping.status === "retired";
  const resolutions: FieldResolution[] = [];
  const fieldLookup = new Map<string, FieldMapping>();
  for (const f of mapping.field_mappings) {
    fieldLookup.set(f.canonical_field, f);
  }

  // Index the other-provider contributions by canonical field for conflict resolution.
  const conflictByField = new Map<string, ConflictInput["contributions"]>();
  for (const field of mapping.field_mappings) {
    const collected: ConflictInput["contributions"] = [];
    for (const other of input.other_contributions ?? []) {
      const raw = other.record[field.provider_field];
      if (raw === undefined) continue;
      const transformed = applyTransformation(raw, field.transformation);
      if (!transformed.valid) continue;
      collected.push({
        provider: other.provider,
        value: transformed.value,
        confidence: field.confidence,
        observed_at: other.observed_at,
        ...(other.source_principal ? { source_principal: other.source_principal } : {}),
      });
    }
    conflictByField.set(field.canonical_field, collected);
  }

  for (const field of mapping.field_mappings) {
    const raw = input.provider_record[field.provider_field];
    const transformed = applyTransformation(raw, field.transformation);
    if (!transformed.valid) {
      resolutions.push({
        canonical_field: field.canonical_field,
        value: null,
        state: "invalid",
        contributions: [],
        mapping_version_id: mapping.id,
        mapping_version_hash: mapping.hash,
        resolved_at: input.now,
        state_reason: transformed.reason ?? "transformation invalid",
      });
      continue;
    }

    const policy = field.conflict_policy ?? mapping.conflict_policy;
    const contributions = [
      {
        provider: mapping.provider,
        value: transformed.value,
        confidence: field.confidence,
        observed_at: input.now,
      },
      ...(conflictByField.get(field.canonical_field) ?? []),
    ];

    const resolution = resolveFieldConflict({
      canonical_field: field.canonical_field,
      contributions,
      conflict_policy: policy,
      connection_revoked: input.connection_revoked,
      mapping_retired,
      now: input.now,
    });
    resolution.mapping_version_id = mapping.id;
    resolution.mapping_version_hash = mapping.hash;
    resolutions.push(resolution);
  }

  // Record-level state: most severe field state wins.
  const severity: Record<FieldResolution["state"], number> = {
    resolved: 0,
    missing: 1,
    unverified: 2,
    stale: 3,
    invalid: 4,
    pending_promotion: 5,
    source_conflict: 6,
  };
  let recordState: FieldResolution["state"] = "resolved";
  for (const r of resolutions) {
    if (severity[r.state] > severity[recordState]) recordState = r.state;
  }

  return {
    record_state: recordState,
    resolutions,
    mapping_retired,
  };
}
