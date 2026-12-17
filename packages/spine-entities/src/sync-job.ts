/**
 * Spine Entity — SyncJob.
 *
 * A record of a sync execution against a connector.
 * Tracks what happened, when, and whether it succeeded.
 */

export type SyncJobStatus = "pending" | "running" | "completed" | "failed" | "cancelled";
export type SyncMode = "full" | "incremental";

/** A canonical SyncJob entity. */
export interface SyncJob {
  /** Unique identifier (e.g. "sync_github_abc123"). */
  id: string;
  /** Connector this sync belongs to. */
  connectorId: string;
  /** Connection this sync uses. */
  connectionId: string;
  /** Sync mode. */
  mode: SyncMode;
  /** Current status. */
  status: SyncJobStatus;
  /** When the sync started. */
  startedAt: string;
  /** When the sync completed (null if still running). */
  completedAt: string | null;
  /** Number of records processed. */
  recordsProcessed: number;
  /** Cursor for incremental sync (provider-specific opaque token). */
  cursor: string | null;
  /** Errors encountered during sync. */
  errors: SyncError[];
  /** Performance metrics. */
  metrics: SyncMetrics;
  /** Tenant this sync belongs to. */
  tenantId: string;
}

/** An error encountered during sync. */
export interface SyncError {
  code: string;
  message: string;
  record?: string;
  timestamp: string;
}

/** Sync performance metrics. */
export interface SyncMetrics {
  durationMs: number | null;
  recordsPerSecond: number | null;
  bytesProcessed: number | null;
}

/** Create a new SyncJob with defaults. */
export function createSyncJob(
  overrides: Partial<SyncJob> & {
    id: string;
    connectorId: string;
    connectionId: string;
    mode: SyncMode;
    tenantId: string;
  }
): SyncJob {
  return {
    status: "pending",
    startedAt: new Date().toISOString(),
    completedAt: null,
    recordsProcessed: 0,
    cursor: null,
    errors: [],
    metrics: { durationMs: null, recordsPerSecond: null, bytesProcessed: null },
    ...overrides,
  };
}
