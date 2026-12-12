/**
 * Mapping Resolver Loader (G-18)
 *
 * Best-effort hydration of a {@link MappingResolver} from the durable Neon
 * mapping plane (`spine.mapping_versions` + `spine.mapping_activations`,
 * migration 085). The production pipeline write path
 * (`services/pipeline/src/index.ts`) calls this to build a resolver so the
 * mapping plane is actually exercised instead of always falling back to the
 * legacy entity-type-map.
 *
 * Contract: this loader NEVER throws into the caller. When the mapping tables
 * are absent, empty, or the query fails, it returns `undefined` and the caller
 * constructs the `CanonicalSpineWriter` without a resolver — preserving the
 * pre-G-18 legacy behaviour exactly.
 */

import { MappingActivationStore, type MappingVersion } from "@spineworkspace/spine-schema";
import { MappingResolver } from "./mapping-resolver";

/** Neon SQL tagged template function (from @neondatabase/serverless). */
type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v == null ? fallback : String(v);
}

function asArray<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asObject(v: unknown): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* fall through */
    }
  }
  return {};
}

/**
 * Reconstructs a {@link MappingVersion} from an active `spine.mapping_versions`
 * row. Fields that are not needed by the resolver's `resolveRecord()` path are
 * defaulted defensively.
 */
export function rowToMappingVersion(row: Record<string, unknown>): MappingVersion {
  const identity = asObject(row.identity);
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    provider: asString(row.provider),
    provider_object_class: asString(
      row.provider_object_class
    ) as MappingVersion["provider_object_class"],
    provider_object_name: asString(row.provider_object_name),
    version: Number(row.version ?? 1),
    hash: asString(row.hash),
    canonical_object: asString(row.canonical_object) as MappingVersion["canonical_object"],
    canonical_object_table: asString(row.canonical_object_table),
    source_precedence: asString(
      row.source_precedence,
      "tenant_authoritative"
    ) as MappingVersion["source_precedence"],
    conflict_policy: asString(
      row.conflict_policy,
      "most_recent"
    ) as MappingVersion["conflict_policy"],
    write_mode: asString(row.write_mode, "governed_canonical") as MappingVersion["write_mode"],
    sync_direction: asString(
      row.sync_direction,
      "inbound_only"
    ) as MappingVersion["sync_direction"],
    field_mappings: asArray(row.field_mappings) as MappingVersion["field_mappings"],
    identity: {
      provider_keys: asArray<string>(identity.provider_keys),
      ...(typeof identity.namespace === "string" ? { namespace: identity.namespace } : {}),
    },
    relationships: asArray(row.relationships) as MappingVersion["relationships"],
    sample_test_required: Boolean(row.sample_test_required ?? true),
    sample_test_passed: Boolean(row.sample_test_passed ?? false),
    status: asString(row.status, "active") as MappingVersion["status"],
    created_at: asString(row.created_at) || new Date().toISOString(),
    updated_at: asString(row.updated_at) || new Date().toISOString(),
  };
}

export interface LoadMappingResolverOptions {
  /** Restrict hydration to a single tenant (recommended for per-request use). */
  tenantId?: string;
}

/**
 * Loads all active mapping versions for a tenant (or all tenants when none is
 * given) into a {@link MappingActivationStore} and returns a
 * {@link MappingResolver}. Returns `undefined` on ANY failure or when no active
 * mapping exists, so the caller falls back to the legacy write path.
 */
export async function loadMappingResolver(
  neonSql: NeonSqlFunction,
  options: LoadMappingResolverOptions = {}
): Promise<MappingResolver | undefined> {
  try {
    const { tenantId } = options;
    const rows = tenantId
      ? await neonSql`
          SELECT v.*
          FROM spine.mapping_versions v
          JOIN spine.mapping_activations a
            ON a.mapping_version_id = v.id
           AND a.status = 'active'
          WHERE v.status = 'active'
            AND v.tenant_id = ${tenantId}
        `
      : await neonSql`
          SELECT v.*
          FROM spine.mapping_versions v
          JOIN spine.mapping_activations a
            ON a.mapping_version_id = v.id
           AND a.status = 'active'
          WHERE v.status = 'active'
        `;

    if (!rows || rows.length === 0) {
      return undefined;
    }

    const store = new MappingActivationStore();
    let activated = 0;
    for (const row of rows) {
      try {
        store.activate(rowToMappingVersion(row));
        activated += 1;
      } catch {
        // A malformed / conflicting row must not sink the whole resolver.
      }
    }

    if (activated === 0) return undefined;
    return new MappingResolver(store);
  } catch (err) {
    // Mapping tables missing (pre-085), query failure, or no Neon — fall back
    // to the legacy path. This is intentionally non-fatal (G-18 best-effort).
    console.warn(
      `[loadMappingResolver] mapping plane unavailable, falling back to legacy write path: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return undefined;
  }
}
