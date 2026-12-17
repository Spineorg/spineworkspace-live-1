/**
 * Signal store — D1 persistence layer with event sourcing
 */

import { SignalMessage } from "./index";

export interface StoredSignal extends SignalMessage {
  id: string;
  created_at: number;
  processed_at?: number;
  status: "pending" | "processed" | "failed" | "replayed";
  version: number;
}

export interface SignalSubscription {
  id: string;
  tenant_id: string;
  service: string;
  signal_type: string;
  handler_url: string;
  filter?: Record<string, any>;
  active: boolean;
  last_signal_id?: string;
  last_processed_at?: number;
  total_processed: number;
  total_failed: number;
  last_error?: string;
  created_at: number;
  updated_at: number;
}

export class SignalStore {
  constructor(private db: D1Database) {}

  /**
   * Emit a new signal to the event bus
   */
  async emit(signal: SignalMessage): Promise<StoredSignal> {
    const id = signal.id || this.generateId();
    const now = Date.now();
    const payload = JSON.stringify([signal.id, signal.tenant_id, signal.signal_type, signal.source_service,
      signal.source_id ?? null, signal.event_name, signal.event_data, signal.user_id ?? null,
      signal.request_id ?? null, signal.correlation_id ?? null, signal.canonical ?? false,
      signal.canonical_signal ?? null]);

    const stmt = this.db.prepare(`
      INSERT INTO signals (
        id, signal_type, tenant_id, source_service, source_id,
        event_name, event_data, user_id, request_id, correlation_id,
        created_at, status, version, delivery_payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
    `);

    await stmt
      .bind(
        id,
        signal.signal_type,
        signal.tenant_id,
        signal.source_service,
        signal.source_id || null,
        signal.event_name,
        JSON.stringify(signal.event_data),
        signal.user_id || null,
        signal.request_id || null,
        signal.correlation_id || null,
        now,
        "pending",
        1,
        payload
      )
      .run();

    const binding = await this.db.prepare("SELECT delivery_payload_json FROM signals WHERE id = ? AND tenant_id = ?")
      .bind(id, signal.tenant_id).first<{ delivery_payload_json: string | null }>();
    if (binding?.delivery_payload_json !== payload) throw new Error("Signal identity conflicts with persisted event");
    const stored = await this.get(id, signal.tenant_id);
    if (!stored || stored.signal_type !== signal.signal_type || stored.event_name !== signal.event_name
      || stored.source_service !== signal.source_service || JSON.stringify(stored.event_data) !== JSON.stringify(signal.event_data))
      throw new Error("Signal identity conflicts with persisted event");
    return stored;
  }

  /**
   * Get signal by ID
   */
  async get(id: string, tenantId: string): Promise<StoredSignal | null> {
    const result = await this.db.prepare("SELECT * FROM signals WHERE id = ? AND tenant_id = ?").bind(id, tenantId).first();

    if (!result) return null;

    return this.rowToSignal(result);
  }

  /**
   * List signals with filters
   */
  async list(options: {
    tenantId: string;
    signalType?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ signals: StoredSignal[]; total: number }> {
    const { tenantId, signalType, limit = 100, offset = 0 } = options;

    let where = "tenant_id = ?";
    const params: any[] = [tenantId];

    if (signalType) {
      where += " AND signal_type = ?";
      params.push(signalType);
    }

    const countResult = await this.db
      .prepare(`SELECT COUNT(*) as count FROM signals WHERE ${where}`)
      .bind(...params)
      .first();

    const rows = await this.db
      .prepare(
        `
        SELECT * FROM signals 
        WHERE ${where}
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?
      `
      )
      .bind(...params, limit, offset)
      .all();

    return {
      signals: (rows.results || []).map((row: any) => this.rowToSignal(row)),
      total: (countResult as any)?.count || 0,
    };
  }

  /**
   * Mark signal as processed
   */
  async markProcessed(id: string, tenantId: string): Promise<void> {
    await this.db
      .prepare("UPDATE signals SET status = ?, processed_at = ? WHERE id = ? AND tenant_id = ?")
      .bind("processed", Date.now(), id, tenantId)
      .run();
  }

  /**
   * Subscribe to signals
   */
  async subscribe(params: {
    tenant_id: string;
    service: string;
    signal_type: string;
    handler_url: string;
    filter?: Record<string, any>;
  }): Promise<SignalSubscription> {
    const id = this.generateId();
    const now = Date.now();

    await this.db
      .prepare(
        `
        INSERT INTO signal_subscriptions (
          id, tenant_id, service, signal_type, handler_url,
          filter_json, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .bind(
        id,
        params.tenant_id,
        params.service,
        params.signal_type,
        params.handler_url,
        params.filter ? JSON.stringify(params.filter) : null,
        true,
        now,
        now
      )
      .run();

    return {
      id,
      tenant_id: params.tenant_id,
      service: params.service,
      signal_type: params.signal_type,
      handler_url: params.handler_url,
      filter: params.filter,
      active: true,
      total_processed: 0,
      total_failed: 0,
      created_at: now,
      updated_at: now,
    };
  }

  /**
   * Get subscriptions for signal type
   */
  async getSubscriptions(tenantId: string, signalType: string) {
    const results = await this.db
      .prepare(
        `
        SELECT * FROM signal_subscriptions
        WHERE tenant_id = ? AND signal_type = ? AND active = true
      `
      )
      .bind(tenantId, signalType)
      .all();

    return (results.results || []).map((row: any) => ({
      id: row.id,
      tenant_id: row.tenant_id,
      service: row.service,
      signal_type: row.signal_type,
      handler_url: row.handler_url,
      filter: row.filter_json ? JSON.parse(row.filter_json) : undefined,
      active: row.active,
      last_signal_id: row.last_signal_id,
      last_processed_at: row.last_processed_at,
      total_processed: row.total_processed,
      total_failed: row.total_failed,
      last_error: row.last_error,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  }

  /**
   * Update subscription stats
   */
  async updateSubscriptionStats(
    subscriptionId: string,
    tenantId: string,
    processed: boolean,
    error?: string
  ): Promise<void> {
    const column = processed ? "total_processed" : "total_failed";
    const errorCol = error ? ", last_error = ?" : "";

    const stmt = this.db.prepare(`
      UPDATE signal_subscriptions
      SET ${column} = ${column} + 1${errorCol}, updated_at = ?
      WHERE id = ? AND tenant_id = ?
    `);

    if (error) {
      await stmt.bind(error, Date.now(), subscriptionId, tenantId).run();
    } else {
      await stmt.bind(Date.now(), subscriptionId, tenantId).run();
    }
  }

  private rowToSignal(row: any): StoredSignal {
    return {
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
      created_at: row.created_at,
      processed_at: row.processed_at,
      status: row.status,
      version: row.version,
      timestamp: row.created_at,
    };
  }

  private generateId(): string {
    return `sig_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}
