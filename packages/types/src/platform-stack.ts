/**
 * Cloudflare Native Platform Architecture Stack Contracts
 *
 * Defines the holistic compute, storage, and AI primitives that together
 * instantiate the SpineWorkspace Spine Fabric, Ingestion, Context Assembly,
 * Workbench Projection, and Capability Execution layers.
 *
 * ARCHITECTURAL INVARIANT (ADR-2026-09-04-18):
 * Spine is NOT only D1 or only Postgres. It is a governed multi-tier substrate
 * orchestrated across the native Cloudflare platform.
 */

// ============================================================================
// 1. COMPUTE PRIMITIVES
// ============================================================================

/**
 * Browser Run: Automated browsers for web extraction, DOM inspection,
 * and visual rendering of external applications.
 */
export interface BrowserRunBinding {
  /** Launch or connect to a browser session */
  launch(options?: Record<string, unknown>): Promise<{
    newPage(): Promise<unknown>;
    close(): Promise<void>;
  }>;
}

/**
 * Containers: Polyglot container execution for heavy ML, Python ETL,
 * document parsing (Docling, OCR), and specialized tools.
 */
export interface ContainersBinding {
  execute(
    containerName: string,
    command: string[],
    options?: Record<string, unknown>
  ): Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
  }>;
}

/**
 * Durable Objects: Stateful edge compute for continuity sessions,
 * workspace context locks, MCP Pool coordination, and sync leases.
 */
export interface DurableObjectNamespaceBinding<T = unknown> {
  idFromName(name: string): unknown;
  idFromString(id: string): unknown;
  newUniqueId(): unknown;
  get(id: unknown): T;
}

/**
 * Sandboxes: Secure isolated code execution for untrusted AI-generated actions,
 * user-defined transformations, and custom connector plugins.
 */
export interface SandboxesBinding {
  run(
    code: string,
    context?: Record<string, unknown>
  ): Promise<{
    result: unknown;
    executionTimeMs: number;
  }>;
}

/**
 * Workers for Platforms: Dynamic multi-tenant dispatch and custom tenant code execution.
 */
export interface WorkersForPlatformsBinding {
  dispatch(tenantId: string, request: Request): Promise<Response>;
}

/**
 * Workflows: Durable multi-step process orchestration (Flow D -> Flow A/B/C ->
 * Normalization -> Governed Promotion -> Hermes Execution -> Reconciliation).
 */
export interface WorkflowsBinding {
  create(params?: { id?: string; params?: unknown }): Promise<{
    id: string;
    status(): Promise<{ status: string; output?: unknown; error?: unknown }>;
  }>;
  get(id: string): Promise<{
    status(): Promise<{ status: string; output?: unknown; error?: unknown }>;
  }>;
}

// ============================================================================
// 2. STORAGE PRIMITIVES
// ============================================================================

/**
 * Artifacts: Git-native versioned storage for canonical schemas,
 * domain ontologies, migration tracks, and operational definitions.
 */
export interface ArtifactsBinding {
  getArtifact(key: string, version?: string): Promise<{ content: string; hash: string } | null>;
  putArtifact(
    key: string,
    content: string,
    metadata?: Record<string, string>
  ): Promise<{ hash: string }>;
}

/**
 * Data Platform: Analytical event lakehouse, high-volume event ingestion,
 * telemetry catalog, and queryable audit logs.
 */
export interface DataPlatformBinding {
  writeDataPoint(point: {
    dataset: string;
    blobs?: string[];
    doubles?: number[];
    indexes?: string[];
  }): void;
  query(sql: string, params?: unknown[]): Promise<unknown[]>;
}

/**
 * Hyperdrive: Connection pooling and global query acceleration connecting
 * edge Workers directly to the Canonical Fortress (Neon PostgreSQL).
 */
export interface HyperdriveBinding {
  connectionString: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
}

// ============================================================================
// 3. AI PRIMITIVES
// ============================================================================

/**
 * Agents: Stateful AI agent runtime (Twin contextual coworker,
 * autonomous triage agents, and continuity reconciliation supervisors).
 */
export interface StatefulAgentBinding {
  getAgent(agentId: string): Promise<{
    send(message: unknown): Promise<unknown>;
    getState(): Promise<Record<string, unknown>>;
  }>;
}

/**
 * AI Gateway: Unified proxy for all LLM calls providing observability,
 * token budgets, caching, and fallback routing across providers.
 */
export interface AIGatewayBinding {
  route(provider: string, endpoint: string, payload: unknown): Promise<unknown>;
  getMetrics(
    timeframe: string
  ): Promise<{ totalTokens: number; latencyP95Ms: number; cacheHitRate: number }>;
}

/**
 * AI Search: Instant hybrid search & retrieval across knowledge chunks
 * and historical communications.
 */
export interface AISearchBinding {
  search(
    query: string,
    options?: { limit?: number; filter?: Record<string, unknown> }
  ): Promise<
    Array<{
      id: string;
      score: number;
      content: string;
      metadata: Record<string, unknown>;
    }>
  >;
}

/**
 * Vectorize: Cloudflare edge vector database for similarity search,
 * deduplication, and context clustering.
 */
export interface VectorizeBinding {
  query(
    vector: number[],
    options?: { topK?: number; namespace?: string; returnMetadata?: boolean }
  ): Promise<{
    matches: Array<{ id: string; score: number; metadata?: Record<string, unknown> }>;
  }>;
  insert(
    vectors: Array<{ id: string; values: number[]; metadata?: Record<string, unknown> }>
  ): Promise<{
    count: number;
  }>;
  deleteByIds(ids: string[]): Promise<{ count: number }>;
}

/**
 * Workers AI: Edge model inference for embeddings (@cf/baai/bge-base-en-v1.5),
 * text generation, summarization, and classification.
 */
export interface WorkersAIBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

// ============================================================================
// 4. HOLISTIC SPINE ENVIRONMENT CONTRACT
// ============================================================================

/**
 * HolisticSpinePlatformStack represents the full suite of Cloudflare native
 * compute, storage, and AI bindings available to SpineWorkspace services.
 */
export interface HolisticSpinePlatformStack {
  // Compute
  BROWSER_RUN?: BrowserRunBinding;
  CONTAINERS?: ContainersBinding;
  DURABLE_OBJECTS?: Record<string, DurableObjectNamespaceBinding>;
  SANDBOXES?: SandboxesBinding;
  WORKERS_FOR_PLATFORMS?: WorkersForPlatformsBinding;
  WORKFLOWS?: Record<string, WorkflowsBinding>;

  // Storage
  ARTIFACTS?: ArtifactsBinding;
  DATA_PLATFORM?: DataPlatformBinding;
  HYPERDRIVE_FORTRESS?: HyperdriveBinding; // Connects edge to Neon Postgres Fortress
  QUEUE_INGESTION?: unknown; // Ingestion buffer
  QUEUE_OUTBOX?: unknown; // Hermes capability outbox
  R2_BLOBS?: unknown; // Raw evidence and attachments
  KV_SESSIONS?: unknown; // Fast auth & active sessions
  KV_CONTEXT_CACHE?: unknown; // Sub-50ms operational context

  // AI
  AGENTS?: StatefulAgentBinding;
  AI_GATEWAY?: AIGatewayBinding;
  AI_SEARCH?: AISearchBinding;
  VECTORIZE_SPINE?: VectorizeBinding;
  WORKERS_AI?: WorkersAIBinding;
}

/**
 * Validates that an environment configuration satisfies the minimum
 * holistic platform requirements for Spine operations.
 */
export function validateSpinePlatformCapabilities(env: Record<string, unknown>): {
  hasEdgeStorage: boolean;
  hasFortressBridge: boolean;
  hasBlobStorage: boolean;
  hasVectorSearch: boolean;
  hasWorkflowOrchestration: boolean;
  isFullyHolistic: boolean;
} {
  const hasEdgeStorage = Boolean(env.DB || env.SPINE_DB);
  const hasFortressBridge = Boolean(
    env.HYPERDRIVE_FORTRESS || env.DATABASE_URL || env.FORTRESS_DATABASE_URL
  );
  const hasBlobStorage = Boolean(env.R2_BLOBS || env.FILES || env.R2_BUCKET);
  const hasVectorSearch = Boolean(env.VECTORIZE_SPINE || env.VECTOR_INDEX || env.VECTORIZE);
  const hasWorkflowOrchestration = Boolean(env.WORKFLOWS || env.PIPELINE);

  return {
    hasEdgeStorage,
    hasFortressBridge,
    hasBlobStorage,
    hasVectorSearch,
    hasWorkflowOrchestration,
    isFullyHolistic:
      hasEdgeStorage &&
      hasFortressBridge &&
      hasBlobStorage &&
      (hasVectorSearch || hasWorkflowOrchestration),
  };
}
