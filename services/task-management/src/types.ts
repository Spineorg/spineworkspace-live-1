/**
 * Task Management MCP — Domain types.
 *
 * Supports four execution modes:
 *   - scheduled: time-based (cron/interval)
 *   - event:     signal-based (Signal Engine subscription)
 *   - conditional: capability-gated (evaluate → run if truthy)
 *   - continuous: poll-based (Scheduler DO runs at fixed interval)
 */

// ─── Retry Policy ────────────────────────────────────────────────────────────

export interface RetryPolicy {
  maxRetries: number;
  backoff: "exponential" | "linear" | "fixed";
  initialDelayMs: number;
  maxDelayMs?: number;
}

// ─── Execution Modes ─────────────────────────────────────────────────────────

export type TriggerType = "cron" | "interval" | "event" | "conditional" | "continuous";

// ─── Scheduled Task ──────────────────────────────────────────────────────────

export interface ScheduledTask {
  id: string;
  name: string;
  tenantId: string;
  workspaceId: string | null;
  ownerId: string;

  // Trigger
  triggerType: TriggerType;
  schedule: string | null; // "0 */6 * * *" or "every 5m"
  eventPattern: string | null; // "provider.salesforce.opportunity.updated"
  eventFilter: unknown | null; // JSON filter expression
  conditionJson: unknown | null; // Conditional: threshold expression
  pollIntervalSeconds: number | null; // Continuous: polling frequency

  // Execution
  capability: string;
  input: Record<string, unknown>;
  governancePolicy: string;
  retryPolicy: RetryPolicy;
  timeoutSeconds: number;

  // Template tracking
  templateId: string | null; // Which built-in template created this

  // Lifecycle
  enabled: boolean;
  status: "idle" | "running" | "failed" | "paused";

  // Tracking
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastRunStatus: "success" | "failed" | "timeout" | null;
  totalRuns: number;
  totalErrors: number;
  lastError: string | null;

  // 12-category classification
  category: TemplateCategory | null;

  // Dead-letter reason when max retries exhausted
  deadLetterReason: string | null;

  // Audit
  createdAt: string;
  updatedAt: string;
}

// ─── Task Template ───────────────────────────────────────────────────────────

export type TemplateCategory =
  | "automation"
  | "watch"
  | "memory"
  | "ai"
  | "integration"
  | "infrastructure"
  | "governance"
  | "security"
  | "workspace"
  | "agent"
  | "marketplace"
  | "observability";

export interface TaskTemplate {
  id: string;
  name: string;
  category: TemplateCategory;
  description: string | null;
  icon: string | null;
  triggerType: TriggerType;
  schedule?: string | null;
  eventPattern?: string | null;
  conditionJson?: unknown | null;
  capability: string;
  input: Record<string, unknown>;
  governancePolicy: string;
  retryPolicy: RetryPolicy;
  timeoutSeconds: number;
  tags: string[];
  enabled: boolean;
  pollIntervalSeconds?: number;
}

/** Payload stored in DO storage for alarm-based task scheduling. */
export interface AlarmPayload {
  taskId: string;
  scheduledAt: string;
  retryCount: number;
}

// ─── Input Types ─────────────────────────────────────────────────────────────

export interface CreateTaskInput {
  name: string;
  tenantId: string;
  workspaceId?: string;
  ownerId: string;
  triggerType?: TriggerType;
  schedule?: string;
  eventPattern?: string;
  eventFilter?: unknown;
  conditionJson?: unknown;
  pollIntervalSeconds?: number;
  capability: string;
  input?: Record<string, unknown>;
  governancePolicy?: string;
  retryPolicy?: RetryPolicy;
  timeoutSeconds?: number;
  templateId?: string;
  category?: string | null;
}

export interface UpdateTaskInput {
  name?: string;
  workspaceId?: string | null;
  ownerId?: string;
  triggerType?: TriggerType;
  schedule?: string | null;
  eventPattern?: string | null;
  eventFilter?: unknown | null;
  conditionJson?: unknown | null;
  pollIntervalSeconds?: number | null;
  capability?: string;
  input?: Record<string, unknown>;
  governancePolicy?: string;
  retryPolicy?: RetryPolicy;
  timeoutSeconds?: number;
  category?: string;
  enabled?: boolean;
  status?: string;
}

export interface TaskListOptions {
  tenantId: string;
  triggerType?: string;
  enabled?: boolean;
  status?: string;
  capability?: string;
  ownerId?: string;
  templateId?: string;
  category?: string;
  limit?: number;
  offset?: number;
}

// ─── Execution Log ───────────────────────────────────────────────────────────

export interface TaskExecutionLogEntry {
  id: string;
  taskId: string;
  tenantId: string;
  status: string;
  trigger: string;
  inputSnapshot: unknown | null;
  resultSnapshot: unknown | null;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  retryAttempt: number;
  correlationId: string | null;
  createdAt: string;
}

// ─── Handler Context ─────────────────────────────────────────────────────────

export interface HandlerContext {
  tenantId: string;
  userId: string;
  correlationId?: string;
}
