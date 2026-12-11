/**
 * Spine Network — Multimodal Context, Object Storage, and JSONB Canvas Plane
 *
 * Defines the four foundational data and presentation planes:
 * 1. Object Storage Plane: Governed storage (R2/S3/Lakebase) for documents, media, and evidence
 * 2. Document Embedding Plane: Hierarchical text and clause vector embeddings (dense + BM25)
 * 3. Image Embedding Plane: Visual and multimodal embeddings (diagrams, screenshots, charts, scans)
 * 4. Rich JSONB Canvas Context Envelope: Complete reactive canvas state hydrating the visual workspace
 */

// ─── 1. Object Storage Plane Contracts ────────────────────────────────────────

export type ObjectStorageProvider =
  | "cloudflare_r2"
  | "aws_s3"
  | "neon_lakebase"
  | "local_dev";

export type ObjectAccessClass =
  | "public"
  | "tenant_private"
  | "restricted_governed";

export interface ObjectStorageRecord {
  objectId: string;
  tenantId: string;
  workspaceId: string;
  bucket: string;
  key: string;
  contentType: string;
  sizeBytes: number;
  sha256Digest: string;
  storageUri: string;
  provider: ObjectStorageProvider;
  accessClass: ObjectAccessClass;
  provenance: {
    sourceSystem?: string;
    uploaderId: string;
    uploadedAt: string;
  };
  linkedEntityRefs: readonly string[];
  signedUrl?: string;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}

// ─── 2. Document & Image Embedding Contracts ──────────────────────────────────

export type EmbeddingModality = "text" | "image" | "multimodal_joint";

export interface DocumentEmbeddingRecord {
  embeddingId: string;
  tenantId: string;
  documentId: string;
  objectId?: string;
  chunkIndex: number;
  chunkType: "title" | "section" | "clause" | "table" | "paragraph";
  content: string;
  vector: readonly number[];
  dimensions: number;
  model: string;
  sparseTokens?: Record<string, number>;
  hierarchicalLevel: 1 | 2 | 3; // 1 = macro/document, 2 = section/clause, 3 = micro/sentence
  metadata: {
    clauseNumber?: string;
    jurisdiction?: string;
    entityBridgeKeys?: readonly string[];
    departmentScope?: string;
    aclClassification?: string;
    [key: string]: unknown;
  };
}

export interface ImageEmbeddingRecord {
  embeddingId: string;
  tenantId: string;
  objectId: string; // References ObjectStorageRecord
  imageUri: string;
  dimensions: number;
  model: string;
  vector: readonly number[];
  ocrExtractedText?: string;
  imageMetadata: {
    width: number;
    height: number;
    format: string;
    visualType: "diagram" | "screenshot" | "chart" | "document_scan" | "signature";
  };
  caption?: string;
  linkedEntityRefs: readonly string[];
}

// ─── 3. Rich JSONB Canvas Context Envelope ────────────────────────────────────

export type CanvasNodeCategory =
  | "entity"
  | "kpi"
  | "signal"
  | "work"
  | "document"
  | "image"
  | "decision";

export type CanvasNodeStatus =
  | "active"
  | "at-risk"
  | "completed"
  | "draft"
  | "attention_required";

export interface CanvasPosition {
  x: number;
  y: number;
}

export interface CanvasContextNode {
  id: string;
  nodeType: CanvasNodeCategory;
  title: string;
  subtitle?: string;
  status: CanvasNodeStatus;
  position: CanvasPosition;
  visualClass: string;
  jsonbPayload: Record<string, unknown>;
  linkedObjectId?: string;
  embeddingId?: string;
  badge?: {
    label: string;
    variant: "info" | "warning" | "destructive" | "success" | "neutral";
  };
}

export interface CanvasContextEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relationshipType: string; // e.g. "owns", "impacts", "proves", "references", "blocked_by"
  label?: string;
  directed: boolean;
  weight?: number;
}

export interface CanvasKpiCard {
  kpiKey: string;
  family: string;
  name: string;
  currentValue: number;
  targetValue: number;
  unit: string;
  trend: "up" | "down" | "flat";
  direction: "positive" | "negative" | "neutral";
  attentionRequired: boolean;
  bridgeEntityId: string;
}

export interface CanvasSignalAlert {
  signalId: string;
  severity: "critical" | "high" | "medium" | "low";
  headline: string;
  direction: string;
  detectedAt: string;
  sourceEntityId: string;
  recommendedAction?: string;
}

export interface CanvasDocumentCard {
  documentId: string;
  title: string;
  objectId: string;
  contentType: string;
  sizeBytes: number;
  sha256Digest: string;
  hasEmbedding: boolean;
  extractedClausesCount: number;
  storageUri: string;
}

export interface CanvasWorkItemNode {
  workItemId: string;
  title: string;
  status: string;
  priority: string;
  assignedActorId: string;
  activeAgents: readonly string[];
  causalParents: readonly string[];
}

export interface CanvasHostCard {
  hostType: string;
  hostBindingId: string;
  status: "connected" | "pending_authorization" | "degraded";
  activeCapabilitiesCount: number;
  lastActiveAt: string;
}

/**
 * Universal JSONB Canvas Context Envelope
 *
 * The authoritative, fully hydrated JSONB context document that feeds the visual canvas.
 * Can be fetched as a single reactive query or streamed over SSE.
 */
export interface CanvasContextEnvelope {
  canvasId: string;
  tenantId: string;
  workspaceId: string;
  focalEntity: {
    id: string;
    type: string;
    name: string;
    healthScore: number;
    arr: number;
    status: string;
  };
  summary: {
    title: string;
    subtitle: string;
    attentionNeeded: boolean;
    riskCount: number;
    activeAgentsCount: number;
  };
  nodes: readonly CanvasContextNode[];
  edges: readonly CanvasContextEdge[];
  kpiMatrix: readonly CanvasKpiCard[];
  signalsStream: readonly CanvasSignalAlert[];
  documentVault: readonly CanvasDocumentCard[];
  activeWorkDAG: readonly CanvasWorkItemNode[];
  hostCapabilities: readonly CanvasHostCard[];
  canvasDigest: string;
  version: number;
  updatedAt: string;
}
