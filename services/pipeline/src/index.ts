import { d1DeadLetterStore, handleDeadLetterBatch } from "./ops-dlq";
import { handlePersonalContinuity } from "./personal-continuity";
import { drainHeldPipelineIntake } from "./pipeline-intake-hold";
import { handlePipelineConsole } from "./pipeline-console";
import { handleOperatorReconciliation } from "./operator-reconciliation";
import { handleContinuityConsole } from "./continuity-console";
import { handlePersonalIntakeRead } from "./personal-intake-read";
import { handleContextGraph } from "./context-graph";
import { handleDataQuality } from "./data-quality";
import { handleMemoryReview, isMemoryReviewPath } from "./memory-review";
import { createCanonicalSql, hasCanonicalDatabase } from "./canonical/sql-client";
/**
 * Consolidated Pipeline Worker (v3.6 Architecture)
 * Merges: normalizer + spine-v2
 *
 * SECURITY: This is the ONLY service with Spine write credentials.
 * No other worker may write to the Spine SSOT.
 *
 * Handles:
 * - 8-stage pipeline processing (normalizer)
 * - Spine SSOT reads/writes (spine-v2)
 *
 * Queue consumers: pipeline.process, accelerator.trigger
 */
import type { PipelineQueueMessage } from "@spineworkspace/types";
import normalizerWorker from "./normalizer/index";
import spineWorker, {
  resolveEntityType,
  getMatchingTypesForQuery,
  getDomainForType,
  extractTypedFields,
  type SpineTarget,
} from "./spine/index";
import { CanonicalSpineWriter, resolveDatabaseUrl } from "./canonical/canonical-writer";
import { prepareCanonicalCacheHandoff, type CanonicalCacheProof } from "./canonical-cache-handoff";
import { KpiSignalChainService } from "./canonical/kpi-signal-chain-service";
import {
  SignalCanonicalWriter,
  KPISignalChainWriter,
  type CanonicalKPIRecord,
  type CanonicalSignalRecord,
} from "./canonical/kpi-signal-writer";
import {
  ContinuityRunCanonicalWriter,
  DecisionCanonicalWriter,
} from "./canonical/work-continuity-writer";
import type {
  CanonicalContinuityRun,
  CanonicalDecisionRecord,
  CanonicalWorkRecord,
} from "./canonical/work-continuity-writer";
import type { ContinuityRunStage } from "@spineworkspace/spine-schema";
import { WorkSignalChainService } from "./canonical/work-signal-chain-service";
import { loadMappingResolver } from "./canonical/mapping-resolver-loader";
import type { ComputedMetric } from "./canonical/kpi-ingestion";
import { indexOrgMemoryBulk } from "./memory-indexer";
import {
  handleMemoryPromoteBatch,
  type ExecutionMemoryEvent,
  type SpineWriteEvent,
} from "./memory-promoter";
import {
  buildOutboxEventStatement,
  drainBoundPromotionOutboxes,
  markOutboxReady,
} from "./canonical/promotion-outbox";
import { drainWorkRetryOutbox } from "./canonical/work-retry-outbox";
import type { WorkWriteResult } from "./canonical/work-continuity-writer";
import {
  promoteExecutionOutcome,
  type PromotionEnv,
  type PromotionEnvelopeInput,
} from "./promotion/execution-outcome";
import { normalizeGatewayPipelinePath } from "./gateway-path-normalize";
import { handleHydrationCoverage } from "./hydration-coverage";

// Canonical ContinuityRun stage vocabulary (Canon 6.1 §19 — mirrors
// packages/spine-schema/src/work.ts ContinuityRunStage).
const CONTINUITY_RUN_STAGES: ReadonlySet<string> = new Set<ContinuityRunStage>([
  "intent",
  "context_assembly",
  "capability_selection",
  "governance",
  "execution",
  "outcome",
  "verification",
  "reconciliation",
  "canonical_refresh",
]);

export interface Env {
  TENANTS?: Fetcher;
  // Legacy Supabase credentials — optional per desupabase mapping:
  // PostgreSQL → D1 ; realtime → DOs/Queues/KV ; metadata → D1 tenant_spine_config + domain partitions.
  // Active writes prefer writeToEntityCache (D1). spine-v2 (this module) is legacy.
  FORTRESS_DATABASE_URL?: string;
  FORTRESS_DATABASE_AUTH_TOKEN?: string;
  /** Neon PostgreSQL connection string (canonical Spine database) */
  DATABASE_URL?: string;
  HYPERDRIVE?: { connectionString?: string };
  SERVICE_SECRET?: string; // Internal auth — rejects external requests without this
  SPINE?: Fetcher;
  PIPELINE_QUEUE: Queue;
  KNOWLEDGE_QUEUE: Queue;
  ACCELERATOR_QUEUE: Queue;
  INTELLIGENCE_QUEUE: Queue;
  DLQ_QUEUE: Queue;
  SIGNAL_QUEUE: Queue;
  /** Spine → Memory promotion queue (spine-hydration-lifecycle Phase 5). */
  MEMORY_PROMOTE?: Queue;
  CACHE_DB: D1Database;
  /** Canonical Spine D1 database (16 root concepts + relationship graph + timeline) */
  CANONICAL_SPINE_DB?: D1Database;
  /**
   * Normalizer historically expects `env.D1`.
   * In the consolidated pipeline we bind it as `CACHE_DB`, so we alias it at runtime.
   */
  D1?: D1Database;
  CACHE: KVNamespace;
  SIGNAL_CACHE: KVNamespace;
  METRICS: KVNamespace;
  ENABLE_SIGNALS?: string;
  SYNC_SECRET?: string;
  TRIAGE_BOT_API_KEY?: string; // Triage Bot is the sole writer to memory
  SPINE_STORAGE: R2Bucket;
  SPINE_ENCRYPTION_KEY: string;
  AI_SEARCH?: any; // Cloudflare AI Search Namespace binding (optional — degrades gracefully)
}

type PrimitiveFilter = string | number | boolean;
type FilterValue = PrimitiveFilter | PrimitiveFilter[];
type FilterMap = Record<string, FilterValue>;

interface SchemaFieldRecord {
  field_key?: string;
  field_path?: string;
  data_type?: string;
  occurrence_count?: number;
  last_seen_at?: string;
}

/**
 * Uploads a formatted Markdown continuity event to Cloudflare AI Search via the Items API.
 * This acts as the First-Class Continuity Operator for the Twin.
 */
async function uploadContinuityEvent(env: Env, payload: any, tenantId: string): Promise<string> {
  if (!env.AI_SEARCH) {
    // AI_SEARCH not bound — skip continuity event (non-fatal)
    console.warn("[pipeline] AI_SEARCH not configured, skipping continuity event");
    return "skipped-no-ai-search";
  }

  // Use the specific instance we have configured
  const instance = env.AI_SEARCH.get("spineworkspace-knowledge");

  const timestamp = payload.timestamp || new Date().toISOString();
  const type = payload.type || "event";
  const agent = payload.agent || "system";
  const entityId = payload.entity_id || "none";
  const summary = payload.summary || "No summary provided";

  const id = `continuity-${timestamp.replace(/[:.]/g, "-")}-${Math.random().toString(36).substring(2, 9)}`;

  // The markdown body gets indexed and embedded by AI Search automatically
  const markdownContent = `
# ${type.toUpperCase()}: ${summary}
- Type: ${type}
- Agent: ${agent}
- Timestamp: ${timestamp}
- Entity ID: ${entityId}
- Tenant ID: ${tenantId}

${payload.details || payload.rationale || payload.payload ? JSON.stringify(payload.details || payload.rationale || payload.payload, null, 2) : "No additional details."}
`.trim();

  // Upload to the built-in storage (fast indexing)
  await instance.items.upload(`${id}.md`, markdownContent, {
    metadata: {
      type,
      agent,
      timestamp,
      tenant_id: tenantId,
      entity_id: entityId,
    },
  });

  return id;
}

const RESERVED_QUERY_KEYS = new Set(["type", "limit", "offset", "page", "filters"]);
function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return new Response(JSON.stringify(data), { ...init, headers });
}

// ─── Edge Mirroring (Supabase → Cloudflare D1) ───────────────────────────────
//
// After every canonical Supabase write, the pipeline mirrors the record to D1.
// D1 = the external Edge Spine. External AI, MCP tools, and read-heavy workloads
// hit D1 — never Supabase directly.
//
// Pattern: fire-and-forget via ctx.waitUntil() so it never blocks the primary path.

interface EdgeSignal {
  id: string;
  tenant_id: string;
  signal_type: string;
  severity: string;
  entity_id: string | null;
  data: string; // JSON string
  updated_at: string;
}

// syncToEdge removed per DECISION 22: Cloudflare is the single product plane; Supabase mirror retired.

/**
 * Sync db-proxy write results to Cloudflare D1 edge cache.
 */
async function syncDbProxyWriteToEdge(
  db: D1Database,
  table: string,
  method: string,
  rows: any[]
): Promise<void> {
  if (!rows || !Array.isArray(rows) || rows.length === 0) return;

  const targetTable = table.replace("knowledge.", "").replace("memory.", "").toLowerCase();

  try {
    if (method === "DELETE") {
      const ids = rows.map((r) => r.id).filter(Boolean);
      if (ids.length === 0) return;

      const validTables = [
        "conversational_memory",
        "org_memory",
        "personal_memory",
        "triage_results",
        "document_chunks",
        "chunking_config",
        "search_history",
        "session_containers",
        "session_events",
        "continuity_checkpoints",
      ];
      if (validTables.includes(targetTable)) {
        const placeholders = ids.map((_, i) => `?${i + 1}`).join(", ");
        await db
          .prepare(`DELETE FROM ${targetTable} WHERE id IN (${placeholders})`)
          .bind(...ids)
          .run();
        console.log(`[EdgeSync] Deleted ${ids.length} rows from D1 table ${targetTable}`);
      }
      return;
    }

    for (const row of rows) {
      if (!row || !row.id) continue;

      const serialize = (val: any) => {
        if (val === null || val === undefined) return null;
        return typeof val === "object" ? JSON.stringify(val) : String(val);
      };

      if (targetTable === "conversational_memory") {
        await db
          .prepare(
            `INSERT INTO conversational_memory (
            id, tenant_id, session_id, role, content, model, tokens_in, tokens_out, embedding, metadata, created_at,
            promotion_status, promoted_to, promoted_id, promotion_decided_by, promotion_decided_at, importance_score, lineage_ref, department
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            session_id = excluded.session_id,
            role = excluded.role,
            content = excluded.content,
            model = excluded.model,
            tokens_in = excluded.tokens_in,
            tokens_out = excluded.tokens_out,
            embedding = excluded.embedding,
            metadata = excluded.metadata,
            created_at = excluded.created_at,
            promotion_status = excluded.promotion_status,
            promoted_to = excluded.promoted_to,
            promoted_id = excluded.promoted_id,
            promotion_decided_by = excluded.promotion_decided_by,
            promotion_decided_at = excluded.promotion_decided_at,
            importance_score = excluded.importance_score,
            lineage_ref = excluded.lineage_ref,
            department = excluded.department`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.session_id,
            row.role,
            row.content,
            row.model || null,
            row.tokens_in || 0,
            row.tokens_out || 0,
            serialize(row.embedding),
            serialize(row.metadata),
            row.created_at,
            row.promotion_status || "not_promoted",
            row.promoted_to || null,
            row.promoted_id || null,
            row.promotion_decided_by || null,
            row.promotion_decided_at || null,
            row.importance_score || 0.5,
            row.lineage_ref || null,
            row.department || null
          )
          .run();
      } else if (targetTable === "org_memory") {
        await db
          .prepare(
            `INSERT INTO org_memory (
            id, tenant_id, topic, category, content, source_session_id, governance_state, confidence, embedding, metadata, created_at, updated_at,
            related_entity_ids, related_departments, access_scope, lineage_ref, tier,
            requested_by, requested_at, request_source, request_reason
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            topic = excluded.topic,
            category = excluded.category,
            content = excluded.content,
            source_session_id = excluded.source_session_id,
            governance_state = excluded.governance_state,
            confidence = excluded.confidence,
            embedding = excluded.embedding,
            metadata = excluded.metadata,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            related_entity_ids = excluded.related_entity_ids,
            related_departments = excluded.related_departments,
            access_scope = excluded.access_scope,
            lineage_ref = excluded.lineage_ref,
            tier = excluded.tier,
            requested_by = COALESCE(excluded.requested_by, org_memory.requested_by),
            requested_at = COALESCE(excluded.requested_at, org_memory.requested_at),
            request_source = COALESCE(excluded.request_source, org_memory.request_source),
            request_reason = COALESCE(excluded.request_reason, org_memory.request_reason)`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.topic,
            row.category,
            row.content,
            row.source_session_id || null,
            row.governance_state || "staging",
            row.confidence || 0.8,
            serialize(row.embedding),
            serialize(row.metadata),
            row.created_at,
            row.updated_at,
            serialize(row.related_entity_ids),
            serialize(row.related_departments),
            row.access_scope || "org",
            row.lineage_ref || null,
            row.tier || "standard",
            row.requested_by || null,
            row.requested_at || null,
            row.request_source || "memory.write",
            row.request_reason || null
          )
          .run();
      } else if (targetTable === "personal_memory") {
        await db
          .prepare(
            `INSERT INTO personal_memory (
            id, tenant_id, user_id, topic, category, content, metadata, embedding, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            user_id = excluded.user_id,
            topic = excluded.topic,
            category = excluded.category,
            content = excluded.content,
            metadata = excluded.metadata,
            embedding = excluded.embedding,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.user_id,
            row.topic,
            row.category,
            row.content,
            serialize(row.metadata),
            serialize(row.embedding),
            row.created_at,
            row.updated_at
          )
          .run();
      } else if (targetTable === "triage_results") {
        await db
          .prepare(
            `INSERT INTO triage_results (
            id, tenant_id, message_id, platform, priority, category, summary, recommended_action, approval_status, approved_by, approved_at, created_at,
            related_entity_ids, resolved_entity_id, governance_decision_id, lineage_ref, agent_id, agent_version, resolution_status, resolved_by, resolved_at,
            resolution_notes, promoted_to_org_memory, promoted_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            message_id = excluded.message_id,
            platform = excluded.platform,
            priority = excluded.priority,
            category = excluded.category,
            summary = excluded.summary,
            recommended_action = excluded.recommended_action,
            approval_status = excluded.approval_status,
            approved_by = excluded.approved_by,
            approved_at = excluded.approved_at,
            created_at = excluded.created_at,
            related_entity_ids = excluded.related_entity_ids,
            resolved_entity_id = excluded.resolved_entity_id,
            governance_decision_id = excluded.governance_decision_id,
            lineage_ref = excluded.lineage_ref,
            agent_id = excluded.agent_id,
            agent_version = excluded.agent_version,
            resolution_status = excluded.resolution_status,
            resolved_by = excluded.resolved_by,
            resolved_at = excluded.resolved_at,
            resolution_notes = excluded.resolution_notes,
            promoted_to_org_memory = excluded.promoted_to_org_memory,
            promoted_at = excluded.promoted_at`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.message_id || null,
            row.platform || null,
            row.priority || null,
            row.category || null,
            row.summary || null,
            row.recommended_action || null,
            row.approval_status || "pending",
            row.approved_by || null,
            row.approved_at || null,
            row.created_at,
            serialize(row.related_entity_ids),
            row.resolved_entity_id || null,
            row.governance_decision_id || null,
            row.lineage_ref || null,
            row.agent_id || "triage_bot",
            row.agent_version || null,
            row.resolution_status || "open",
            row.resolved_by || null,
            row.resolved_at || null,
            row.resolution_notes || null,
            row.promoted_to_org_memory || null,
            row.promoted_at || null
          )
          .run();
      } else if (targetTable === "document_chunks") {
        await db
          .prepare(
            `INSERT INTO document_chunks (
            id, tenant_id, file_id, version_id, session_id, chunk_index, chunk_type, content, content_hash, char_start, char_end, token_count,
            parent_chunk_id, source_type, source_name, source_url, entity_type, entity_id, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
          ON CONFLICT(tenant_id, content_hash) DO UPDATE SET
            file_id = excluded.file_id,
            version_id = excluded.version_id,
            session_id = excluded.session_id,
            chunk_index = excluded.chunk_index,
            chunk_type = excluded.chunk_type,
            content = excluded.content,
            char_start = excluded.char_start,
            char_end = excluded.char_end,
            token_count = excluded.token_count,
            parent_chunk_id = excluded.parent_chunk_id,
            source_type = excluded.source_type,
            source_name = excluded.source_name,
            source_url = excluded.source_url,
            entity_type = excluded.entity_type,
            entity_id = excluded.entity_id,
            updated_at = excluded.updated_at`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.file_id || null,
            row.version_id || null,
            row.session_id || null,
            row.chunk_index || 0,
            row.chunk_type || "text",
            row.content,
            row.content_hash,
            row.char_start || null,
            row.char_end || null,
            row.token_count || null,
            row.parent_chunk_id || null,
            row.source_type,
            row.source_name || null,
            row.source_url || null,
            row.entity_type || null,
            row.entity_id || null,
            row.created_at,
            row.updated_at
          )
          .run();
      } else if (targetTable === "search_history") {
        await db
          .prepare(
            `INSERT INTO search_history (
            id, tenant_id, user_id, query_text, query_embedding, search_type, top_k, filters, result_count, result_ids, relevance_scores, duration_ms, source_service, correlation_id, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            user_id = excluded.user_id,
            query_text = excluded.query_text,
            query_embedding = excluded.query_embedding,
            search_type = excluded.search_type,
            top_k = excluded.top_k,
            filters = excluded.filters,
            result_count = excluded.result_count,
            result_ids = excluded.result_ids,
            relevance_scores = excluded.relevance_scores,
            duration_ms = excluded.duration_ms,
            source_service = excluded.source_service,
            correlation_id = excluded.correlation_id`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.user_id || null,
            row.query_text,
            serialize(row.query_embedding),
            row.search_type || "hybrid",
            row.top_k || 10,
            serialize(row.filters),
            row.result_count || 0,
            serialize(row.result_ids),
            serialize(row.relevance_scores),
            row.duration_ms || null,
            row.source_service || null,
            row.correlation_id || null,
            row.created_at
          )
          .run();
      } else if (targetTable === "chunking_config") {
        await db
          .prepare(
            `INSERT INTO chunking_config (
            id, tenant_id, source_type, file_type, chunk_size, chunk_overlap, min_chunk_size, max_chunk_size, strategy, preserve_headers, preserve_lists, preserve_code_blocks, is_active, priority, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            source_type = excluded.source_type,
            file_type = excluded.file_type,
            chunk_size = excluded.chunk_size,
            chunk_overlap = excluded.chunk_overlap,
            min_chunk_size = excluded.min_chunk_size,
            max_chunk_size = excluded.max_chunk_size,
            strategy = excluded.strategy,
            preserve_headers = excluded.preserve_headers,
            preserve_lists = excluded.preserve_lists,
            preserve_code_blocks = excluded.preserve_code_blocks,
            is_active = excluded.is_active,
            priority = excluded.priority,
            updated_at = excluded.updated_at`
          )
          .bind(
            row.id,
            row.tenant_id || null,
            row.source_type || null,
            row.file_type || null,
            row.chunk_size || 512,
            row.chunk_overlap || 50,
            row.min_chunk_size || 100,
            row.max_chunk_size || 1000,
            row.strategy || "semantic",
            row.preserve_headers ? 1 : 0,
            row.preserve_lists ? 1 : 0,
            row.preserve_code_blocks ? 1 : 0,
            row.is_active ? 1 : 0,
            row.priority || 0,
            row.created_at,
            row.updated_at
          )
          .run();
      } else if (targetTable === "session_containers") {
        await db
          .prepare(
            `INSERT INTO session_containers (
            id, tenant_id, user_id, account_id, started_at, last_event_at, event_count, status, tags, summary, triage_status, triage_outcome, metadata, created_at, updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            user_id = excluded.user_id,
            account_id = excluded.account_id,
            started_at = excluded.started_at,
            last_event_at = excluded.last_event_at,
            event_count = excluded.event_count,
            status = excluded.status,
            tags = excluded.tags,
            summary = excluded.summary,
            triage_status = excluded.triage_status,
            triage_outcome = excluded.triage_outcome,
            metadata = excluded.metadata,
            updated_at = excluded.updated_at`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.user_id,
            row.account_id || null,
            row.started_at,
            row.last_event_at,
            row.event_count || 0,
            row.status || "active",
            serialize(row.tags),
            row.summary || null,
            row.triage_status || null,
            row.triage_outcome || null,
            serialize(row.metadata),
            row.created_at,
            row.updated_at
          )
          .run();
      } else if (targetTable === "session_events") {
        await db
          .prepare(
            `INSERT INTO session_events (
            id, tenant_id, session_id, user_id, account_id, event_type, source, content, metadata, lineage, seq, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
          ON CONFLICT(tenant_id, id) DO UPDATE SET
            session_id = excluded.session_id,
            user_id = excluded.user_id,
            account_id = excluded.account_id,
            event_type = excluded.event_type,
            source = excluded.source,
            content = excluded.content,
            metadata = excluded.metadata,
            lineage = excluded.lineage,
            seq = excluded.seq`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.session_id,
            row.user_id,
            row.account_id || null,
            row.event_type,
            row.source,
            serialize(row.content),
            serialize(row.metadata),
            serialize(row.lineage),
            row.seq || null,
            row.created_at
          )
          .run();
      } else if (targetTable === "continuity_checkpoints") {
        await db
          .prepare(
            `INSERT INTO continuity_checkpoints (
            id, tenant_id, session_id, user_id, checkpoint_at, event_range, compressed_state, model_context_window, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
          ON CONFLICT(id) DO UPDATE SET
            tenant_id = excluded.tenant_id,
            session_id = excluded.session_id,
            user_id = excluded.user_id,
            checkpoint_at = excluded.checkpoint_at,
            event_range = excluded.event_range,
            compressed_state = excluded.compressed_state,
            model_context_window = excluded.model_context_window`
          )
          .bind(
            row.id,
            row.tenant_id,
            row.session_id,
            row.user_id,
            row.checkpoint_at,
            serialize(row.event_range),
            row.compressed_state || null,
            row.model_context_window || null,
            row.created_at
          )
          .run();
      }
    }
    console.log(`[EdgeSync] Synced ${rows.length} rows to D1 table ${targetTable}`);
  } catch (err: any) {
    console.error(`[EdgeSync] Sync failed for table ${targetTable}: ${err.message}`);
  }
}

export interface NormalizedRecord {
  id: string;
  tenant_id: string;
  type: string;
  source_tool: string;
  source_id: string;
  data: Record<string, any> | string;
  version?: number;
  created_at?: string;
  updated_at?: string;
}

/**
 * Determine the specific Edge Spine domain table for a given entity type.
 */
// Duplicate getDomainForType and extractTypedFields removed (imported from spineWorker)

/**
 * Return list of known SQLite-native columns for dynamic D1 filter mappings.
 */
export function getKnownColumnsForDomain(domain: string): string[] {
  if (domain === "decide") {
    return [
      "owner",
      "due_date",
      "progress",
      "category",
      "investment",
      "revenue",
      "roi_pct",
      "effort",
      "decided_by",
      "decided_at",
      "committed_to",
      "fulfilled",
      "status",
    ];
  }
  if (domain === "build") {
    return [
      "priority",
      "assignee",
      "due_date",
      "overdue",
      "source",
      "doc_type",
      "success_rate",
      "trigger_type",
      "event_type",
      "event_date",
      "event_time",
      "blocked_by",
      "age_days",
      "escalated",
      "status",
    ];
  }
  if (domain === "grow") {
    return [
      "health",
      "health_score",
      "arr",
      "mrr",
      "arr_growth_pct",
      "industry",
      "region",
      "tier",
      "csm",
      "owner",
      "stage",
      "value",
      "probability",
      "close_date",
      "renewal_date",
      "renewal_days_remaining",
      "churn_risk",
      "churn_probability",
      "severity",
      "priority",
      "score",
      "nps",
      "last_activity",
      "last_qbr",
      "champion_active",
      "open_tickets",
      "p1_tickets",
      "status",
    ];
  }
  if (domain === "run") {
    return [
      "metric_value",
      "unit",
      "change_pct",
      "direction",
      "metric_source",
      "period",
      "priority",
      "insight_module",
      "recommendation",
      "status",
    ];
  }
  if (domain === "cross") {
    return [
      "priority",
      "source_surface",
      "routed_to",
      "severity",
      "domain",
      "primary_surface",
      "confidence",
      "category",
      "status",
    ];
  }
  return [];
}

/**
 * Core write/upsert logic into the domain-partitioned D1 tables, invalidating KV cache.
 * Bypasses Supabase completely.
 */
export async function writeToEntityCache(
  db: D1Database,
  kv: KVNamespace,
  record: NormalizedRecord,
  atomicStatements?: D1PreparedStatement[],
  options?: { canonical: CanonicalCacheProof }
): Promise<"written" | "superseded"> {
  const now = new Date().toISOString();
  const createdAt = record.created_at || now;
  const updatedAt = record.updated_at || now;
  const version = record.version || 1;
  if (options?.canonical && !Number.isFinite(Date.parse(updatedAt))) {
    throw new Error("entity_cache_commit_time_invalid");
  }

  const rawData = typeof record.data === "string" ? JSON.parse(record.data) : record.data || {};
  const dataStr = JSON.stringify(rawData);

  const domain = getDomainForType(record.type);
  const tableName = `${domain}_data`;
  const kvKey = `entity:${record.tenant_id}:${record.type}:${record.id}`;
  const handoff = options?.canonical ? await prepareCanonicalCacheHandoff(db, tableName, {
    id: record.id, tenant_id: record.tenant_id, type: record.type,
    source_tool: record.source_tool || "unknown", source_id: record.source_id || record.id,
    data: dataStr, updated_at: updatedAt,
  }, options.canonical) : undefined;
  if (handoff?.superseded) {
    await kv.delete(kvKey);
    return "superseded";
  }

  // Extract typed fields for query optimizations
  const typedFields = extractTypedFields(domain, rawData);

  // Base fields common to all domain tables
  const baseCols = [
    "id",
    "tenant_id",
    "type",
    "name",
    "status",
    "data",
    "source_tool",
    "source_id",
    "created_at",
    "updated_at",
  ];
  const baseVals = [
    record.id,
    record.tenant_id,
    record.type,
    rawData.name || record.type,
    rawData.status || null,
    dataStr,
    record.source_tool || "unknown",
    record.source_id || record.id,
    createdAt,
    updatedAt,
  ];

  const typedKeys = Object.keys(typedFields);
  const typedVals = Object.values(typedFields);

  const allCols = [...baseCols, ...typedKeys];
  const allVals = [...baseVals, ...typedVals];

  const placeholders = allCols.map(() => "?").join(", ");

  const updateClauses = [
    "data = excluded.data",
    "updated_at = excluded.updated_at",
    "tenant_id = excluded.tenant_id",
  ];
  if (rawData.name) updateClauses.push("name = excluded.name");
  if (rawData.status !== undefined) updateClauses.push("status = excluded.status");
  for (const k of typedKeys) {
    updateClauses.push(`${k} = excluded.${k}`);
  }

  const query = `
    INSERT INTO ${tableName} (${allCols.join(", ")})
    ${handoff ? `SELECT ${placeholders} WHERE ${handoff.guard.sql}` : `VALUES (${placeholders})`}
    ON CONFLICT(id) DO UPDATE SET
      ${updateClauses.join(", ")}
      ${handoff ? `WHERE ${tableName}.tenant_id = excluded.tenant_id
        AND ${tableName}.type = excluded.type
        AND ${tableName}.source_tool IS excluded.source_tool
        AND ${tableName}.source_id IS excluded.source_id
        AND ${handoff.guard.sql}` : ""}
  `;

  try {
    // 1. Write to domain table in D1. When atomicStatements are supplied
    //    (G-39: the promotion-outbox intent), the entity mutation and the
    //    intent commit in ONE batch — all-or-nothing. A failure in any
    //    statement rolls the whole write back; a crash between entity write
    //    and intent insert can no longer lose the promotion event silently.
    const entityStmt = db.prepare(query).bind(...allVals, ...(handoff ? [...handoff.guard.values, ...handoff.guard.values] : []));
    const following = [...(handoff ? [handoff.statement] : []), ...(atomicStatements ?? [])];
    if (following.length) {
      const results = await db.batch([entityStmt, ...following]);
      if (handoff && (results.length !== following.length + 1 ||
          results.some((result) => result.success !== true))) {
        throw new Error("entity_cache_handoff_unconfirmed");
      }
    } else {
      const result = await entityStmt.run();
      if (handoff && result.success !== true) {
        throw new Error("entity_cache_handoff_unconfirmed");
      }
    }

    if (handoff) {
      const disposition = await handoff.readback();
      // KV has no conditional write. Invalidate instead of publishing an old
      // replay after a newer D1 transaction has already committed.
      await kv.delete(kvKey);
      return disposition;
    }

    // 2. Cache legacy writes in KV namespace with TTL 300 seconds.
    const cacheValue = JSON.stringify({
      id: record.id,
      tenant_id: record.tenant_id,
      type: record.type,
      source_tool: record.source_tool,
      source_id: record.source_id,
      data: rawData,
      version,
      created_at: createdAt,
      updated_at: updatedAt,
    });
    await kv.put(kvKey, cacheValue, { expirationTtl: 300 });
    return "written";
  } catch (err: any) {
    // GATE-11: transport success must not mask a failed persistence. Re-throw
    // so the caller reports the write failure instead of `written: n` against
    // a row that was never stored (Phase D live finding F-V05).
    console.error(
      `[writeToEntityCache] Failed to cache entity ${record.id} in domain ${domain}: ${err.message}`
    );
    throw err;
  }
}

/**
 * Mirror a signal record into the D1 edge signal cache.
 * Called after every successful signal write.
 */
export async function syncSignalToEdge(db: D1Database, signal: EdgeSignal): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO signal_cache (id, tenant_id, signal_type, severity, entity_id, data, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
           data = excluded.data,
           severity = excluded.severity,
           entity_id = excluded.entity_id,
           updated_at = excluded.updated_at`
      )
      .bind(
        signal.id,
        signal.tenant_id,
        signal.signal_type,
        signal.severity,
        signal.entity_id ?? null,
        signal.data,
        signal.updated_at
      )
      .run();
  } catch (err: any) {
    console.error(`[EdgeSync:signal] Failed to mirror ${signal.id}: ${err.message}`);
  }
}

export interface NormalizedSignal {
  id: string;
  tenant_id: string;
  signal_type: string;
  severity: "low" | "medium" | "high" | "critical";
  entity_type?: string;
  entity_id?: string;
  title: string;
  description?: string;
  data: Record<string, any> | string;
  status?: "active" | "acknowledged" | "resolved";
  created_at?: string;
  updated_at?: string;
}

/**
 * Core write/upsert logic into the D1 signal_data table AND the cross_data domain table, invalidating KV.
 */
export async function writeToSignalCache(
  db: D1Database,
  kv: KVNamespace,
  signal: NormalizedSignal
): Promise<void> {
  const now = new Date().toISOString();
  const createdAt = signal.created_at || now;
  const updatedAt = signal.updated_at || now;
  const status = signal.status || "active";
  const dataStr = typeof signal.data === "string" ? signal.data : JSON.stringify(signal.data);

  try {
    // 1. Write to legacy signal_cache table (if it exists and is bound)
    await db
      .prepare(
        `INSERT INTO signal_cache (id, tenant_id, signal_type, severity, entity_id, data, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
           severity = excluded.severity,
           entity_id = excluded.entity_id,
           data = excluded.data,
           updated_at = excluded.updated_at`
      )
      .bind(
        signal.id,
        signal.tenant_id,
        signal.signal_type,
        signal.severity,
        signal.entity_id ?? null,
        dataStr,
        updatedAt
      )
      .run();

    // 2. Also write to new partitioned 'cross_data' table (under signal type)
    const crossFields = {
      priority: signal.severity,
      source_surface: signal.entity_type || "intelligence",
      routed_to: "[]",
      severity: signal.severity,
      domain: signal.entity_type || "intelligence",
      primary_surface: "cross",
      confidence: 1.0,
      category: "signal",
    };

    const crossCols = [
      "id",
      "tenant_id",
      "type",
      "name",
      "status",
      "data",
      "source_tool",
      "source_id",
      "created_at",
      "updated_at",
      ...Object.keys(crossFields),
    ];
    const crossVals = [
      signal.id,
      signal.tenant_id,
      "signal",
      signal.title,
      status,
      dataStr,
      "system",
      signal.entity_id || signal.id,
      createdAt,
      updatedAt,
      ...Object.values(crossFields),
    ];

    const placeholders = crossCols.map((_, i) => `?${i + 1}`).join(", ");
    const updateClauses = [
      "data = excluded.data",
      "updated_at = excluded.updated_at",
      "tenant_id = excluded.tenant_id",
      "name = excluded.name",
      "status = excluded.status",
      "priority = excluded.priority",
      "severity = excluded.severity",
    ];

    await db
      .prepare(
        `
      INSERT INTO cross_data (${crossCols.join(", ")})
      VALUES (${placeholders})
      ON CONFLICT(id) DO UPDATE SET
        ${updateClauses.join(", ")}
    `
      )
      .bind(...crossVals)
      .run();

    // 3. Cache in KV namespace with TTL 60 seconds
    const kvKey = `signal:${signal.tenant_id}:${signal.id}`;
    const cacheValue = JSON.stringify({
      id: signal.id,
      tenant_id: signal.tenant_id,
      signal_type: signal.signal_type,
      severity: signal.severity,
      entity_type: signal.entity_type,
      entity_id: signal.entity_id,
      title: signal.title,
      description: signal.description,
      data: typeof signal.data === "string" ? JSON.parse(signal.data) : signal.data,
      status,
      created_at: createdAt,
      updated_at: updatedAt,
    });
    await kv.put(kvKey, cacheValue, { expirationTtl: 60 });
  } catch (err: any) {
    console.error(`[writeToSignalCache] Failed to cache signal ${signal.id}: ${err.message}`);
  }
}

/**
 * Fetch domain-partitioned rows from D1. Bypasses Supabase completely.
 */
export async function fetchTypedSpineRowsFromD1(
  env: Env,
  tenantId: string,
  entityType: string,
  filters: FilterMap,
  pagination: { limit: number; offset: number; workspace?: string }
): Promise<{
  rows: Record<string, any>[];
  total: number;
  source: string;
  entityType: string;
  target: SpineTarget | null;
}> {
  const domain = getDomainForType(entityType);
  const tableName = `${domain}_data`;

  const matchingTypes = getMatchingTypesForQuery(entityType);
  const typePlaceholders = matchingTypes.map(() => "?").join(", ");
  let baseQuery = `FROM ${tableName} WHERE LOWER(type) IN (${typePlaceholders}) AND tenant_id = ?`;
  const params: any[] = [...matchingTypes.map((t) => t.toLowerCase()), tenantId];

  const knownCols = getKnownColumnsForDomain(domain);

  for (const [key, value] of Object.entries(filters)) {
    if (knownCols.includes(key)) {
      if (Array.isArray(value)) {
        if (value.length > 0) {
          const placeholders = value.map(() => "?").join(", ");
          baseQuery += ` AND ${key} IN (${placeholders})`;
          params.push(...value);
        }
      } else {
        baseQuery += ` AND ${key} = ?`;
        params.push(value);
      }
    }
  }

  // Count total
  const countRes = await env.CACHE_DB.prepare(`SELECT COUNT(*) as total ${baseQuery}`)
    .bind(...params)
    .first<{ total: number }>();
  const total = countRes?.total || 0;

  // Fetch paginated results
  const dataQuery = `SELECT * ${baseQuery} ORDER BY updated_at DESC LIMIT ? OFFSET ?`;
  const dataParams = [...params, pagination.limit, pagination.offset];

  const d1Rows = await env.CACHE_DB.prepare(dataQuery)
    .bind(...dataParams)
    .all();
  const rows = (d1Rows.results || []).map((row: any) => {
    let dataObj = {};
    try {
      dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
    } catch {}

    return {
      ...row,
      data: dataObj,
    };
  });

  return {
    rows,
    total,
    source: `D1.${tableName}`,
    entityType,
    target: null,
  };
}

/**
 * Fetch a single domain-partitioned row by ID. Bypasses Supabase completely.
 */
export async function fetchSingleSpineRowFromD1(
  env: Env,
  tenantId: string,
  entityType: string,
  id: string
): Promise<{ row: Record<string, any>; entityType: string; target: SpineTarget | null }> {
  const domain = getDomainForType(entityType);
  const tableName = `${domain}_data`;

  // 1. Try checking KV cache first
  if (env.CACHE) {
    const kvKey = `entity:${tenantId}:${entityType}:${id}`;
    const kvVal = await env.CACHE.get(kvKey);
    if (kvVal) {
      try {
        const cached = JSON.parse(kvVal);
        return {
          row: cached,
          entityType,
          target: null,
        };
      } catch {}
    }
  }

  // 2. Query D1 domain table
  const query = `SELECT * FROM ${tableName} WHERE id = ? AND tenant_id = ? LIMIT 1`;
  const row = await env.CACHE_DB.prepare(query).bind(id, tenantId).first<any>();

  if (row) {
    let dataObj = {};
    try {
      dataObj = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
    } catch {}

    const parsedRow = {
      ...row,
      data: dataObj,
    };

    // Cache back in KV
    if (env.CACHE) {
      const kvKey = `entity:${tenantId}:${entityType}:${id}`;
      await env.CACHE.put(kvKey, JSON.stringify(parsedRow), { expirationTtl: 300 });
    }

    return {
      row: parsedRow,
      entityType,
      target: null,
    };
  }

  throw new Error(`Entity ${id} of type ${entityType} not found in Edge Spine ${domain}`);
}

function parseScalar(raw: string): PrimitiveFilter {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return raw;
}

function toFilterValue(value: unknown): FilterValue | null {
  if (value == null) return null;
  if (Array.isArray(value)) {
    const values = value
      .map((entry) => toFilterValue(entry))
      .flatMap((entry) => (Array.isArray(entry) ? entry : entry == null ? [] : [entry]));
    return values.length > 0 ? values : null;
  }
  if (typeof value === "string") return parseScalar(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}

function extractFilters(url: URL): FilterMap {
  const filters: FilterMap = {};
  const rawFilters = url.searchParams.get("filters");
  if (rawFilters) {
    try {
      const parsed = JSON.parse(rawFilters) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) {
        const normalized = toFilterValue(value);
        if (normalized != null) filters[key] = normalized;
      }
    } catch {
      // Ignore invalid filter blobs and fall back to direct query params.
    }
  }

  for (const [key, value] of url.searchParams.entries()) {
    if (RESERVED_QUERY_KEYS.has(key) || key in filters) continue;
    const normalized = toFilterValue(value);
    if (normalized != null) filters[key] = normalized;
  }

  return filters;
}

function getPagination(url: URL): { limit: number; offset: number } {
  const limit = Math.min(
    Math.max(parseInt(url.searchParams.get("limit") || "50", 10) || 50, 1),
    500
  );
  const explicitOffset = url.searchParams.get("offset");
  if (explicitOffset != null) {
    return {
      limit,
      offset: Math.max(parseInt(explicitOffset, 10) || 0, 0),
    };
  }

  const page = Math.max(parseInt(url.searchParams.get("page") || "1", 10) || 1, 1);
  return { limit, offset: (page - 1) * limit };
}

function rewriteRequest(request: Request, pathname: string, search?: URLSearchParams): Request {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = search?.toString() || "";
  return new Request(url.toString(), request);
}

function extractEntityData(
  row: Record<string, any>,
  target: SpineTarget | null
): Record<string, any> {
  const data =
    row.data && typeof row.data === "object" && !Array.isArray(row.data)
      ? { ...row.data }
      : ({} as Record<string, any>);

  const ignoredKeys = new Set([
    "id",
    "tenant_id",
    "created_at",
    "updated_at",
    "last_synced_at",
    "version",
    "completeness_score",
    "fields_present",
    "fields_expected",
  ]);
  if (target?.pk) ignoredKeys.add(target.pk);

  for (const [key, value] of Object.entries(row)) {
    if (ignoredKeys.has(key) || value == null || key in data) continue;
    data[key] = value;
  }

  return data;
}

function buildCompleteness(
  data: Record<string, any>,
  schemaFields: SchemaFieldRecord[]
): {
  completeness_score: number;
  fields_present: number;
  fields_expected: number;
  missing_fields: string[];
  missing_expected: string[];
  missing_required: string[];
} {
  const expectedFields = Array.from(
    new Set(
      schemaFields
        .map((field) => field.field_path || field.field_key)
        .filter((field): field is string => Boolean(field))
    )
  );
  const presentFields = Object.entries(data)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key]) => key);

  const fieldsExpected = expectedFields.length || presentFields.length;
  const fieldsPresent = expectedFields.length
    ? expectedFields.filter((field) => presentFields.includes(field)).length
    : presentFields.length;
  const missingFields = expectedFields.filter((field) => !presentFields.includes(field));
  const completeness_score =
    fieldsExpected > 0 ? Math.round((fieldsPresent / fieldsExpected) * 100) : 0;

  return {
    completeness_score,
    fields_present: fieldsPresent,
    fields_expected: fieldsExpected,
    missing_fields: missingFields,
    missing_expected: missingFields,
    missing_required: [],
  };
}

async function fetchSchemaFields(
  env: Env,
  tenantId: string,
  entityType: string
): Promise<SchemaFieldRecord[]> {
  try {
    if (env.CACHE_DB) {
      const d1Res = await env.CACHE_DB.prepare(
        "SELECT field_key, field_path, data_type, occurrence_count, last_seen_at FROM spine_schema_registry WHERE tenant_id = ? AND entity_type = ? ORDER BY occurrence_count DESC"
      )
        .bind(tenantId, entityType)
        .all<any>();
      return (d1Res.results || []) as SchemaFieldRecord[];
    }
    return [];
  } catch {
    return [];
  }
}

function normalizeSpineEntity(
  row: Record<string, any>,
  entityType: string,
  target: SpineTarget | null,
  schemaFields: SchemaFieldRecord[] = []
): Record<string, any> {
  const data = extractEntityData(row, target);
  const completeness = buildCompleteness(data, schemaFields);
  const id = row.id || (target?.pk ? row[target.pk] : null) || row.source_id || null;

  return {
    id,
    object_type: entityType,
    entity_type: entityType,
    tenant_id: row.tenant_id,
    data,
    version: row.version ?? 1,
    created_at: row.created_at || row.updated_at || new Date().toISOString(),
    updated_at: row.updated_at || row.created_at || new Date().toISOString(),
    ...completeness,
  };
}

async function fetchTypedSpineRows(
  env: Env,
  tenantId: string,
  entityType: string,
  filters: FilterMap,
  pagination: { limit: number; offset: number }
): Promise<{
  rows: Record<string, any>[];
  total: number;
  source: string;
  entityType: string;
  target: SpineTarget | null;
}> {
  return fetchTypedSpineRowsFromD1(env, tenantId, entityType, filters, pagination);
}

async function fetchSingleSpineRow(
  env: Env,
  tenantId: string,
  entityType: string,
  id: string
): Promise<{ row: Record<string, any>; entityType: string; target: SpineTarget | null }> {
  return fetchSingleSpineRowFromD1(env, tenantId, entityType, id);
}

async function handleCompatSpineRoutes(request: Request, env: Env): Promise<Response | null> {
  if (request.method !== "GET") return null;

  const url = new URL(request.url);
  const compatPrefix = "/api/v1/pipeline/spine/";
  const requiresTenantContext =
    url.pathname === "/api/v1/cognitive/spine/entities" ||
    url.pathname === "/v1/spine/entities" ||
    url.pathname.startsWith(compatPrefix);

  const tenantId = request.headers.get("x-tenant-id") || "";
  if (requiresTenantContext && !tenantId) {
    return json({ error: "Missing tenant context" }, { status: 400 });
  }

  if (url.pathname === "/api/v1/cognitive/spine/entities") {
    const requestedType = url.searchParams.get("type");
    if (!requestedType) {
      return spineWorker.fetch(rewriteRequest(request, "/api/entities", url.searchParams), env);
    }

    const result = await fetchTypedSpineRows(
      env,
      tenantId,
      requestedType,
      extractFilters(url),
      getPagination(url)
    );

    return json({
      entities: result.rows.map((row) =>
        normalizeSpineEntity(row, result.entityType, result.target)
      ),
      total: result.total,
      source: result.source,
    });
  }

  if (url.pathname === "/v1/spine/entities") {
    const requestedType = url.searchParams.get("type");
    if (!requestedType) {
      const response = await spineWorker.fetch(
        rewriteRequest(request, "/api/entities", url.searchParams),
        env
      );
      if (!response.ok) return response;
      const payload = (await response.json()) as any;
      return json({
        items: payload.entities || payload.data || [],
        total: payload.total || 0,
        source: payload.source || "public.entities",
      });
    }

    const result = await fetchTypedSpineRows(
      env,
      tenantId,
      requestedType,
      extractFilters(url),
      getPagination(url)
    );

    return json({
      items: result.rows,
      total: result.total,
      source: result.source,
    });
  }

  if (url.pathname.startsWith(compatPrefix)) {
    const segments = url.pathname.slice(compatPrefix.length).split("/").filter(Boolean);

    if (segments.length === 0) {
      return json({ error: "Entity type required" }, { status: 400 });
    }

    const [entityType, second, third] = segments;

    if (segments.length === 1) {
      const result = await fetchTypedSpineRows(
        env,
        tenantId,
        entityType,
        extractFilters(url),
        getPagination(url)
      );

      return json(
        result.rows.map((row) => normalizeSpineEntity(row, result.entityType, result.target))
      );
    }

    if (segments.length === 2 && second === "schema") {
      const resolvedType = resolveEntityType(entityType);
      const fields = await fetchSchemaFields(env, tenantId, resolvedType);
      return json(
        fields.map((field) => ({
          name: field.field_path || field.field_key,
          field_key: field.field_key || field.field_path,
          type: field.data_type || "string",
          data_type: field.data_type || "string",
          status: "observed",
          occurrence_count: field.occurrence_count || 0,
          last_seen_at: field.last_seen_at,
        }))
      );
    }

    if (segments.length === 3 && third === "completeness") {
      try {
        const entity = await fetchSingleSpineRow(env, tenantId, entityType, second);
        const fields = await fetchSchemaFields(env, tenantId, entity.entityType);
        const data = extractEntityData(entity.row, entity.target);
        return json(buildCompleteness(data, fields));
      } catch (error: any) {
        return json({ error: error.message || "Entity not found" }, { status: 404 });
      }
    }

    if (segments.length === 2) {
      try {
        const entity = await fetchSingleSpineRow(env, tenantId, entityType, second);
        const fields = await fetchSchemaFields(env, tenantId, entity.entityType);
        return json(normalizeSpineEntity(entity.row, entity.entityType, entity.target, fields));
      } catch (error: any) {
        return json({ error: error.message || "Entity not found" }, { status: 404 });
      }
    }

    return json({ error: "Unsupported Spine compatibility route" }, { status: 404 });
  }

  return null;
}

/**
 * G-19: Derive first-class KPI metrics from a set of assembled spine entities
 * during accelerator processing. Kept intentionally minimal and grounded in the
 * data actually available on the entities — entity volume and per-type counts —
 * so the accelerator path produces first-class canonical KPI records rather
 * than only ephemeral intelligence-queue payloads.
 */
export function buildAcceleratorKpiMetrics(tenantId: string, entities: any[]): ComputedMetric[] {
  const byType = entities.reduce((acc: Record<string, number>, e: any) => {
    const t = String(e?.entity_type || e?.object_type || e?.type || "unknown").toLowerCase();
    acc[t] = (acc[t] || 0) + 1;
    return acc;
  }, {});

  const metrics: ComputedMetric[] = [
    {
      tenant_id: tenantId,
      domain: "Operations",
      metric_name: "Active Spine Entity Volume",
      metric_key: "spine_entity_volume",
      value: entities.length,
      unit: "count",
      direction: "higher_is_better",
      period: "realtime",
      source_system: "pipeline-accelerator",
      // Derived lineage: computed counts, not source-system facts. The KPI
      // record carries its derivation so signal evaluation can weigh it.
      metadata: {
        by_type: byType,
        derived: true,
        derivation: "accelerator entity-count aggregation",
        computed_from_entity_count: entities.length,
      },
    },
  ];

  return metrics;
}

/**
 * A scheduled run whose promotion-outbox drain could not use a database (for
 * example, its migration was never applied) must not report success: log which
 * databases failed and how many, then throw so the cron invocation is recorded
 * as an exception.
 */
function throwOnOutboxDatabaseFailures(databaseFailures: string[]): void {
  if (databaseFailures.length === 0) return;
  console.error(
    JSON.stringify({
      event: "outbox_drain_failed",
      database_failures: databaseFailures,
      count: databaseFailures.length,
      ts: new Date().toISOString(),
    })
  );
  throw new Error(
    `[pipeline] promotion outbox drain failed for ${databaseFailures.length} database(s): ${databaseFailures.join(", ")}`
  );
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const normalizedPath = normalizeGatewayPipelinePath(url.pathname);
    if (normalizedPath !== url.pathname) {
      url.pathname = normalizedPath;
    }

    // Health check — public (for monitoring)
    if (url.pathname === "/health") {
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "pipeline",
          components: ["normalizer", "spine-v2"],
          ts: Date.now(),
        }),
        { headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/internal/activation/hydration-coverage") {
      return handleHydrationCoverage(request, env.CACHE_DB, env.SERVICE_SECRET);
    }

    if (url.pathname === "/internal/personal-continuity" || url.pathname.startsWith("/internal/personal-continuity/")) {
      return handlePersonalContinuity(request, env);
    }

    if (url.pathname === "/internal/operator/reconciliation") return handleOperatorReconciliation(request, env);
    if (url.pathname === "/internal/console/continuity") return handleContinuityConsole(request, env);
    if (url.pathname.startsWith("/internal/personal-intake/")) return handlePersonalIntakeRead(request, { ...env, DB: env.CACHE_DB });
    if (url.pathname === "/internal/console/context-graph") return handleContextGraph(request, env);
    if (url.pathname === "/internal/console/data-quality") return handleDataQuality(request, env);
    if (url.pathname.startsWith("/internal/console/pipelines")) {
      return handlePipelineConsole(request, env);
    }

    // ── SERVICE AUTH GATE ──
    // Pipeline is internal-only. Requests must come via service binding (cf-worker header)
    // OR carry the SERVICE_SECRET. Health check is the only public endpoint.
    const cfWorkerHeader = request.headers.get("cf-worker");
    const serviceSecret =
      request.headers.get("x-service-secret") ||
      request.headers.get("authorization")?.replace("Bearer ", "");
    const isServiceBinding = !!cfWorkerHeader; // Service bindings inject this automatically
    const isValidSecret = env.SERVICE_SECRET && serviceSecret === env.SERVICE_SECRET;

    if (!isServiceBinding && !isValidSecret) {
      return new Response(JSON.stringify({ error: "Unauthorized. Pipeline is internal-only." }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ── EXECUTION OUTCOME PROMOTION (Hermes → Pipeline → Spine) ──
    // The only path by which a governed provider execution becomes canonical
    // truth. Refuses anything that did not reconcile.
    if (url.pathname === "/v1/promotion/execution-outcome" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as {
        envelope?: PromotionEnvelopeInput;
        projection_invalidation_keys?: string[];
      };

      if (!body.envelope) {
        return json({ error: "envelope required" }, { status: 400 });
      }

      const result = await promoteExecutionOutcome(
        body.envelope,
        body.projection_invalidation_keys ?? [],
        env as PromotionEnv
      );

      if (result.status === "refused") {
        return json(
          { promoted: false, reason: result.reason, detail: result.detail },
          { status: result.reason === "pipeline_queue_unavailable" ? 503 : 409 }
        );
      }

      return json(
        {
          promoted: false,
          queued: true,
          promotion_id: result.promotionId,
          projections_invalidated: result.invalidated,
          message:
            "Outcome accepted for canonical promotion. It becomes canonical Spine truth once the promotion completes.",
        },
        { status: 202 }
      );
    }

    // ── BULK MEMORY INDEX (one-shot or scheduled) ──
    if (url.pathname === "/v1/memory/index-bulk" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { tenant_id?: string };
      const tenantId = body.tenant_id || request.headers.get("x-tenant-id") || undefined;
      const result = await indexOrgMemoryBulk(env as any, tenantId);
      return json(result);
    }

    // ── TWIN TOOL SERVER: org + conversational memory search (SERVICE_SECRET) ──
    if (url.pathname === "/v1/memory/org-search" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id");
      if (!tenantId) return json({ error: "x-tenant-id required" }, { status: 400 });
      if (!env.CACHE_DB) return json({ error: "CACHE_DB not configured" }, { status: 500 });

      const q = (url.searchParams.get("q") || "").trim();
      const limit = Math.min(parseInt(url.searchParams.get("limit") || "10", 10), 50);
      const offset = Math.max(parseInt(url.searchParams.get("offset") || "0", 10), 0);

      let query =
        "SELECT id, topic, category, content, governance_state, created_at, updated_at FROM org_memory WHERE tenant_id = ? AND governance_state = 'approved'";
      const params: (string | number)[] = [tenantId];
      if (q) {
        query += " AND (content LIKE ? OR topic LIKE ?)";
        const like = `%${q}%`;
        params.push(like, like);
      }
      query += " ORDER BY updated_at DESC LIMIT ? OFFSET ?";
      params.push(limit, offset);

      const result = await env.CACHE_DB.prepare(query)
        .bind(...params)
        .all();
      const rows = result.results || [];
      return json({
        success: true,
        data: rows,
        count: rows.length,
        offset,
        limit,
        has_more: rows.length === limit,
      });
    }

    if (url.pathname === "/v1/memory/conversational-search" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id");
      if (!tenantId) return json({ error: "x-tenant-id required" }, { status: 400 });
      if (!env.CACHE_DB) return json({ error: "CACHE_DB not configured" }, { status: 500 });

      const q = (url.searchParams.get("q") || "").trim();
      const hours = parseInt(url.searchParams.get("hours") || "0", 10);
      const limit = Math.min(parseInt(url.searchParams.get("limit") || "10", 10), 50);

      let query =
        "SELECT id, session_id, model, role, content, created_at FROM conversational_memory WHERE tenant_id = ?";
      const params: (string | number)[] = [tenantId];

      if (hours > 0) {
        const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
        query += " AND created_at >= ?";
        params.push(cutoff);
      }
      if (q) {
        query += " AND content LIKE ?";
        params.push(`%${q}%`);
      }
      query += " ORDER BY created_at DESC LIMIT ?";
      params.push(limit);

      const result = await env.CACHE_DB.prepare(query)
        .bind(...params)
        .all();
      return json({
        success: true,
        data: result.results || [],
        count: result.results?.length || 0,
      });
    }

    // ── STRICT TENANT BOUNDARY GUARD ──
    // The pipeline is the exclusive gateway to the Supabase SSOT.
    // Except for internal system routes, EVERY request MUST have a valid tenant context.
    const isInternalSystemRoute =
      url.pathname.startsWith("/api/v1/memory") ||
      url.pathname.startsWith("/v1/memory/write") ||
      url.pathname.startsWith("/api/v1/governance/");

    if (!isInternalSystemRoute) {
      const tenantId = request.headers.get("x-tenant-id");
      if (!tenantId) {
        return new Response(
          JSON.stringify({
            error:
              "Missing x-tenant-id header. Pipeline boundary strictly requires tenant isolation.",
          }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }
    }

    // Entity 360: rewrite Gateway paths to spine-v2 internal paths
    if (
      url.pathname.startsWith("/api/v1/entity360") ||
      url.pathname.startsWith("/api/v1/cognitive/entity360")
    ) {
      const rewrittenPath = url.pathname
        .replace("/api/v1/cognitive/entity360", "/api/entity360")
        .replace("/api/v1/entity360", "/api/entity360");
      return spineWorker.fetch(rewriteRequest(request, rewrittenPath, url.searchParams), env);
    }

    // --- PIPELINE READ PATHS (Supabase-Bypassing Edge Spine) ---
    if (url.pathname === "/api/v1/pipeline/entities" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });

      const requestedType = url.searchParams.get("type");
      if (!requestedType) return json({ error: "Entity type parameter required" }, { status: 400 });

      try {
        const result = await fetchTypedSpineRowsFromD1(
          env,
          tenantId,
          requestedType,
          extractFilters(url),
          getPagination(url)
        );
        return json({
          entities: result.rows,
          total: result.total,
          source: result.source,
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    if (url.pathname === "/api/v1/pipeline/entities/batch" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });

      try {
        const body = (await request.json()) as {
          types?: string[];
          filters?: Record<string, any>;
          limit?: number;
          offset?: number;
          domain?: string;
          workspace?: string;
        };
        const types = body.types || [];
        const filters = body.filters || {};
        const limit = body.limit || 50;
        const offset = body.offset || 0;
        const workspace = body.domain || body.workspace || undefined;

        const results: Record<string, any[]> = {};
        for (const type of types) {
          const res = await fetchTypedSpineRowsFromD1(env, tenantId, type, filters, {
            limit,
            offset,
            workspace,
          });
          results[type] = res.rows;
        }

        return json({ results, workspace });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    if (url.pathname === "/api/v1/pipeline/entities/counts" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });

      const typesCsv = url.searchParams.get("types") || "";
      const types = typesCsv
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      try {
        const counts: Record<string, number> = {};
        for (const type of types) {
          const domain = getDomainForType(type);
          const tableName = `${domain}_data`;
          const matchingTypes = getMatchingTypesForQuery(type);
          const placeholders = matchingTypes.map(() => "?").join(", ");
          const countRes = await env.CACHE_DB.prepare(
            `SELECT COUNT(*) as total FROM ${tableName} WHERE type IN (${placeholders}) AND tenant_id = ?`
          )
            .bind(...matchingTypes, tenantId)
            .first<{ total: number }>();
          counts[type] = countRes?.total || 0;
        }
        return json({ counts });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // Canonical relationships — the tenant-scoped, normalized-written
    // relation store (spine_relationships). This is the verified lane for
    // entity association; link_data below is the legacy hint lane.
    if (url.pathname === "/api/v1/pipeline/relationships" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      const entityId = url.searchParams.get("entity_id");
      if (!entityId) return json({ error: "entity_id required" }, { status: 400 });
      const limit = Math.min(parseInt(url.searchParams.get("limit") || "100"), 200);
      if (!env.CANONICAL_SPINE_DB) {
        return json({ error: "CANONICAL_SPINE_DB not configured" }, { status: 503 });
      }

      try {
        const result = await env.CANONICAL_SPINE_DB.prepare(
          `SELECT id, from_canonical_id, from_type, to_canonical_id, to_type,
                  relation_type, metadata, valid_from, created_at
           FROM spine_relationships
           WHERE tenant_id = ? AND valid_until IS NULL
             AND (from_canonical_id = ? OR to_canonical_id = ?)
           ORDER BY created_at DESC LIMIT ?`
        )
          .bind(tenantId, entityId, entityId, limit)
          .all();
        return json({ success: true, data: result.results ?? [] });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    if (url.pathname === "/api/v1/pipeline/links" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      const sourceId = url.searchParams.get("source_id");
      const targetId = url.searchParams.get("target_id");
      const limit = Math.min(parseInt(url.searchParams.get("limit") || "50"), 200);

      let query = "SELECT * FROM link_data WHERE tenant_id = ?";
      const params: string[] = [tenantId];

      if (sourceId) {
        query += " AND source_id = ?";
        params.push(sourceId);
      }
      if (targetId) {
        query += " AND target_id = ?";
        params.push(targetId);
      }

      query += " ORDER BY created_at DESC LIMIT ?";
      params.push(String(limit));

      try {
        const result = await env.CACHE_DB.prepare(query)
          .bind(...params)
          .all();
        return json({ success: true, data: result.results });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    if (url.pathname === "/api/v1/pipeline/links" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      try {
        const body = (await request.json()) as {
          source_id: string;
          source_domain: string;
          target_id: string;
          target_domain: string;
          relationship_type: string;
          data?: Record<string, any>;
          source?: string;
          confidence?: number;
          verification_status?: string;
          observed_at?: string;
        };

        if (
          !body.source_id ||
          !body.source_domain ||
          !body.target_id ||
          !body.target_domain ||
          !body.relationship_type
        ) {
          return json({ error: "Missing required fields for relationship link" }, { status: 400 });
        }

        const id = `${body.source_id}:${body.target_id}:${body.relationship_type}`;
        const now = new Date().toISOString();
        const verificationStatus = ["verified", "inferred", "pending", "invalidated"].includes(
          body.verification_status ?? ""
        )
          ? body.verification_status!
          : "pending";
        const source = ["normalized", "provider", "user", "governed_inference"].includes(
          body.source ?? ""
        )
          ? body.source!
          : "normalized";
        const confidence =
          typeof body.confidence === "number" && body.confidence >= 0 && body.confidence <= 1
            ? body.confidence
            : verificationStatus === "verified"
              ? 1
              : 0.5;

        await env.CACHE_DB.prepare(
          `INSERT INTO link_data (id, tenant_id, source_id, source_domain, target_id, target_domain, relationship_type, source, confidence, verification_status, observed_at, data, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             tenant_id = excluded.tenant_id,
             source = excluded.source,
             confidence = excluded.confidence,
             verification_status = excluded.verification_status,
             observed_at = excluded.observed_at,
             data = excluded.data`
        )
          .bind(
            id,
            tenantId,
            body.source_id,
            body.source_domain,
            body.target_id,
            body.target_domain,
            body.relationship_type,
            source,
            confidence,
            verificationStatus,
            body.observed_at ?? now,
            JSON.stringify(body.data || {}),
            now
          )
          .run();

        return json({ success: true, id });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    const compatResponse = await handleCompatSpineRoutes(request, env);
    if (compatResponse) {
      return compatResponse;
    }

    // ── Continuity Ledger (AI Search) ──
    if (url.pathname === "/api/v1/continuity/ingest" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });

      try {
        const body = await request.json();
        const id = await uploadContinuityEvent(env, body, tenantId);
        return json({
          success: true,
          id,
          message: "Continuity event successfully uploaded to AI Search index.",
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── Supabase PostgREST DB Proxy (Zero Trust) ──
    if (url.pathname === "/api/v1/db-proxy" && request.method === "POST") {
      return json(
        {
          error:
            "Legacy Supabase db-proxy disabled (DECISION 22). All services must query and write to D1 directly.",
        },
        { status: 410 }
      );
    }

    // ── Memory Write Endpoint (Intelligence/Continuity → Pipeline → D1) ──
    // 100% Cloudflare (DECISION 22): memory writes land in D1 directly. No PostgREST.
    if (url.pathname === "/v1/memory/write" && request.method === "POST") {
      try {
        const body = (await request.json()) as {
          table: string;
          operation: "insert" | "upsert" | "delete";
          data: Record<string, any> | Record<string, any>[];
        };

        const { table, operation, data } = body;
        const validTables = [
          "conversational_memory",
          "org_memory",
          "personal_memory",
          "triage_results",
        ];
        if (!validTables.includes(table)) {
          return json(
            { error: `Invalid table: ${table}. Valid: ${validTables.join(", ")}` },
            { status: 400 }
          );
        }
        if (!data) {
          return json({ error: "data is required" }, { status: 400 });
        }
        if (!env.CACHE_DB) {
          return json({ error: "D1 binding (CACHE_DB) unavailable" }, { status: 503 });
        }

        const writeNow = new Date().toISOString();
        const rows = (Array.isArray(data) ? data : [data]).map((r) => ({
          ...r,
          created_at: r.created_at || writeNow,
          updated_at: r.updated_at || r.created_at || writeNow,
        }));

        if (operation === "delete") {
          const ids = rows.map((r) => r.id).filter(Boolean);
          if (ids.length === 0) return json({ error: "No ids to delete" }, { status: 400 });
          await syncDbProxyWriteToEdge(env.CACHE_DB, table, "DELETE", rows);
          return json({ success: true, deleted: ids.length });
        }

        // insert | upsert → D1 INSERT ... ON CONFLICT(id) DO UPDATE
        await syncDbProxyWriteToEdge(env.CACHE_DB, table, "UPSERT", rows);
        return json({ success: true, data: rows });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    if (isMemoryReviewPath(url.pathname)) {
      // The public default handler has already passed its service-auth gate.
      const reviewRequest = normalizedPath === new URL(request.url).pathname
        ? request : new Request(url, request);
      return handleMemoryReview(reviewRequest, env);
    }

    // ── FIRST-CLASS CANONICAL KPI WRITE (G-19) ──
    // Persists a governed KPI to spine.kpi_records and, when it breaches a
    // threshold, AUTO-GENERATES a canonical Signal (spine.signal_records) and
    // records the KPI→Signal link (spine.kpi_signal_links) — all through the
    // Pipeline, honoring the "canonical writes go through Pipeline" contract.
    // Honest-degradation: a KPI with no thresholds produces NO fabricated signal.
    if (url.pathname === "/v1/spine/kpi" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json()) as {
          kpi?: CanonicalKPIRecord;
          signal_id?: string;
          signal_type?: string;
        };
        const kpi = body?.kpi;
        if (!kpi || !kpi.kpi_id || !kpi.metric_key) {
          return json({ error: "kpi with kpi_id and metric_key required" }, { status: 400 });
        }
        // Enforce tenant isolation — the header is authoritative.
        kpi.tenant_id = tenantId;

        const neonSql = await createCanonicalSql(env);
        const service = new KpiSignalChainService(neonSql as any, env.CANONICAL_SPINE_DB);
        const result = await service.writeKpiAndEvaluate(kpi, {
          signalId: body.signal_id,
          signalType: body.signal_type,
        });

        if (!result.kpi.success) {
          return json(
            { success: false, error: result.kpi.error, stage: "kpi_write" },
            { status: 500 }
          );
        }

        return json({
          success: true,
          kpi_id: result.kpi.record_id,
          breached: result.evaluation.breached,
          breach_reason: result.evaluation.reason,
          signal_created: !!result.signalRecord,
          signal_id: result.signalRecord?.signal_id,
          chain_linked: result.chainLinked,
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── FIRST-CLASS CANONICAL SIGNAL WRITE (G-19) ──
    // Persists a business Signal object to spine.signal_records via the
    // SignalCanonicalWriter. Distinct from the generic entity write below:
    // callers (e.g. the signals worker) route canonical business signals here so
    // they become first-class spine.signal_records rows rather than opaque
    // entity_type:"signal" entities. Non-canonical operational signals continue
    // to use the generic /v1/spine/ entity path (backward compatible).
    if (url.pathname === "/v1/spine/signal/canonical" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json()) as {
          signal?: CanonicalSignalRecord;
          mode?: "write" | "resolve";
          resolve?: { signal_id: string; reason: string; resolved_by?: string };
        };

        // Resolution path — update-only. A resolution may not create a row:
        // if no active signal exists at the id, the write is a no-op and the
        // caller learns that rather than inserting a phantom "resolved" record.
        //
        // CALLER GUARD: resolution is evidence-driven, so only trusted resolver
        // services may invoke it — the trusted KPI evaluator (signals worker),
        // a controlled reconciliation path, or a governed admin-correction
        // flow carrying an explicit resolver role. A shared SERVICE_SECRET is
        // NOT sufficient: gateway-style callers must not be able to close a
        // business condition on a user's behalf. The cf-worker header is
        // injected by Cloudflare service bindings and cannot be forged
        // off-platform.
        if (body?.mode === "resolve") {
          const SIGNAL_RESOLVER_SERVICES = new Set([
            "spineworkspace-signals",
            "spineworkspace-signals-prod",
            "spineworkspace-pipeline",
            "pipeline-prod",
          ]);
          const resolverRole = request.headers.get("x-signal-resolver-role");
          const callerIsTrustedService =
            !!cfWorkerHeader && SIGNAL_RESOLVER_SERVICES.has(cfWorkerHeader);
          const callerIsGovernedFlow =
            resolverRole === "reconciliation" || resolverRole === "admin_correction";
          if (!callerIsTrustedService && !callerIsGovernedFlow) {
            return json(
              {
                error:
                  "Signal resolution is restricted to the trusted evaluator, a controlled reconciliation path, or a governed admin-correction flow",
              },
              { status: 403 }
            );
          }
          const target = body?.resolve;
          if (!target?.signal_id) {
            return json({ error: "resolve.signal_id required" }, { status: 400 });
          }
          const neonSql = await createCanonicalSql(env);
          const writer = new SignalCanonicalWriter(neonSql as any, env.CANONICAL_SPINE_DB);
          const res = await writer.resolve(
            target.signal_id,
            tenantId,
            target.reason,
            target.resolved_by ?? cfWorkerHeader ?? resolverRole ?? "trusted_resolver"
          );
          if (res.error) {
            return json({ success: false, error: res.error }, { status: 500 });
          }
          return json({ success: true, resolved: res.resolved, signal_id: target.signal_id });
        }

        const signal = body?.signal;
        if (!signal || !signal.signal_id || !signal.signal_type || !signal.severity) {
          return json(
            { error: "signal with signal_id, signal_type and severity required" },
            { status: 400 }
          );
        }
        // Enforce tenant isolation — the header is authoritative.
        signal.tenant_id = tenantId;

        const neonSql = await createCanonicalSql(env);
        const writer = new SignalCanonicalWriter(neonSql as any, env.CANONICAL_SPINE_DB);
        const result = await writer.write(signal);

        if (!result.success) {
          return json({ success: false, error: result.error }, { status: 500 });
        }

        // KPI-derived signals carry their source KPI — record the chain link
        // idempotently (tenant_id + signal_id is unique; a re-emitted signal
        // refreshes updated_at without regressing chain_state).
        if (signal.source_kpi_id) {
          try {
            const chainWriter = new KPISignalChainWriter(neonSql as any);
            await chainWriter.linkKpiToSignal(
              tenantId,
              signal.source_kpi_id,
              signal.source_kpi_id, // metric_key fallback — dedupe-keyed KPI ids
              signal.signal_id,
              signal.signal_type
            );
          } catch (chainErr: any) {
            // Link failure must not lose the signal write — log and report.
            console.error("[Pipeline] kpi_signal_links upsert failed:", chainErr.message);
          }
        }

        return json({ success: true, signal_id: result.record_id, via: "signal-canonical-writer" });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── SIGNAL → WORK CHAIN READ (G-19/20) ──
    // Tenant-scoped read of the kpi_signal_links chain for a signal, joined to
    // the current Signal and linked Work state. Used by the signal→Work policy
    // consumer to decide honestly whether linked Work already exists (never
    // assume, never duplicate).
    if (url.pathname === "/v1/spine/signal/chain" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }
      const signalId = url.searchParams.get("signal_id");
      if (!signalId) return json({ error: "signal_id required" }, { status: 400 });

      try {
        const neonSql = await createCanonicalSql(env);
        const rows = await neonSql`
          SELECT l.signal_id, l.kpi_id, l.work_id, l.chain_state,
                 s.severity AS signal_severity, s.status AS signal_status,
                 w.status AS work_status, w.priority AS work_priority,
                 w.owner_id AS work_owner_id, w.next_action AS work_next_action
            FROM spine.kpi_signal_links l
            LEFT JOIN spine.signal_records s
              ON s.signal_id = l.signal_id AND s.tenant_id = l.tenant_id
            LEFT JOIN spine.work_records w
              ON w.work_id = l.work_id AND w.tenant_id = l.tenant_id
           WHERE l.tenant_id = ${tenantId}
             AND l.signal_id = ${signalId}
           ORDER BY l.updated_at DESC
           LIMIT 5
        `;
        return json({ links: rows });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── CONTINUITY RUN STAGE ADVANCE (G-20 / FEAT-004) ──
    // Advances a canonical ContinuityRun to a new stage via the Pipeline's
    // ContinuityRunCanonicalWriter (Canon 6.1 §19). This is the canonical-write
    // seam for the handoff state machine: `intelligence` (a Worker WITHOUT
    // direct Neon canonical-write authority) computes the target stage with its
    // PURE mapping (handoff-to-continuity-run.ts) and routes the actual advance
    // HERE. Capability -> Govern -> Hermes separation is preserved: only the
    // Pipeline touches the canonical Spine.
    if (url.pathname === "/v1/spine/continuity-run/advance" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json()) as {
          run_id?: string;
          work_id?: string;
          stage?: string;
          actor?: string;
          outcome?: string;
          metadata?: Record<string, unknown>;
        };
        if (!body?.run_id || !body?.stage) {
          return json({ error: "run_id and stage required" }, { status: 400 });
        }
        if (!CONTINUITY_RUN_STAGES.has(body.stage)) {
          return json(
            {
              error: `Unknown continuity stage: ${body.stage}`,
              allowed: [...CONTINUITY_RUN_STAGES],
            },
            { status: 400 }
          );
        }

        const neonSql = await createCanonicalSql(env);
        const writer = new ContinuityRunCanonicalWriter(neonSql as any, env.CACHE_DB);
        const advanced = await writer.appendStage(
          tenantId,
          body.run_id,
          body.stage,
          body.actor ?? "handoff_state_machine",
          body.outcome,
          body.metadata,
          body.work_id ? { workId: body.work_id } : undefined
        );

        if (!advanced) {
          // Fail closed: advancing a run that does not exist is an error,
          // never a silent success.
          console.warn(
            `[pipeline] continuity-run advance denied — no run ${body.run_id} (tenant ${tenantId}, stage ${body.stage})`
          );
          return json({ error: "Continuity run not found", run_id: body.run_id }, { status: 404 });
        }

        return json({ success: true, run_id: body.run_id, stage: body.stage });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── CONTINUITY RUN CREATION (G-20 / FEAT-004) ──
    // Canonical creation path for a ContinuityRun. Execution orchestrators and
    // operators open a run here before advancing stages through /advance —
    // the run row carries the trace identity every later stage joins.
    if (url.pathname === "/v1/spine/continuity-run" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json()) as {
          run?: CanonicalContinuityRun;
          actor?: string;
        };
        const run = body?.run;
        if (!run || !run.run_id || !run.work_id || !run.intent_source || !run.intent_description) {
          return json(
            { error: "run with run_id, work_id, intent_source and intent_description required" },
            { status: 400 }
          );
        }
        if (!body.actor) {
          return json({ error: "actor (initiating actor) required" }, { status: 400 });
        }
        // Tenant isolation — the header is authoritative.
        run.tenant_id = tenantId;
        run.trace_id = run.trace_id || `trace-${run.run_id}`;
        run.correlation_id = run.correlation_id || `corr-${run.run_id}`;
        // Record the created event: the table has no actor column — the
        // initiating actor lives in the initial stage_history entry.
        if (!run.stage_history || run.stage_history.length === 0) {
          run.stage_history = [
            {
              stage: run.current_stage ?? "intent",
              entered_at: new Date().toISOString(),
              actor: body.actor,
              outcome: "run created",
            },
          ];
        }

        const neonSql = await createCanonicalSql(env);
        // Fail closed: a run may only be opened against a canonical Work
        // row owned by this tenant — never a dangling work_id reference.
        const workRows = await neonSql`
          SELECT work_id FROM spine.work_records
          WHERE work_id = ${run.work_id} AND tenant_id = ${tenantId}
          LIMIT 1
        `;
        if (workRows.length === 0) {
          console.warn(
            `[pipeline] continuity-run create denied — no work ${run.work_id} for tenant ${tenantId}`
          );
          return json(
            { error: "Work not found for tenant", work_id: run.work_id },
            { status: 404 }
          );
        }

        const writer = new ContinuityRunCanonicalWriter(neonSql as any, env.CACHE_DB);
        const result = await writer.write(run);

        if (!result.success) {
          return json({ success: false, error: result.error }, { status: 500 });
        }

        return json({
          success: true,
          run_id: result.record_id,
          current_stage: run.current_stage ?? "intent",
          trace_id: run.trace_id,
          correlation_id: run.correlation_id,
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── FIRST-CLASS CANONICAL WORK WRITE + Signal chain link (G-20 / FEAT-004) ──
    // Persists a first-class Work (spine.work_records) and, when the Work
    // resolves a source Signal generated by a KPI breach, advances the
    // spine.kpi_signal_links chain_state to 'work_created'
    // (KPISignalChainWriter.linkSignalToWork). The source Signal is OPTIONAL — a
    // Work may exist without a Signal, in which case the chain is not touched.
    // All canonical writes go through the Pipeline, honoring the invariant.
    if (url.pathname === "/v1/spine/work" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json()) as {
          work?: CanonicalWorkRecord;
          source_signal_id?: string;
        } & Partial<CanonicalWorkRecord>;
        const work = body?.work ?? (body?.work_id && body?.work_type ? (body as CanonicalWorkRecord) : undefined);
        if (!work || !work.work_id || !work.work_type) {
          return json({ error: "work with work_id and work_type required" }, { status: 400 });
        }
        // Enforce tenant isolation — the header is authoritative.
        work.tenant_id = tenantId;

        const neonSql = await createCanonicalSql(env);

        // F1: Ensure Work is assigned to the tenant's primary active user rather than staying unassigned
        if (!work.owner_id || work.owner_id === "unassigned") {
          try {
            const memberRows = (await neonSql`
              SELECT external_user_id, id
              FROM platform.tenant_users
              WHERE tenant_id = ${tenantId} AND lifecycle_state IN ('active', 'onboarding')
              ORDER BY CASE org_role_id WHEN 'role-founder' THEN 1 WHEN 'role-platform-admin' THEN 2 ELSE 3 END, created_at ASC
              LIMIT 1
            `) as Array<{ external_user_id?: string; id?: string }>;
            const primaryMember = memberRows[0];
            if (primaryMember) {
              const assignedId = primaryMember.external_user_id || primaryMember.id;
              if (assignedId) {
                work.owner_id = assignedId;
                if (!work.current_holder || work.current_holder === "unassigned") {
                  work.current_holder = assignedId;
                }
              }
            }
          } catch (assignErr) {
            console.warn(
              "[pipeline] Tenant user resolution for Work assignment fallback:",
              assignErr
            );
          }
        }

        const service = new WorkSignalChainService(neonSql as any, env.CACHE_DB);
        const result = await service.createWorkForSignal(work, body.source_signal_id);

        if (!result.work.success) {
          return json({ success: false, error: result.work.error }, { status: 500 });
        }

        return json({
          success: true,
          work_id: result.work.record_id,
          chain_linked: result.chainLinked,
          source_signal_id: result.sourceSignalId,
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── CANONICAL DECISION RECORD WRITE (pg-110 single-writer fence) ──
    if (url.pathname === "/v1/spine/decision" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json()) as {
          decision?: CanonicalDecisionRecord;
        } & Partial<CanonicalDecisionRecord>;
        const record: CanonicalDecisionRecord | undefined =
          body?.decision && typeof body.decision === "object"
            ? body.decision
            : body?.decision_id
              ? (body as CanonicalDecisionRecord)
              : undefined;

        if (!record || !record.decision_id || !record.decision) {
          return json(
            { error: "decision with decision_id and decision required" },
            { status: 400 }
          );
        }

        // Enforce tenant isolation — the header is authoritative.
        record.tenant_id = tenantId;
        record.title = record.title || "decision";
        record.question = record.question || "";
        record.rationale = record.rationale || "";
        record.decided_by = record.decided_by || "governance";
        record.decided_at = record.decided_at || new Date().toISOString();

        const neonSql = await createCanonicalSql(env);
        const writer = new DecisionCanonicalWriter(neonSql as any, env.CACHE_DB);
        const result = await writer.write(record);

        if (!result.success) {
          return json({ success: false, error: result.error }, { status: 500 });
        }

        return json({
          success: true,
          record_type: result.record_type,
          record_id: result.record_id,
          decision_id: result.record_id,
          neon_written: result.neon_written,
          retry_persisted: result.retry_persisted,
          superseded: result.superseded,
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── DUE SIGNALS — freshness producer support ──
    // Enumerates (tenant, entity) pairs holding non-terminal canonical
    // signals so the signals worker's scheduled freshness_check can
    // re-evaluate them. Tenant-enumerating → trusted service bindings only;
    // a shared SERVICE_SECRET is not sufficient here.
    if (url.pathname === "/v1/spine/signal/due" && request.method === "GET") {
      const DUE_READERS = new Set([
        "spineworkspace-signals",
        "spineworkspace-signals-prod",
        "spineworkspace-pipeline",
        "pipeline-prod",
      ]);
      if (!cfWorkerHeader || !DUE_READERS.has(cfWorkerHeader)) {
        return json(
          { error: "Due-signal enumeration requires a trusted service binding" },
          { status: 403 }
        );
      }
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }
      try {
        const neonSql = await createCanonicalSql(env);
        const rows = await neonSql`
          SELECT DISTINCT tenant_id, entity_id, entity_type
          FROM spine.signal_records
          WHERE status NOT IN ('resolved', 'expired', 'invalidated')
        `;
        return json({ success: true, due: rows });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── CANONICAL WORK VERIFICATION -> chain 'verified' (G-20 / FEAT-004) ──
    // When a Work that resolved a Signal is verified/completed, advance the
    // KPI -> Signal -> Work chain to 'verified'
    // (KPISignalChainWriter.markChainVerified). "ack != done": this is a
    // distinct, explicit step from work creation.
    if (url.pathname === "/v1/spine/work/verify" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id") || "";
      if (!tenantId) return json({ error: "Missing tenant context" }, { status: 400 });
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL (canonical Neon) not configured" }, { status: 503 });
      }

      try {
        const body = (await request.json().catch(() => ({}))) as {
          source_signal_id?: string;
          work_id?: string;
          execution_id?: string;
          outcome_refs?: unknown;
          receipt_hash?: string;
          tenant_id?: string;
        };

        const neonSql = await createCanonicalSql(env);

        // Promotion Law: with an execution, the work itself is completed here, and only once
        // Hermes' reconciled outcome for that execution has been promoted (continuity run).
        let completion: string | undefined;
        if (body?.work_id && body?.execution_id) {
          const { completeWorkFromPromotedOutcome } = await import("./canonical/work-completion");
          const outcomeRefs = Array.isArray(body.outcome_refs)
            ? body.outcome_refs.filter((ref): ref is string => typeof ref === "string").slice(0, 50)
            : [];
          const done = await completeWorkFromPromotedOutcome(neonSql as any, env.CACHE_DB, {
            tenantId,
            workId: body.work_id,
            executionId: body.execution_id,
            outcomeRefs,
          });
          if (done.status === "not_promoted")
            return json({ error: "outcome_not_promoted", work_id: body.work_id }, { status: 409 });
          if (done.status === "not_found")
            return json({ error: "work_not_found", work_id: body.work_id }, { status: 404 });
          if (done.status === "superseded")
            return json({ error: "work_revision_superseded", work_id: body.work_id }, { status: 409 });
          if (done.status === "failed")
            return json({ error: "work_completion_unconfirmed", work_id: body.work_id }, { status: 503 });
          completion = done.status;
        }

        let signalId = body?.source_signal_id;
        if (!signalId && body?.work_id) {
          const links = await neonSql`
            SELECT signal_id FROM spine.kpi_signal_links
            WHERE tenant_id = ${tenantId} AND work_id = ${body.work_id}
            LIMIT 1
          `;
          if (links[0]?.signal_id) {
            signalId = String(links[0].signal_id);
          }
        }

        if (!signalId) {
          // A completed work item with no KPI signal link has no chain to advance.
          if (completion) return json({ success: true, work_id: body.work_id, completion });
          return json({ error: "source_signal_id or valid work_id required" }, { status: 400 });
        }

        const service = new WorkSignalChainService(neonSql as any, env.CACHE_DB);
        await service.verifyWorkForSignal(tenantId, signalId);

        // Verified outcome → reconciliation_completed trigger: the condition
        // is re-evaluated against current evidence so a recovered KPI can
        // resolve its signal. The signals worker decides; this only notifies.
        if (env.SIGNAL_QUEUE) {
          try {
            const entityRows = await neonSql`
              SELECT entity_id, entity_type FROM spine.signal_records
              WHERE tenant_id = ${tenantId} AND signal_id = ${signalId}
              LIMIT 1
            `;
            const sig = entityRows[0];
            if (sig?.entity_id) {
              await env.SIGNAL_QUEUE.send({
                event_type: "kpi_evaluation_requested",
                eventId: crypto.randomUUID(),
                tenantId,
                trigger: "reconciliation_completed",
                entityRefs: [`${sig.entity_type ?? "account"}:${sig.entity_id}`],
                correlationId: `reconcile:${signalId}`,
                occurredAt: new Date().toISOString(),
              });
              await env.SIGNAL_QUEUE.send({
                event_type: "goal_remeasurement_requested",
                eventId: crypto.randomUUID(),
                tenantId,
                accountId: String(sig.entity_id),
                reason: "reconciliation",
                occurredAt: new Date().toISOString(),
              });
            }
          } catch (triggerErr) {
            // Trigger emission is best-effort — the verify itself succeeded.
            console.warn("[pipeline] reconciliation_completed trigger failed:", triggerErr);
          }
        }

        return json({
          success: true,
          source_signal_id: signalId,
          ...(body?.work_id ? { work_id: body.work_id } : {}),
          ...(completion ? { completion } : {}),
          chain_state: "verified",
        });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // ── Spine WRITE paths: D1 primary (spine-v2 Supabase writer retired) ──
    // Per DECISION 22 + mapping: writes go exclusively to D1 ${domain}_data via writeToEntityCache.
    // Legacy spine-v2 kept only for read compat if needed.
    const isSpineWrite =
      (url.pathname === "/api/write" && request.method === "POST") ||
      (url.pathname.startsWith("/v1/spine/") && request.method === "POST") ||
      (url.pathname.startsWith("/api/v1/pipeline/v1/spine/") && request.method === "POST") ||
      (url.pathname.startsWith("/api/v1/pipeline/spine/") && request.method === "POST");

    if (isSpineWrite) {
      let body: any = null;
      try {
        body = (await request.clone().json()) as any;
      } catch (err) {
        console.error(`[Pipeline:PreParse] Failed to parse request body:`, err);
      }

      const tenantId = request.headers.get("x-tenant-id") || body?.tenant_id || "";
      const entities = body?.entities || [];
      const written: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      // D1 edge write succeeded but first-class canonical promotion did not.
      // These records are operational state, not confirmed canonical truth.
      const canonicalPending: Array<{ id: string; error: string }> = [];

      // Always prefer D1 write for spine data.
      if (env.CACHE_DB && env.CACHE && entities.length) {
        const normalizedRecords = entities.map((e: any) => ({
          id: e.id || crypto.randomUUID(),
          tenant_id: e.tenant_id || tenantId,
          type: e.entity_type || e.type,
          source: e.source,
          source_id: e.source_id,
          data: e.data || e,
          created_at: e.created_at,
          updated_at: e.updated_at,
          version: e.version || 1,
        }));

        // G-18: hydrate the mapping resolver once per request from the durable
        // mapping plane (spine.mapping_versions + spine.mapping_activations).
        // Best-effort: absent/empty mapping tables or a hydration failure fall
        // back to the legacy entity-type-map path (pre-G-18 behaviour).
        let mappingResolver: Awaited<ReturnType<typeof loadMappingResolver>>;
        let canonicalSql: any = null;
        if (hasCanonicalDatabase(env)) {
          canonicalSql = await createCanonicalSql(env);
          try {
            mappingResolver = await loadMappingResolver(canonicalSql, {
              tenantId: tenantId || undefined,
            });
          } catch (resolverErr: any) {
            console.warn(
              `[Pipeline] mapping resolver hydration failed (non-fatal): ${resolverErr?.message}`
            );
            mappingResolver = undefined;
          }
        }

        for (const rec of normalizedRecords) {
          let outboxId: string | null = null;
          try {
            // G-39: build the promotion intent BEFORE the write so it joins
            // the entity mutation in a single D1 batch — all-or-nothing.
            // There is no crash window in which the entity persists without
            // its spine.written intent, or an intent persists for an entity
            // that never landed.
            let outboxStmt: D1PreparedStatement | undefined;
            if (env.MEMORY_PROMOTE) {
              const built = buildOutboxEventStatement(env.CACHE_DB, {
                event: "spine.written",
                tenant_id: rec.tenant_id,
                entity_id: rec.id,
                entity_type: rec.type,
                name: (rec.data?.name as string) || rec.source_id || rec.id,
                source: rec.source || "unknown",
                data: rec.data || {},
                written_at: new Date().toISOString(),
              });
              outboxId = built.id;
              outboxStmt = built.statement;
            }
            await writeToEntityCache(
              env.CACHE_DB,
              env.CACHE,
              rec as any,
              outboxStmt ? [outboxStmt] : undefined
            );
            written.push(rec.id);
          } catch (err: any) {
            // GATE-11 / F-V05: report the failed entity rather than claiming success.
            failed.push({ id: rec.id, error: err?.message || String(err) });
            continue;
          }

          if (canonicalSql) {
            // G-20: `work`-typed records are promoted to FIRST-CLASS Work
            // records (spine.work_records) via ingestWork — mirroring how the
            // accelerator path promotes metrics to spine.kpi_records.
            // ingestWork advances the KPI → Signal → Work chain when the Work
            // resolves a Signal. Promotion REPLACES the generic canonical
            // write for these records: their canonical home is
            // spine.work_records, never the generic spine_entities store.
            // Promotion failure is non-fatal for the D1 edge write but the
            // record is reported as canonical-pending, never canonical.
            let promotedToWork = false;
            try {
              const { getCanonicalType } = await import("./canonical/entity-type-map");
              const { ingestWork, normalizedRecordToWork } =
                await import("./canonical/work-ingestion");
              if (rec.type && getCanonicalType(rec.type) === "Work") {
                promotedToWork = true;
                const workResult = await ingestWork(
                  canonicalSql,
                  normalizedRecordToWork(rec as any, tenantId || undefined),
                  env.CACHE_DB
                );
                if (!workResult.success) {
                  console.warn(
                    `[Pipeline] Work promotion failed for ${rec.id} (canonical-pending): ${workResult.error}`
                  );
                  canonicalPending.push({
                    id: rec.id,
                    error: workResult.error ?? "work_promotion_failed",
                  });
                }
              }
            } catch (workErr: any) {
              console.warn(
                `[Pipeline] Work ingestion errored for ${rec.id} (canonical-pending): ${workErr?.message}`
              );
              canonicalPending.push({ id: rec.id, error: workErr?.message || String(workErr) });
            }

            if (!promotedToWork) {
              const result = await new CanonicalSpineWriter(
                canonicalSql,
                env.CANONICAL_SPINE_DB,
                mappingResolver
              ).write(rec as any, {
                correlation_id: body?.correlation_id,
                create_relationships: true,
              });
              if (!result.success) {
                throw new Error(`[Pipeline] Canonical spine write failed: ${result.error}`);
              }
            }
          }

          // Canonical write confirmed (or D1 is the only substrate) → the
          // intent becomes sendable. A pending row that never reaches ready
          // is audited 'orphaned' by the drain — visible, never silent.
          if (outboxId) {
            try {
              await markOutboxReady(env.CACHE_DB, outboxId);
            } catch {
              /* drain retries */
            }
          }
        }

        // Deliver ready outbox rows for this tenant (including the ones just
        // marked) and sweep stale pending rows to 'orphaned'.
        if (env.MEMORY_PROMOTE) {
          try {
            await drainBoundPromotionOutboxes(env, { tenantId });
          } catch (drainErr: any) {
            console.warn(
              `[pipeline] outbox drain failed (non-fatal): ${drainErr?.message || drainErr}`
            );
          }
        }
      }

      if (failed.length > 0) {
        return json(
          {
            success: false,
            written: written.length,
            failed,
            ...(canonicalPending.length > 0 ? { canonical_pending: canonicalPending } : {}),
            error: "entity_write_failed",
            message: "One or more entities failed to persist. No success is claimed for them.",
          },
          { status: failed.length === entities.length ? 500 : 207 }
        );
      }

      return json({
        success: true,
        written: written.length,
        via: "d1-primary",
        ...(canonicalPending.length > 0 ? { canonical_pending: canonicalPending } : {}),
      });
    }

    // ── Canonical ConnectionBinding routes ──
    if (url.pathname === "/api/v1/connection-bindings" && request.method === "GET") {
      const tenantId = request.headers.get("x-tenant-id");
      const workspaceId = request.headers.get("x-workspace-id");
      if (!tenantId || !workspaceId) {
        return json({ error: "x-tenant-id and x-workspace-id required" }, { status: 400 });
      }
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL not configured" }, { status: 503 });
      }
      const neonSql = await createCanonicalSql(env);
      const { ConnectionBindingCanonicalStore } =
        await import("./canonical/connection-binding-store");
      const store = new ConnectionBindingCanonicalStore(neonSql as any);
      const capabilityId = url.searchParams.get("capabilityId") || undefined;
      const bindings = await store.listBindings({ tenantId, workspaceId, capabilityId });
      return json({ bindings, total: bindings.length });
    }

    if (url.pathname === "/api/v1/connection-bindings" && request.method === "POST") {
      const tenantId = request.headers.get("x-tenant-id");
      const workspaceId = request.headers.get("x-workspace-id");
      if (!tenantId || !workspaceId) {
        return json({ error: "x-tenant-id and x-workspace-id required" }, { status: 400 });
      }
      if (!hasCanonicalDatabase(env)) {
        return json({ error: "DATABASE_URL not configured" }, { status: 503 });
      }
      try {
        const body = (await request.json()) as {
          binding?: import("@spineworkspace/capability").ConnectionBinding;
        };
        if (!body?.binding?.id) {
          return json({ error: "binding with id required" }, { status: 400 });
        }
        const neonSql = await createCanonicalSql(env);
        const { ConnectionBindingCanonicalStore } =
          await import("./canonical/connection-binding-store");
        const store = new ConnectionBindingCanonicalStore(neonSql as any);
        await store.upsert(body.binding);
        return json({ persisted: true, id: body.binding.id }, { status: 201 });
      } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
      }
    }

    // G-19: first-class KPI read route. Surfaces canonical spine.kpi_records so
    // downstream readers (projection-engine business context) can source an
    // entity's governing KPIs. Neon is the SSOT for KPI records; when
    // DATABASE_URL is not bound this degrades to an empty list (non-fatal).
    const isKpiRead =
      (url.pathname === "/v1/spine/kpis" || url.pathname === "/api/kpis") &&
      request.method === "GET";
    if (isKpiRead) {
      const tenantId =
        request.headers.get("x-tenant-id") || url.searchParams.get("tenant_id") || "";
      if (!tenantId) {
        return json({ kpis: [] });
      }
      if (!hasCanonicalDatabase(env)) {
        return json({ kpis: [] });
      }
      try {
        const neonSql = await createCanonicalSql(env);
        const entityType = url.searchParams.get("entity_type");
        const entityId = url.searchParams.get("entity_id");
        const domain = url.searchParams.get("domain");
        const limit = Math.min(parseInt(url.searchParams.get("limit") || "200", 10) || 200, 500);

        let rows: Record<string, unknown>[];
        if (entityType && entityId) {
          rows = await neonSql`
            SELECT kpi_id, tenant_id, domain, metric_name, metric_key,
                   value, unit, target_value, warning_threshold, critical_threshold,
                   previous_value, trend, direction, status,
                   entity_type, entity_id, period, freshness_at, updated_at
            FROM spine.kpi_records
            WHERE tenant_id = ${tenantId}
              AND entity_type = ${entityType}
              AND entity_id = ${entityId}
            ORDER BY domain, metric_name
            LIMIT ${limit}
          `;
        } else if (domain) {
          rows = await neonSql`
            SELECT kpi_id, tenant_id, domain, metric_name, metric_key,
                   value, unit, target_value, warning_threshold, critical_threshold,
                   previous_value, trend, direction, status,
                   entity_type, entity_id, period, freshness_at, updated_at
            FROM spine.kpi_records
            WHERE tenant_id = ${tenantId}
              AND domain = ${domain}
            ORDER BY domain, metric_name
            LIMIT ${limit}
          `;
        } else {
          rows = await neonSql`
            SELECT kpi_id, tenant_id, domain, metric_name, metric_key,
                   value, unit, target_value, warning_threshold, critical_threshold,
                   previous_value, trend, direction, status,
                   entity_type, entity_id, period, freshness_at, updated_at
            FROM spine.kpi_records
            WHERE tenant_id = ${tenantId}
            ORDER BY domain, metric_name
            LIMIT ${limit}
          `;
        }
        return json({ kpis: rows });
      } catch (err: any) {
        console.warn(`[Pipeline:KPIRead] Failed to read KPIs (non-fatal): ${err?.message}`);
        return json({ kpis: [] });
      }
    }

    const isGoalRemeasure =
      (url.pathname === "/v1/spine/goals/remeasure" ||
        url.pathname === "/api/v1/spine/goals/remeasure") &&
      request.method === "POST";
    if (isGoalRemeasure) {
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }
      const tenantId = String(
        request.headers.get("x-tenant-id") ?? body.tenantId ?? body.tenant_id ?? ""
      );
      if (!tenantId || !hasCanonicalDatabase(env)) {
        return json({ error: "tenant_or_database_unavailable" }, { status: 503 });
      }
      try {
        const neonSql = await createCanonicalSql(env);
        const { ingestGoalRemeasurementRequest } =
          await import("./goals/goal-remeasurement-processor.js");
        const result = await ingestGoalRemeasurementRequest(neonSql as never, {
          tenantId: String(body.tenantId ?? body.tenant_id ?? tenantId),
          tenant_id: String(body.tenantId ?? body.tenant_id ?? tenantId),
          accountId: body.accountId ? String(body.accountId) : undefined,
          account_id: body.account_id ? String(body.account_id) : undefined,
          goal_id: body.goal_id ? String(body.goal_id) : undefined,
          metric_id: body.metric_id ? String(body.metric_id) : undefined,
          reason:
            body.reason === "backfill" ||
            body.reason === "binding_change" ||
            body.reason === "manual"
              ? body.reason
              : "reconciliation",
        });
        return json({ ok: true, ...result });
      } catch (err: any) {
        return json({ error: err?.message ?? "remeasure_failed" }, { status: 500 });
      }
    }

    const isGoalRead =
      (url.pathname === "/v1/spine/goals" || url.pathname === "/api/goals") &&
      request.method === "GET";
    if (isGoalRead) {
      const tenantId =
        request.headers.get("x-tenant-id") || url.searchParams.get("tenant_id") || "";
      if (!tenantId) {
        return json({ goals: [] });
      }
      if (!hasCanonicalDatabase(env)) {
        return json({ goals: [] });
      }
      try {
        const neonSql = await createCanonicalSql(env);
        const limit = Math.min(parseInt(url.searchParams.get("limit") || "200", 10) || 200, 500);
        const rows = await neonSql`
          SELECT goal_id, tenant_id, name, description, target_value, current_value,
                 metric_name, period_start, period_end, status, created_at, updated_at
          FROM spine.goal
          WHERE tenant_id = ${tenantId}
          ORDER BY updated_at DESC NULLS LAST, name
          LIMIT ${limit}
        `;
        return json({ goals: rows });
      } catch (err: any) {
        console.warn(`[Pipeline:GoalRead] Failed to read goals (non-fatal): ${err?.message}`);
        return json({ goals: [] });
      }
    }

    // Spine routes: entity reads, dashboard, signals
    if (
      url.pathname === "/api/entities" ||
      url.pathname.startsWith("/api/entities/") ||
      url.pathname === "/api/entity" ||
      url.pathname.startsWith("/api/entity/") ||
      url.pathname === "/api/signals" ||
      url.pathname.startsWith("/api/signals/") ||
      url.pathname === "/api/dashboard" ||
      url.pathname.startsWith("/api/dashboard/") ||
      url.pathname === "/v1/spine/entities" ||
      url.pathname.startsWith("/v1/spine/") ||
      url.pathname === "/spine" ||
      url.pathname.startsWith("/spine/") ||
      url.pathname === "/api/v1/memory" ||
      url.pathname.startsWith("/api/v1/memory/")
    ) {
      return spineWorker.fetch(request, env);
    }

    // Default: normalizer handles pipeline status/monitoring
    return normalizerWorker.fetch(request, env as any);
  },

  /**
   * Queue consumer handles two queue bindings:
   *  - "pipeline-process": PipelineQueueMessage records for the 8-stage normalizer
   *  - "accelerator-trigger": lightweight spine_write events for metric computation
   *
   * Both are routed through the same handler — the queue name discriminator
   * determines which path executes.
   */
  async queue(
    batch: MessageBatch<PipelineQueueMessage | Record<string, unknown>>,
    env: Env
  ): Promise<void> {
    // Environment queues carry a suffix (memory-promote-test, -prod); strip it
    // so the discriminator matches the logical queue in every environment.
    const queueName = String((batch as any).queue ?? "").replace(/-(test|prod)$/, "");

    // Dead-letter intake: three queues dead-letter into ops-dlq and nothing consumed it, so failures disappeared.
    // This records each failed message durably before acking; see ops-dlq.ts.
    if (queueName === "ops-dlq") {
      await handleDeadLetterBatch(queueName, batch.messages as never, d1DeadLetterStore(env.CACHE_DB as never));
      return;
    }

    // Memory Promotion: spine.written events → score → governed Memory (Phase 5).
    if (queueName === "memory-promote") {
      await handleMemoryPromoteBatch(
        batch as unknown as MessageBatch<SpineWriteEvent | ExecutionMemoryEvent>,
        {
          CACHE_DB: env.CACHE_DB,
          AI_SEARCH: env.AI_SEARCH,
        }
      );
      return;
    }

    // Accelerator triggers: compute domain metrics from spine data
    if (queueName === "accelerator-trigger") {
      for (const msg of batch.messages) {
        const body = msg.body as any;
        try {
          // Fetch recent spine data for this tenant
          const spineRes = await spineWorker.fetch(
            new Request(`http://spine/api/entities?limit=100`, {
              headers: { "x-tenant-id": body.tenant_id || "" },
            }),
            env
          );
          const spineData = spineRes.ok ? ((await spineRes.json()) as any) : { entities: [] };
          const entities = spineData.entities || spineData.data || [];

          // G-19: promote computed accelerator metrics to first-class canonical
          // KPI records (spine.kpi_records) through KPICanonicalWriter, wiring
          // the KPI → Signal auto-generation chain. Best-effort and non-fatal:
          // a failure here never fails accelerator processing (metrics are
          // still emitted to the intelligence queue below).
          if (entities.length > 0 && hasCanonicalDatabase(env) && body.tenant_id) {
            try {
              const { ingestKpiMetrics } = await import("./canonical/kpi-ingestion");
              const neonSql = await createCanonicalSql(env);
              await ingestKpiMetrics(
                neonSql,
                buildAcceleratorKpiMetrics(body.tenant_id, entities),
                env.CANONICAL_SPINE_DB
              );
            } catch (kpiErr: any) {
              console.warn(
                `[Pipeline:Accelerator] First-class KPI ingestion failed (non-fatal): ${kpiErr?.message}`
              );
            }
          }

          // Compute accelerator metrics and emit as intelligence signals
          if (entities.length > 0 && env.INTELLIGENCE_QUEUE) {
            await env.INTELLIGENCE_QUEUE.send({
              type: "accelerator_result",
              tenant_id: body.tenant_id,
              entity_count: entities.length,
              computed_at: new Date().toISOString(),
              metrics: {
                total_entities: entities.length,
                by_type: entities.reduce((acc: Record<string, number>, e: any) => {
                  const t = e.entity_type || e.object_type || "unknown";
                  acc[t] = (acc[t] || 0) + 1;
                  return acc;
                }, {}),
              },
              trace_id: body.trace_id,
            });
          }
          msg.ack();
        } catch (err: any) {
          console.error(`[Pipeline:Accelerator] Failed: ${err.message}`);
          msg.retry();
        }
      }
      return;
    }

    // Standard pipeline processing (normalizer)
    // Env cast needed: pipeline Env binds D1 as CACHE_DB, normalizer expects D1
    const normalizerEnv: Env = {
      ...env,
      D1: env.CACHE_DB,
    };
    return normalizerWorker.queue(
      batch as MessageBatch<PipelineQueueMessage>,
      normalizerEnv as any
    );
  },

  /**
   * Scheduled handler — drains the promotion outbox (G-39) across all tenants
   * when a cron trigger is attached. Harmless no-op otherwise.
   */
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    if (env.CACHE_DB && env.PIPELINE_QUEUE) {
      try { await drainHeldPipelineIntake(env.CACHE_DB, env.PIPELINE_QUEUE); }
      catch { console.error("[pipeline] held intake drain unavailable"); }
    }
    const r = await drainBoundPromotionOutboxes(env);
    if (r.sent || r.failed || r.orphaned || r.database_failures.length) {
      console.log(JSON.stringify({ event: "outbox_drain", ...r, ts: new Date().toISOString() }));
    }
    if (!env.CACHE_DB) {
      throwOnOutboxDatabaseFailures(r.database_failures);
      return;
    }
    try {
      // Work canonical retry drain — replays pending canonical-write intents
      // whose Neon write failed (or never confirmed) before a restart.
      const dbUrl = await resolveDatabaseUrl(env);
      if (dbUrl) {
        const neonSql = await createCanonicalSql(env);
        const {
          WorkCanonicalWriter,
          DecisionCanonicalWriter,
          CommitmentCanonicalWriter,
          ContinuityRunCanonicalWriter,
        } = await import("./canonical/work-continuity-writer");
        const writers = {
          work: new WorkCanonicalWriter(neonSql as never),
          decision: new DecisionCanonicalWriter(neonSql as never),
          commitment: new CommitmentCanonicalWriter(neonSql as never),
          continuity_run: new ContinuityRunCanonicalWriter(neonSql as never),
        };
        const wr = await drainWorkRetryOutbox(env.CACHE_DB, (type, payload, intent) => {
          if (intent.operation === "append_stage") {
            return writers.continuity_run.writeStage(
              payload as import("./canonical/work-continuity-writer").CanonicalStageTransition,
              intent
            );
          }
          return (writers[type].write as (p: unknown, i: typeof intent) => Promise<WorkWriteResult>)(payload, intent);
        });
        if (wr.replayed || wr.failed || wr.exhausted || wr.superseded || wr.quarantined) {
          console.log(
            JSON.stringify({ event: "work_retry_drain", ...wr, ts: new Date().toISOString() })
          );
        }
        const { drainGoalRemeasurementOutbox } =
          await import("./goals/goal-remeasurement-processor.js");
        const gr = await drainGoalRemeasurementOutbox(neonSql as never, 25);
        if (gr.processed || gr.evaluations) {
          console.log(
            JSON.stringify({
              event: "goal_remeasurement_drain",
              ...gr,
              ts: new Date().toISOString(),
            })
          );
        }
      }
    } catch (err: any) {
      console.error(`[pipeline] scheduled outbox drain failed: ${err?.message || err}`);
    }
    // Last, so a broken outbox database cannot starve the drains above.
    throwOnOutboxDatabaseFailures(r.database_failures);
  },
};
