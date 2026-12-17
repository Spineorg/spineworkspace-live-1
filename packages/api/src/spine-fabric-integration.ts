/**
 * API Package — Spine Fabric Integration
 * 
 * This module provides the bridge between the API package and Spine Fabric.
 * It ensures all entity writes are routed through Spine Fabric contracts.
 * 
 * ARCHITECTURAL PRINCIPLE:
 *   All entity/work state writes must go through Spine Fabric.
 *   The API package should not write directly to D1 tables.
 */

import type {
  CanonicalEntityEnvelope,
  SpineEvidenceRef,
  RootConcept,
} from "@spineworkspace/types";

// ============================================================================
// Types
// ============================================================================

/**
 * API entity in Spine Fabric format.
 */
export interface SpineApiEntity {
  /** Canonical ID */
  canonical_id: string;
  
  /** Entity type */
  entity_type: RootConcept;
  
  /** Tenant ID */
  tenant_id: string;
  
  /** Version number */
  version: number;
  
  /** Entity payload */
  payload: {
    title: string;
    description?: string;
    status: string;
    priority: string;
    category?: string;
    tags?: string[];
    owner?: string;
    due_date?: string;
    source: string;
    source_id?: string;
    parent_id?: string;
  };
  
  /** Evidence references */
  evidence_refs: SpineEvidenceRef[];
  
  /** Metadata */
  metadata: {
    tags: string[];
    labels: Record<string, string>;
    custom: Record<string, unknown>;
    created_at: string;
    updated_at: string;
    created_by: string;
    updated_by: string;
  };
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Generate a canonical ID from entity data.
 */
export function generateCanonicalId(
  entityType: string,
  sourceId: string,
  tenantId: string
): string {
  // Use source ID if available, otherwise generate
  if (sourceId) {
    return `${entityType}_${sourceId}`;
  }
  return `${entityType}_${crypto.randomUUID()}`;
}

/**
 * Create a Spine evidence reference.
 */
export function createEvidenceRef(
  source_connector: string,
  source_field: string,
  canonical_field: string,
  confidence: number = 1.0
): SpineEvidenceRef {
  return {
    source_connector,
    source_field,
    canonical_field,
    confidence,
    observed_at: new Date().toISOString(),
    transforms: [],
  };
}

// ============================================================================
// Spine Fabric Write Functions
// ============================================================================

/**
 * Write an entity to Spine Fabric via Pipeline.
 * 
 * This replaces the legacy `entities` table write.
 */
export async function writeEntityViaPipeline(
  pipeline: Fetcher,
  params: {
    tenant_id: string;
    entity_type: string;
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    category?: string;
    tags?: string[];
    owner?: string;
    due_date?: string;
    source?: string;
    source_id?: string;
    parent_id?: string;
    metadata?: Record<string, unknown>;
  }
): Promise<SpineApiEntity> {
  const {
    tenant_id,
    entity_type,
    title,
    description,
    status,
    priority,
    category,
    tags,
    owner,
    due_date,
    source,
    source_id,
    parent_id,
    metadata,
  } = params;
  
  const now = new Date().toISOString();
  const canonical_id = generateCanonicalId(entity_type, source_id || "", tenant_id);
  
  // Map entity_type to RootConcept
  const rootConcept = mapEntityTypeToRootConcept(entity_type);
  
  // Write through Pipeline (Spine Fabric contract)
  const pipelineRes = await pipeline.fetch(
    new Request("http://pipeline/api/write", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": tenant_id,
      },
      body: JSON.stringify({
        entity_type: rootConcept,
        source: source || "api",
        source_id: source_id || canonical_id,
        data: {
          title,
          description,
          status: status || "active",
          priority: priority || "medium",
          category,
          tags,
          owner,
          due_date,
          parent_id,
          ...metadata,
        },
      }),
    })
  );
  
  if (!pipelineRes.ok) {
    const err = await pipelineRes.text();
    throw new Error(`Pipeline write failed: ${err}`);
  }
  
  // Return Spine Fabric entity
  const entity: SpineApiEntity = {
    canonical_id,
    entity_type: rootConcept,
    tenant_id,
    version: 1,
    payload: {
      title,
      description,
      status: status || "active",
      priority: priority || "medium",
      category,
      tags,
      owner,
      due_date,
      source: source || "api",
      source_id,
      parent_id,
    },
    evidence_refs: [
      createEvidenceRef(source || "api", "title", "payload.title"),
    ],
    metadata: {
      tags: tags || [],
      labels: { category: category || "" },
      custom: metadata || {},
      created_at: now,
      updated_at: now,
      created_by: "api",
      updated_by: "api",
    },
  };
  
  return entity;
}

/**
 * Map API entity type to Spine RootConcept.
 */
function mapEntityTypeToRootConcept(entityType: string): RootConcept {
  const mapping: Record<string, RootConcept> = {
    task: "process",
    project: "project",
    goal: "objective",
    decision: "decision",
    note: "knowledge",
    document: "asset",
    contact: "person",
    organization: "organization",
    account: "organization",
    deal: "objective",
    opportunity: "objective",
    ticket: "process",
    incident: "signal",
    meeting: "conversation",
    email: "conversation",
    activity: "activity",
  };
  
  return mapping[entityType.toLowerCase()] || "process";
}
