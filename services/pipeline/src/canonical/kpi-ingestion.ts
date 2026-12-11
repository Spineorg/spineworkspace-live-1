/**
 * KPI Ingestion Entry — G-19
 *
 * Routes computed metrics into first-class canonical KPI records through
 * KPICanonicalWriter, wiring the KPI → Signal auto-generation chain
 * (SignalCanonicalWriter + KPISignalChainWriter) so that KPIs become
 * first-class governed objects rather than only entity-level projection
 * dimensions.
 *
 * This is the minimal, tested entry point the pipeline's accelerator/metric
 * computation path calls (see services/pipeline/src/index.ts queue consumer,
 * `accelerator-trigger`). It is deliberately thin: it constructs the canonical
 * writers, wires the Signal + chain writers into the KPI writer, and writes.
 */

import { type CanonicalKPIRecord, type KPISignalWriteResult } from "./kpi-signal-writer";
import { KpiSignalChainService } from "./kpi-signal-chain-service";

type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

/**
 * A computed metric emitted by the accelerator/metric-computation path.
 * These are the minimum fields needed to promote a metric to a first-class KPI.
 */
export interface ComputedMetric {
  tenant_id: string;
  workspace_id?: string;
  domain: string;
  metric_name: string;
  metric_key: string;
  value: number;
  unit: string;
  entity_type?: string;
  entity_id?: string;
  target_value?: number;
  warning_threshold?: number;
  critical_threshold?: number;
  previous_value?: number;
  direction?: string;
  trend?: string;
  period?: string;
  owner_id?: string;
  source_system?: string;
  source_record_id?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Build a stable KPI id for a computed metric so repeated computations of the
 * same metric/entity/period upsert rather than duplicate.
 */
export function buildKpiId(metric: ComputedMetric): string {
  const scope = metric.entity_id ?? "portfolio";
  const period = metric.period ?? "current";
  return `kpi-${metric.tenant_id}-${metric.metric_key}-${scope}-${period}`;
}

/**
 * Convert a computed metric into a CanonicalKPIRecord.
 */
export function toCanonicalKPI(metric: ComputedMetric): CanonicalKPIRecord {
  return {
    kpi_id: buildKpiId(metric),
    tenant_id: metric.tenant_id,
    workspace_id: metric.workspace_id,
    domain: metric.domain,
    metric_name: metric.metric_name,
    metric_key: metric.metric_key,
    value: metric.value,
    unit: metric.unit,
    entity_type: metric.entity_type,
    entity_id: metric.entity_id,
    target_value: metric.target_value,
    warning_threshold: metric.warning_threshold,
    critical_threshold: metric.critical_threshold,
    previous_value: metric.previous_value,
    direction: metric.direction,
    trend: metric.trend,
    period: metric.period ?? "realtime",
    owner_id: metric.owner_id,
    source_system: metric.source_system,
    source_record_id: metric.source_record_id,
    metadata: metric.metadata,
  };
}

/**
 * Ingest a single computed metric as a first-class KPI record, wiring the
 * KPI → Signal auto-generation chain. Returns the KPI write result (which
 * carries `auto_signal_id`/`chain_linked` when a Signal was auto-generated).
 */
export async function ingestKpiMetric(
  neonSql: NeonSqlFunction,
  metric: ComputedMetric,
  d1?: D1Database
): Promise<KPISignalWriteResult> {
  const service = new KpiSignalChainService(neonSql, d1);
  const canonical = toCanonicalKPI(metric);
  const result = await service.writeKpiAndEvaluate(canonical);
  try {
    const { evaluateGoalsForCanonicalKpi } = await import("../goals/goal-evaluation-from-kpi.js");
    await evaluateGoalsForCanonicalKpi(neonSql as never, canonical);
  } catch (goalErr) {
    console.warn(
      `[kpi-ingestion] goal evaluation derivation skipped (non-fatal): ${
        goalErr instanceof Error ? goalErr.message : String(goalErr)
      }`
    );
  }
  return {
    ...result.kpi,
    auto_signal_id: result.signalRecord?.signal_id,
    chain_linked: result.chainLinked,
  };
}

/**
 * Ingest a batch of computed metrics. Each metric is written independently;
 * one failing metric does not abort the batch. Returns per-metric results.
 */
export async function ingestKpiMetrics(
  neonSql: NeonSqlFunction,
  metrics: ComputedMetric[],
  d1?: D1Database
): Promise<KPISignalWriteResult[]> {
  const results: KPISignalWriteResult[] = [];
  for (const metric of metrics) {
    try {
      results.push(await ingestKpiMetric(neonSql, metric, d1));
    } catch (err: any) {
      results.push({
        success: false,
        record_type: "kpi",
        record_id: buildKpiId(metric),
        neon_written: false,
        d1_written: false,
        error: err?.message ?? String(err),
      });
    }
  }
  return results;
}
