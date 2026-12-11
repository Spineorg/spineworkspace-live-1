/**
 * Multimodal Context Fabric & 5-Tier Trust Contract (@spineworkspace/types).
 * Codifies canonical object references, storage modes, trust tiers, and
 * host-mediated evidence submission without opening any runtime store.
 */

export type TrustLevel =
  | "provider-verified"
  | "host-attested"
  | "host-reported"
  | "ai-derived"
  | "human-verified";

export type FileStorageMode = "referenced" | "managed" | "derived";

export type ExecutionMode = "direct" | "host-mediated" | "delegated";

export type FabricLayerId =
  | "canonical-records"
  | "knowledge-memory"
  | "artifacts-files"
  | "tasks-delegation"
  | "audit-evidence";

export interface FabricLayerSpec {
  id: FabricLayerId;
  name: string;
  backingStore: string;
  role: string;
}

export interface FabricObject {
  objectId: string;
  tenantId: string;
  workspaceId: string;
  source: {
    provider: string;
    connectionId: string;
    externalId: string;
    externalUrl?: string;
    version?: string;
  };
  content: {
    filename: string;
    mimeType: string;
    sizeBytes: number;
    checksum?: string;
    storageRef?: string;
  };
  context: {
    entityIds: string[];
    accountId?: string;
    classification: string[];
    tags: string[];
  };
  processing: {
    extractionStatus: "not_started" | "running" | "done" | "failed";
    indexingStatus: "not_started" | "running" | "done" | "failed";
    extractedContentRef?: string;
    embeddingRefs?: string[];
  };
  governance: {
    accessPolicyId: string;
    retentionPolicyId: string;
    provenanceId: string;
  };
  storageMode: FileStorageMode;
  createdAt: string;
  observedAt: string;
}

export interface HostEvidenceSubmission {
  capabilityId: string;
  source: {
    provider: string;
    host: string;
    sourceAccountRef: string;
    executionMode: "host-mediated";
  };
  evidence: {
    observedAt: string;
    schemaVersion: "1.0";
    trust: TrustLevel;
    records: Array<{ externalId: string; title: string; summary: string }>;
  };
  idempotencyKey: string;
}

export interface DelegatedTask {
  taskId: string;
  capabilityId: string;
  status: "proposed" | "approved" | "queued" | "claimed" | "completed" | "expired";
  runtimeId?: string;
}

export const FABRIC_LAYERS: readonly FabricLayerSpec[] = [
  {
    id: "canonical-records",
    name: "Canonical Records & Context",
    backingStore: "Postgres SQL + JSONB",
    role: "Canonical identity, relationships, adaptive context, and transactions",
  },
  {
    id: "knowledge-memory",
    name: "Knowledge & Memory",
    backingStore: "Vector Index + CouchDB",
    role: "Embeddings, keyword retrieval, and conversational continuity",
  },
  {
    id: "artifacts-files",
    name: "Artifacts & Multimodal Files",
    backingStore: "R2 Object Storage",
    role: "Documents, media, transcripts, and immutable evidence objects",
  },
  {
    id: "tasks-delegation",
    name: "Tasks & Delegation",
    backingStore: "D1 + KV",
    role: "Ingestion jobs, checkpoints, routing, and delegated execution state",
  },
  {
    id: "audit-evidence",
    name: "Audit & Provenance Evidence",
    backingStore: "Immutable Evidence Log + Redis Cache",
    role: "Host-attested submissions, cryptographic digests, and compliance trails",
  },
] as const;

export const FILE_MODES: ReadonlyArray<{ id: FileStorageMode; detail: string }> = [
  {
    id: "referenced",
    detail: "The file stays in the source system. Fabric keeps an authorized reference.",
  },
  {
    id: "managed",
    detail: "Spine copies the file into R2.",
  },
  {
    id: "derived",
    detail: "Fabric keeps extracted text, a transcript, or an embedding.",
  },
];

export const TRUST_LEVELS: ReadonlyArray<{ id: TrustLevel; rank: number; detail: string }> = [
  { id: "provider-verified", rank: 5, detail: "Read directly against the provider by Spine." },
  { id: "human-verified", rank: 4, detail: "A person explicitly reviewed and confirmed it." },
  { id: "host-attested", rank: 3, detail: "The host can prove it executed the governed tool." },
  {
    id: "host-reported",
    rank: 2,
    detail: "An authenticated host submitted the payload. The provider was not checked.",
  },
  { id: "ai-derived", rank: 1, detail: "A model summarized or inferred the content." },
];

export const HOST_EVIDENCE_TOOL = "submit_host_evidence" as const;

export type BookOfRecordsDomain = "accounts" | "revenue" | "renewals" | "support";

export interface BookOfRecordsIngestEnvelope {
  ingestId: string;
  tenantId: string;
  workspaceId: string;
  domain: BookOfRecordsDomain;
  sourceProvider: string;
  sourceRecordId: string;
  canonicalEntityId: string;
  trust: TrustLevel;
  payloadHash: string;
  observedAt: string;
}

export interface BookOfRecordsViewSpec {
  id: BookOfRecordsDomain;
  viewName: string;
  backingMigration: string;
  rlsEnforced: true;
  description: string;
}

export const BOOK_OF_RECORDS_VIEWS: readonly BookOfRecordsViewSpec[] = [
  {
    id: "accounts",
    viewName: "accounts_book_of_records_v1",
    backingMigration: "115_spine_tenant_context.sql",
    rlsEnforced: true,
    description: "Tenant-scoped canonical accounts ledger with provider lineage",
  },
  {
    id: "revenue",
    viewName: "revenue_book_of_records_v1",
    backingMigration: "115_spine_tenant_context.sql",
    rlsEnforced: true,
    description: "Verified ARR/billing ledger across CRM and billing sources",
  },
  {
    id: "renewals",
    viewName: "renewals_book_of_records_v1",
    backingMigration: "115_spine_tenant_context.sql",
    rlsEnforced: true,
    description: "Renewal schedule, health posture, and governed action history",
  },
  {
    id: "support",
    viewName: "support_book_of_records_v1",
    backingMigration: "115_spine_tenant_context.sql",
    rlsEnforced: true,
    description: "Escalation and SLA book of records backed by tenant RLS",
  },
] as const;
