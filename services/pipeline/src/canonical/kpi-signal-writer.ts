/**
 * KPI & Signal Canonical Writer — G-19 Pipeline Integration
 *
 * Writes first-class KPI and Signal records to the canonical Spine tables.
 * Implements the KPI → Signal → Work chain from Canon 6.1 §6, §9.
 *
 * Write path:
 *   KPI/Signal event → validate → normalize → Neon spine.kpi_records / spine.signal_records
 *                                           → Neon spine.kpi_signal_links (chain tracking)
 *                                           → D1 edge cache (best-effort)
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CanonicalKPIRecord {
  kpi_id: string;
  tenant_id: string;
  workspace_id?: string;
  domain: string;
  metric_name: string;
  metric_key: string;
  description?: string;
  entity_type?: string;
  entity_id?: string;
  dimension_set?: Record<string, string>;
  value: number;
  normalized_value?: number;
  unit: string;
  currency?: string;
  target_value?: number;
  target_type?: string;
  range_min?: number;
  range_max?: number;
  warning_threshold?: number;
  critical_threshold?: number;
  previous_value?: number;
  trend?: string;
  direction?: string;
  status?: string;
  confidence?: number;
  period: string;
  period_start?: string;
  period_end?: string;
  last_calculated_at?: string;
  next_calculation_at?: string;
  freshness_at?: string;
  formula?: string;
  source_fields?: Record<string, unknown>;
  attribution?: Record<string, unknown>;
  owner_id?: string;
  team_id?: string;
  alert_policy?: Record<string, unknown>;
  source_system?: string;
  source_record_id?: string;
  evidence_refs?: string[];
  visibility_scope?: string;
  classification?: string;
  metadata?: Record<string, unknown>;
}

export interface CanonicalSignalRecord {
  signal_id: string;
  tenant_id: string;
  workspace_id?: string;
  signal_type: string;
  domain: string;
  entity_type?: string;
  entity_id?: string;
  severity: string;
  priority?: string;
  direction?: string;
  status?: string;
  baseline_value?: number;
  current_value?: number;
  delta?: number;
  delta_percent?: number;
  impact?: Record<string, unknown>;
  affected_entities?: string[];
  evidence?: Array<{ source: string; record_id: string; observed_at: string }>;
  source_kpi_id?: string;
  recommended_work?: Record<string, unknown>;
  created_work_id?: string;
  owner_id?: string;
  assigned_to?: string;
  resolution?: string;
  resolved_at?: string;
  resolved_by?: string;
  source_system?: string;
  source_service?: string;
  source_record_id?: string;
  correlation_id?: string;
  visibility_scope?: string;
  classification?: string;
  metadata?: Record<string, unknown>;
}

export interface KPISignalWriteResult {
  success: boolean;
  record_type: "kpi" | "signal";
  record_id: string;
  neon_written: boolean;
  d1_written: boolean;
  chain_linked?: boolean;
  /** The auto-generated canonical Signal's business id when a KPI breach
   * produced one (populated by chain-aware callers, e.g. ingestKpiMetric). */
  auto_signal_id?: string;
  error?: string;
}

type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

// ─── KPI Canonical Writer ───────────────────────────────────────────────────

export class KPICanonicalWriter {
  constructor(
    private readonly neonSql: NeonSqlFunction,
    _d1?: D1Database
  ) {}

  /**
   * Write a canonical KPI record to Neon spine.kpi_records.
   */
  async write(kpi: CanonicalKPIRecord): Promise<KPISignalWriteResult> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    try {
      await this.neonSql`
        INSERT INTO spine.kpi_records (
          id, kpi_id, tenant_id, workspace_id,
          domain, metric_name, metric_key, description,
          entity_type, entity_id, dimension_set,
          value, normalized_value, unit, currency,
          target_value, target_type, range_min, range_max,
          warning_threshold, critical_threshold,
          previous_value, trend, direction, status, confidence,
          period, period_start, period_end,
          last_calculated_at, next_calculation_at, freshness_at,
          formula, source_fields, attribution,
          owner_id, team_id, alert_policy,
          source_system, source_record_id, evidence_refs,
          visibility_scope, classification,
          created_at, updated_at, metadata
        ) VALUES (
          ${id}, ${kpi.kpi_id}, ${kpi.tenant_id}, ${kpi.workspace_id ?? null},
          ${kpi.domain}, ${kpi.metric_name}, ${kpi.metric_key}, ${kpi.description ?? null},
          ${kpi.entity_type ?? null}, ${kpi.entity_id ?? null},
          ${kpi.dimension_set ? JSON.stringify(kpi.dimension_set) : null},
          ${kpi.value}, ${kpi.normalized_value ?? null}, ${kpi.unit}, ${kpi.currency ?? null},
          ${kpi.target_value ?? null}, ${kpi.target_type ?? "exact"},
          ${kpi.range_min ?? null}, ${kpi.range_max ?? null},
          ${kpi.warning_threshold ?? null}, ${kpi.critical_threshold ?? null},
          ${kpi.previous_value ?? null}, ${kpi.trend ?? "flat"}, ${kpi.direction ?? "target_range"},
          ${kpi.status ?? "unknown"}, ${kpi.confidence ?? 1.0},
          ${kpi.period}, ${kpi.period_start ?? null}, ${kpi.period_end ?? null},
          ${kpi.last_calculated_at ?? null}, ${kpi.next_calculation_at ?? null}, ${kpi.freshness_at ?? now},
          ${kpi.formula ?? null},
          ${kpi.source_fields ? JSON.stringify(kpi.source_fields) : null},
          ${kpi.attribution ? JSON.stringify(kpi.attribution) : null},
          ${kpi.owner_id ?? null}, ${kpi.team_id ?? null},
          ${kpi.alert_policy ? JSON.stringify(kpi.alert_policy) : null},
          ${kpi.source_system ?? null}, ${kpi.source_record_id ?? null},
          ${JSON.stringify(kpi.evidence_refs ?? [])},
          ${kpi.visibility_scope ?? "tenant"}, ${kpi.classification ?? "internal"},
          ${now}, ${now}, ${JSON.stringify(kpi.metadata ?? {})}
        )
        ON CONFLICT (kpi_id) DO UPDATE SET
          value = EXCLUDED.value,
          normalized_value = EXCLUDED.normalized_value,
          target_value = EXCLUDED.target_value,
          previous_value = EXCLUDED.previous_value,
          trend = EXCLUDED.trend,
          status = EXCLUDED.status,
          confidence = EXCLUDED.confidence,
          last_calculated_at = EXCLUDED.last_calculated_at,
          freshness_at = EXCLUDED.freshness_at,
          updated_at = EXCLUDED.updated_at,
          version = spine.kpi_records.version + 1
      `;

      return {
        success: true,
        record_type: "kpi",
        record_id: kpi.kpi_id,
        neon_written: true,
        d1_written: false,
      };
    } catch (err: any) {
      return {
        success: false,
        record_type: "kpi",
        record_id: kpi.kpi_id,
        neon_written: false,
        d1_written: false,
        error: err.message,
      };
    }
  }
}

// ─── Signal Canonical Writer ────────────────────────────────────────────────

export class SignalCanonicalWriter {
  constructor(
    private readonly neonSql: NeonSqlFunction,
    _d1?: D1Database
  ) {}

  /**
   * Write a canonical Signal record to Neon spine.signal_records.
   */
  async write(signal: CanonicalSignalRecord): Promise<KPISignalWriteResult> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    try {
      await this.neonSql`
        INSERT INTO spine.signal_records (
          id, signal_id, tenant_id, workspace_id,
          signal_type, domain,
          entity_type, entity_id,
          severity, priority, direction, status,
          baseline_value, current_value, delta, delta_percent,
          impact, affected_entities, evidence,
          source_kpi_id, recommended_work, created_work_id,
          owner_id, assigned_to,
          resolution, resolved_at, resolved_by,
          source_system, source_service, source_record_id, correlation_id,
          visibility_scope, classification,
          first_seen_at, last_seen_at, created_at, updated_at,
          metadata
        ) VALUES (
          ${id}, ${signal.signal_id}, ${signal.tenant_id}, ${signal.workspace_id ?? null},
          ${signal.signal_type}, ${signal.domain},
          ${signal.entity_type ?? null}, ${signal.entity_id ?? null},
          ${signal.severity}, ${signal.priority ?? "medium"},
          ${signal.direction ?? null}, ${signal.status ?? "active"},
          ${signal.baseline_value ?? null}, ${signal.current_value ?? null},
          ${signal.delta ?? null}, ${signal.delta_percent ?? null},
          ${signal.impact ? JSON.stringify(signal.impact) : null},
          ${JSON.stringify(signal.affected_entities ?? [])},
          ${JSON.stringify(signal.evidence ?? [])},
          ${signal.source_kpi_id ?? null},
          ${signal.recommended_work ? JSON.stringify(signal.recommended_work) : null},
          ${signal.created_work_id ?? null},
          ${signal.owner_id ?? null}, ${signal.assigned_to ?? null},
          ${signal.resolution ?? null}, ${signal.resolved_at ?? null}, ${signal.resolved_by ?? null},
          ${signal.source_system ?? null}, ${signal.source_service ?? null},
          ${signal.source_record_id ?? null}, ${signal.correlation_id ?? null},
          ${signal.visibility_scope ?? "tenant"}, ${signal.classification ?? "internal"},
          ${now}, ${now}, ${now}, ${now},
          ${JSON.stringify(signal.metadata ?? {})}
        )
        ON CONFLICT (signal_id) DO UPDATE SET
          severity = EXCLUDED.severity,
          status = EXCLUDED.status,
          current_value = EXCLUDED.current_value,
          delta = EXCLUDED.delta,
          delta_percent = EXCLUDED.delta_percent,
          impact = EXCLUDED.impact,
          last_seen_at = EXCLUDED.last_seen_at,
          updated_at = EXCLUDED.updated_at,
          version = spine.signal_records.version + 1
      `;

      return {
        success: true,
        record_type: "signal",
        record_id: signal.signal_id,
        neon_written: true,
        d1_written: false,
      };
    } catch (err: any) {
      return {
        success: false,
        record_type: "signal",
        record_id: signal.signal_id,
        neon_written: false,
        d1_written: false,
        error: err.message,
      };
    }
  }

  /**
   * Resolve an existing signal — update-only. A resolution must never create
   * a row: if no active signal exists at this id, nothing happened and the
   * caller is told so (no phantom "resolved" record for a condition that was
   * never flagged). Idempotent: re-resolving an already-terminal signal is a
   * no-op.
   */
  async resolve(
    signalId: string,
    tenantId: string,
    reason: string,
    resolvedBy = "kpi-evaluator"
  ): Promise<{ resolved: boolean; error?: string }> {
    const now = new Date().toISOString();
    try {
      const rows = await this.neonSql`
        UPDATE spine.signal_records
           SET status = 'resolved',
               resolution = ${reason},
               resolved_at = ${now},
               resolved_by = ${resolvedBy},
               last_seen_at = ${now},
               updated_at = ${now},
               version = spine.signal_records.version + 1
         WHERE signal_id = ${signalId}
           AND tenant_id = ${tenantId}
           AND status NOT IN ('resolved', 'expired', 'invalidated')
         RETURNING signal_id
      `;
      return { resolved: Array.isArray(rows) && rows.length > 0 };
    } catch (err: any) {
      return { resolved: false, error: err.message };
    }
  }
}

// ─── KPI → Signal Chain Writer ──────────────────────────────────────────────

export class KPISignalChainWriter {
  constructor(private readonly neonSql: NeonSqlFunction) {}

  /**
   * Link a KPI breach to the Signal it generated.
   */
  async linkKpiToSignal(
    tenantId: string,
    kpiId: string,
    kpiMetricKey: string,
    signalId: string,
    signalType: string
  ): Promise<void> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await this.neonSql`
      INSERT INTO spine.kpi_signal_links (
        id, tenant_id,
        kpi_id, kpi_metric_key,
        signal_id, signal_type,
        chain_state, created_at, updated_at
      ) VALUES (
        ${id}, ${tenantId},
        ${kpiId}, ${kpiMetricKey},
        ${signalId}, ${signalType},
        'signal_created', ${now}, ${now}
      )
      ON CONFLICT (tenant_id, signal_id) DO UPDATE SET
        updated_at = EXCLUDED.updated_at
    `;
  }

  /**
   * Update chain state when Work is created for a Signal.
   * Tenant-scoped: a chain link may only be advanced inside its own tenant.
   */
  async linkSignalToWork(
    tenantId: string,
    signalId: string,
    workId: string,
    workType: string
  ): Promise<void> {
    const now = new Date().toISOString();

    await this.neonSql`
      UPDATE spine.kpi_signal_links
      SET work_id = ${workId},
          work_type = ${workType},
          chain_state = 'work_created',
          updated_at = ${now}
      WHERE signal_id = ${signalId}
        AND tenant_id = ${tenantId}
    `;
  }

  /**
   * Mark chain as verified (Work completed and outcome confirmed).
   * Tenant-scoped: a chain link may only be advanced inside its own tenant.
   */
  async markChainVerified(tenantId: string, signalId: string): Promise<void> {
    const now = new Date().toISOString();

    await this.neonSql`
      UPDATE spine.kpi_signal_links
      SET chain_state = 'verified',
          updated_at = ${now}
      WHERE signal_id = ${signalId}
        AND tenant_id = ${tenantId}
    `;
  }
}
