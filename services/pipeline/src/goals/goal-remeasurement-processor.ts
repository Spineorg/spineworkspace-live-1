/**
 * Drains goal remeasurement outbox and re-evaluates from latest KPI observations (v2 §10.3).
 */

import type { CanonicalKPIRecord } from "../canonical/kpi-signal-writer.js";
import { evaluateGoalsForCanonicalKpi } from "./goal-evaluation-from-kpi.js";
import {
  handleGoalRemeasurementRequested,
  type GoalRemeasurementQueueBody,
} from "./goal-remeasurement-handler.js";

export type NeonSql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>;

interface OutboxRow {
  event_id: string;
  tenant_id: string;
  goal_id: string | null;
  metric_id: string | null;
  account_id: string | null;
  reason: string;
  payload?: { remeasurement?: { after_kpi_id?: string | null } };
}

interface KpiRow {
  id: string;
  kpi_id: string;
  tenant_id: string;
  metric_key: string;
  value: number;
  unit: string;
  entity_type: string | null;
  entity_id: string | null;
  domain: string;
  metric_name: string;
  source_system: string | null;
  source_record_id: string | null;
  freshness_at: string | Date | null;
  last_calculated_at: string | Date | null;
  period: string | null;
  period_start: string | Date | null;
  period_end: string | Date | null;
  evidence_refs: string[] | null;
}

function toCanonicalKpi(row: KpiRow): CanonicalKPIRecord {
  return {
    kpi_id: row.kpi_id,
    tenant_id: row.tenant_id,
    domain: row.domain ?? "account",
    metric_name: row.metric_name ?? row.metric_key,
    metric_key: row.metric_key,
    entity_type: row.entity_type ?? undefined,
    entity_id: row.entity_id ?? undefined,
    value: Number(row.value),
    unit: row.unit ?? "count",
    period: row.period ?? "point",
    source_system: row.source_system ?? undefined,
    source_record_id: row.source_record_id ?? undefined,
    freshness_at: row.freshness_at ? new Date(row.freshness_at).toISOString() : undefined,
    last_calculated_at: row.last_calculated_at
      ? new Date(row.last_calculated_at).toISOString()
      : undefined,
    period_start: row.period_start ? new Date(row.period_start).toISOString() : undefined,
    period_end: row.period_end ? new Date(row.period_end).toISOString() : undefined,
    evidence_refs: row.evidence_refs ?? undefined,
  };
}

const REMEASUREMENT_PAGE_SIZE = 20;

function cursorOf(row: OutboxRow): string | null {
  const cursor = row.payload?.remeasurement?.after_kpi_id;
  if (cursor != null && typeof cursor !== "string") throw new Error("invalid_remeasurement_cursor");
  return cursor ?? null;
}

async function reevaluateFromLatestKpis(
  sql: NeonSql,
  row: OutboxRow
): Promise<{ evaluations: number; afterKpiId: string | null; hasMore: boolean }> {
  const tenantId = row.tenant_id;
  const accountId = row.account_id;
  const metricFilter = row.metric_id;
  const cursor = cursorOf(row);

  const kpiRows = (await sql`
    SELECT k.id, k.kpi_id, k.tenant_id, k.metric_key, k.value, k.unit, k.entity_type, k.entity_id,
           k.domain, k.metric_name, k.source_system, k.source_record_id, k.freshness_at,
           k.last_calculated_at, k.period, k.period_start, k.period_end, k.evidence_refs
    FROM spine.kpi_records k
    WHERE k.tenant_id = ${tenantId}
      AND (${cursor}::text IS NULL OR k.id > ${cursor})
      AND (${accountId}::text IS NULL OR (k.entity_type = 'account' AND k.entity_id = ${accountId}))
      AND (${metricFilter}::text IS NULL OR EXISTS (
        SELECT 1 FROM spine.metric_definitions d
        WHERE d.tenant_id = k.tenant_id AND d.metric_id = ${metricFilter}
          AND d.metric_key = k.metric_key
      ))
      AND (${row.goal_id}::text IS NULL OR EXISTS (
        SELECT 1 FROM spine.organization_goals g
        JOIN spine.goal_metric_targets t
          ON t.tenant_id = g.tenant_id AND t.goal_id = g.goal_id AND t.goal_version = g.version
        JOIN spine.metric_definitions d
          ON d.tenant_id = t.tenant_id AND d.metric_id = t.metric_id
          AND d.definition_version = t.definition_version
        WHERE g.tenant_id = k.tenant_id AND g.goal_id = ${row.goal_id}
          AND d.metric_key = k.metric_key
          AND g.account_id IS NOT DISTINCT FROM CASE WHEN k.entity_type = 'account' THEN k.entity_id ELSE NULL END
      ))
    ORDER BY k.id ASC
    LIMIT ${REMEASUREMENT_PAGE_SIZE + 1}
  `) as KpiRow[];

  let evaluations = 0;
  const page = kpiRows.slice(0, REMEASUREMENT_PAGE_SIZE);
  for (const kpi of page) {
    evaluations += await evaluateGoalsForCanonicalKpi(sql, toCanonicalKpi(kpi), {
      goalId: row.goal_id,
      metricId: row.metric_id,
    });
  }
  return {
    evaluations,
    afterKpiId: page.at(-1)?.id ?? cursor,
    hasMore: kpiRows.length > REMEASUREMENT_PAGE_SIZE,
  };
}

export async function processGoalRemeasurementOutboxRow(
  sql: NeonSql,
  row: OutboxRow
): Promise<{ evaluations: number; completed: boolean }> {
  const page = await reevaluateFromLatestKpis(sql, row);
  // A concurrent worker may have advanced this event. It is safe to repeat the
  // immutable evaluation, but never move the checkpoint backward or acknowledge
  // another worker's unfinished continuation.
  const changed = await sql`
    UPDATE spine.goal_remeasurement_outbox
    SET processed_at = CASE WHEN ${page.hasMore} THEN NULL ELSE now() END,
        payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{remeasurement}',
          jsonb_build_object('after_kpi_id', ${page.afterKpiId}::text), true)
    WHERE event_id = ${row.event_id}
      AND tenant_id = ${row.tenant_id}
      AND processed_at IS NULL
      AND (payload #>> '{remeasurement,after_kpi_id}') IS NOT DISTINCT FROM ${cursorOf(row)}::text
    RETURNING event_id
  `;
  return { evaluations: page.evaluations, completed: !page.hasMore && changed.length > 0 };
}

export async function drainGoalRemeasurementOutbox(
  sql: NeonSql,
  limit = 25
): Promise<{ processed: number; evaluations: number }> {
  const pending = (await sql`
    SELECT event_id, tenant_id, goal_id, metric_id, account_id, reason, payload
    FROM spine.goal_remeasurement_outbox
    WHERE processed_at IS NULL
    ORDER BY created_at ASC
    LIMIT ${limit}
  `) as OutboxRow[];

  let processed = 0;
  let evaluations = 0;
  for (const row of pending) {
    try {
      const result = await processGoalRemeasurementOutboxRow(sql, row);
      evaluations += result.evaluations;
      if (result.completed) processed += 1;
    } catch (err) {
      console.warn(
        `[goals] remeasurement outbox row failed ${row.event_id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return { processed, evaluations };
}

/** Queue entry: persist outbox row then drain that scope immediately. */
export async function ingestGoalRemeasurementRequest(
  sql: NeonSql,
  body: GoalRemeasurementQueueBody
): Promise<{ enqueued: boolean; evaluations: number }> {
  const eventId = await handleGoalRemeasurementRequested(sql, body);
  const tenantId = body.tenantId ?? body.tenant_id;
  if (!tenantId || !eventId) return { enqueued: false, evaluations: 0 };

  const pending = (await sql`
    SELECT event_id, tenant_id, goal_id, metric_id, account_id, reason, payload
    FROM spine.goal_remeasurement_outbox
    WHERE tenant_id = ${tenantId} AND event_id = ${eventId}
      AND processed_at IS NULL
    LIMIT 1
  `) as OutboxRow[];

  if (!pending[0]) return { enqueued: true, evaluations: 0 };
  const result = await processGoalRemeasurementOutboxRow(sql, pending[0]);
  return { enqueued: true, evaluations: result.evaluations };
}
