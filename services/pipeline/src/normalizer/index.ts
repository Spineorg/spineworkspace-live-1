import { readWorkResumption } from "./continuity-resume";
import { holdPipelineIntake, receiveHeldIntake } from "../pipeline-intake-hold";
import { pipelineObservationScope, readPipelineWorkflow, recordPipelineObservation } from "../pipeline-console";
import type { PipelineObservation } from "@spineworkspace/contracts";
import { hubSpotCompanyCacheId, personalHubSpotCompanySourceKey } from "@spineworkspace/capability";
import { createCanonicalSql, hasCanonicalDatabase } from "../canonical/sql-client";
/**
 * Normalizer Service - 8-Stage Pipeline (KT Note §7)
 *
 * This service implements the mandatory 8-stage normalization pipeline that ALL data
 * must pass through before becoming canonical truth in the Spine.
 *
 * KT NOTE: "Every source, every time, must pass through the same core data plane"
 *
 * THE 8 STAGES:
 *
 * S1. ANALYZE  - Detect entity type, resolve tenant schema, fingerprint data
 * S2. CLASSIFY - Assign category, priority, sensitivity level
 * S3. FILTER   - Tenant/schema filtering, idempotency checks, data age validation
 * S4. REFINE   - Normalize field names, split composites, extract cross-ref IDs
 * S5. EXTRACT  - Map to canonical schema, prune non-allowed fields
 * S6. VALIDATE - Required field checks, type validation, integrity rules
 * S7. SANITY   - Anomaly detection, business rule validation (score ≥ 70 required)
 * S8. SECTORIZE- Route to correct Spine table, write truth, enqueue downstream
 *
 * ADAPTIVE SPINE COMPLIANCE:
 * - All writes use only entity types from tenant_spine_config
 * - Canonical fields restricted by schema + Depth Matrix
 * - Schema resolution happens at S1 and flows through all stages
 *
 * FAILURE HANDLING:
 * - Stage failures: 3 retries with exponential backoff
 * - Max retries: Message sent to DLQ_QUEUE with full context
 * - DLQ: Structured error logging to normalization_errors table
 *
 * DOWNSTREAM ENQUEUES:
 * - KNOWLEDGE_QUEUE: Unstructured content for embedding (Flow B)
 * - ACCELERATOR_QUEUE: Pre-computed metrics and aggregations
 * - INTELLIGENCE_QUEUE: Signal processing for Think service
 * - SIGNAL_QUEUE: Real-time signal broadcast (optional)
 */

import { stageHostObservation } from "../host-observation-staging";
import { isAiOrigin } from "../memory-promoter";
import {
  resolveTenantAdaptiveSchema,
  getAllowedFieldSetForEntity,
  pruneRecordToResolvedSchema,
  type ResolvedAdaptiveSchema,
  validateEntityType,
  resolveEntityTypeAlias,
  getFieldPolicy,
  type EntityFieldPolicy,
} from "@spineworkspace/types";

import type { PipelineQueueMessage, QuarantineReasonCode, RecordIdentity } from "@spineworkspace/types";
import { prepareWorkspaceHydrationEvidence } from "../hydration-coverage";
import {
  CanonicalSpineWriter,
  resolveDatabaseUrl,
  type CanonicalWriteResult,
  type NeonSqlFunction,
  type NormalizedRecord,
} from "../canonical/canonical-writer";
import { getCanonicalType } from "../canonical/entity-type-map";
import { decideIdentityResolution } from "./identity-resolution-policy";

// NEW: Schema Accessor for S3, S5, S6 stages
import {
  SchemaAccessor,
  createSchemaAccessor,
  type ResolvedSchema,
  type ValidationError,
} from "@spineworkspace/types";
export interface Env {
  HYPERDRIVE?: { connectionString?: string };
  PIPELINE_QUEUE: Queue;
  KNOWLEDGE_QUEUE: Queue;
  ACCELERATOR_QUEUE: Queue;
  INTELLIGENCE_QUEUE: Queue;
  SIGNAL_QUEUE?: Queue;
  DLQ_QUEUE: Queue;
  SPINE: Fetcher;
  BFF?: Fetcher; // For real-time UI broadcast via WebSocket
  D1?: D1Database;
  SIGNAL_CACHE?: KVNamespace;
  METRICS?: KVNamespace;
  /** Schema cache KV namespace */
  SCHEMA_CACHE?: KVNamespace;
  // Legacy Supabase — D1 preferred (DECISION 22). Made optional for desupabase completion.
  FORTRESS_DATABASE_URL?: string;
  FORTRESS_DATABASE_AUTH_TOKEN?: string;
  ENABLE_SIGNALS?: string;
  OPENROUTER_API_KEY?: string;
  /** Canonical Spine D1 database (16 root concepts + relationship graph + timeline) */
  CANONICAL_SPINE_DB?: D1Database;
  /** Domain entity store (grow_data, run_data, cross_data, decide_data…) */
  CACHE_DB?: D1Database;
  /** Entity cache KV */
  CACHE?: KVNamespace;
  /** Neon PostgreSQL connection string or Secrets Store binding (canonical Spine SSOT) */
  DATABASE_URL?: string | { get(): Promise<string> };
  /** Shared secret for internal reads. The Workbench does not call this worker directly. */
  SERVICE_SECRET?: string | { get(): Promise<string> };
}

type Stage =
  | "analyze"
  | "classify"
  | "filter"
  | "refine"
  | "extract"
  | "validate"
  | "sanity"
  | "sectorize";

const STAGES: Stage[] = [
  "analyze",
  "classify",
  "filter",
  "refine",
  "extract",
  "validate",
  "sanity",
  "sectorize",
];

/**
 * Internal pipeline message used across all 8 stages.
 *
 * Structurally compatible with `PipelineQueueMessage` from the versioned
 * contract (`@spineworkspace/types/pipeline-contracts`), but with looser
 * payload/metadata types to accommodate the internal `_` prefixed fields
 * that stages attach as the record moves through the pipeline.
 *
 * `message_version` flows through from the original queue message so it
 * is preserved when re-enqueuing between stages.
 */
export interface PipelineMessage {
  /** Message schema version — preserved from incoming PipelineQueueMessage */
  message_version?: number;
  stage: Stage;
  tenant_id: string;
  source: string;
  source_type: string;
  payload: Record<string, any>;
  metadata: {
    trace_id: string;
    attempt: number;
    received_at: string;
    /** When the record was extracted from the provider (from PipelineQueueMessage) */
    extracted_at?: string;
    /** Loader job ID */
    loader_job_id?: string;
    /** Sync phase (creamy/delta/full) */
    phase?: string;
    /** When the sync happened */
    synced_at?: string;
    /** Record identity for dedup (from PipelineQueueMessage) */
    identity?: RecordIdentity;
    workspace_hydration?: PipelineQueueMessage["metadata"]["workspace_hydration"];
    flow_type?: string;
    /** Stable admitted event identity retained across held-intake redelivery. */
    intake_event_id?: string;
    intake_event_hash?: string;
    actor_id?: string;
    workspace_id?: string;
    /** Admitted connection/grant provenance; does not establish workspace authority. */
    binding_id?: string;
    host?: string | null;
    provider?: string;
  };
}

/** Resolved schema cache keyed by tenant */
const schemaCache = new Map<string, { schema: Record<string, any> | null; expires: number }>();

function readResolvedSchema(_payload: Record<string, any>): ResolvedAdaptiveSchema | null {
  return null;
}

/** Read the NEW schema format from payload (schema-driven architecture) */
function readSchema(payload: Record<string, any>): ResolvedSchema | null {
  const raw = payload?._schema;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as ResolvedSchema;
}

function stripInternalPayload(payload: Record<string, any>): Record<string, any> {
  return Object.fromEntries(
    Object.entries(payload).filter(
      ([key]) =>
        !key.startsWith("_") ||
        key === "_lineage" ||
        key === "_adaptive_schema" ||
        key === "_schema_pruned_fields"
    )
  );
}

/**
 * Build field_sources map from _lineage metadata.
 * Converts the normalizer's FieldProvenance[] into the canonical writer's FieldSource map.
 */
function buildFieldSources(
  lineage:
    | {
        field_provenance?: Array<{
          field: string;
          source_field: string;
          source_system: string;
          observed_at: string;
          transform?: string;
          confidence?: number;
        }>;
      }
    | undefined,
  fallbackSource: string
): Record<string, import("../canonical/canonical-writer").FieldSource> | undefined {
  if (!lineage?.field_provenance || lineage.field_provenance.length === 0) {
    return undefined;
  }

  const fieldSources: Record<string, import("../canonical/canonical-writer").FieldSource> = {};
  for (const fp of lineage.field_provenance) {
    fieldSources[fp.field] = {
      source_connector: fp.source_system || fallbackSource,
      source_field: fp.source_field,
      extracted_at: fp.observed_at,
      confidence: fp.confidence,
      transforms: fp.transform ? [fp.transform] : undefined,
    };
  }
  return fieldSources;
}

/**
 * Write a record to the pipeline_quarantine table instead of silently dropping.
 * Non-blocking — failures are logged but don't interrupt the pipeline.
 */
async function writeQuarantine(
  env: Env,
  msg: PipelineMessage,
  stage: "S3_filter" | "S5_extract" | "S6_validate" | "S7_sanity" | "S8_sectorize",
  reasonCode: QuarantineReasonCode,
  reasonDetail?: string
): Promise<void> {
  try {
    if (!env.D1) {
      console.warn(`[Normalizer] D1 not configured, quarantine write skipped.`);
      return;
    }
    await env.D1.prepare(
      `INSERT INTO pipeline_quarantine (
        id, tenant_id, provider, entity_type, source_id, stage, reason_code, reason_detail, payload, metadata, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    )
      .bind(
        crypto.randomUUID(),
        msg.tenant_id,
        msg.source || "unknown",
        msg.payload._entity_type || msg.payload.type || null,
        msg.payload.id || msg.payload.source_id || msg.payload.external_id || null,
        stage,
        reasonCode,
        reasonDetail || null,
        JSON.stringify(stripInternalPayload(msg.payload)),
        JSON.stringify({
          trace_id: msg.metadata.trace_id,
          attempt: msg.metadata.attempt,
          source_type: msg.source_type,
        })
      )
      .run();
  } catch (err) {
    // Quarantine write failure must never block the pipeline
    console.warn(
      `[Normalizer] Quarantine write failed for ${stage}/${reasonCode}:`,
      err instanceof Error ? err.message : err
    );
  }
}

/** Get or create schema accessor for environment */
function getSchemaAccessor(env: Env): SchemaAccessor {
  return createSchemaAccessor({
    KV_CACHE: env.SCHEMA_CACHE,
  });
}

/** Resolve schema for tenant (with caching) */
async function resolveSchemaForTenant(
  _env: Env,
  _tenantId: string,
  _department?: string,
  _industry?: string | null
): Promise<any | null> {
  const cacheKey = `${_tenantId}:${_department || "unknown"}:${_industry || "default"}`;
  const cached = schemaCache.get(cacheKey);

  if (cached && cached.expires > Date.now()) {
    return cached.schema;
  }

  const accessor = getSchemaAccessor(_env);

  try {
    let schema: Record<string, any> | null = null;
    if (_env.SCHEMA_CACHE) {
      const raw = await accessor.getCachedSchema(
        _tenantId,
        _department || "BIZOPS",
        _industry ?? "default"
      );
      schema = raw ? { ...(raw as any), tenant_id: _tenantId } : null;
    }

    // If not in cache, resolve from config
    if (!schema) {
      const raw = await accessor.resolveSchema(
        _tenantId,
        _department || "BIZOPS",
        _industry ?? "default"
      );
      schema = raw ? { ...(raw as any), tenant_id: _tenantId } : null;
    }

    // Cache in memory
    schemaCache.set(cacheKey, { schema, expires: Date.now() + 300000 }); // 5 min TTL

    return schema;
  } catch (error) {
    console.error(`[Normalizer] Failed to resolve schema for ${_tenantId}:`, error);
    return null;
  }
}

import { identity } from "./identity-resolution-api";
import { readContinuityRuns } from "./continuity-run-read";

export default {
  // HTTP handler for status/monitoring + identity resolution API
  async fetch(request: Request, _env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ status: "ok", service: "normalizer" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname === "/api/v1/pipeline/status") {
      return new Response(JSON.stringify({ status: "operational", stages: STAGES }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname === "/v1/continuity-resume" && request.method === "GET") {
      return readWorkResumption(request, _env);
    }

    if (url.pathname === "/v1/continuity-runs" && request.method === "GET") {
      const configured = await resolveDatabaseUrl(_env);
      const presented = request.headers.get("x-service-secret");
      const expected =
        typeof _env.SERVICE_SECRET === "string"
          ? _env.SERVICE_SECRET
          : _env.SERVICE_SECRET
            ? await _env.SERVICE_SECRET.get()
            : undefined;
      const serviceBinding = Boolean(request.headers.get("cf-worker"));
      if (!serviceBinding && (!expected || presented !== expected)) {
        return new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      const tenantId = request.headers.get("x-tenant-id");
      if (!tenantId) {
        return new Response(JSON.stringify({ error: "tenant_required" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!configured) {
        return new Response(JSON.stringify({ error: "continuity_store_unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      const workId = url.searchParams.get("work_id");
      const reconciliationId = url.searchParams.get("reconciliation_id");
      if ((workId !== null || reconciliationId !== null) &&
          (!expected || presented !== expected || !workId || workId.length > 240 || !reconciliationId || reconciliationId.length > 240)) {
        return Response.json({ error: "invalid_continuity_scope" }, { status: 403 });
      }
      const runs = await readContinuityRuns(_env, tenantId, workId && reconciliationId ? { workId, reconciliationId } : undefined);
      return new Response(JSON.stringify({ tenant_id: tenantId, runs }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // Identity Resolution API routes
    if (url.pathname.startsWith("/v1/identity/")) {
      return identity.fetch(request, _env);
    }

    return new Response(
      JSON.stringify({
        error: "Not found",
        message: `No pipeline route for ${url.pathname}`,
      }),
      {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }
    );
  },

  // Queue consumer — this is where pipeline processing happens
  async queue(batch: MessageBatch<PipelineMessage>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      let payload = msg.body;
      const startTime = Date.now();
      // Queue delivery attempts start at one; msg.retry does not change the
      // message metadata. Retain the metadata fallback for older producers.
      const deliveryAttempt = Number.isSafeInteger(msg.attempts) && msg.attempts > 0
        ? msg.attempts : Math.max(1, Number(payload.metadata.attempt) + 1 || 1);
      const observe = async (state: PipelineObservation) => {
        try { await recordPipelineObservation(env.D1 || env.CACHE_DB, payload, { id: msg.id, attempts: deliveryAttempt }, state, state === "started" ? null : Date.now() - startTime); }
        catch { console.error("[Normalizer] Pipeline checkpoint unavailable"); }
      };

      try {
        // A host/AI observation is not a provider extract. Enforce Flow C before
        // any stage can write operational or canonical business entities.
        const executionOutcome =
          payload.source_type === "execution_outcome" || (payload.stage as string) === "normalize";
        const flowC = isAiOrigin({
          tenant_id: payload.tenant_id,
          entity_id: String(payload.payload._source_id || payload.payload.source_id || ""),
          entity_type: String(payload.payload._entity_type || ""),
          source: payload.source,
          data: {
            ...payload.payload,
            flow_type: payload.payload.flow_type ?? payload.metadata.flow_type,
          },
        });
        if (payload.source_type === "host_observation" || (!executionOutcome && flowC)) {
          await stageHostObservation(env.D1 || env.CACHE_DB, payload);
          msg.ack();
          continue;
        }
        // Dedicated execution-outcome path: Hermes promotion envelopes are
        // reconciled outcomes, not provider entities — they must never enter
        // generic entity classification (analyze/classify) or the entity
        // sectorize writer. Invalid envelopes quarantine; valid ones advance
        // the Work continuity run with observed effects.
        if (
          payload.source_type === "execution_outcome" ||
          (payload.stage as string) === "normalize"
        ) {
          await handleExecutionOutcome(payload, env);
          await logPipelineStep(env, payload, "completed", Date.now() - startTime);
          msg.ack();
          continue;
        }

        if (payload.source_type === "host_push") {
          await persistHostPush(payload, env);
          await logPipelineStep(env, payload, "completed", Date.now() - startTime);
          msg.ack();
          continue;
        }

        const scope = pipelineObservationScope(payload);
        if (scope && payload.stage === "analyze") {
          const db = env.D1 || env.CACHE_DB;
          if (!db) throw new Error("pipeline_intake_store_unavailable");
          const workflow = await readPipelineWorkflow(db, scope.tenantId, scope.workspaceId);
          if (!workflow.enabled) {
            await holdPipelineIntake(db, payload);
            await observe("paused");
            msg.ack();
            continue;
          }
          payload = await receiveHeldIntake(db, payload);
        }
        await observe("started");

        const result = await processStage(payload, env);

        if (result === null) {
          // Filtered out (Stage 3)
          await observe("filtered");
          msg.ack();
          continue;
        }

        let observation: PipelineObservation = "processed";
        // Advance to next stage
        const currentIdx = STAGES.indexOf(payload.stage);
        const nextIdx = currentIdx + 1;

        if (nextIdx < STAGES.length) {
          await env.PIPELINE_QUEUE.send({
            ...result,
            stage: STAGES[nextIdx],
            metadata: { ...result.metadata, attempt: 0 },
          });
        } else {
          // Final stage complete — write to Spine
          // KT NOTE: Enforce sanity check before Spine write
          if (result.payload._sanity_passed === false) {
            console.warn(
              `[Normalizer] Sanity check failed for ${result.payload._entity_type}, sending to DLQ`,
              {
                flags: result.payload._sanity_flags,
                score: result.payload._sanity_score,
              }
            );
            await writeQuarantine(
              env,
              result,
              "S7_sanity",
              result.payload._sanity_score < 50
                ? "sanity_anomaly_detected"
                : "sanity_low_confidence",
              `Sanity score ${result.payload._sanity_score}/100, flags: ${(result.payload._sanity_flags || []).join(", ")}`
            );
            observation = "quarantined";
            await env.DLQ_QUEUE.send({
              ...result,
              error: `Sanity check failed: ${result.payload._sanity_flags?.join(", ")}`,
              failed_at: new Date().toISOString(),
            });
          } else {
            // S7.5 IDENTITY RESOLUTION — detect potential duplicates (never auto-merge)
            await detectPotentialDuplicates(result, env);
            await sectorize(result, env);
          }
        }

        // Log the observed checkpoint, without claiming provider readback.
        await observe(observation);
        await logPipelineStep(env, payload, "completed", Date.now() - startTime);
        msg.ack();
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : "Unknown error";
        console.error(`Pipeline ${payload.stage} failed:`, errMsg);
        if (payload.source_type === "host_push") {
          const db = env.D1 || env.CACHE_DB;
          await db
            ?.prepare(
              `INSERT INTO worker_logs (script_name, timestamp, logs, exceptions) VALUES (?, datetime('now'), ?, ?)`
            )
            .bind(
              "spineworkspace-pipeline",
              JSON.stringify({ trace_id: payload.metadata?.trace_id, source: payload.source }),
              JSON.stringify([{ message: errMsg }])
            )
            .run()
            .catch(() => undefined);
        }

        await observe(deliveryAttempt < 4 ? "retrying" : "failed");
        // Log failure
        await logPipelineStep(env, payload, "failed", Date.now() - startTime, errMsg);

        if (deliveryAttempt < 4) {
          msg.retry({ delaySeconds: 30 * deliveryAttempt });
        } else {
          // Max retries — send to DLQ
          await env.DLQ_QUEUE.send({
            ...payload,
            error: errMsg,
            failed_at: new Date().toISOString(),
          });
          msg.ack();
        }
      }
    }
  },
};

/**
 * Host-push records skip the schema filter. The source type is already
 * mapped (email → Conversation, calendar_event → Meeting). The message is
 * only acknowledged by the caller after this function returns.
 */
export async function persistHostPush(msg: PipelineMessage, env: Env): Promise<void> {
  const sourceType = String(msg.payload._entity_type || msg.payload.entity_type || "").trim();
  const canonicalType = getCanonicalType(sourceType);
  if (!canonicalType) {
    throw new Error(`host_push has no canonical mapping for "${sourceType}"`);
  }
  const sourceId = String(msg.payload._source_id || msg.payload.source_id || "").trim();
  if (!msg.tenant_id || !sourceId) {
    throw new Error("host_push is missing tenant_id or source_id");
  }

  const databaseUrl = await resolveDatabaseUrl(env);
  if (!databaseUrl) {
    throw new Error("host_push canonical store is not configured");
  }

  const name = String(msg.payload.title || msg.payload.name || sourceId);
  const neonSql = await createCanonicalSql(env);
  const writer = new CanonicalSpineWriter(neonSql, env.CANONICAL_SPINE_DB);
  const written = await writer.write(
    {
      id: String(msg.payload.id || sourceId),
      tenant_id: msg.tenant_id,
      type: sourceType,
      data: msg.payload,
      source_tool: msg.source,
      source_id: sourceId,
      created_at: msg.metadata.extracted_at,
      updated_at: new Date().toISOString(),
      version: 1,
    },
    { correlation_id: msg.metadata.trace_id, create_relationships: false }
  );
  if (!written.success || !written.neon_written) {
    throw new Error(written.error || "host_push canonical write failed");
  }

  const db = env.D1 || env.CACHE_DB;
  if (!db) {
    throw new Error("host_push operational store is not configured");
  }
  await db
    .prepare(
      `INSERT INTO spine_entities (
         id, tenant_id, entity_type, name, source, source_id, status, data, metadata, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(tenant_id, source, source_id) DO UPDATE SET
         entity_type = excluded.entity_type,
         name = excluded.name,
         data = excluded.data,
         metadata = excluded.metadata,
         updated_at = datetime('now')`
    )
    .bind(
      written.canonical_id,
      msg.tenant_id,
      canonicalType,
      name,
      msg.source,
      sourceId,
      JSON.stringify({
        title: name,
        body: msg.payload.body ?? null,
        host: msg.payload.host ?? null,
      }),
      JSON.stringify({
        trace_id: msg.metadata.trace_id,
        source_type: sourceType,
        canonical_type: canonicalType,
        credential_plane: "host",
      })
    )
    .run();
}

/**
 * Dedicated Hermes execution-outcome path.
 *
 * Verified closure: a provider acknowledgement alone never becomes truth. The
 * envelope must carry its continuity chain (plan hash, execution and
 * reconciliation ids, tenant match) and at least one observed effect. Valid
 * outcomes advance the Work continuity run to reconciliation with verification
 * pending; anything else quarantines for human review. Outcomes never write
 * generic spine entities.
 */
export async function handleExecutionOutcome(msg: PipelineMessage, env: Env): Promise<void> {
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  const chain = (payload.chain ?? {}) as Record<string, unknown>;
  const missing: string[] = [];
  for (const key of [
    "correlationId",
    "tenantId",
    "workspaceId",
    "actorId",
    "executionPlanId",
    "executionId",
    "reconciliationId",
  ]) {
    if (typeof chain[key] !== "string" || !chain[key].trim()) missing.push(`chain.${key}`);
  }
  if (!payload.promotion_id) missing.push("promotion_id");
  if (!payload.plan_hash) missing.push("plan_hash");
  if (!chain.workId && !chain.entityId) missing.push("chain.workId|chain.entityId");
  const observedEffects = Array.isArray(payload.observed_effects) ? payload.observed_effects : [];
  if (observedEffects.length === 0) missing.push("observed_effects(non-empty)");
  if (chain.tenantId && chain.tenantId !== msg.tenant_id) missing.push("chain.tenantId(mismatch)");

  if (missing.length > 0) {
    await writeQuarantine(
      env,
      msg,
      "S6_validate",
      "promotion_envelope_invalid",
      `execution outcome refused: missing ${missing.join(", ")}`
    );
    return;
  }

  if (!hasCanonicalDatabase(env)) {
    await writeQuarantine(
      env,
      msg,
      "S8_sectorize",
      "sectorize_write_failed",
      "canonical_unconfirmed [neon_unavailable]: execution outcome held, no canonical write attempted"
    );
    return;
  }

  try {
    const neonSql = await createCanonicalSql(env);
    const { ContinuityRunCanonicalWriter } = await import("../canonical/work-continuity-writer");
    const writer = new ContinuityRunCanonicalWriter(neonSql as never, env.D1);
    const now = new Date().toISOString();
    const promotionId = String(payload.promotion_id);
    const result = await writer.write({
      run_id: `run-${promotionId}`,
      tenant_id: msg.tenant_id,
      work_id: String(chain.workId ?? chain.entityId),
      current_stage: "reconciliation",
      status: "in_progress",
      trace_id: String(chain.correlationId),
      correlation_id: String(chain.correlationId),
      intent_source: "hermes-execution-outcome",
      intent_description: `Promotion ${promotionId} observed ${observedEffects.length} effect(s)`,
      capability_id: chain.capabilityId ? String(chain.capabilityId) : undefined,
      approval_id: chain.governanceDecisionId ? String(chain.governanceDecisionId) : undefined,
      execution_id: String(chain.executionId),
      execution_route: "hermes",
      outcome_event_id: promotionId,
      outcome_observed_at: now,
      outcome_summary: `plan ${String(payload.plan_hash)} reconciled (${String(
        payload.reconciliation_state ?? "reconciled"
      )})`,
      verification_state: "pending_verification",
      reconciliation_id: String(chain.reconciliationId),
      reconciliation_state: "reconciled",
      reconciled_at: now,
      stage_history: [
        { stage: "outcome", entered_at: now, actor: "pipeline", outcome: "observed" },
        { stage: "reconciliation", entered_at: now, actor: "pipeline", outcome: "recorded" },
      ],
      metadata: {
        promotion_id: promotionId,
        workspace_id: String(chain.workspaceId),
        actor_id: String(chain.actorId),
        execution_plan_id: String(chain.executionPlanId),
        plan_hash: String(payload.plan_hash),
        observed_effects: observedEffects,
      },
    });
    if (!result.success) {
      await writeQuarantine(
        env,
        msg,
        "S8_sectorize",
        "sectorize_write_failed",
        `canonical_unconfirmed [continuity_write_failed]: ${result.error ?? "unknown error"}`
      );
    }
  } catch (error) {
    await writeQuarantine(
      env,
      msg,
      "S8_sectorize",
      "sectorize_write_failed",
      `canonical_unconfirmed [continuity_write_error]: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

function isHubSpotCompanySync(message: PipelineMessage): boolean {
  return message.source === "hubspot" && message.source_type === "connector_sync" &&
    message.payload._entity_type === "account";
}

async function processStage(msg: PipelineMessage, env: Env): Promise<PipelineMessage | null> {
  switch (msg.stage) {
    case "analyze": {
      // Stage 1: Detect source, identify object type, extract metadata
      const entityType = detectEntityType(msg.payload);

      // Resolve both old and new schema formats for compatibility
      const resolvedSchema = await resolveTenantAdaptiveSchema({
        tenantId: msg.tenant_id,
        db: env.D1,
      });

      // NEW: Resolve schema-driven schema
      const schema = await resolveSchemaForTenant(
        env,
        msg.tenant_id,
        msg.payload._department,
        msg.payload._industry
      );

      return {
        ...msg,
        payload: {
          ...msg.payload,
          _entity_type: entityType,
          _analyzed_at: Date.now(),
          ...(resolvedSchema ? { _resolved_schema: resolvedSchema } : {}),
          ...(schema ? { _schema: schema } : {}),
        },
      };
    }

    case "classify": {
      // Stage 2: Assign category, priority
      const classifiedType = resolveEntityTypeAlias(msg.payload._entity_type || "");
      const priority = classifiedType === "opportunity" ? "high" : "normal";
      return {
        ...msg,
        payload: { ...msg.payload, _priority: priority, _classified_at: Date.now() },
      };
    }

    case "filter": {
      // A connected tool already extracted this row. The department schema
      // decides what a domain page lists. It does not decide whether the
      // tool reaches Spine Fabric. Gmail and Calendar are the first pair;
      // every other adapter uses this same gate.
      const toolExtract = isToolExtract(msg);
      const entityType = msg.payload._entity_type || msg.payload.type || "unknown";

      if (!toolExtract) {
        // S3 FILTER: Drop if entity_type not in tenant's schema
        // Try NEW schema first (schema-driven architecture)
        const schema = readSchema(msg.payload);
        if (schema) {
          const accessor = getSchemaAccessor(env);
          const isAllowed = accessor.filterEntityType(schema, entityType);
          if (!isAllowed) {
            console.log(
              `[Normalizer:S3] Filtered — entity_type "${entityType}" not in schema for tenant ${msg.tenant_id}`
            );
            await writeQuarantine(
              env,
              msg,
              "S3_filter",
              "schema_entity_type_not_allowed",
              `Entity type "${entityType}" not in tenant schema`
            );
            return null;
          }
        }
        // Fall back to legacy adaptive schema
        else {
          const resolvedSchema = readResolvedSchema(msg.payload);
          const allowedTypes = resolvedSchema?.allowedEntityTypes?.length
            ? new Set<string>(resolvedSchema.allowedEntityTypes)
            : null;
          if (allowedTypes && !allowedTypes.has(entityType)) {
            console.log(
              `[Normalizer:S3] Filtered (legacy) — entity_type "${entityType}" not in allowed types`
            );
            await writeQuarantine(
              env,
              msg,
              "S3_filter",
              "schema_entity_type_not_allowed",
              `Entity type "${entityType}" not in legacy allowed types`
            );
            return null;
          }
        }
      }

      // Scope enforcement, freshness check. The adapter already bounded
      // what it pulled. Do not dead-letter a tool row for age.
      const dataAge = msg.payload.updated_at
        ? Date.now() - new Date(msg.payload.updated_at).getTime()
        : 0;
      if (
        !toolExtract &&
        dataAge > 90 * 24 * 60 * 60 * 1000 &&
        !["account", "contact"].includes(msg.payload._entity_type)
      ) {
        console.log(
          `[Normalizer:S3] Filtered — data too old (${Math.round(dataAge / 86400000)} days)`
        );
        await writeQuarantine(
          env,
          msg,
          "S3_filter",
          "stale_record",
          `Data age ${Math.round(dataAge / 86400000)} days exceeds 90-day limit`
        );
        return null;
      }

      return {
        ...msg,
        payload: { ...msg.payload, _filtered_at: Date.now() },
      };
    }

    case "refine": {
      // Stage 4: Normalize field names, currency conversion, field mapping
      const normalized = normalizeFields(msg.payload, msg.source);
      if (isHubSpotCompanySync(msg)) {
        // The Loader wraps the selected company fields under data. Map them
        // before S5 pruning, keeping the provider ID from the trusted envelope.
        const data: unknown = normalized.data;
        if (data && typeof data === "object" && !Array.isArray(data)) {
          const company = data as Record<string, unknown>;
          normalized.industry_vertical ??= company.industry;
          normalized.website ??= company.website ?? company.domain;
          normalized.employee_count ??= company.employee_count;
        }
        if (typeof normalized._source_id === "string" && normalized._source_id) {
          normalized.external_id = normalized._source_id;
        }
        delete normalized.data;
      }

      // Apply canonical field mapping from EntityFieldPolicy
      const entityTypeForRefine = normalized._entity_type || normalized.type || "";
      const fieldPolicy = getFieldPolicy(entityTypeForRefine);
      const canonicallyMapped = applyCanonicalMapping(normalized, fieldPolicy, msg.source);

      return { ...msg, payload: canonicallyMapped };
    }

    case "extract": {
      // S5 EXTRACT: Extract only priority fields defined in schema
      const entityType = msg.payload._entity_type || msg.payload.type || "";

      // Try NEW schema first
      const schema = readSchema(msg.payload);
      if (schema && entityType) {
        const accessor = getSchemaAccessor(env);
        const priorityFields = accessor.extractFields(schema, entityType);

        if (priorityFields.length > 0) {
          // Merge with field policy allowed_fields for completeness
          const policy = getFieldPolicy(entityType);
          const allAllowed = new Set([
            ...priorityFields,
            ...(policy.allowed_fields.length > 0 ? policy.allowed_fields : []),
          ]);

          const extracted: Record<string, any> = {};
          const droppedFields: string[] = [];

          for (const [key, value] of Object.entries(msg.payload)) {
            if (key.startsWith("_")) {
              // Keep internal fields
              extracted[key] = value;
            } else if (allAllowed.has(key)) {
              extracted[key] = value;
            } else {
              droppedFields.push(key);
            }
          }

          if (droppedFields.length > 0) {
            extracted._schema_pruned_fields = droppedFields;
            console.log(
              `[Normalizer:S5] Pruned ${droppedFields.length} fields for ${entityType}: ${droppedFields.join(", ")}`
            );
          }

          return { ...msg, payload: extracted };
        }
      }

      // Fall back to legacy adaptive schema
      const resolvedSchema = readResolvedSchema(msg.payload);
      const allowedFields = getAllowedFieldSetForEntity(resolvedSchema, entityType);
      if (allowedFields) {
        const { record, droppedFields } = pruneRecordToResolvedSchema(msg.payload, allowedFields);
        const nextPayload: Record<string, any> = {
          ...record,
          ...(resolvedSchema ? { _resolved_schema: resolvedSchema } : {}),
          ...(schema ? { _schema: schema } : {}),
        };
        if (droppedFields.length > 0) {
          nextPayload._schema_pruned_fields = droppedFields;
        }
        return { ...msg, payload: nextPayload };
      }

      // Final fallback: use EntityFieldPolicy for pruning (no schema resolved)
      if (entityType) {
        const policy = getFieldPolicy(entityType);
        if (policy.allowed_fields.length > 0) {
          const allowedSet = new Set(policy.allowed_fields);
          const extracted: Record<string, any> = {};
          const droppedFields: string[] = [];

          for (const [key, value] of Object.entries(msg.payload)) {
            if (key.startsWith("_")) {
              extracted[key] = value;
            } else if (allowedSet.has(key)) {
              extracted[key] = value;
            } else {
              droppedFields.push(key);
            }
          }

          if (droppedFields.length > 0) {
            extracted._schema_pruned_fields = droppedFields;
            console.log(
              `[Normalizer:S5] Field policy pruned ${droppedFields.length} fields for ${entityType}: ${droppedFields.join(", ")}`
            );
          }

          return { ...msg, payload: extracted };
        }
      }

      // Send to Knowledge for embeddings
      if (env.KNOWLEDGE_QUEUE) {
        const textParts = [
          msg.payload.name || msg.payload.title || msg.payload.email,
          msg.payload.description || msg.payload.body,
        ].filter(Boolean);
        const content = textParts.length
          ? textParts.join("\n").slice(0, 10000)
          : JSON.stringify({
              entity_type: entityType,
              source: msg.source,
            });
        env.KNOWLEDGE_QUEUE.send({
          tenant_id: msg.tenant_id,
          source_type: "pipeline_extract",
          source_name: msg.source || "normalizer",
          content,
          correlation_id: msg.metadata.trace_id || crypto.randomUUID(),
        }).catch((err) =>
          console.warn(`[Normalizer:S5] Knowledge queue send failed (non-fatal): ${err?.message}`)
        );
      }

      return msg;
    }

    case "validate": {
      // S6 VALIDATE: Validate field values against expected types + field policies
      const entityType = msg.payload._entity_type || msg.payload.type || "unknown";
      const schema = readSchema(msg.payload);
      const allValidationErrors: ValidationError[] = [];

      // Path 1: Schema-driven validation
      if (schema) {
        const accessor = getSchemaAccessor(env);
        const priorityFields = accessor.extractFields(schema, entityType);
        for (const field of priorityFields) {
          const value = msg.payload[field];
          const error = accessor.validateField(field, value);
          if (error) {
            allValidationErrors.push({ ...error, entity_type: entityType });
          }
        }
      }

      // Path 2: Field policy required-field validation (always runs)
      const policy = getFieldPolicy(entityType);
      const missingRequired: string[] = [];
      for (const field of policy.required_fields) {
        if (!loaderFieldPresent(msg.payload, field)) missingRequired.push(field);
      }

      if (missingRequired.length > 0) {
        for (const field of missingRequired) {
          allValidationErrors.push({
            field,
            error: `Required field "${field}" is missing or empty`,
            severity: "error" as const,
            entity_type: entityType,
          });
        }
        console.log(
          `[Normalizer:S6] Missing required fields for ${entityType}: ${missingRequired.join(", ")}`
        );
      }

      if (allValidationErrors.length > 0) {
        const hasErrors = allValidationErrors.some((e) => e.severity === "error");

        // Quarantine records with hard validation errors
        if (hasErrors) {
          await writeQuarantine(
            env,
            msg,
            "S6_validate",
            "schema_field_missing_required",
            `Validation errors: ${allValidationErrors
              .filter((e) => e.severity === "error")
              .map((e) => `${e.field}: ${e.error}`)
              .join("; ")}`
          );
        }

        return {
          ...msg,
          payload: {
            ...msg.payload,
            _validation_errors: allValidationErrors,
            _validation_passed: !hasErrors,
          },
        };
      }

      return {
        ...msg,
        payload: { ...msg.payload, _validated_at: Date.now(), _validation_passed: true },
      };
    }

    case "sanity": {
      // Stage 7: Anomaly detection and business sanity checks
      // KT NOTE: Data quality enforcement before Spine write
      const sanityFlags: string[] = [];
      const sanityScore = 100;

      const entityType = msg.payload._entity_type || "unknown";
      const data = msg.payload;

      // Rule-based sanity checks
      // Check 1: Value range anomalies for financial entities
      if (entityType === "deal" || entityType === "opportunity") {
        const amount = data.amount || data.value || data.arr;
        if (amount !== undefined) {
          if (amount < 0) sanityFlags.push("negative_amount");
          if (amount > 10_000_000) sanityFlags.push("unusually_large_amount");
          if (amount === 0) sanityFlags.push("zero_amount");
        }

        // Check probability vs stage consistency
        const probability = data.probability || data.probability_score;
        const stage = data.stage || data.pipeline_stage;
        if (probability !== undefined && stage) {
          const closedWon = typeof stage === "string" && stage.toLowerCase().includes("closed won");
          const closedLost =
            typeof stage === "string" && stage.toLowerCase().includes("closed lost");
          if (closedWon && probability < 90) sanityFlags.push("won_low_probability");
          if (closedLost && probability > 10) sanityFlags.push("lost_high_probability");
        }
      }

      // Check 2: Date sanity
      const dateFields = ["close_date", "renewal_date", "created_at", "updated_at"];
      const now = new Date();
      for (const field of dateFields) {
        const dateVal = data[field] || data[`${field}_at`];
        if (dateVal) {
          const date = new Date(dateVal);
          if (isNaN(date.getTime())) {
            sanityFlags.push(`invalid_date:${field}`);
          } else if (date > new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)) {
            sanityFlags.push(`future_date_far:${field}`);
          } else if (date < new Date("2000-01-01")) {
            sanityFlags.push(`date_too_old:${field}`);
          }
        }
      }

      // Check 3: Required field combinations
      if (entityType === "contact") {
        if (!data.email && !data.phone) {
          sanityFlags.push("no_contact_method");
        }
      }

      // Check 4: Health score range
      const healthScore = data.health_score;
      if (healthScore !== undefined) {
        if (healthScore < 0 || healthScore > 100) {
          sanityFlags.push("health_score_out_of_range");
        }
      }

      // Check 5: High-value entity AI-powered sanity check via OpenRouter
      const isHighValue =
        (data.amount || data.value || data.arr || 0) > 100_000 ||
        data.priority === "high" ||
        data.priority === "urgent" ||
        data.band === "critical" ||
        data.severity === "critical";

      let aiConfidence: number | null = null;
      if (isHighValue && env.OPENROUTER_API_KEY) {
        try {
          const aiResult = await callOpenRouterSanityCheck(
            env.OPENROUTER_API_KEY,
            entityType,
            data
          );
          aiConfidence = aiResult.confidence;
          if (aiResult.anomalies && aiResult.anomalies.length > 0) {
            for (const anomaly of aiResult.anomalies) {
              sanityFlags.push(`ai:${anomaly}`);
            }
          }
          if (aiResult.confidence < 70) {
            sanityFlags.push("ai_low_confidence");
          }
        } catch (aiErr) {
          console.warn(`[Normalizer:S7] OpenRouter AI sanity check failed (non-fatal):`, aiErr);
          sanityFlags.push("ai_check_unavailable");
        }
      }

      // Calculate final sanity score
      let finalScore = Math.max(0, sanityScore - sanityFlags.length * 10);
      if (aiConfidence !== null && aiConfidence < 50) {
        finalScore = Math.min(finalScore, aiConfidence);
      }

      return {
        ...msg,
        payload: {
          ...msg.payload,
          _sanity_checked_at: Date.now(),
          _sanity_score: finalScore,
          _sanity_flags: sanityFlags,
          _sanity_passed: finalScore >= 70, // Require 70+ score to pass
        },
      };
    }

    case "sectorize": {
      // Stage 8: Handled by sectorize() function after this returns
      return msg;
    }

    default:
      throw new Error(`Unknown stage: ${msg.stage}`);
  }
}

// ── S7.5 Identity Resolution — Detect potential duplicates (never auto-merge) ──
// Generates a signature from the entity's identifying fields, queries for matches
// in the same tenant + entity type. If matches found, creates a merge_candidate
// record for HITL review. The entity is ALWAYS written to Spine as a separate record.
async function detectPotentialDuplicates(msg: PipelineMessage, env: Env): Promise<void> {
  const payload = msg.payload;
  const tenantId = msg.tenant_id;
  const entityType = payload._entity_type || payload.entity_type;

  if (!entityType || !tenantId) return;

  // Only run identity resolution for entity types that can have cross-source duplicates
  const IDENTITY_ENTITY_TYPES = new Set([
    "account",
    "contact",
    "lead",
    "opportunity",
    "vendor",
    "student",
    "account_master",
    "people_team",
  ]);
  if (!IDENTITY_ENTITY_TYPES.has(entityType)) return;

  try {
    // Generate signature from identifying fields
    const email = normalizeForMatch(payload.email || payload.primary_contact_email);
    const name = normalizeForMatch(payload.name || payload.account_name || payload.full_name);
    const domain = extractDomainFromEmail(email);
    const phone = normalizePhone(payload.phone || payload.primary_phone);
    const sourceSystem = payload._source_system || payload.source_system || "unknown";
    const externalId = payload._external_id || payload.external_id || payload.id;

    // Build signature parts
    const sigParts: string[] = [entityType];
    if (email) sigParts.push(`e:${email}`);
    if (domain) sigParts.push(`d:${domain}`);
    if (phone) sigParts.push(`p:${phone}`);
    if (name) sigParts.push(`n:${name}`);

    if (sigParts.length <= 1) return; // No identifying fields — skip

    const signature = sigParts.sort().join("|");

    // Check D1 for existing entities with matching signature
    if (!env.D1) return;

    // Register this entity's signature
    try {
      await (env.D1 as D1Database)
        .prepare(
          `INSERT OR IGNORE INTO entity_signatures (tenant_id, entity_type, source_system, external_id, signature, email, domain, name, phone, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
        )
        .bind(
          tenantId,
          entityType,
          sourceSystem,
          externalId || "",
          signature,
          email || "",
          domain || "",
          name || "",
          phone || ""
        )
        .run();
    } catch {
      // Table may not exist yet — skip silently
      return;
    }

    // Query for potential matches (different source, same signature components)
    const matches = await (env.D1 as D1Database)
      .prepare(
        `SELECT source_system, external_id, email, domain, name, phone, signature
       FROM entity_signatures
       WHERE tenant_id = ? AND entity_type = ? AND source_system != ?
         AND (
           (email != '' AND email = ?)
           OR (domain != '' AND domain = ?)
           OR (signature = ?)
         )
       LIMIT 5`
      )
      .bind(tenantId, entityType, sourceSystem, email || "", domain || "", signature)
      .all();

    if (!matches.results || matches.results.length === 0) return;

    // Evaluate every cross-source match through the canonical policy. This
    // detector may create a review candidate; it never links or merges truth.
    for (const match of matches.results) {
      const decision = decideIdentityResolution(
        {
          tenantId,
          entityType,
          sourceSystem,
          externalId: externalId || "",
          email,
          domain,
          phone,
          name,
        },
        {
          tenantId,
          entityType,
          sourceSystem: String(match.source_system),
          externalId: String(match.external_id),
          email: String(match.email || ""),
          domain: String(match.domain || ""),
          phone: String(match.phone || ""),
          name: String(match.name || ""),
        }
      );
      if (decision.kind !== "review") continue;

      // Create merge candidate — queue for HITL review
      try {
        await (env.D1 as D1Database)
          .prepare(
            `INSERT OR IGNORE INTO merge_candidates
           (tenant_id, entity_type, source_a, external_id_a, source_b, external_id_b, confidence, matched_fields, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'))`
          )
          .bind(
            tenantId,
            entityType,
            sourceSystem,
            externalId || "",
            match.source_system as string,
            match.external_id as string,
            decision.confidence,
            decision.matchedFields.join(",")
          )
          .run();
      } catch {
        // Ignore duplicate candidates
      }
    }
  } catch (err) {
    // Identity resolution is non-blocking — log and continue
    console.warn(
      `[S7.5 Identity] Error for ${entityType}:`,
      err instanceof Error ? err.message : err
    );
  }
}

function normalizeForMatch(value: any): string {
  if (!value || typeof value !== "string") return "";
  return value.toLowerCase().trim();
}

function extractDomainFromEmail(email: string): string {
  if (!email || !email.includes("@")) return "";
  const domain = email.split("@")[1];
  const generic = new Set(["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com"]);
  return generic.has(domain) ? "" : domain;
}

function normalizePhone(value: any): string {
  if (!value || typeof value !== "string") return "";
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : "";
}

/** Record sectorize hands to the canonical writer. The canvas reads this D1 cache. */
export interface SectorizedCanonicalInput {
  tenantId: string;
  entityType: string;
  spineId: string;
  payload: Record<string, any>;
  source: string;
  extractedAt?: string;
  version?: number;
  traceId: string;
  inputEvent?: { id: string; hash: string; workspaceId: string };
  workspaceHydration?: NormalizedRecord["workspace_hydration"];
  identitySourceId?: string;
}

export async function writeSectorizedCanonical(
  input: SectorizedCanonicalInput,
  neonSql: NeonSqlFunction,
  d1?: D1Database
): Promise<CanonicalWriteResult> {
  const writer = new CanonicalSpineWriter(neonSql, d1);
  const record: NormalizedRecord = {
    id: input.spineId,
    tenant_id: input.tenantId,
    type: input.entityType,
    data: input.payload,
    source_tool: input.source,
    source_id:
      input.payload.id || input.payload.source_id || input.payload.external_id || input.spineId,
    created_at: input.extractedAt,
    updated_at: new Date().toISOString(),
    version: input.version ?? 1,
    field_sources: buildFieldSources(input.payload._lineage, input.source),
    workspace_hydration: input.workspaceHydration,
  };
  return writer.write(record, {
    correlation_id: input.traceId,
    create_relationships: true,
    identitySourceId: input.identitySourceId,
    inputEvent: input.inputEvent,
  });
}

async function sectorize(msg: PipelineMessage, env: Env): Promise<void> {
  const startedAt = Date.now();
  const traceId = msg.metadata.trace_id || crypto.randomUUID();
  const spinePayload = stripInternalPayload(msg.payload);

  // Resolve entity_type through canonical alias map before Spine write
  const rawEntityType = msg.payload._entity_type || msg.payload.type || "unknown";
  const { resolved: canonicalType, isCanonical } = validateEntityType(rawEntityType);
  if (!isCanonical) {
    console.warn(
      `[Normalizer:S8] Non-canonical entity_type "${rawEntityType}" → "${canonicalType}" for tenant ${msg.tenant_id}. Writing anyway for backward compat.`
    );
  }

  // Build entity objects for Spine write — using CANONICAL entity_type
  const entities = [
    {
      entity_type: canonicalType,
      name:
        spinePayload.name ||
        spinePayload.Name ||
        spinePayload.title ||
        spinePayload.Title ||
        spinePayload.email ||
        "Unnamed",
      source: msg.source,
      source_id:
        spinePayload.id ||
        spinePayload.source_id ||
        spinePayload.external_id ||
        msg.payload._source_id ||
        msg.metadata.identity?.provider_record_id ||
        crypto.randomUUID(),
      data: spinePayload,
    },
  ];

  // Write to Spine — entity_type determines schema.table.
  // In-process call to the same write path the /v1/spine/{type} route uses:
  // a service-binding self-fetch cannot prove cf-worker (platform strips it),
  // and the legacy MCP /invoke hop demands a Bearer token the normalizer does
  // not hold (observed: 401 Bearer token required / 401 internal-only).
  const entityType = entities[0]?.entity_type || "activity";

  const sourceId = entities[0]?.source_id || crypto.randomUUID();
  // Domain cache rows are keyed by id across tenants. Preserve the raw company
  // ID as source_id while giving the cache a provider- and tenant-scoped key.
  const hubSpotCompany = isHubSpotCompanySync(msg);
  const portal = hubSpotCompany && typeof msg.payload._hubspot_portal_id === "string" &&
    /^[1-9][0-9]{0,19}$/.test(msg.payload._hubspot_portal_id) ? msg.payload._hubspot_portal_id : undefined;
  const identitySourceId = portal ? personalHubSpotCompanySourceKey(portal, sourceId) : undefined;
  const spineEntityId = hubSpotCompany
    ? hubSpotCompanyCacheId(msg.tenant_id, identitySourceId ?? sourceId)
    : sourceId;
  const eventScope = pipelineObservationScope(msg);
  const inputEvent = msg.metadata.intake_event_id && msg.metadata.intake_event_hash && eventScope
    ? { id: msg.metadata.intake_event_id, hash: msg.metadata.intake_event_hash, workspaceId: eventScope.workspaceId }
    : undefined;
  if ((msg.metadata.intake_event_id || msg.metadata.intake_event_hash) && !inputEvent) throw new Error("incomplete_intake_event_identity");
  let admission: CanonicalWriteResult | undefined;
  if (inputEvent) {
    // Admitted workspace intake must first cross the atomic canonical acceptance boundary.
    // A duplicate cannot replace a newer operational cache or fan out again.
    if (!hasCanonicalDatabase(env)) throw new Error("admitted_intake_canonical_store_unavailable");
    const result = await writeSectorizedCanonical({ tenantId: msg.tenant_id, entityType, spineId: spineEntityId,
      identitySourceId, payload: spinePayload, source: msg.source, extractedAt: msg.metadata.extracted_at,
      version: Number(msg.payload.version || 1), traceId, inputEvent,
      workspaceHydration: msg.metadata.workspace_hydration && hubSpotCompany && !portal
        ? { ...msg.metadata.workspace_hydration, observedAt: msg.metadata.extracted_at ?? "" } : undefined,
    }, await createCanonicalSql(env), env.CANONICAL_SPINE_DB);
    if (!result.success || !result.neon_written || !result.intake_receipt_verified ||
        result.input_event_id !== inputEvent.id || !Number.isSafeInteger(result.version) || result.version < 1 ||
        !result.canonical_committed_at || !Number.isFinite(Date.parse(result.canonical_committed_at)) ||
        !result.canonical_data || typeof result.canonical_data !== "object" || Array.isArray(result.canonical_data)) {
      throw new Error("admitted_intake_acceptance_unconfirmed");
    }
    admission = result;
  }
  let writeOk = false;
  let writeError = "";
  const cachePayload = admission?.canonical_data ?? spinePayload;
  const cacheProof = admission && inputEvent ? { canonicalId: admission.canonical_id, version: admission.version,
    eventId: inputEvent.id, eventHash: inputEvent.hash } : undefined;
  try {
    if (!env.CACHE_DB || !env.CACHE) {
      throw new Error("CACHE_DB/CACHE bindings required for sectorize write");
    }
    const { writeToEntityCache } = await import("../index");
    // A replay repairs the required operational handoff, without making an old
    // observation look fresh or replacing a later committed cache record.
    const updatedAt = admission?.canonical_committed_at
      ? new Date(admission.canonical_committed_at).toISOString() : new Date().toISOString();
    const provenance = msg.metadata.workspace_hydration;
    const retainedHydration = admission?.canonical_hydration;
    if (admission && (retainedHydration || (provenance && hubSpotCompany && !portal)) &&
        (!provenance || !retainedHydration || retainedHydration.workspaceId !== provenance.workspaceId ||
         retainedHydration.bindingId !== provenance.bindingId || retainedHydration.bindingRevision !== provenance.bindingRevision ||
         retainedHydration.observedAt !== msg.metadata.extracted_at)) {
      throw new Error("admitted_hydration_provenance_unconfirmed");
    }
    const observedAt = retainedHydration?.observedAt ?? msg.metadata.extracted_at;
    const receipt = provenance && observedAt && hubSpotCompany && !portal &&
      msg.payload._source_id === sourceId
      ? await prepareWorkspaceHydrationEvidence(env.CACHE_DB, provenance, {
          tenantId: msg.tenant_id,
          id: spineEntityId,
          sourceId,
          observedAt,
          updatedAt,
          data: JSON.stringify(cachePayload),
        }, cacheProof)
      : null;
    if (retainedHydration && !receipt) throw new Error("admitted_hydration_provenance_unconfirmed");
    const disposition = await writeToEntityCache(env.CACHE_DB, env.CACHE, {
      id: spineEntityId,
      tenant_id: msg.tenant_id,
      type: entityType,
      source_tool: msg.source,
      source_id: entities[0].source_id,
      data: cachePayload,
      created_at: msg.metadata.extracted_at || new Date().toISOString(),
      updated_at: updatedAt,
      version: admission?.version ?? Number(msg.payload.version || 1),
    }, receipt ? [receipt] : undefined, cacheProof ? { canonical: cacheProof } : undefined);
    // Canonical acceptance already owns the immutable promotion outbox. Only
    // the required D1/hydration handoff is retried; optional fanout stays once.
    if (admission?.input_event_replayed || disposition === "superseded") return;
    writeOk = true;
  } catch (err) {
    writeError = err instanceof Error ? err.message : String(err);
  }

  const writeResponse = writeOk
    ? Response.json({
        success: true,
        written: 1,
        via: "d1-primary",
        results: [{ id: spineEntityId }],
      })
    : new Response(writeError, { status: 500 });

  if (!writeResponse.ok) {
    throw new Error(`Spine write failed: ${writeResponse.status} ${await writeResponse.text()}`);
  }

  // Parse Spine write response to get canonical entity ID
  // CRITICAL: Use the Spine-returned ID from results[0].id, not inferred from payload
  let spineWriteResult: any;
  try {
    spineWriteResult = await writeResponse.json();
  } catch {
    spineWriteResult = null;
  }

  // Spine v2 returns { results: [{ id: "uuid", ... }] } for bulk writes
  // Use canonical ID from Spine response, fallback to payload only for backward compat
  const canonicalSpineId =
    spineWriteResult?.results?.[0]?.id ??
    spineWriteResult?.id ??
    spineWriteResult?.spine_id ??
    spineWriteResult?.entity_id ??
    spinePayload.id ??
    spinePayload.spine_id ??
    spinePayload.source_id ??
    entities[0].source_id;

  const spineId = String(canonicalSpineId);

  if (!spineId || spineId === "undefined" || spineId === "null" || spineId === "undefined") {
    console.error(
      `[sectorize] Failed to extract canonical spine_id. Spine response:`,
      spineWriteResult
    );
    throw new Error(
      `Failed to determine canonical spine_id for entity ${entityType}. Check Spine write response shape.`
    );
  }

  logEvent("spine_write_canonical_id_extracted", {
    trace_id: traceId,
    spine_id: spineId,
    entity_type: entityType,
    source: spineWriteResult?.results?.[0]?.id ? "spine_results_0_id" : "fallback",
  });

  // ── Canonical Spine Writer (Neon primary, D1 secondary edge cache) ────────
  // Write to canonical spine_entities/relationships/timeline tables.
  // Neon PostgreSQL is the single source of truth (canonical SSOT).
  // D1 is the best-effort edge cache for fast reads — written but never fatal.
  if (!inputEvent && hasCanonicalDatabase(env)) {
    try {
      const neonSql = await createCanonicalSql(env);

      const canonicalResult = await writeSectorizedCanonical(
        {
          tenantId: msg.tenant_id,
          entityType,
          spineId,
          identitySourceId,
          payload: spinePayload,
          source: msg.source,
          extractedAt: msg.metadata.extracted_at,
          version: Number(msg.payload.version || 1),
          traceId,
        },
        neonSql,
        env.CANONICAL_SPINE_DB
      );

      if (canonicalResult.success) {
        logEvent("canonical_spine_write_success", {
          trace_id: traceId,
          canonical_id: canonicalResult.canonical_id,
          entity_type: canonicalResult.entity_type,
          version: canonicalResult.version,
          d1_written: canonicalResult.d1_written,
          neon_written: canonicalResult.neon_written,
        });
      } else {
        // Canonical unconfirmed: the D1 domain write stands as operational
        // state, but nothing may claim canonical truth for this record. Route
        // to quarantine (mapping conflicts land here for human review).
        console.error(
          `[sectorize] Canonical write failed (D1 domain write succeeded, canonical unconfirmed):`,
          canonicalResult.error
        );
        await writeQuarantine(
          env,
          msg,
          "S8_sectorize",
          "sectorize_write_failed",
          `canonical_unconfirmed [${canonicalResult.code ?? "write_failed"}]: ${canonicalResult.error ?? "unknown error"}`
        );
      }
    } catch (err: any) {
      // Canonical write failure is non-fatal — the D1 domain write already succeeded.
      // Quarantine keeps the unconfirmed record visible instead of silent.
      console.error(`[sectorize] Canonical writer error (non-fatal): ${err.message}`);
      await writeQuarantine(
        env,
        msg,
        "S8_sectorize",
        "sectorize_write_failed",
        `canonical_unconfirmed [writer_error]: ${err.message}`
      );
    }
  }

  if (env.KNOWLEDGE_QUEUE) {
    const content = [
      spinePayload.name || spinePayload.title || spinePayload.email || "Unnamed",
      entityType,
      msg.source,
    ]
      .filter(Boolean)
      .join(" · ");

    const knowledgeMsg = {
      tenant_id: msg.tenant_id,
      entity_type: entityType,
      entity_id: spineId,
      source_type: "spine_write",
      source_name: msg.source || "normalizer",
      content: content || JSON.stringify({ entity_type: entityType, source: msg.source }),
      correlation_id: traceId,
      // Metadata for retry tracking
      _knowledge_retry_count: 0,
      _knowledge_max_retries: 3,
    };

    try {
      await env.KNOWLEDGE_QUEUE.send(knowledgeMsg);
    } catch (err: any) {
      console.error(`[Normalizer] Knowledge queue send failed: ${err?.message}`);
      // Retry once immediately, then let DLQ handle it
      try {
        await env.KNOWLEDGE_QUEUE.send(
          {
            ...knowledgeMsg,
            _knowledge_retry_count: 1,
          },
          { delaySeconds: 5 }
        );
      } catch (retryErr: any) {
        console.error(`[Normalizer] Knowledge queue retry failed: ${retryErr?.message}`);
        // Send to DLQ for manual inspection
        if (env.DLQ_QUEUE) {
          await env.DLQ_QUEUE.send({
            original_message: knowledgeMsg,
            error: retryErr.message,
            failed_at: new Date().toISOString(),
            queue: "KNOWLEDGE_QUEUE",
            stage: "sectorize",
          });
        }
      }
    }
  }

  const hydrationBucket = resolveHydrationBucket(msg.payload);
  const workspaceId = String(spinePayload.workspace_id || msg.tenant_id);
  const domainSchema = String(spinePayload.domain_schema || msg.payload._entity_type || "general");

  if (isSignalsEnabled(env) && isSignalReadyBucket(hydrationBucket)) {
    await refreshEntity360Entity(env, spineId);
    const entity360 = await readEntity360Projection(
      env,
      msg.tenant_id,
      spineId,
      workspaceId,
      hydrationBucket,
      domainSchema,
      msg.payload
    );

    if (env.D1) {
      await env.D1.prepare(
        "INSERT OR REPLACE INTO entity360_cache (spine_id, workspace_id, payload, expires_at, version) VALUES (?, ?, ?, ?, ?)"
      )
        .bind(
          spineId,
          workspaceId,
          JSON.stringify(entity360),
          Math.floor(Date.now() / 1000) + 300,
          Number(msg.payload.version || 1)
        )
        .run();
    }

    const signalId = crypto.randomUUID();
    const analysisResult: any = {
      signal_id: signalId,
      recommended_action: { type: "notify_user" },
      analysis: {
        confidence: 0.5,
        reasoning: "SignalAnalyzer not configured; using default fallback.",
      },
      requires_approval: false,
      auto_execute: false,
    };
    if (env.SIGNAL_CACHE || env.SIGNAL_QUEUE) {
      // Optional signal analysis is omitted in minimal environments.
      console.debug("[Normalizer] Skipping SignalAnalysis: analyzer not configured.");
    }

    // Normalise to the shape the rest of sectorize() expects
    const analysis = {
      signal_id: analysisResult.signal_id,
      recommended_action: analysisResult.recommended_action?.type ?? "notify_user",
      confidence: analysisResult.analysis.confidence,
      reasoning: [analysisResult.analysis.reasoning],
      requires_approval: analysisResult.requires_approval,
      auto_execute: analysisResult.auto_execute,
    };

    const signal = {
      id: signalId,
      signal_id: signalId,
      signal_type: analysis.requires_approval ? "risk_alert" : "entity_matured",
      tenant_id: msg.tenant_id,
      source_service: "pipeline-normalizer",
      event_name: "entity_sectorized",
      event_data: { spine_id: spineId, entity_type: entityType, hydration_bucket: hydrationBucket },
      spine_id: spineId,
      workspace_id: workspaceId,
      type: analysis.requires_approval ? "risk_alert" : "entity_matured",
      priority: analysis.confidence > 0.9 ? "high" : "medium",
      confidence: analysis.confidence,
      hydration_bucket: hydrationBucket,
      domain_schema: domainSchema,
      payload: {
        spine_snapshot: spinePayload,
        ai_analysis: analysisResult,
        auto_execute: analysis.auto_execute,
        requires_approval: analysis.requires_approval,
      },
      timestamp: new Date().toISOString(),
    };

    if (env.SIGNAL_QUEUE) {
      await env.SIGNAL_QUEUE.send(signal);
    }

    if (env.SIGNAL_CACHE) {
      await env.SIGNAL_CACHE.put(`signal:${Date.now()}:${signalId}`, JSON.stringify(signal), {
        expirationTtl: 3600,
      });
    }

    logEvent("signal_emitted", {
      trace_id: traceId,
      signal_id: signalId,
      workspace_id: workspaceId,
      spine_id: spineId,
      confidence: analysis.confidence,
      requires_approval: analysis.requires_approval,
      auto_execute: analysis.auto_execute,
      latency_ms: Date.now() - startedAt,
    });
  }

  // Broadcast real-time update to UI via BFF
  await broadcastEntityUpdate(env, {
    tenant_id: msg.tenant_id,
    entity_type: entityType,
    entity_id: spineId,
    change_type: spinePayload.id ? "updated" : "created",
    source: msg.source,
    trace_id: msg.metadata.trace_id,
  });

  // Emit intelligence event for backward compatibility with current L2 consumers.
  await env.INTELLIGENCE_QUEUE.send({
    type: "data_change",
    tenant_id: msg.tenant_id,
    entities,
    source: msg.source,
    trace_id: msg.metadata.trace_id,
    timestamp: new Date().toISOString(),
  });

  // Emit accelerator trigger
  await env.ACCELERATOR_QUEUE.send({
    type: "spine_write",
    tenant_id: msg.tenant_id,
    entity_count: entities.length,
    trace_id: msg.metadata.trace_id,
  });

  // KPI evaluation trigger — a canonical write may have changed a KPI
  // condition. Bounded and idempotent: the signals worker resolves the
  // affected KPIs from the declared requirements, and signal identity is the
  // stable condition key (tenant:entity:kpi:definitionVersion), so repeated
  // evaluation upserts rather than duplicates. (KPIEvaluationRequested)
  if (env.SIGNAL_QUEUE) {
    await env.SIGNAL_QUEUE.send({
      event_type: "kpi_evaluation_requested",
      eventId: `kpi-eval:${msg.tenant_id}:${spineId}:${msg.metadata.trace_id}`,
      tenantId: msg.tenant_id,
      trigger: "sync_completed",
      entityRefs: [`${entityType}:${spineId}`],
      correlationId: msg.metadata.trace_id,
      occurredAt: new Date().toISOString(),
    });
  }

  if (env.METRICS) {
    await env.METRICS.put("last_pipeline", String(Date.now()), { expirationTtl: 86400 });
  }
}

function isSignalsEnabled(env: Env): boolean {
  return String(env.ENABLE_SIGNALS ?? "true").toLowerCase() === "true";
}

function isSignalReadyBucket(bucket: string): boolean {
  const normalized = bucket.toUpperCase();
  return ["B5", "B6", "B7"].includes(normalized);
}

function resolveHydrationBucket(payload: Record<string, any>): string {
  const raw = String(payload.hydration_bucket || payload.bucket || "B7");
  return raw.toUpperCase();
}

async function refreshEntity360Entity(env: Env, spineId: string): Promise<void> {
  // Refresh the entity360 cache from canonical Spine data.
  // Reads from spine_entities (canonical) and writes to entity360_cache (D1 edge cache).
  if (!env.CANONICAL_SPINE_DB || !spineId) return;

  try {
    // Read current entity from canonical Spine
    const entity = await env.CANONICAL_SPINE_DB.prepare(
      `SELECT canonical_id, entity_type, tenant_id, name, status, payload,
                source_connector, version, updated_at
         FROM spine_entities
         WHERE canonical_id = ? AND valid_until IS NULL
         LIMIT 1`
    )
      .bind(spineId)
      .first<{
        canonical_id: string;
        entity_type: string;
        tenant_id: string;
        name: string;
        status: string;
        payload: string;
        source_connector: string;
        version: number;
        updated_at: number;
      }>();

    if (!entity) return;

    // Read recent relationships
    const relationships = await env.CANONICAL_SPINE_DB.prepare(
      `SELECT to_canonical_id, to_type, relation_type, metadata
         FROM spine_relationships
         WHERE from_canonical_id = ? AND tenant_id = ? AND valid_until IS NULL
         LIMIT 50`
    )
      .bind(spineId, entity.tenant_id)
      .all<{ to_canonical_id: string; to_type: string; relation_type: string; metadata: string }>();

    // Read recent timeline events
    const timeline = await env.CANONICAL_SPINE_DB.prepare(
      `SELECT event_type, operation, actor_type, timestamp
         FROM spine_timeline
         WHERE entity_canonical_id = ? AND tenant_id = ?
         ORDER BY timestamp DESC
         LIMIT 20`
    )
      .bind(spineId, entity.tenant_id)
      .all<{ event_type: string; operation: string; actor_type: string; timestamp: number }>();

    // Build entity360 projection
    const entity360 = {
      spine_id: entity.canonical_id,
      entity_type: entity.entity_type,
      tenant_id: entity.tenant_id,
      name: entity.name,
      status: entity.status,
      payload: JSON.parse(entity.payload || "{}"),
      source_connector: entity.source_connector,
      version: entity.version,
      relationships:
        relationships.results?.map((r) => ({
          target_id: r.to_canonical_id,
          target_type: r.to_type,
          relation: r.relation_type,
          metadata: JSON.parse(r.metadata || "{}"),
        })) || [],
      timeline:
        timeline.results?.map((t) => ({
          event: t.event_type,
          operation: t.operation,
          actor: t.actor_type,
          timestamp: t.timestamp,
        })) || [],
      refreshed_at: Math.floor(Date.now() / 1000),
    };

    // Write to entity360_cache (D1 edge cache)
    if (env.D1) {
      await env.D1.prepare(
        "INSERT OR REPLACE INTO entity360_cache (spine_id, workspace_id, payload, expires_at, version) VALUES (?, ?, ?, ?, ?)"
      )
        .bind(
          spineId,
          entity.tenant_id,
          JSON.stringify(entity360),
          Math.floor(Date.now() / 1000) + 300, // 5 min TTL
          entity.version
        )
        .run();
    }
  } catch (err: any) {
    // Non-fatal — entity360 refresh failure doesn't block the pipeline
    console.warn(`[refreshEntity360] Failed to refresh ${spineId}: ${err.message}`);
  }
}

async function readEntity360Projection(
  env: Env,
  tenantId: string,
  spineId: string,
  workspaceId: string,
  hydrationBucket: string,
  domainSchema: string,
  snapshot: Record<string, any>
): Promise<Record<string, any>> {
  try {
    if (env.D1) {
      // Query recent context extractions from D1
      const contextRes = await env.D1.prepare(
        `SELECT c.* FROM cross_data c
         JOIN link_data l ON (l.source_id = c.id OR l.target_id = c.id)
         WHERE c.type = 'context_extraction' AND c.tenant_id = ?
           AND (l.source_id = ? OR l.target_id = ?)
         ORDER BY c.created_at DESC LIMIT 10`
      )
        .bind(tenantId, spineId, spineId)
        .all<any>();

      const recentContext = (contextRes.results || []).map((r) => {
        const data = typeof r.data === "string" ? JSON.parse(r.data) : r.data || {};
        return {
          id: r.id,
          type: data.type || "document",
          title: r.name || data.title || "Untitled",
          summary: data.summary || "",
          source: r.source_tool || data.source || "unknown",
          created_at: r.created_at,
          relevance: data.relevance || 0.8,
        };
      });

      // Query recent memories/knowledge from D1
      const memoryRes = await env.D1.prepare(
        `SELECT c.* FROM cross_data c
         JOIN link_data l ON (l.source_id = c.id OR l.target_id = c.id)
         WHERE c.type = 'org_memory' AND c.tenant_id = ?
           AND (l.source_id = ? OR l.target_id = ?)
         ORDER BY c.created_at DESC LIMIT 10`
      )
        .bind(tenantId, spineId, spineId)
        .all<any>();

      const recentKnowledge = (memoryRes.results || []).map((r) => {
        const data = typeof r.data === "string" ? JSON.parse(r.data) : r.data || {};
        return {
          id: r.id,
          type: data.memory_type || "insight",
          content: r.name || data.content || "",
          confidence: data.confidence || 0.8,
          source: r.source_tool || data.source || "ai_extracted",
          created_at: r.created_at,
        };
      });

      return {
        spine_id: spineId,
        workspace_id: workspaceId,
        hydration_bucket: hydrationBucket,
        domain_schema: domainSchema,
        recent_context: recentContext,
        recent_knowledge: recentKnowledge,
        payload: snapshot,
      };
    }
  } catch (e) {
    console.warn("[Normalizer] Failed to read D1 Entity360 projection:", e);
  }

  return {
    spine_id: spineId,
    workspace_id: workspaceId,
    hydration_bucket: hydrationBucket,
    domain_schema: domainSchema,
    recent_context: [],
    recent_knowledge: [],
    payload: snapshot,
  };
}

function logEvent(event: string, details: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: "normalizer",
      event,
      ...details,
    })
  );
}

/**
 * A row the loader queued. The department schema does not get a second vote.
 */
function isToolExtract(msg: PipelineMessage): boolean {
  const sourceType = msg.source_type || "";
  return (
    sourceType.startsWith("loader_") ||
    sourceType === "connector_sync" ||
    sourceType === "host_push" ||
    Boolean(msg.metadata?.loader_job_id)
  );
}

/** Loader rows identify themselves with source_id and a title, not one field name. */
function loaderFieldPresent(payload: Record<string, any>, field: string): boolean {
  const filled = (value: unknown) => value !== undefined && value !== null && value !== "";
  if (filled(payload[field])) return true;
  if (field === "external_id" || field === "source_id" || field === "id") {
    return [payload.external_id, payload.source_id, payload._source_id, payload.id].some(filled);
  }
  if (field === "name" || field === "title" || field === "subject") {
    return [payload.name, payload.title, payload.subject, payload.summary].some(filled);
  }
  return false;
}

/**
 * Detect entity_type from payload fields.
 * ALWAYS resolves through canonical alias map (DOMAIN_SPINE_CONFIG is the source of truth).
 * Heuristic fallbacks produce canonical types, never raw strings like "meeting" or "entity".
 */
function detectEntityType(payload: Record<string, any>): string {
  // Prefer explicit entity typing when upstream already knows it (e.g., connector sync).
  const explicit =
    payload._entity_type ??
    payload.entity_type ??
    payload.entityType ??
    payload.object_type ??
    payload.objectType;
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    // Resolve through canonical aliases — e.g. "deal" → "opportunity", "COMPANY" → "account"
    return resolveEntityTypeAlias(explicit.trim());
  }

  const providerType = payload.attributes?.type ?? payload.sobjectType ?? payload.sobject;
  if (typeof providerType === "string" && providerType.trim().length > 0) {
    return resolveEntityTypeAlias(providerType.trim());
  }

  // Simple heuristic — returns CANONICAL types only
  if (payload.email && payload.firstname) return "contact";
  if (payload.dealname || payload.amount) return "opportunity"; // was "deal" — now canonical
  if (payload.company || payload.domain) return "account";
  if (payload.subject && payload.due_date) return "task";
  if (payload.title && payload.start_time) return "activity"; // was "meeting" — now canonical
  return "activity"; // was "entity" — now canonical fallback
}

async function callOpenRouterSanityCheck(
  apiKey: string,
  entityType: string,
  data: Record<string, any>
): Promise<{ confidence: number; anomalies: string[] }> {
  const safeData: Record<string, any> = {};
  const allowedKeys = [
    "name",
    "amount",
    "value",
    "arr",
    "stage",
    "probability",
    "health_score",
    "priority",
    "status",
    "close_date",
    "renewal_date",
    "created_at",
    "updated_at",
    "band",
    "severity",
    "email",
    "phone",
    "type",
  ];
  for (const key of allowedKeys) {
    if (data[key] !== undefined) safeData[key] = data[key];
  }

  const prompt = `You are a data quality analyst. Analyze this ${entityType} entity for anomalies.
Data: ${JSON.stringify(safeData)}

Return ONLY valid JSON (no markdown, no explanation):
{"confidence": <0-100 integer>, "anomalies": ["<short_anomaly_id>", ...]}

Confidence = how confident you are the data is legitimate (100 = definitely real, 0 = definitely anomalous).
Anomalies = list of short snake_case anomaly identifiers (e.g. "suspicious_amount", "impossible_date_combo"). Empty array if none found.`;

  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://spineworkspace.com",
      "X-Title": "SpineWorkspace Normalizer S7",
    },
    body: JSON.stringify({
      model: "meta-llama/llama-3.1-8b-instruct:free",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 200,
      temperature: 0.1,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "unknown");
    throw new Error(`OpenRouter API error ${response.status}: ${errText}`);
  }

  const result = (await response.json()) as any;
  const content = result?.choices?.[0]?.message?.content || "";

  try {
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { confidence: 80, anomalies: [] };
    }
    const parsed = JSON.parse(jsonMatch[0]);
    return {
      confidence:
        typeof parsed.confidence === "number" ? Math.min(100, Math.max(0, parsed.confidence)) : 80,
      anomalies: Array.isArray(parsed.anomalies)
        ? parsed.anomalies.filter((a: any) => typeof a === "string").slice(0, 10)
        : [],
    };
  } catch {
    return { confidence: 80, anomalies: [] };
  }
}

/**
 * Apply canonical field mapping from EntityFieldPolicy.
 * Maps provider-specific field paths to canonical field names.
 * e.g., "properties.hs_object_id" → "external_id" (HubSpot)
 *       "Id" → "external_id" (Salesforce)
 */
function applyCanonicalMapping(
  payload: Record<string, any>,
  policy: EntityFieldPolicy,
  _source: string
): Record<string, any> {
  if (!policy.canonical_mapping || Object.keys(policy.canonical_mapping).length === 0) {
    return payload;
  }

  const result = { ...payload };

  for (const [sourceField, canonicalField] of Object.entries(policy.canonical_mapping)) {
    // Handle dot-notation paths (e.g., "properties.hs_object_id")
    const parts = sourceField.split(".");
    let value: any = payload;
    for (const part of parts) {
      if (value && typeof value === "object") {
        value = value[part];
      } else {
        value = undefined;
        break;
      }
    }

    // Only map if the source field has a value and the canonical field isn't already set
    if (value !== undefined && value !== null && result[canonicalField] === undefined) {
      result[canonicalField] = value;
    }
  }

  return result;
}

function normalizeFields(payload: Record<string, any>, source: string): Record<string, any> {
  // Normalize common fields across tools
  const normalized = { ...payload };

  // HubSpot-specific normalization
  if (source === "hubspot") {
    if (payload.properties) {
      Object.assign(normalized, payload.properties);
      delete normalized.properties;
    }
    if (payload.firstname)
      normalized.name = `${payload.firstname} ${payload.lastname || ""}`.trim();
    if (payload.dealname) normalized.name = payload.dealname;
    if (payload.company) normalized.name = payload.company;
  }

  // Salesforce-specific normalization
  if (source === "salesforce") {
    if (payload.Name) normalized.name = payload.Name;
    if (payload.Amount) normalized.amount = payload.Amount;
    if (payload.Id != null && normalized.id == null) normalized.id = payload.Id;
  }

  return normalized;
}

async function logPipelineStep(
  env: Env,
  msg: PipelineMessage,
  status: string,
  durationMs: number,
  error?: string
): Promise<void> {
  try {
    if (!env.D1) {
      return;
    }
    await env.D1.prepare(
      `INSERT INTO pipeline_log (
        tenant_id, trace_id, stage, status, source, error_message, duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        msg.tenant_id,
        msg.metadata.trace_id,
        msg.stage,
        status,
        msg.source,
        error || null,
        durationMs
      )
      .run()
      .catch((e) => {
        console.error("[Normalizer] Failed to insert pipeline log (non-fatal):", e);
      });
  } catch (e) {
    console.error("Failed to log pipeline step:", e);
  }
}

// Helper: Broadcast entity update to BFF for real-time UI updates (Flow C B5/B6/B7)
async function broadcastEntityUpdate(
  env: Env,
  params: {
    tenant_id: string;
    entity_type: string;
    entity_id: string;
    change_type: "created" | "updated" | "deleted";
    source: string;
    trace_id: string;
  }
): Promise<void> {
  logEvent("broadcast_entity_update", {
    tenant_id: params.tenant_id,
    entity_type: params.entity_type,
    entity_id: params.entity_id,
    change_type: params.change_type,
    source: params.source,
    trace_id: params.trace_id,
  });

  // Flow C B6: Real-time UI notification via BFF WebSocket broadcast
  if (env.BFF) {
    try {
      await env.BFF.fetch(
        new Request("http://internal/broadcast/entity-update", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-tenant-id": params.tenant_id,
          },
          body: JSON.stringify({
            type: "entity_update",
            tenant_id: params.tenant_id,
            entity_type: params.entity_type,
            entity_id: params.entity_id,
            change_type: params.change_type,
            source: params.source,
            trace_id: params.trace_id,
            timestamp: new Date().toISOString(),
          }),
        })
      );
    } catch (error) {
      // Log but don't fail pipeline on broadcast error
      logEvent("broadcast_error", {
        error: error instanceof Error ? error.message : String(error),
        tenant_id: params.tenant_id,
        entity_id: params.entity_id,
      });
    }
  }
}
