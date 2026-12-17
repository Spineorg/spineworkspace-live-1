/**
 * Replay engine — Historical signal replay with event sourcing
 *
 * Enables complete system recovery by replaying signals from any point in time.
 */

import { SignalMessage } from "./index";

export interface ReplayBatch {
  id: string;
  tenant_id: string;
  signal_type?: string;
  start_time?: number;
  end_time?: number;
  filter?: Record<string, any>;
  status: "pending" | "in-progress" | "completed" | "failed";
  progress_count: number;
  total_count?: number;
  started_by: string;
  started_at: number;
  completed_at?: number;
  replayed_signal_ids: string[];
  error_message?: string;
}

export class ReplayEngine {
  constructor(
    private db: D1Database,
    private queue: Queue<SignalMessage>
  ) {}

  /**
   * Create a new replay batch
   */
  async createBatch(params: {
    tenant_id: string;
    signal_type?: string;
    start_time?: number;
    end_time?: number;
    filter?: Record<string, any>;
  }): Promise<ReplayBatch> {
    const id = this.generateId();
    const now = Date.now();

    // Count matching signals
    const count = await this.countSignals(params);

    await this.db
      .prepare(
        `
        INSERT INTO replay_batches (
          id, tenant_id, signal_type, start_time, end_time,
          filter_json, status, total_count, started_by, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .bind(
        id,
        params.tenant_id,
        params.signal_type || null,
        params.start_time || null,
        params.end_time || null,
        params.filter ? JSON.stringify(params.filter) : null,
        "pending",
        count,
        "system",
        now
      )
      .run();

    return {
      id,
      tenant_id: params.tenant_id,
      signal_type: params.signal_type,
      start_time: params.start_time,
      end_time: params.end_time,
      filter: params.filter,
      status: "pending",
      progress_count: 0,
      total_count: count,
      started_by: "system",
      started_at: now,
      replayed_signal_ids: [],
    };
  }

  /**
   * Get replay batch status
   */
  async getStatus(batchId: string, tenantId: string): Promise<ReplayBatch | null> {
    const result = await this.db
      .prepare("SELECT * FROM replay_batches WHERE id = ? AND tenant_id = ?")
      .bind(batchId, tenantId)
      .first();

    if (!result) return null;

    return {
      id: (result as any).id,
      tenant_id: (result as any).tenant_id,
      signal_type: (result as any).signal_type,
      start_time: (result as any).start_time,
      end_time: (result as any).end_time,
      filter: (result as any).filter_json ? JSON.parse((result as any).filter_json) : undefined,
      status: (result as any).status,
      progress_count: (result as any).progress_count,
      total_count: (result as any).total_count,
      started_by: (result as any).started_by,
      started_at: (result as any).started_at,
      completed_at: (result as any).completed_at,
      replayed_signal_ids: (result as any).replayed_signal_ids
        ? JSON.parse((result as any).replayed_signal_ids)
        : [],
      error_message: (result as any).error_message,
    };
  }

  /**
   * Execute replay batch — fetch signals and re-queue them
   */
  async executeReplay(batchId: string, tenantId: string): Promise<void> {
    const batch = await this.getStatus(batchId, tenantId);
    if (!batch) throw new Error(`Replay batch ${batchId} not found`);

    // Mark as in-progress
    await this.db
      .prepare("UPDATE replay_batches SET status = ? WHERE id = ? AND tenant_id = ?")
      .bind("in-progress", batchId, tenantId)
      .run();

    try {
      const signals = await this.getSignalsForReplay(batch);
      const replayedIds: string[] = [];

      // Re-queue each signal
      for (const signal of signals) {
        const replayedSignal: SignalMessage = {
          ...signal,
          id: this.generateId(), // New ID for replayed signal
        };

        // Mark as replayed
        await this.db
          .prepare("UPDATE signals SET replayed_from_id = ? WHERE id = ? AND tenant_id = ?")
          .bind(signal.id, replayedSignal.id, tenantId)
          .run();

        await this.queue.send(replayedSignal);
        replayedIds.push(replayedSignal.id);

        // Update progress
        await this.db
          .prepare("UPDATE replay_batches SET progress_count = progress_count + 1 WHERE id = ? AND tenant_id = ?")
          .bind(batchId, tenantId)
          .run();
      }

      // Mark as completed
      await this.db
        .prepare(
          `
          UPDATE replay_batches
          SET status = ?, completed_at = ?, replayed_signal_ids = ?
          WHERE id = ? AND tenant_id = ?
        `
        )
        .bind("completed", Date.now(), JSON.stringify(replayedIds), batchId, tenantId)
        .run();
    } catch (err) {
      console.error("[signals] Replay error:", err);
      await this.db
        .prepare("UPDATE replay_batches SET status = ?, error_message = ? WHERE id = ? AND tenant_id = ?")
        .bind("failed", String(err), batchId, tenantId)
        .run();
      throw err;
    }
  }

  /**
   * Get signals matching replay criteria
   */
  private async getSignalsForReplay(batch: ReplayBatch) {
    let query = "SELECT * FROM signals WHERE tenant_id = ?";
    const params: any[] = [batch.tenant_id];

    if (batch.signal_type) {
      query += " AND signal_type = ?";
      params.push(batch.signal_type);
    }

    if (batch.start_time) {
      query += " AND created_at >= ?";
      params.push(batch.start_time);
    }

    if (batch.end_time) {
      query += " AND created_at <= ?";
      params.push(batch.end_time);
    }

    query += " ORDER BY created_at ASC";

    const result = await this.db
      .prepare(query)
      .bind(...params)
      .all();

    return (result.results || []).map((row: any) => ({
      id: row.id,
      signal_type: row.signal_type,
      tenant_id: row.tenant_id,
      source_service: row.source_service,
      source_id: row.source_id,
      event_name: row.event_name,
      event_data: JSON.parse(row.event_data),
      user_id: row.user_id,
      request_id: row.request_id,
      correlation_id: row.correlation_id,
      timestamp: row.created_at,
    }));
  }

  /**
   * Count signals matching criteria
   */
  private async countSignals(params: {
    tenant_id: string;
    signal_type?: string;
    start_time?: number;
    end_time?: number;
  }): Promise<number> {
    let query = "SELECT COUNT(*) as count FROM signals WHERE tenant_id = ?";
    const bindings: any[] = [params.tenant_id];

    if (params.signal_type) {
      query += " AND signal_type = ?";
      bindings.push(params.signal_type);
    }

    if (params.start_time) {
      query += " AND created_at >= ?";
      bindings.push(params.start_time);
    }

    if (params.end_time) {
      query += " AND created_at <= ?";
      bindings.push(params.end_time);
    }

    const result = await this.db
      .prepare(query)
      .bind(...bindings)
      .first();

    return (result as any)?.count || 0;
  }

  private generateId(): string {
    return `sig_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}
