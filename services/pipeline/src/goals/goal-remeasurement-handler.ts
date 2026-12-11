/**
 * Handles goal_remeasurement_requested queue events (v2 §10.3).
 */

import { buildRemeasurementOutboxEvent } from "./goal-evaluation-derivation.js";
import { enqueueGoalRemeasurementOutbox } from "./goal-neon-persistence.js";

export interface GoalRemeasurementQueueBody {
  event_type?: string;
  tenantId?: string;
  tenant_id?: string;
  accountId?: string;
  account_id?: string;
  goal_id?: string;
  metric_id?: string;
  reason?: string;
}

export async function handleGoalRemeasurementRequested(
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>,
  body: GoalRemeasurementQueueBody
): Promise<string | null> {
  const tenantId = body.tenantId ?? body.tenant_id;
  if (!tenantId) return null;
  const event = buildRemeasurementOutboxEvent({
    tenant_id: tenantId,
    account_id: body.accountId ?? body.account_id,
    goal_id: body.goal_id,
    metric_id: body.metric_id,
    reason:
      body.reason === "backfill" || body.reason === "binding_change" || body.reason === "manual"
        ? body.reason
        : "reconciliation",
  });
  await enqueueGoalRemeasurementOutbox(sql, event);
  return String(event.event_id);
}
