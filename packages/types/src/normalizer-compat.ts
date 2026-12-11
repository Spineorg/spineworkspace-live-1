// Compatibility shim for legacy normalizer imports.
// Live repo migration note: replace consumers with direct imports from canonical modules.

import type { EntityFieldPolicy } from "./schema";
export type { EntityFieldPolicy };

export interface ResolvedSchema {
  tenant_id: string;
  department: string;
  industry?: string | null;
  version: string;
  entity_types: string[];
  priority_fields: Record<string, string[]>;
  resolved_at: string;
}

export interface ValidationError {
  field: string;
  entity_type: string;
  error: string;
  severity: "warning" | "error";
}

export function validateEntityType(raw: string): { resolved: string; isCanonical: boolean } {
  const resolved = (raw || "").toLowerCase().replace(/[-\s]/g, "_");
  const canonical = ["account", "contact", "deal", "ticket", "subscription", "event"];
  return { resolved, isCanonical: canonical.includes(resolved) };
}

export function resolveEntityTypeAlias(raw: string): string {
  if (!raw) return "";
  return raw.toLowerCase().replace(/[-\s]/g, "_");
}

export function getFieldPolicy(_entityType: string): EntityFieldPolicy {
  return { required_fields: [], allowed_fields: [] };
}

export {
  resolveTenantAdaptiveSchema,
  getAllowedFieldSetForEntity,
  pruneRecordToResolvedSchema,
} from "./adaptive-schema";

export type { ResolvedAdaptiveSchema } from "./adaptive-schema";

export interface SchemaAccessor {
  extractFields(schema: Record<string, any> | null, entityType: string): string[];
  filterEntityType(schema: Record<string, any> | null, entityType: string): boolean;
  validateField(
    field: string,
    value: unknown
  ): { field: string; error: string; severity: "warning" | "error" } | null;
  resolveSchema(
    _tenantId: string,
    _department: string,
    _industry?: string | null
  ): Promise<Record<string, any>>;
  getCachedSchema(
    _tenantId: string,
    _department: string,
    _industry?: string | null
  ): Promise<Record<string, any>>;
}

export function createSchemaAccessor(_opts: { KV_CACHE?: any }): SchemaAccessor {
  return {
    extractFields() {
      return [];
    },
    filterEntityType() {
      return true;
    },
    validateField() {
      return null;
    },
    async resolveSchema() {
      return {};
    },
    async getCachedSchema() {
      return {};
    },
  };
}
