/**
 * Task Management Service — Spine Fabric Integration
 *
 * This module provides the bridge between the task management service and Spine Fabric.
 * It ensures all task state changes are routed through Spine Fabric contracts.
 *
 * ARCHITECTURAL PRINCIPLE:
 *   Work is the primary coordination unit.
 *   Every task execution should be linked to a Work entity in the Spine.
 */

import type {
  SpineEvidenceRef,
  TimelineEvent,
  RootConcept,
} from "@spineworkspace/types";

// ============================================================================
// Types
// ============================================================================

/**
 * Task in Spine Fabric format.
 */
export interface SpineTask {
  /** Canonical ID */
  canonical_id: string;

  /** Entity type (always 'process' for tasks) */
  entity_type: RootConcept;

  /** Tenant ID */
  tenant_id: string;

  /** Version number */
  version: number;

  /** Task payload */
  payload: {
    name: string;
    trigger_type: string;
    schedule?: string;
    event_pattern?: string;
    capability?: string;
    input_json?: string;
    governance_policy: string;
    status: string;
    enabled: boolean;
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
 * Task execution in Spine Fabric format.
 */
export interface SpineTaskExecution {
  /** Canonical ID */
  canonical_id: string;

  /** Task ID (parent entity) */
  task_id: string;

  /** Tenant ID */
  tenant_id: string;

  /** Execution status */
  status: string;

  /** Execution payload */
  payload: {
    trigger: string;
    input_snapshot?: string;
    result_snapshot?: string;
    started_at: string;
    completed_at?: string;
    duration_ms?: number;
    error_message?: string;
    retry_attempt?: number;
    correlation_id?: string;
  };

  /** Evidence references */
  evidence_refs: SpineEvidenceRef[];
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Generate a canonical ID for a task.
 */
export function generateTaskCanonicalId(taskId: string, tenantId: string): string {
  return `task_${tenantId}_${taskId}`;
}

/**
 * Generate a canonical ID for a task execution.
 */
export function generateExecutionCanonicalId(executionId: string, tenantId: string): string {
  return `exec_${tenantId}_${executionId}`;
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
 * Write a task to Spine Fabric via Pipeline.
 *
 * This creates a Work entity in the Spine.
 */
export async function writeTaskViaPipeline(
  pipeline: Fetcher,
  params: {
    tenant_id: string;
    task_id: string;
    name: string;
    trigger_type: string;
    schedule?: string;
    event_pattern?: string;
    capability?: string;
    input_json?: string;
    governance_policy?: string;
    status?: string;
    enabled?: boolean;
  }
): Promise<SpineTask> {
  const {
    tenant_id,
    task_id,
    name,
    trigger_type,
    schedule,
    event_pattern,
    capability,
    input_json,
    governance_policy,
    status,
    enabled,
  } = params;

  const now = new Date().toISOString();
  const canonical_id = generateTaskCanonicalId(task_id, tenant_id);

  // Write through Pipeline (Spine Fabric contract)
  const pipelineRes = await pipeline.fetch(
    new Request("http://pipeline/api/write", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": tenant_id,
      },
      body: JSON.stringify({
        entity_type: "process",
        source: "task-management",
        source_id: task_id,
        data: {
          name,
          trigger_type,
          schedule,
          event_pattern,
          capability,
          input_json,
          governance_policy: governance_policy || "auto-approve",
          status: status || "idle",
          enabled: enabled !== false,
        },
      }),
    })
  );

  if (!pipelineRes.ok) {
    const err = await pipelineRes.text();
    throw new Error(`Pipeline write failed: ${err}`);
  }

  // Return Spine Fabric entity
  const task: SpineTask = {
    canonical_id,
    entity_type: "process",
    tenant_id,
    version: 1,
    payload: {
      name,
      trigger_type,
      schedule,
      event_pattern,
      capability,
      input_json,
      governance_policy: governance_policy || "auto-approve",
      status: status || "idle",
      enabled: enabled !== false,
    },
    evidence_refs: [createEvidenceRef("task-management", "name", "payload.name")],
    metadata: {
      tags: [trigger_type],
      labels: { capability: capability || "" },
      custom: {},
      created_at: now,
      updated_at: now,
      created_by: "task-management",
      updated_by: "task-management",
    },
  };

  return task;
}

/**
 * Emit a task lifecycle event to Spine Fabric.
 *
 * This creates a timeline event in the Spine.
 */
export async function emitTaskEvent(
  pipeline: Fetcher,
  params: {
    tenant_id: string;
    task_id: string;
    event_type: "work_started" | "work_completed" | "work_failed" | "work_paused";
    status: string;
    trigger?: string;
    input_snapshot?: string;
    result_snapshot?: string;
    started_at?: string;
    completed_at?: string;
    duration_ms?: number;
    error_message?: string;
    retry_attempt?: number;
    correlation_id?: string;
  }
): Promise<TimelineEvent> {
  const {
    tenant_id,
    task_id,
    event_type,
    status,
    trigger,
    input_snapshot,
    result_snapshot,
    started_at,
    completed_at,
    duration_ms,
    error_message,
    retry_attempt,
    correlation_id,
  } = params;

  const now = new Date().toISOString();
  const canonical_id = generateTaskCanonicalId(task_id, tenant_id);

  // Write timeline event through Pipeline
  const pipelineRes = await pipeline.fetch(
    new Request("http://pipeline/v1/spine/event", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": tenant_id,
      },
      body: JSON.stringify({
        entity_id: canonical_id,
        event_type,
        payload: {
          status,
          trigger,
          input_snapshot,
          result_snapshot,
          started_at,
          completed_at,
          duration_ms,
          error_message,
          retry_attempt,
          correlation_id,
        },
      }),
    })
  );

  if (!pipelineRes.ok) {
    const err = await pipelineRes.text();
    throw new Error(`Pipeline event write failed: ${err}`);
  }

  // Return timeline event
  const event: TimelineEvent = {
    event_id: `evt_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    entity_id: canonical_id,
    tenant_id,
    event_type,
    occurred_at: now,
    actor_id: "task-management",
    actor_type: "system",
    payload: {
      status,
      trigger,
      input_snapshot,
      result_snapshot,
      started_at,
      completed_at,
      duration_ms,
      error_message,
      retry_attempt,
      correlation_id,
    },
    evidence: [createEvidenceRef("task-management", "status", "payload.status")],
  };

  return event;
}

/**
 * Update task status in Spine Fabric.
 */
export async function updateTaskStatus(
  pipeline: Fetcher,
  params: {
    tenant_id: string;
    task_id: string;
    status: string;
    enabled?: boolean;
    last_run_status?: string;
    total_runs?: number;
    total_errors?: number;
    last_error?: string;
  }
): Promise<void> {
  const {
    tenant_id,
    task_id,
    status,
    enabled,
    last_run_status,
    total_runs,
    total_errors,
    last_error,
  } = params;

  const canonical_id = generateTaskCanonicalId(task_id, tenant_id);

  // Update through Pipeline
  const pipelineRes = await pipeline.fetch(
    new Request("http://pipeline/api/update", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": tenant_id,
      },
      body: JSON.stringify({
        entity_id: canonical_id,
        entity_type: "process",
        data: {
          status,
          enabled,
          last_run_status,
          total_runs,
          total_errors,
          last_error,
        },
      }),
    })
  );

  if (!pipelineRes.ok) {
    const err = await pipelineRes.text();
    throw new Error(`Pipeline update failed: ${err}`);
  }
}
