/**
 * Command Contract — Workbench Commands
 *
 * Canonical command structure sent from frontend to backend.
 * Version: 1.0.0
 */

export interface WorkbenchCommand<T = unknown> {
  /** Unique command identifier */
  commandId: string;

  /** Command type identifier */
  commandType: string;

  /** Command schema version */
  commandVersion: string;

  /** Tenant isolation */
  tenantId: string;

  /** Workspace isolation */
  workspaceId: string;

  /** User context */
  userId: string;

  /** Projection this command targets */
  projectionId: string;

  /** Command payload */
  payload: T;

  /** Idempotency key for duplicate detection */
  idempotencyKey: string;

  /** Expected projection version for optimistic concurrency */
  expectedVersion?: string;

  /** Distributed trace ID */
  traceId: string;

  /** Correlation ID for request grouping */
  correlationId?: string;

  /** Issuance timestamp */
  issuedAt: string;

  /** Command metadata */
  metadata?: CommandMetadata;
}

export interface CommandMetadata {
  /** Source surface that originated this command */
  sourceSurface?: string;

  /** User agent / client info */
  clientInfo?: Record<string, unknown>;

  /** Priority hint */
  priority?: "low" | "normal" | "high" | "critical";

  /** Timeout hint in milliseconds */
  timeoutMs?: number;
}

export interface CommandAcknowledgement {
  /** Original command ID */
  commandId: string;

  /** Whether command was accepted for processing */
  accepted: boolean;

  /** Estimated processing time in ms */
  estimatedDurationMs?: number;

  /** If rejected, reason */
  rejectionReason?: string;

  /** Trace ID for tracking */
  traceId: string;

  /** Acknowledgement timestamp */
  acknowledgedAt: string;
}

export interface CommandOutcome<T = unknown> {
  /** Original command ID */
  commandId: string;

  /** Whether execution succeeded */
  success: boolean;

  /** Result payload (if successful) */
  result?: T;

  /** Error details (if failed) */
  error?: CommandError;

  /** Execution trace ID */
  traceId: string;

  /** Completion timestamp */
  completedAt: string;

  /** Duration in ms */
  durationMs: number;

  /** Affected projections to rehydrate */
  affectedProjections?: string[];
}

export interface CommandError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
  governanceBlocked?: boolean;
}
