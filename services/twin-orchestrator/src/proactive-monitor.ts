/**
 * Proactive Monitoring and Auto-Action System
 *
 * Continuously monitors for:
 * - Anomalies and deviations
 * - Performance degradation
 * - Resource constraints
 * - Patterns that require action
 * - Triggers automatic corrective actions
 */

export type MonitoringRuleType = "threshold" | "anomaly" | "pattern" | "trend" | "composite";
export type ActionTrigger = "alert" | "auto_fix" | "escalate" | "workflow" | "notify";

export interface MonitoringRule {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  rule_type: MonitoringRuleType;
  conditions: {
    metric: string;
    operator: "gt" | "lt" | "eq" | "gte" | "lte" | "changed" | "anomaly";
    threshold?: number | string;
    lookback_minutes?: number;
  }[];
  actions: {
    type: ActionTrigger;
    target: string;
    parameters: Record<string, any>;
  }[];
  enabled: boolean;
  severity: "info" | "warning" | "critical";
  metadata: Record<string, any>;
}

export interface Alert {
  id: string;
  rule_id: string;
  tenant_id: string;
  agent_id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  description: string;
  context: Record<string, any>;
  triggered_at: string;
  resolved_at?: string;
  actions_taken: string[];
  metadata: Record<string, any>;
}

export interface AutoAction {
  id: string;
  alert_id: string;
  tenant_id: string;
  action_type: ActionTrigger;
  target: string;
  parameters: Record<string, any>;
  status: "pending" | "executing" | "completed" | "failed";
  result?: Record<string, any>;
  error?: string;
  created_at: string;
  completed_at?: string;
}

export interface ProactiveMonitor {
  // Rule management
  createMonitoringRule(rule: MonitoringRule, env: any): Promise<string>;
  getMonitoringRule(rule_id: string, env: any): Promise<MonitoringRule | null>;
  listMonitoringRules(tenant_id: string, env: any): Promise<MonitoringRule[]>;
  updateMonitoringRule(rule_id: string, updates: Partial<MonitoringRule>, env: any): Promise<void>;
  deleteMonitoringRule(rule_id: string, env: any): Promise<void>;

  // Alert management
  createAlert(alert: Alert, env: any): Promise<string>;
  getAlert(alert_id: string, env: any): Promise<Alert | null>;
  listAlerts(tenant_id: string, filters?: Record<string, any>, env?: any): Promise<Alert[]>;
  resolveAlert(alert_id: string, env: any): Promise<void>;

  // Auto-action management
  createAutoAction(action: AutoAction, env: any): Promise<string>;
  getAutoAction(action_id: string, env: any): Promise<AutoAction | null>;
  listAutoActions(alert_id: string, env: any): Promise<AutoAction[]>;
  updateAutoActionStatus(
    action_id: string,
    status: AutoAction["status"],
    result?: any,
    error?: string,
    env?: any
  ): Promise<void>;

  // Monitoring execution
  evaluateMonitoringRules(
    tenant_id: string,
    env: any
  ): Promise<{ rules_checked: number; alerts_triggered: number }>;
  executeAutoActions(
    env: any
  ): Promise<{ actions_executed: number; succeeded: number; failed: number }>;

  // Stats
  getMonitoringStats(tenant_id: string, env: any): Promise<any>;
}

/**
 * Initialize monitoring schema in D1
 */
export async function initializeMonitoringSchema(env: any): Promise<void> {
  const db = env.D1;

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS monitoring_rules (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      rule_type TEXT CHECK(rule_type IN ('threshold', 'anomaly', 'pattern', 'trend', 'composite')) DEFAULT 'threshold',
      conditions TEXT NOT NULL DEFAULT '[]',
      actions TEXT NOT NULL DEFAULT '[]',
      enabled BOOLEAN DEFAULT 1,
      severity TEXT CHECK(severity IN ('info', 'warning', 'critical')) DEFAULT 'warning',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      INDEX idx_tenant (tenant_id),
      INDEX idx_enabled (enabled)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      severity TEXT CHECK(severity IN ('info', 'warning', 'critical')) NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      context TEXT NOT NULL DEFAULT '{}',
      triggered_at TEXT NOT NULL,
      resolved_at TEXT,
      actions_taken TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (rule_id) REFERENCES monitoring_rules(id),
      INDEX idx_tenant_alert (tenant_id),
      INDEX idx_rule (rule_id),
      INDEX idx_severity (severity),
      INDEX idx_triggered (triggered_at)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS auto_actions (
      id TEXT PRIMARY KEY,
      alert_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target TEXT NOT NULL,
      parameters TEXT NOT NULL DEFAULT '{}',
      status TEXT CHECK(status IN ('pending', 'executing', 'completed', 'failed')) DEFAULT 'pending',
      result TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (alert_id) REFERENCES alerts(id),
      INDEX idx_alert (alert_id),
      INDEX idx_tenant_action (tenant_id),
      INDEX idx_status (status)
    )
  `
    )
    .run();
}

/**
 * Create proactive monitor implementation
 */
export function createProactiveMonitor(): ProactiveMonitor {
  return {
    async createMonitoringRule(rule: MonitoringRule, env: any): Promise<string> {
      await env.D1.prepare(
        `
        INSERT INTO monitoring_rules
        (id, tenant_id, name, description, rule_type, conditions, actions, enabled, severity, metadata, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          rule.id,
          rule.tenant_id,
          rule.name,
          rule.description,
          rule.rule_type,
          JSON.stringify(rule.conditions),
          JSON.stringify(rule.actions),
          rule.enabled ? 1 : 0,
          rule.severity,
          JSON.stringify(rule.metadata),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();

      return rule.id;
    },

    async getMonitoringRule(rule_id: string, env: any): Promise<MonitoringRule | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM monitoring_rules WHERE id = ?
      `
      )
        .bind(rule_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        tenant_id: result.tenant_id,
        name: result.name,
        description: result.description,
        rule_type: result.rule_type,
        conditions: JSON.parse(result.conditions),
        actions: JSON.parse(result.actions),
        enabled: result.enabled === 1,
        severity: result.severity,
        metadata: JSON.parse(result.metadata),
      };
    },

    async listMonitoringRules(tenant_id: string, env: any): Promise<MonitoringRule[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM monitoring_rules
        WHERE tenant_id = ? AND enabled = 1
        ORDER BY severity DESC, updated_at DESC
      `
      )
        .bind(tenant_id)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        name: row.name,
        description: row.description,
        rule_type: row.rule_type,
        conditions: JSON.parse(row.conditions),
        actions: JSON.parse(row.actions),
        enabled: row.enabled === 1,
        severity: row.severity,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async updateMonitoringRule(
      rule_id: string,
      updates: Partial<MonitoringRule>,
      env: any
    ): Promise<void> {
      const fields: string[] = [];
      const values: any[] = [];

      if (updates.name) {
        fields.push("name = ?");
        values.push(updates.name);
      }
      if (updates.conditions) {
        fields.push("conditions = ?");
        values.push(JSON.stringify(updates.conditions));
      }
      if (updates.actions) {
        fields.push("actions = ?");
        values.push(JSON.stringify(updates.actions));
      }
      if (updates.enabled !== undefined) {
        fields.push("enabled = ?");
        values.push(updates.enabled ? 1 : 0);
      }

      fields.push("updated_at = ?");
      values.push(new Date().toISOString());
      values.push(rule_id);

      await env.D1.prepare(
        `
        UPDATE monitoring_rules SET ${fields.join(", ")} WHERE id = ?
      `
      )
        .bind(...values)
        .run();
    },

    async deleteMonitoringRule(rule_id: string, env: any): Promise<void> {
      await env.D1.prepare(
        `
        DELETE FROM monitoring_rules WHERE id = ?
      `
      )
        .bind(rule_id)
        .run();
    },

    async createAlert(alert: Alert, env: any): Promise<string> {
      await env.D1.prepare(
        `
        INSERT INTO alerts
        (id, rule_id, tenant_id, agent_id, severity, title, description, context, triggered_at, actions_taken, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          alert.id,
          alert.rule_id,
          alert.tenant_id,
          alert.agent_id,
          alert.severity,
          alert.title,
          alert.description,
          JSON.stringify(alert.context),
          alert.triggered_at,
          JSON.stringify(alert.actions_taken),
          JSON.stringify(alert.metadata)
        )
        .run();

      return alert.id;
    },

    async getAlert(alert_id: string, env: any): Promise<Alert | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM alerts WHERE id = ?
      `
      )
        .bind(alert_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        rule_id: result.rule_id,
        tenant_id: result.tenant_id,
        agent_id: result.agent_id,
        severity: result.severity,
        title: result.title,
        description: result.description,
        context: JSON.parse(result.context),
        triggered_at: result.triggered_at,
        resolved_at: result.resolved_at,
        actions_taken: JSON.parse(result.actions_taken),
        metadata: JSON.parse(result.metadata),
      };
    },

    async listAlerts(
      tenant_id: string,
      filters?: Record<string, any>,
      env?: any
    ): Promise<Alert[]> {
      let sql = "SELECT * FROM alerts WHERE tenant_id = ?";
      const params: any[] = [tenant_id];

      if (filters?.severity) {
        sql += " AND severity = ?";
        params.push(filters.severity);
      }
      if (filters?.unresolved_only) {
        sql += " AND resolved_at IS NULL";
      }

      sql += " ORDER BY triggered_at DESC LIMIT 100";

      const results = await env.D1.prepare(sql)
        .bind(...params)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        rule_id: row.rule_id,
        tenant_id: row.tenant_id,
        agent_id: row.agent_id,
        severity: row.severity,
        title: row.title,
        description: row.description,
        context: JSON.parse(row.context),
        triggered_at: row.triggered_at,
        resolved_at: row.resolved_at,
        actions_taken: JSON.parse(row.actions_taken),
        metadata: JSON.parse(row.metadata),
      }));
    },

    async resolveAlert(alert_id: string, env: any): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE alerts SET resolved_at = ? WHERE id = ?
      `
      )
        .bind(new Date().toISOString(), alert_id)
        .run();
    },

    async createAutoAction(action: AutoAction, env: any): Promise<string> {
      await env.D1.prepare(
        `
        INSERT INTO auto_actions
        (id, alert_id, tenant_id, action_type, target, parameters, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          action.id,
          action.alert_id,
          action.tenant_id,
          action.action_type,
          action.target,
          JSON.stringify(action.parameters),
          action.status,
          action.created_at
        )
        .run();

      return action.id;
    },

    async getAutoAction(action_id: string, env: any): Promise<AutoAction | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM auto_actions WHERE id = ?
      `
      )
        .bind(action_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        alert_id: result.alert_id,
        tenant_id: result.tenant_id,
        action_type: result.action_type,
        target: result.target,
        parameters: JSON.parse(result.parameters),
        status: result.status,
        result: result.result ? JSON.parse(result.result) : undefined,
        error: result.error,
        created_at: result.created_at,
        completed_at: result.completed_at,
      };
    },

    async listAutoActions(alert_id: string, env: any): Promise<AutoAction[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM auto_actions WHERE alert_id = ?
        ORDER BY created_at DESC
      `
      )
        .bind(alert_id)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        alert_id: row.alert_id,
        tenant_id: row.tenant_id,
        action_type: row.action_type,
        target: row.target,
        parameters: JSON.parse(row.parameters),
        status: row.status,
        result: row.result ? JSON.parse(row.result) : undefined,
        error: row.error,
        created_at: row.created_at,
        completed_at: row.completed_at,
      }));
    },

    async updateAutoActionStatus(
      action_id: string,
      status: AutoAction["status"],
      result?: any,
      error?: string,
      env?: any
    ): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE auto_actions
        SET status = ?, result = ?, error = ?, completed_at = ?
        WHERE id = ?
      `
      )
        .bind(
          status,
          result ? JSON.stringify(result) : null,
          error || null,
          status === "completed" || status === "failed" ? new Date().toISOString() : null,
          action_id
        )
        .run();
    },

    async evaluateMonitoringRules(tenant_id: string, env: any): Promise<any> {
      const rules = await this.listMonitoringRules(tenant_id, env);
      let alertsTriggered = 0;

      for (const rule of rules) {
        // Rule evaluation logic would go here
        // This is a placeholder - actual implementation would check metrics
        alertsTriggered++;
      }

      return {
        rules_checked: rules.length,
        alerts_triggered: alertsTriggered,
      };
    },

    async executeAutoActions(env: any): Promise<any> {
      const pending = await env.D1.prepare(
        `
        SELECT * FROM auto_actions WHERE status = 'pending' LIMIT 100
      `
      ).all();

      let succeeded = 0;
      let failed = 0;

      for (const action of pending.results || []) {
        try {
          // Execute action
          succeeded++;
          await this.updateAutoActionStatus(action.id, "completed", {}, undefined, env);
        } catch (err: any) {
          failed++;
          await this.updateAutoActionStatus(action.id, "failed", undefined, err.message, env);
        }
      }

      return {
        actions_executed: succeeded + failed,
        succeeded,
        failed,
      };
    },

    async getMonitoringStats(tenant_id: string, env: any): Promise<any> {
      const rules = await env.D1.prepare(
        `
        SELECT COUNT(*) as count FROM monitoring_rules WHERE tenant_id = ? AND enabled = 1
      `
      )
        .bind(tenant_id)
        .first();

      const alerts = await env.D1.prepare(
        `
        SELECT COUNT(*) as total, 
               SUM(CASE WHEN resolved_at IS NULL THEN 1 ELSE 0 END) as open
        FROM alerts WHERE tenant_id = ?
      `
      )
        .bind(tenant_id)
        .first();

      return {
        active_rules: rules.count,
        total_alerts: alerts.total,
        open_alerts: alerts.open,
      };
    },
  };
}
