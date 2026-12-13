/**
 * Session Logging and Audit Trail
 *
 * Comprehensive logging for:
 * - Agent actions and decisions
 * - API calls and responses
 * - Errors and exceptions
 * - Performance metrics
 * - Audit trail for compliance
 */

export interface AuditLog {
  id: string;
  session_id?: string;
  tenant_id: string;
  agent_id: string;
  user_id?: string;
  action: string;
  resource: string;
  operation: "create" | "read" | "update" | "delete" | "execute";
  status: "success" | "failure" | "pending";
  input: Record<string, any>;
  output?: Record<string, any>;
  error?: string;
  duration_ms: number;
  timestamp: string;
  ip_address?: string;
  metadata: Record<string, any>;
}

export interface SessionLog {
  id: string;
  session_id: string;
  tenant_id: string;
  agent_id: string;
  user_id?: string;
  event_type: "start" | "action" | "decision" | "error" | "end";
  description: string;
  context: Record<string, any>;
  timestamp: string;
  tags: string[];
}

export interface PerformanceMetric {
  id: string;
  tenant_id: string;
  agent_id: string;
  operation: string;
  duration_ms: number;
  timestamp: string;
  metadata: Record<string, any>;
}

export interface SessionLogger {
  // Audit operations
  logAudit(log: AuditLog, env: any): Promise<void>;
  getAuditLog(session_id: string, env: any): Promise<AuditLog[]>;
  getAuditByUser(user_id: string, tenant_id: string, limit: number, env: any): Promise<AuditLog[]>;

  // Session logging
  logSessionEvent(log: SessionLog, env: any): Promise<void>;
  getSessionLog(session_id: string, env: any): Promise<SessionLog[]>;

  // Performance tracking
  recordMetric(metric: PerformanceMetric, env: any): Promise<void>;
  getMetrics(
    tenant_id: string,
    agent_id: string,
    time_window_minutes: number,
    env: any
  ): Promise<PerformanceMetric[]>;

  // Stats
  getLogsStats(tenant_id: string, env: any): Promise<any>;
}

/**
 * Initialize logging tables in D1
 */
export async function initializeLoggingSchema(env: any): Promise<void> {
  const db = env.D1;

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      tenant_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      user_id TEXT,
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      operation TEXT CHECK(operation IN ('create', 'read', 'update', 'delete', 'execute')),
      status TEXT CHECK(status IN ('success', 'failure', 'pending')) NOT NULL,
      input TEXT NOT NULL DEFAULT '{}',
      output TEXT,
      error TEXT,
      duration_ms INTEGER,
      timestamp TEXT NOT NULL,
      ip_address TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      INDEX idx_tenant_agent (tenant_id, agent_id),
      INDEX idx_session (session_id),
      INDEX idx_user (user_id),
      INDEX idx_timestamp (timestamp),
      INDEX idx_operation_status (operation, status)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS session_logs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      user_id TEXT,
      event_type TEXT CHECK(event_type IN ('start', 'action', 'decision', 'error', 'end')) NOT NULL,
      description TEXT NOT NULL,
      context TEXT NOT NULL DEFAULT '{}',
      timestamp TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      INDEX idx_session (session_id),
      INDEX idx_tenant (tenant_id),
      INDEX idx_event_type (event_type),
      INDEX idx_timestamp (timestamp)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS performance_metrics (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      duration_ms INTEGER NOT NULL,
      timestamp TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      INDEX idx_tenant_agent (tenant_id, agent_id),
      INDEX idx_operation (operation),
      INDEX idx_timestamp (timestamp)
    )
  `
    )
    .run();
}

/**
 * Create session logger implementation
 */
export function createSessionLogger(): SessionLogger {
  return {
    async logAudit(log: AuditLog, env: any): Promise<void> {
      await env.D1.prepare(
        `
        INSERT INTO audit_logs
        (id, session_id, tenant_id, agent_id, user_id, action, resource, operation, status, input, output, error, duration_ms, timestamp, ip_address, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          log.id,
          log.session_id || null,
          log.tenant_id,
          log.agent_id,
          log.user_id || null,
          log.action,
          log.resource,
          log.operation,
          log.status,
          JSON.stringify(log.input),
          log.output ? JSON.stringify(log.output) : null,
          log.error || null,
          log.duration_ms,
          log.timestamp,
          log.ip_address || null,
          JSON.stringify(log.metadata)
        )
        .run();
    },

    async getAuditLog(session_id: string, env: any): Promise<AuditLog[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM audit_logs
        WHERE session_id = ?
        ORDER BY timestamp DESC
      `
      )
        .bind(session_id)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        session_id: row.session_id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        user_id: row.user_id,
        action: row.action,
        resource: row.resource,
        operation: row.operation,
        status: row.status,
        input: JSON.parse(row.input),
        output: row.output ? JSON.parse(row.output) : undefined,
        error: row.error,
        duration_ms: row.duration_ms,
        timestamp: row.timestamp,
        ip_address: row.ip_address,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async getAuditByUser(
      user_id: string,
      tenant_id: string,
      limit: number,
      env: any
    ): Promise<AuditLog[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM audit_logs
        WHERE user_id = ? AND tenant_id = ?
        ORDER BY timestamp DESC
        LIMIT ?
      `
      )
        .bind(user_id, tenant_id, limit)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        session_id: row.session_id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        user_id: row.user_id,
        action: row.action,
        resource: row.resource,
        operation: row.operation,
        status: row.status,
        input: JSON.parse(row.input),
        output: row.output ? JSON.parse(row.output) : undefined,
        error: row.error,
        duration_ms: row.duration_ms,
        timestamp: row.timestamp,
        ip_address: row.ip_address,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async logSessionEvent(log: SessionLog, env: any): Promise<void> {
      await env.D1.prepare(
        `
        INSERT INTO session_logs
        (id, session_id, tenant_id, agent_id, user_id, event_type, description, context, timestamp, tags)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          log.id,
          log.session_id,
          log.tenant_id,
          log.agent_id,
          log.user_id || null,
          log.event_type,
          log.description,
          JSON.stringify(log.context),
          log.timestamp,
          JSON.stringify(log.tags)
        )
        .run();
    },

    async getSessionLog(session_id: string, env: any): Promise<SessionLog[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM session_logs
        WHERE session_id = ?
        ORDER BY timestamp ASC
      `
      )
        .bind(session_id)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        session_id: row.session_id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        user_id: row.user_id,
        event_type: row.event_type,
        description: row.description,
        context: JSON.parse(row.context),
        timestamp: row.timestamp,
        tags: JSON.parse(row.tags),
      }));
    },

    async recordMetric(metric: PerformanceMetric, env: any): Promise<void> {
      await env.D1.prepare(
        `
        INSERT INTO performance_metrics
        (id, tenant_id, agent_id, operation, duration_ms, timestamp, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          metric.id,
          metric.tenant_id,
          metric.agent_id,
          metric.operation,
          metric.duration_ms,
          metric.timestamp,
          JSON.stringify(metric.metadata)
        )
        .run();
    },

    async getMetrics(
      tenant_id: string,
      agent_id: string,
      time_window_minutes: number,
      env: any
    ): Promise<PerformanceMetric[]> {
      const cutoff = new Date(Date.now() - time_window_minutes * 60 * 1000).toISOString();

      const results = await env.D1.prepare(
        `
        SELECT * FROM performance_metrics
        WHERE tenant_id = ? AND agent_id = ? AND timestamp > ?
        ORDER BY timestamp DESC
      `
      )
        .bind(tenant_id, agent_id, cutoff)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        operation: row.operation,
        duration_ms: row.duration_ms,
        timestamp: row.timestamp,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async getLogsStats(tenant_id: string, env: any): Promise<any> {
      const auditCount = await env.D1.prepare(
        `
        SELECT COUNT(*) as count FROM audit_logs WHERE tenant_id = ?
      `
      )
        .bind(tenant_id)
        .first();

      const sessionCount = await env.D1.prepare(
        `
        SELECT COUNT(*) as count FROM session_logs WHERE tenant_id = ?
      `
      )
        .bind(tenant_id)
        .first();

      const metricsCount = await env.D1.prepare(
        `
        SELECT COUNT(*) as count FROM performance_metrics WHERE tenant_id = ?
      `
      )
        .bind(tenant_id)
        .first();

      const errorStats = await env.D1.prepare(
        `
        SELECT COUNT(*) as error_count, AVG(duration_ms) as avg_error_duration
        FROM audit_logs
        WHERE tenant_id = ? AND status = 'failure'
      `
      )
        .bind(tenant_id)
        .first();

      return {
        total_audit_logs: auditCount.count,
        total_session_logs: sessionCount.count,
        total_metrics: metricsCount.count,
        error_count: errorStats.error_count,
        avg_error_duration_ms: errorStats.avg_error_duration,
      };
    },
  };
}
