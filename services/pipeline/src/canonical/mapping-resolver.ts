/**
 * Mapping Resolver
 *
 * Bridges the spine-schema mapping plane into the pipeline's canonical
 * write path. Takes raw provider data and produces resolved canonical
 * fields by looking up the tenant's active MappingVersion and running
 * it through `resolveRecord()`.
 *
 * When no active mapping exists for a (tenant, provider, object) tuple,
 * the resolver returns `has_mapping: false` so the caller falls back to
 * the legacy entity-type-map path.
 */

import type {
  FieldResolution,
  MappingActivation,
  ProviderObjectClass,
} from "@spineworkspace/spine-schema";
import { MappingActivationStore, resolveRecord } from "@spineworkspace/spine-schema";

// ─── Input / Output Types ───────────────────────────────────────────────────

export interface ResolveCanonicalInput {
  tenant_id: string;
  provider: string;
  provider_object_name: string;
  raw_data: Record<string, unknown>;
  /**
   * The provider object class (IDENTITY, BUSINESS_ENTITY, ACTIVITY, etc.).
   * Required for the activation-store lookup. The caller typically knows
   * this from the connector's object registry.
   */
  provider_object_class: ProviderObjectClass;
  /** ISO-8601 timestamp for resolution provenance. Defaults to now. */
  now?: string;
  /** Per-call flag for revoked connections — forces all fields to stale. */
  connection_revoked?: boolean;
}

export interface ResolvedCanonicalFields {
  /** The canonical object type (e.g. "Person", "Organization"). */
  canonical_type: string;
  /** The canonical table name (e.g. "spine_entities_person"). */
  canonical_table: string;
  /** Per-field resolutions with provenance and conflict state. */
  field_resolutions: FieldResolution[];
  /**
   * Flattened map of canonical_field → resolved value. Only includes fields
   * whose resolution state is "resolved". Callers use this to populate
   * canonical entity columns directly.
   */
  resolved_fields: Record<string, unknown>;
  /**
   * Record-level state: the most severe field resolution state.
   * Drives downstream decisions (e.g. "source_conflict" may route to
   * a human-review queue).
   */
  record_state: string;
  /** True when an active mapping was found and resolution ran. */
  has_mapping: true;
  /** The activation that produced this result. */
  activation: MappingActivation;
  /** Errors encountered during resolution (transformation failures, etc.). */
  errors: string[];
}

export interface NoMappingResult {
  has_mapping: false;
  canonical_type: undefined;
  canonical_table: undefined;
  field_resolutions: [];
  resolved_fields: {};
  record_state: "missing";
  activation: undefined;
  errors: [];
  /**
   * G-18 observability: set when NO mapping matched the classified
   * `provider_object_class` but an active mapping DOES exist for the same
   * (tenant, provider, object_name) under a DIFFERENT class. In that case the
   * classifier and the registered mapping disagree, so the mapping plane is
   * being silently bypassed. This flag lets the caller surface the mismatch
   * (log/metric) instead of an invisible legacy fallback. Undefined when the
   * miss is a genuine "no mapping registered" (the ordinary fallback case).
   */
  class_mismatch?: {
    /** The class the classifier derived (used as the lookup key). */
    classified: ProviderObjectClass;
    /** The class the tenant actually registered the mapping under. */
    registered: ProviderObjectClass;
  };
}

export type MappingResolutionResult = ResolvedCanonicalFields | NoMappingResult;

// ─── Resolver ───────────────────────────────────────────────────────────────

/**
 * Resolves raw provider data through the mapping plane, producing canonical
 * fields ready for the canonical-writer.
 *
 * Usage:
 * ```ts
 * const resolver = new MappingResolver(activationStore);
 * const result = resolver.resolve({
 *   tenant_id, provider, provider_object_name, raw_data,
 *   provider_object_class: "BUSINESS_ENTITY",
 * });
 * if (result.has_mapping) {
 *   // write result.resolved_fields to canonical store
 * } else {
 *   // fall back to legacy entity-type-map
 * }
 * ```
 */
export class MappingResolver {
  constructor(private readonly activationStore: MappingActivationStore) {}

  resolve(input: ResolveCanonicalInput): MappingResolutionResult {
    const {
      tenant_id,
      provider,
      provider_object_name,
      provider_object_class,
      raw_data,
      connection_revoked,
    } = input;

    const now = input.now ?? new Date().toISOString();

    // 1. Look up the active mapping for this (tenant, provider, object) tuple.
    const activation = this.activationStore.resolve(
      tenant_id,
      provider,
      provider_object_class,
      provider_object_name,
      { connectionRevoked: connection_revoked }
    );

    if (!activation) {
      // G-18 observability: distinguish a genuine "no mapping registered" miss
      // from a class mismatch, where an active mapping DOES exist for this
      // (tenant, provider, object_name) but was registered under a different
      // provider_object_class than the classifier derived. The latter silently
      // disables the mapping plane for the whole object type, so make it
      // visible rather than an invisible legacy fallback.
      const anyClass = this.activationStore.resolveIgnoringClass(
        tenant_id,
        provider,
        provider_object_name,
        { connectionRevoked: connection_revoked }
      );

      let class_mismatch: NoMappingResult["class_mismatch"];
      if (anyClass && anyClass.provider_object_class !== provider_object_class) {
        class_mismatch = {
          classified: provider_object_class,
          registered: anyClass.provider_object_class as ProviderObjectClass,
        };
        console.warn(
          `[MappingResolver] class mismatch: classified ${provider_object_class} for ` +
            `${provider}/${provider_object_name} (tenant ${tenant_id}) but an active mapping ` +
            `is registered under ${anyClass.provider_object_class}. The mapping plane is being ` +
            `bypassed and the legacy entity-type-map path will be used. ` +
            `Align the classifier or re-register the mapping under the classified class.`
        );
      }

      return {
        has_mapping: false,
        canonical_type: undefined,
        canonical_table: undefined,
        field_resolutions: [],
        resolved_fields: {},
        record_state: "missing",
        activation: undefined,
        errors: [],
        ...(class_mismatch ? { class_mismatch } : {}),
      };
    }

    // 2. Run the raw record through the mapping plane's resolveRecord().
    const result = resolveRecord({
      activation,
      provider_record: raw_data,
      connection_revoked,
      now,
    });

    const { mapping_version } = activation;

    // 3. Build resolved_fields — only fields in "resolved" state.
    const resolved_fields: Record<string, unknown> = {};
    const errors: string[] = [];

    for (const resolution of result.resolutions) {
      if (resolution.state === "resolved") {
        resolved_fields[resolution.canonical_field] = resolution.value;
      }

      // Collect transformation / resolution errors for observability.
      if (resolution.state === "invalid" || resolution.state === "source_conflict") {
        errors.push(
          `[${resolution.canonical_field}] ${resolution.state}: ${resolution.state_reason ?? "no reason provided"}`
        );
      }
    }

    return {
      has_mapping: true,
      canonical_type: mapping_version.canonical_object,
      canonical_table: mapping_version.canonical_object_table,
      field_resolutions: result.resolutions,
      resolved_fields,
      record_state: result.record_state,
      activation,
      errors,
    };
  }
}
