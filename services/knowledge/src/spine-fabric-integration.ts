/**
 * Knowledge Service — Spine Fabric Integration
 *
 * This module provides the bridge between the knowledge service and Spine Fabric.
 * It ensures all knowledge artifacts are stored using Spine Fabric contracts.
 *
 * ARCHITECTURAL PRINCIPLE:
 *   Knowledge derives from Spine, never replaces it.
 *   Memory informs truth. Memory is not truth.
 */

import type { CanonicalEntityEnvelope, SpineEvidenceRef, RootConcept } from "@spineworkspace/types";

// ============================================================================
// Types
// ============================================================================

/**
 * Knowledge document in Spine Fabric format.
 */
export interface SpineKnowledgeDocument {
  /** Canonical ID (generated from content hash) */
  canonical_id: string;

  /** Entity type (always 'knowledge') */
  entity_type: RootConcept;

  /** Tenant ID */
  tenant_id: string;

  /** Version number */
  version: number;

  /** Document payload */
  payload: {
    name: string;
    content_hash: string;
    doc_type: string;
    entity_type?: string;
    entity_id?: string;
    chunk_count: number;
    status: "processing" | "ready" | "failed";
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

/**
 * Knowledge chunk in Spine Fabric format.
 */
export interface SpineKnowledgeChunk {
  /** Canonical ID (generated from document + chunk index) */
  canonical_id: string;

  /** Entity type (always 'knowledge') */
  entity_type: RootConcept;

  /** Tenant ID */
  tenant_id: string;

  /** Version number */
  version: number;

  /** Chunk payload */
  payload: {
    document_id: string;
    chunk_index: number;
    content: string;
    content_hash: string;
    token_count: number;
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

/**
 * Knowledge embedding in Spine Fabric format.
 */
export interface SpineKnowledgeEmbedding {
  /** Canonical ID */
  canonical_id: string;

  /** Resource type (document, chunk, memory) */
  resource_kind: "document" | "chunk" | "memory";

  /** Resource ID */
  resource_id: string;

  /** Embedding model */
  model_key: string;

  /** Vector store */
  vector_store: "pgvector" | "vectorize" | "dual";

  /** Embedding vector */
  embedding: number[];

  /** Status */
  status: "active" | "stale" | "archived";
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Generate a canonical ID from content.
 * Uses a deterministic hash to ensure idempotency.
 */
export function generateCanonicalId(content: string, _tenant_id: string): string {
  // In production, use a proper hash function
  const hash = content.split("").reduce((a, b) => {
    a = (a << 5) - a + b.charCodeAt(0);
    return a & a;
  }, 0);
  return `knw_${Math.abs(hash).toString(16).padStart(12, "0")}`;
}

/**
 * Generate a content hash for deduplication.
 */
export function generateContentHash(content: string): string {
  // In production, use SHA-256 or similar
  return content
    .split("")
    .reduce((a, b) => {
      a = (a << 5) - a + b.charCodeAt(0);
      return a & a;
    }, 0)
    .toString(16);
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
 * Write a knowledge document to Spine Fabric.
 *
 * This replaces the legacy `files` table write.
 */
export async function writeKnowledgeDocument(
  sql: any,
  params: {
    tenant_id: string;
    name: string;
    content: string;
    doc_type: string;
    entity_type?: string;
    entity_id?: string;
  }
): Promise<SpineKnowledgeDocument> {
  const { tenant_id, name, content, doc_type, entity_type, entity_id } = params;

  const content_hash = generateContentHash(content);
  const canonical_id = generateCanonicalId(content, tenant_id);
  const now = new Date().toISOString();

  const document: SpineKnowledgeDocument = {
    canonical_id,
    entity_type: "knowledge",
    tenant_id,
    version: 1,
    payload: {
      name,
      content_hash,
      doc_type,
      entity_type,
      entity_id,
      chunk_count: 0,
      status: "processing",
    },
    evidence_refs: [createEvidenceRef("knowledge_service", "content", "payload.content")],
    metadata: {
      tags: [doc_type],
      labels: { doc_type },
      custom: {},
      created_at: now,
      updated_at: now,
      created_by: "knowledge_service",
      updated_by: "knowledge_service",
    },
  };

  // Write to knowledge.documents (canonical schema)
  await sql`
    INSERT INTO knowledge.documents (
      canonical_id,
      tenant_id,
      name,
      doc_type,
      entity_type,
      entity_id,
      content_hash,
      status,
      chunk_count,
      evidence_id,
      source_provider,
      metadata
    ) VALUES (
      ${canonical_id},
      ${tenant_id}::uuid,
      ${name},
      ${doc_type},
      ${entity_type || null},
      ${entity_id || null},
      ${content_hash},
      'processing',
      0,
      NULL,
      'knowledge_service',
      ${JSON.stringify(document.metadata)}
    )
    ON CONFLICT (canonical_id) DO UPDATE SET
      updated_at = NOW(),
      status = 'processing'
    RETURNING canonical_id
  `;

  return document;
}

/**
 * Write knowledge chunks to Spine Fabric.
 *
 * This replaces the legacy `document_chunks` table write.
 */
export async function writeKnowledgeChunks(
  sql: any,
  params: {
    tenant_id: string;
    document_id: string;
    chunks: string[];
  }
): Promise<SpineKnowledgeChunk[]> {
  const { tenant_id, document_id, chunks } = params;
  const now = new Date().toISOString();

  const spineChunks: SpineKnowledgeChunk[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const content_hash = generateContentHash(chunks[i]);
    const canonical_id = generateCanonicalId(`${document_id}:${i}`, tenant_id);

    const chunk: SpineKnowledgeChunk = {
      canonical_id,
      entity_type: "knowledge",
      tenant_id,
      version: 1,
      payload: {
        document_id,
        chunk_index: i,
        content: chunks[i],
        content_hash,
        token_count: chunks[i].split(/\s+/).length,
      },
      evidence_refs: [createEvidenceRef("knowledge_service", "content", "payload.content")],
      metadata: {
        tags: [],
        labels: { document_id, chunk_index: i.toString() },
        custom: {},
        created_at: now,
        updated_at: now,
        created_by: "knowledge_service",
        updated_by: "knowledge_service",
      },
    };

    // Write to knowledge.document_chunks (canonical schema)
    await sql`
      INSERT INTO knowledge.document_chunks (
        document_id,
        chunk_index,
        content,
        content_hash,
        token_count,
        search_document,
        metadata
      ) VALUES (
        ${document_id}::uuid,
        ${i},
        ${chunks[i]},
        ${content_hash},
        ${chunk.payload.token_count},
        TO_TSVECTOR('english', ${chunks[i]}),
        ${JSON.stringify(chunk.metadata)}
      )
      ON CONFLICT (document_id, chunk_index) DO UPDATE SET
        content = ${chunks[i]},
        content_hash = ${content_hash},
        updated_at = NOW()
    `;

    spineChunks.push(chunk);
  }

  // Update document chunk count
  await sql`
    UPDATE knowledge.documents
    SET chunk_count = ${chunks.length},
        status = 'ready',
        updated_at = NOW()
    WHERE canonical_id = ${document_id}
  `;

  return spineChunks;
}

/**
 * Write knowledge embeddings to Spine Fabric.
 *
 * This replaces the legacy `file_embeddings` and `chunk_embeddings` table writes.
 */
export async function writeKnowledgeEmbeddings(
  sql: any,
  params: {
    tenant_id: string;
    resource_kind: "document" | "chunk" | "memory";
    resource_id: string;
    embeddings: Array<{ index: number; embedding: number[]; content: string }>;
    model_key: string;
  }
): Promise<SpineKnowledgeEmbedding[]> {
  const { tenant_id, resource_kind, resource_id, embeddings, model_key } = params;

  const spineEmbeddings: SpineKnowledgeEmbedding[] = [];

  for (const emb of embeddings) {
    const canonical_id = generateCanonicalId(`${resource_id}:${emb.index}`, tenant_id);

    const embedding: SpineKnowledgeEmbedding = {
      canonical_id,
      resource_kind,
      resource_id,
      model_key,
      vector_store: "dual",
      embedding: emb.embedding,
      status: "active",
    };

    // Write to knowledge.embeddings (canonical schema)
    await sql`
      INSERT INTO knowledge.embeddings (
        canonical_id,
        resource_kind,
        resource_id,
        model_key,
        vector_store,
        embedding,
        status,
        metadata
      ) VALUES (
        ${canonical_id},
        ${resource_kind},
        ${resource_id}::uuid,
        ${model_key},
        'dual',
        ${JSON.stringify(emb.embedding)}::vector,
        'active',
        ${JSON.stringify({ chunk_index: emb.index })}
      )
      ON CONFLICT (canonical_id) DO UPDATE SET
        embedding = ${JSON.stringify(emb.embedding)}::vector,
        status = 'active',
        updated_at = NOW()
    `;

    spineEmbeddings.push(embedding);
  }

  return spineEmbeddings;
}

// NOTE: organizational memory writes live in D1 `org_memory` — the authoritative
// organizational-memory plane (ADR-2026-09-16-01). The former `writeMemory`
// helper targeting Neon `continuity.memories` was removed: it was never wired
// into the service and represented a competing memory store.
