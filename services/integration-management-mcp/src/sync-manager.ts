/**
 * Integration Management MCP — Sync Job Manager.
 *
 * Manages sync job lifecycle: start, monitor, cancel, retry.
 * Jobs are records of sync execution against connectors.
 */

import type { SyncJob, SyncStatus } from "./types";
import { ConnectorManager } from "./connector-manager";

export class SyncJobManager {
  /** syncJobId → SyncJob */
  private jobs = new Map<string, SyncJob>();
  private connectorManager: ConnectorManager;

  constructor(connectorManager: ConnectorManager) {
    this.connectorManager = connectorManager;
  }

  /**
   * Start a new sync job for a connector.
   */
  start(connectorId: string, type: "full" | "incremental", tenantId: string): SyncJob {
    const id = `sync_${connectorId}_${Date.now()}`;
    const job: SyncJob = {
      id,
      connectorId,
      type,
      status: "running",
      recordsProcessed: 0,
      recordsChanged: 0,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      tenantId,
    };

    this.jobs.set(id, job);

    // Update connector sync status
    this.connectorManager.updateSync(connectorId, true);

    return job;
  }

  /**
   * Complete a sync job.
   */
  complete(
    syncJobId: string,
    recordsProcessed: number,
    recordsChanged: number,
    success = true
  ): SyncJob {
    const job = this.get(syncJobId);
    const now = new Date().toISOString();
    job.status = success ? "completed" : "failed";
    job.recordsProcessed = recordsProcessed;
    job.recordsChanged = recordsChanged;
    job.completedAt = now;
    job.durationMs = new Date(now).getTime() - new Date(job.startedAt).getTime();

    return job;
  }

  /**
   * Cancel a running sync job.
   */
  cancel(syncJobId: string): SyncJob {
    const job = this.get(syncJobId);
    if (job.status !== "running" && job.status !== "pending") {
      throw new Error(`Cannot cancel job in status "${job.status}"`);
    }
    const now = new Date().toISOString();
    job.status = "cancelled";
    job.completedAt = now;
    job.durationMs = new Date(now).getTime() - new Date(job.startedAt).getTime();
    return job;
  }

  /**
   * Retry a failed sync job.
   */
  retry(syncJobId: string): SyncJob {
    const job = this.get(syncJobId);
    if (job.status !== "failed") {
      throw new Error(`Cannot retry job in status "${job.status}"`);
    }
    return this.start(job.connectorId, job.type, job.tenantId);
  }

  /**
   * Get a sync job by ID.
   */
  get(syncJobId: string): SyncJob {
    const job = this.jobs.get(syncJobId);
    if (!job) {
      throw new Error(`Sync job not found: ${syncJobId}`);
    }
    return job;
  }

  /**
   * List sync jobs, optionally filtered.
   */
  list(tenantId?: string, connectorId?: string, status?: SyncStatus, limit = 50): SyncJob[] {
    let result = Array.from(this.jobs.values());

    if (tenantId) {
      result = result.filter((j) => j.tenantId === tenantId);
    }
    if (connectorId) {
      result = result.filter((j) => j.connectorId === connectorId);
    }
    if (status) {
      result = result.filter((j) => j.status === status);
    }

    return result
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .slice(0, limit);
  }

  /**
   * Get the latest sync job for a connector.
   */
  latest(connectorId: string): SyncJob | null {
    const jobs = this.list(undefined, connectorId);
    return jobs.length > 0 ? jobs[0] : null;
  }

  /**
   * Get sync stats for a connector.
   */
  stats(connectorId: string): {
    total: number;
    completed: number;
    failed: number;
    running: number;
    avgDurationMs: number;
  } {
    const all = this.list(undefined, connectorId);
    const completed = all.filter((j) => j.status === "completed");
    const avgDuration =
      completed.length > 0
        ? completed.reduce((sum, j) => sum + (j.durationMs || 0), 0) / completed.length
        : 0;

    return {
      total: all.length,
      completed: completed.length,
      failed: all.filter((j) => j.status === "failed").length,
      running: all.filter((j) => j.status === "running").length,
      avgDurationMs: Math.round(avgDuration),
    };
  }
}
