/**
 * Store port + adapters.
 *
 * `intelligence` has no direct canonical Neon write authority, so the
 * production adapter routes writes through the Pipeline's existing
 * ContinuityRun endpoints. Reads need a Pipeline endpoint that returns
 * stage_history by run_id; none exists yet, so the reader is injected and the
 * adapter fails loudly if it is absent (no invented endpoint, no silent empty).
 */

import { assertBoundedEvent, assertNoPrivateReasoning } from "./guards";
import { projectState } from "./state-map";
import type { RunEvidenceEvent, RunLogicalState } from "./types";

export class SeqConflictError extends Error {
  constructor(readonly runId: string, readonly seq: number) {
    super(`Evidence seq ${seq} already exists for run ${runId}`);
    this.name = "SeqConflictError";
  }
}

export class StoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreUnavailableError";
  }
}

export interface CreateRunInit {
  run_id: string;
  tenant_id: string;
  work_id: string;
  trace_id: string;
  correlation_id: string;
  causation_id?: string;
  intent_source: string;
  intent_description: string;
  actor: string;
  accepted_event: RunEvidenceEvent;
}

export interface RunEvidenceStore {
  /** Creates the run row with its first (run.accepted) event. Idempotent on run_id. */
  createRun(init: CreateRunInit): Promise<{ created: boolean }>;
  /** Appends one event. Must throw SeqConflictError when (run_id, seq) is taken. */
  appendEvent(tenantId: string, event: RunEvidenceEvent): Promise<void>;
  /** Returns every event for the run, or null when the run does not exist for the tenant. */
  readEvents(tenantId: string, runId: string): Promise<RunEvidenceEvent[] | null>;
  /** Finds a run previously accepted with this idempotency key. */
  findRunIdByIdempotencyKey(tenantId: string, key: string): Promise<string | null>;
}

function validateEvent(event: RunEvidenceEvent): void {
  assertNoPrivateReasoning(event);
  assertBoundedEvent(event);
}

// ─── In-memory (tests and local development only) ──────────────────────────

export function createInMemoryEvidenceStore(): RunEvidenceStore & {
  /** Test hook: simulate process restart by dropping nothing but proving no hidden state. */
  snapshot(): string;
} {
  const logs = new Map<string, RunEvidenceEvent[]>();
  const keys = new Map<string, string>();
  const keyOf = (tenantId: string, runId: string) => `${tenantId}\u0000${runId}`;

  return {
    async createRun(init) {
      validateEvent(init.accepted_event);
      const key = keyOf(init.tenant_id, init.run_id);
      if (logs.has(key)) return { created: false };
      logs.set(key, [init.accepted_event]);
      if (init.accepted_event.type === "run.accepted" && init.accepted_event.payload.idempotency_key) {
        keys.set(`${init.tenant_id}\u0000${init.accepted_event.payload.idempotency_key}`, init.run_id);
      }
      return { created: true };
    },
    async appendEvent(tenantId, event) {
      validateEvent(event);
      const log = logs.get(keyOf(tenantId, event.run_id));
      if (!log) throw new StoreUnavailableError(`Run ${event.run_id} does not exist for tenant`);
      if (log.some((e) => e.seq === event.seq)) throw new SeqConflictError(event.run_id, event.seq);
      log.push(event);
    },
    async readEvents(tenantId, runId) {
      const log = logs.get(keyOf(tenantId, runId));
      return log ? structuredClone(log) : null;
    },
    async findRunIdByIdempotencyKey(tenantId, key) {
      return keys.get(`${tenantId}\u0000${key}`) ?? null;
    },
    snapshot: () => JSON.stringify([...logs.entries()]),
  };
}

// ─── Pipeline adapter ───────────────────────────────────────────────────────

export interface PipelineFetcher {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

export interface PipelineStoreOptions {
  pipeline: PipelineFetcher;
  /**
   * Reads stage_history entries for a run. Requires a Pipeline read endpoint
   * (not yet available). Omit and readEvents throws StoreUnavailableError.
   */
  readStageHistory?: (
    tenantId: string,
    runId: string
  ) => Promise<Array<{ metadata?: Record<string, unknown> }> | null>;
  findRunIdByIdempotencyKey?: (tenantId: string, key: string) => Promise<string | null>;
}

function stateOf(event: RunEvidenceEvent): RunLogicalState {
  if (event.type === "state.changed") return event.payload.to;
  return "accepted";
}

export function createPipelineEvidenceStore(options: PipelineStoreOptions): RunEvidenceStore {
  const { pipeline } = options;

  async function post(tenantId: string, path: string, body: unknown): Promise<Response> {
    return pipeline.fetch(`https://pipeline${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-tenant-id": tenantId },
      body: JSON.stringify(body),
    });
  }

  return {
    async createRun(init) {
      validateEvent(init.accepted_event);
      const res = await post(init.tenant_id, "/v1/spine/continuity-run", {
        actor: init.actor,
        run: {
          run_id: init.run_id,
          tenant_id: init.tenant_id,
          work_id: init.work_id,
          current_stage: "intent",
          status: "in_progress",
          trace_id: init.trace_id,
          correlation_id: init.correlation_id,
          causation_id: init.causation_id,
          intent_source: init.intent_source,
          intent_description: init.intent_description,
          stage_history: [
            {
              stage: "intent",
              entered_at: init.accepted_event.at,
              actor: init.actor,
              outcome: init.accepted_event.type,
              metadata: { intelligence_runtime: init.accepted_event },
            },
          ],
          metadata: { intelligence_runtime: { schema_version: 1, run_kind: "intelligence" } },
        },
      });
      if (!res.ok) {
        throw new StoreUnavailableError(`Pipeline run create failed: HTTP ${res.status}`);
      }
      return { created: true };
    },

    async appendEvent(tenantId, event) {
      validateEvent(event);
      const stage = projectState(stateOf(event), "intent").stage;
      const res = await post(tenantId, "/v1/spine/continuity-run/advance", {
        run_id: event.run_id,
        stage,
        actor: event.actor,
        outcome: event.type,
        metadata: { intelligence_runtime: event },
      });
      if (!res.ok) {
        throw new StoreUnavailableError(
          `Pipeline evidence append failed for ${event.type}: HTTP ${res.status}`
        );
      }
    },

    async readEvents(tenantId, runId) {
      if (!options.readStageHistory) {
        throw new StoreUnavailableError(
          "No Pipeline read endpoint for run stage_history is wired; cannot resume from durable evidence"
        );
      }
      const history = await options.readStageHistory(tenantId, runId);
      if (!history) return null;
      return history
        .map((h) => h.metadata?.intelligence_runtime as RunEvidenceEvent | undefined)
        .filter((e): e is RunEvidenceEvent => Boolean(e && e.event_id));
    },

    async findRunIdByIdempotencyKey(tenantId, key) {
      return options.findRunIdByIdempotencyKey?.(tenantId, key) ?? null;
    },
  };
}
