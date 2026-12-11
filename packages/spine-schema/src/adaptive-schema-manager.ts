/**
 * Adaptive Schema Manager & Extension Registry
 *
 * Implements Canon 6.1 §5 and 05-SPINE-SCHEMA-BUSINESS-CONTEXT-STANDARD:
 * - Fixed Base Schema Invariance
 * - Dynamic, namespace-isolated domain extensions for connectors and tools
 * - Collision prevention & provenance tracking
 */

import {
  BaseAccount,
  DomainExtension,
  SchemaInvarianceViolationError,
  validateBaseAccountInvariants,
} from "./account-base-schema.js";
import { canonicalize } from "./fortress-hash.js";

/**
 * Reserved base field names that can never be overwritten by extensions.
 */
export const INVARIANT_BASE_FIELDS = new Set([
  "id",
  "tenant_id",
  "name",
  "domain",
  "lifecycle_stage",
  "owner_id",
  "csm_id",
  "executive_sponsor_id",
  "external_ids",
  "kpis",
  "relations",
  "extensions",
  "created_at",
  "updated_at",
]);

export interface ExtensionRegistrationParams {
  namespace: string;
  connector_source: string;
  schema_version: string;
  attributes: Record<string, unknown>;
  provenance?: {
    raw_payload_id?: string;
    confidence_score?: number;
  };
}

export class AdaptiveSchemaManager {
  /**
   * Attaches an adaptive domain/connector extension to an Account while verifying base invariance.
   */
  public static attachExtension(
    account: BaseAccount,
    params: ExtensionRegistrationParams
  ): BaseAccount {
    // 1. Invariance check on account itself
    const validation = validateBaseAccountInvariants(account);
    if (!validation.valid) {
      throw new SchemaInvarianceViolationError(
        `Cannot attach extension to invalid BaseAccount: ${validation.errors.join(", ")}`
      );
    }

    // 2. Namespace validation
    const ns = params.namespace.trim().toLowerCase();
    if (!ns || ns.length === 0) {
      throw new SchemaInvarianceViolationError("Extension namespace cannot be empty");
    }

    // 3. Collision check against invariant base fields
    if (INVARIANT_BASE_FIELDS.has(ns)) {
      throw new SchemaInvarianceViolationError(
        `Extension namespace "${ns}" collides with protected BaseAccount invariant field`
      );
    }

    // 4. Construct typed extension object
    const extension: DomainExtension = {
      connector_source: params.connector_source,
      schema_version: params.schema_version,
      last_updated_at: new Date().toISOString(),
      attributes: { ...params.attributes },
      provenance: params.provenance,
    };

    // 5. Return updated BaseAccount with updated extensions bag
    return {
      ...account,
      extensions: {
        ...account.extensions,
        [ns]: extension,
      },
      updated_at: new Date().toISOString(),
    };
  }

  /**
   * Retrieves an extension by namespace, returning undefined if not found.
   */
  public static getExtension(account: BaseAccount, namespace: string): DomainExtension | undefined {
    return account.extensions[namespace.toLowerCase().trim()];
  }

  /**
   * Extracts a specific attribute from an extension.
   */
  public static getExtensionAttribute<T = unknown>(
    account: BaseAccount,
    namespace: string,
    attributeKey: string
  ): T | undefined {
    const ext = this.getExtension(account, namespace);
    if (!ext || !ext.attributes) return undefined;
    return ext.attributes[attributeKey] as T | undefined;
  }

  /**
   * Updates an external ID for an originating SaaS tool.
   */
  public static bindExternalId(
    account: BaseAccount,
    connectorKey: string,
    externalId: string
  ): BaseAccount {
    return {
      ...account,
      external_ids: {
        ...account.external_ids,
        [connectorKey]: externalId,
      },
      updated_at: new Date().toISOString(),
    };
  }
}

// ─── Two-Phase Adaptive Spine Tenant Lifecycle ─────────────────────────────
// Phase 1: Every user or organization starts with the identical Base Spine Schema v1.
// Phase 2: As data propagates from connectors, MCP tools, webhooks, or domain writes,
//          the tenant schema adapts dynamically while preserving invariant base fields.

export const BASE_SPINE_SCHEMA_VERSION = "1.0.0";

export const BASE_SPINE_ENTITY_TYPES: readonly string[] = Object.freeze([
  "account",
  "contact",
  "conversation",
  "decision",
  "document",
  "meeting",
  "memory",
  "policy",
  "signal",
  "task",
  "work_item",
]);

export const BASE_SPINE_DOMAINS: readonly string[] = Object.freeze(["personal"]);

export const BASE_SPINE_CAPABILITIES: readonly string[] = Object.freeze([]);

export interface TenantAdaptiveSchemaState {
  tenantId: string;
  workspaceId?: string;
  ownerType: "user" | "organization";
  schemaVersion: string;
  adaptationStage: "base_v1" | "adapted";
  adaptationCount: number;
  entityTypes: string[];
  domains: string[];
  capabilities: string[];
  activeNamespaces: string[];
  propagatedConnectors: string[];
  industryVertical?: string;
  extensions: Record<string, DomainExtension>;
  createdAt: string;
  updatedAt: string;
}

export interface DataPropagationInput {
  connectorId: string;
  namespace?: string;
  entityTypes?: string[];
  domains?: string[];
  capabilities?: string[];
  industryVertical?: string;
  /** JSON-compatible mapping metadata, not observations. Supplied top-level
   * keys replace their prior value; omitted and undefined keys are kept. */
  attributes?: Record<string, unknown>;
  rawPayloadId?: string;
  confidenceScore?: number;
  propagatedAt?: string;
}

function normalizeSnakeKey(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeKebabKey(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function bumpPatchVersion(version: string, nextCount: number): string {
  const parts = version.split(".");
  if (parts.length !== 3) return `1.0.${nextCount}`;
  return `${parts[0]}.${parts[1]}.${nextCount}`;
}

/**
 * Phase 1: Provisions the identical Base Spine Schema v1 for every new user or organization.
 */
export function createInitialBaseTenantSchema(params: {
  tenantId: string;
  workspaceId?: string;
  ownerType?: "user" | "organization";
  now?: string;
}): TenantAdaptiveSchemaState {
  const timestamp = params.now ?? new Date().toISOString();
  return {
    tenantId: params.tenantId,
    workspaceId: params.workspaceId,
    ownerType: params.ownerType ?? "organization",
    schemaVersion: BASE_SPINE_SCHEMA_VERSION,
    adaptationStage: "base_v1",
    adaptationCount: 0,
    entityTypes: [...BASE_SPINE_ENTITY_TYPES],
    domains: [...BASE_SPINE_DOMAINS],
    capabilities: [...BASE_SPINE_CAPABILITIES],
    activeNamespaces: [],
    propagatedConnectors: [],
    extensions: {},
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * Phase 2: Adapts a tenant's Spine schema as real data propagates from connectors,
 * webhooks, MCP tools, or workbench actions while guarding Base Spine invariance.
 * A no-op preserves the version and the provenance of the last change. Raw
 * observations and delivery replay are the responsibility of the ingestion path.
 */
export function propagateDataAndAdaptTenantSchema(
  current: TenantAdaptiveSchemaState,
  propagation: DataPropagationInput
): TenantAdaptiveSchemaState {
  const connectorId = normalizeKebabKey(propagation.connectorId);
  if (!connectorId) {
    throw new SchemaInvarianceViolationError("Data propagation requires a non-empty connectorId");
  }

  const ns = normalizeSnakeKey(propagation.namespace ?? connectorId);
  if (!ns) {
    throw new SchemaInvarianceViolationError("Adaptive namespace cannot be empty");
  }
  if (INVARIANT_BASE_FIELDS.has(ns)) {
    throw new SchemaInvarianceViolationError(
      `Propagated namespace "${ns}" collides with protected Base Spine invariant field`
    );
  }

  const previous = Object.hasOwn(current.extensions, ns) ? current.extensions[ns] : undefined;
  if (previous && previous.connector_source !== connectorId) {
    throw new SchemaInvarianceViolationError(
      `Adaptive namespace "${ns}" belongs to another connector`
    );
  }

  const patch = Object.fromEntries(
    Object.entries(propagation.attributes ?? {}).filter(([, value]) => value !== undefined)
  );
  const previousAttributes = previous?.attributes ?? {};
  const attributes = { ...previousAttributes, ...patch };
  const nextIndustry = propagation.industryVertical ?? current.industryVertical;

  const nextEntityTypes = new Set(current.entityTypes);
  for (const et of propagation.entityTypes ?? []) {
    const normalized = normalizeSnakeKey(et);
    if (normalized) nextEntityTypes.add(normalized);
  }

  const nextDomains = new Set(current.domains);
  for (const domain of propagation.domains ?? []) {
    const normalized = normalizeKebabKey(domain);
    if (normalized) nextDomains.add(normalized);
  }

  const nextCapabilities = new Set(current.capabilities);
  for (const cap of propagation.capabilities ?? []) {
    const normalized = normalizeKebabKey(cap);
    if (normalized) nextCapabilities.add(normalized);
  }

  const namespaceChanged =
    !previous || canonicalize(attributes) !== canonicalize(previousAttributes);
  if (
    !namespaceChanged &&
    current.activeNamespaces.includes(ns) &&
    current.propagatedConnectors.includes(connectorId) &&
    nextEntityTypes.size === current.entityTypes.length &&
    nextDomains.size === current.domains.length &&
    nextCapabilities.size === current.capabilities.length &&
    nextIndustry === current.industryVertical
  ) {
    return current;
  }

  const now = propagation.propagatedAt ?? new Date().toISOString();
  const nextCount = current.adaptationCount + 1;
  const nextVersion = bumpPatchVersion(current.schemaVersion, nextCount);
  const nextExtensions: Record<string, DomainExtension> = {
    ...current.extensions,
    [ns]: {
      connector_source: connectorId,
      schema_version: nextVersion,
      last_updated_at: now,
      attributes: structuredClone(attributes),
      provenance: {
        raw_payload_id: propagation.rawPayloadId,
        confidence_score: propagation.confidenceScore,
      },
    },
  };

  return {
    ...current,
    schemaVersion: nextVersion,
    adaptationStage: "adapted",
    adaptationCount: nextCount,
    entityTypes: [...nextEntityTypes].sort(),
    domains: [...nextDomains].sort(),
    capabilities: [...nextCapabilities].sort(),
    activeNamespaces: [...new Set([...current.activeNamespaces, ns])].sort(),
    propagatedConnectors: [...new Set([...current.propagatedConnectors, connectorId])].sort(),
    industryVertical: nextIndustry,
    extensions: nextExtensions,
    updatedAt: now,
  };
}
