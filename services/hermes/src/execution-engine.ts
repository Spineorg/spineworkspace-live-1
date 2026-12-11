/**
 * ExecutionEngineDO — governed execution lifecycle state.
 *
 * This Durable Object records where a governed execution has reached. It does
 * not execute anything: it holds no capability binding, no connection and no
 * governance decision, so it has no authority to dispatch. Execution happens
 * only through POST /execute with an authorized execution command.
 *
 * The lifecycle it tracks is the reconciliation lifecycle, so a caller reading
 * this state can never mistake "dispatched" for "done".
 */

import type { ExecutionLifecycleState } from "@spineworkspace/capability";
import { isPresentableAsComplete } from "@spineworkspace/capability";

interface ExecutionRecord {
  executionId: string;
  tenantId: string;
  executionPlanId: string;
  governanceDecisionId: string;
  state: ExecutionLifecycleState;
  reconciliationId?: string;
  updatedAt: string;
  history: { state: ExecutionLifecycleState; at: string }[];
}

const LIFECYCLE_STATES: readonly ExecutionLifecycleState[] = [
  "dispatched",
  "provider_acknowledged",
  "reconciling",
  "reconciled",
  "partially_reconciled",
  "reconciliation_failed",
  "promoted",
];

export class ExecutionEngineDO {
  constructor(
    private readonly state: DurableObjectState,
    _env: unknown
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);

    if (request.method === "POST" && parts[0] === "state") {
      return this.recordState(request);
    }

    if (request.method === "GET" && parts[0] === "state" && parts[1]) {
      const record = await this.state.storage.get<ExecutionRecord>(`execution:${parts[1]}`);
      if (!record) return json({ error: "execution_not_found" }, 404);
      return json({
        ...record,
        complete: isPresentableAsComplete(record.state),
      });
    }

    // Execution is not available here. It requires an authorized execution
    // command verified against Governance, which this object cannot do.
    if (request.method === "POST" && parts[0] === "execute") {
      return json(
        {
          error: "execution_not_permitted_here",
          message:
            "Execution requires an authorized execution command verified against Governance. Use POST /execute on the Hermes worker.",
        },
        403
      );
    }

    return json({ error: "not_found" }, 404);
  }

  private async recordState(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => ({}))) as Partial<ExecutionRecord>;

    if (
      !body.executionId ||
      !body.tenantId ||
      !body.executionPlanId ||
      !body.governanceDecisionId ||
      !body.state ||
      !LIFECYCLE_STATES.includes(body.state)
    ) {
      return json({ error: "invalid_execution_state" }, 400);
    }

    const key = `execution:${body.executionId}`;
    const existing = await this.state.storage.get<ExecutionRecord>(key);
    const at = new Date().toISOString();

    if (existing && existing.tenantId !== body.tenantId) {
      return json({ error: "tenant_mismatch" }, 403);
    }

    const record: ExecutionRecord = {
      executionId: body.executionId,
      tenantId: body.tenantId,
      executionPlanId: body.executionPlanId,
      governanceDecisionId: body.governanceDecisionId,
      state: body.state,
      reconciliationId: body.reconciliationId ?? existing?.reconciliationId,
      updatedAt: at,
      history: [...(existing?.history ?? []), { state: body.state, at }],
    };

    await this.state.storage.put(key, record);
    return json({ ...record, complete: isPresentableAsComplete(record.state) });
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
