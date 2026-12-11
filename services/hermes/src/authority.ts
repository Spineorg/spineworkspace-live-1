import { canonicalize } from "@spineworkspace/capability";
/**
 * Hermes reads its authority from Governance, never from itself.
 *
 * The execution plan, the governance decision, the approval-token replay guard
 * and the idempotency claim all live in the Governance worker. Hermes holds no
 * private copy it could diverge from.
 */

import type {
  ApprovalReplayStore,
  ExecutionRefusal,
  AuthorityStore,
  ExecutionPlan,
  GovernanceDecision,
  IdempotencyStore,
  ReconciliationResult,
  ExecutionLifecycleState,
} from "@spineworkspace/capability";

export interface GovernBinding {
  fetch(input: Request): Promise<Response>;
}

export class GovernUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GovernUnavailableError";
  }
}

class GovernClient {
  constructor(
    private readonly govern: GovernBinding,
    private readonly serviceSecret: string
  ) {}

  async request(
    path: string,
    init: { method?: string; tenantId?: string; body?: unknown; signal?: AbortSignal } = {}
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-service-secret": this.serviceSecret,
    };
    if (init.tenantId) headers["x-tenant-id"] = init.tenantId;

    init.signal?.throwIfAborted();
    return this.govern.fetch(
      new Request(`https://govern${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        ...(init.signal ? { signal: init.signal, redirect: "manual" as const } : {}),
      })
    );
  }
}

/** Small owner receipts only; cancellation itself must not hold the deadline open. */
async function readRefusalBody(response: Response, signal: AbortSignal): Promise<unknown> {
  if (signal.aborted || !response.ok || !response.body) {
    try {
      void response.body?.cancel().catch(() => undefined);
    } catch {
      /* Best effort only. */
    }
    signal.throwIfAborted();
    throw new Error("refusal_response_unavailable");
  }
  const reader = response.body.getReader();
  const cancel = () => {
    try {
      void reader.cancel().catch(() => undefined);
    } catch {
      /* Never wait on cancellation. */
    }
  };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > 16_384 || chunks.length >= 256) throw new Error("refusal_response_too_large");
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(body));
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    try {
      reader.releaseLock();
    } catch {
      /* A non-cooperative read may remain pending. */
    }
  }
}

export class GovernAuthorityStore implements AuthorityStore {
  readonly #client: GovernClient;

  constructor(govern: GovernBinding, serviceSecret: string) {
    this.#client = new GovernClient(govern, serviceSecret);
  }

  async getExecutionPlan(tenantId: string, planId: string): Promise<ExecutionPlan | null> {
    const res = await this.#client.request(`/v1/authority/plans/${encodeURIComponent(planId)}`, {
      tenantId,
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new GovernUnavailableError(`Governance returned ${res.status} for the execution plan`);
    }
    const body = (await res.json()) as { execution_plan?: ExecutionPlan };
    return body.execution_plan ?? null;
  }

  async getGovernanceDecision(
    tenantId: string,
    decisionId: string
  ): Promise<GovernanceDecision | null> {
    const res = await this.#client.request(
      `/v1/authority/decisions/${encodeURIComponent(decisionId)}`,
      { tenantId }
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new GovernUnavailableError(
        `Governance returned ${res.status} for the governance decision`
      );
    }
    const body = (await res.json()) as { governance_decision?: GovernanceDecision };
    return body.governance_decision ?? null;
  }

  async recordRefusal(refusal: ExecutionRefusal): Promise<void> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error("refusal_deadline_exceeded"));
      }, 8_000);
    });
    const recordAndRead = async () => {
      const response = await this.#client.request("/v1/authority/refusals", {
        method: "POST",
        tenantId: refusal.tenantId,
        body: refusal,
        signal: controller.signal,
      });
      const body = (await readRefusalBody(response, controller.signal)) as {
        recorded?: unknown;
        refusal?: unknown;
      };
      if (body.recorded !== true || canonicalize(body.refusal) !== canonicalize(refusal))
        throw new Error("refusal_write_mismatch");
      const read = await this.#client.request(
        `/v1/authority/refusals/${encodeURIComponent(refusal.executionId)}`,
        {
          tenantId: refusal.tenantId,
          signal: controller.signal,
        }
      );
      const saved = (await readRefusalBody(read, controller.signal)) as { refusal?: unknown };
      if (canonicalize(saved.refusal) !== canonicalize(refusal))
        throw new Error("refusal_readback_mismatch");
    };
    try {
      // A service binding or body can ignore AbortSignal. The hard race must
      // still settle, and late continuations must never issue another request.
      await Promise.race([recordAndRead(), deadline]);
    } catch {
      throw new GovernUnavailableError("Durable refusal recording is unavailable");
    } finally {
      if (timeout) clearTimeout(timeout);
      controller.abort();
    }
  }

  async recordReconciliation(result: ReconciliationResult): Promise<{ independentlyVerified: boolean; state: ExecutionLifecycleState }> {
    try {
      const response = await this.#client.request("/v1/authority/reconciliations", {
        method: "POST", tenantId: result.tenantId, body: result,
      });
      if (!response.ok) throw new Error("recording_refused");
      const body: unknown = await response.json();
      if (!body || typeof body !== "object" || !("recorded" in body) || body.recorded !== true ||
        !("reconciliation_id" in body) || body.reconciliation_id !== result.id || !("independently_verified" in body) ||
        typeof body.independently_verified !== "boolean" || !("state" in body) || typeof body.state !== "string" ||
        !["dispatched", "provider_acknowledged", "reconciling", "reconciled", "partially_reconciled", "reconciliation_failed", "promoted"].includes(body.state) ||
        body.independently_verified !== ["reconciled", "promoted"].includes(body.state) ||
        (body.state !== result.state && !(body.state === "provider_acknowledged" && ["reconciled", "promoted"].includes(result.state))))
        throw new Error("recording_invalid");
      return { independentlyVerified: body.independently_verified, state: body.state as ExecutionLifecycleState };
    } catch {
      throw new GovernUnavailableError("Durable reconciliation recording is unavailable");
    }
  }
}

export class GovernApprovalReplayStore implements ApprovalReplayStore {
  readonly #client: GovernClient;

  constructor(govern: GovernBinding, serviceSecret: string) {
    this.#client = new GovernClient(govern, serviceSecret);
  }

  async consume(jti: string, expiresAtEpochMs: number): Promise<boolean> {
    const res = await this.#client.request("/v1/authority/approvals/consume", {
      method: "POST",
      body: { jti, expires_at_ms: expiresAtEpochMs },
    });
    if (res.status === 200) return true;
    if (res.status === 409) return false;
    // A governance outage must not be read as "not replayed". Refuse instead.
    throw new GovernUnavailableError(
      `Governance returned ${res.status} while consuming the approval token`
    );
  }
}

export class GovernIdempotencyStore implements IdempotencyStore {
  readonly #client: GovernClient;

  constructor(govern: GovernBinding, serviceSecret: string) {
    this.#client = new GovernClient(govern, serviceSecret);
  }

  async claim(tenantId: string, idempotencyKey: string, executionId: string): Promise<boolean> {
    const res = await this.#client.request("/v1/authority/idempotency/claim", {
      method: "POST",
      tenantId,
      body: { tenant_id: tenantId, idempotency_key: idempotencyKey, execution_id: executionId },
    });
    if (res.status === 200) return true;
    if (res.status === 409) return false;
    throw new GovernUnavailableError(
      `Governance returned ${res.status} while claiming the idempotency key`
    );
  }

  async lookup(tenantId: string, idempotencyKey: string): Promise<string | null> {
    const res = await this.#client.request("/v1/authority/idempotency/claim", {
      method: "POST",
      tenantId,
      body: {
        tenant_id: tenantId,
        idempotency_key: idempotencyKey,
        execution_id: "__lookup__",
      },
    });
    if (!res.ok && res.status !== 409) return null;
    const body = (await res.json()) as { execution_id?: string };
    return body.execution_id ?? null;
  }
}
