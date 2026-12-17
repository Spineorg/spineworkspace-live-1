/**
 * Connector sync — checkpoint inspection and replay.
 *
 * Replay re-drives a sync from the cursor recorded in a checkpoint, so a failed
 * or partial run resumes instead of re-reading the whole source. These tests
 * cover the operator guard, the empty-window case and the re-enqueued job.
 */

import { describe, expect, it, vi } from "vitest";

import worker from "./index";

type Row = Record<string, unknown>;

class CheckpointD1 {
  constructor(private readonly rows: Row[]) {}

  prepare(sql: string) {
    const statement = sql.replace(/\s+/g, " ").trim();

    return {
      bind: (...params: unknown[]) => ({
        all: async () => {
          if (!statement.includes("FROM sync_checkpoints")) {
            throw new Error(`CheckpointD1: unsupported select: ${statement}`);
          }
          const [tenantId, provider, limit] = params;
          const results = this.rows
            .filter((row) => row.tenant_id === tenantId && row.provider === provider)
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
            .slice(0, Number(limit));
          return { results };
        },
        first: async () => {
          if (!statement.includes("FROM sync_checkpoints")) {
            throw new Error(`CheckpointD1: unsupported select: ${statement}`);
          }
          if (statement.includes("WHERE id = ?")) {
            const [id, tenantId] = params;
            return this.rows.find((row) => row.id === id && row.tenant_id === tenantId) ?? null;
          }
          const [tenantId, provider] = params;
          const matches = this.rows
            .filter((row) => row.tenant_id === tenantId && row.provider === provider)
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
          return matches[0] ?? null;
        },
      }),
    };
  }
}

function checkpoint(overrides: Row = {}): Row {
  return {
    id: "checkpoint-1",
    tenant_id: "org-a",
    provider: "hubspot",
    entity_type: "contact",
    phase: "full",
    cursor_value: "cursor-42",
    records_processed: 10,
    records_written: 9,
    records_quarantined: 1,
    job_id: "run-1",
    started_at: "2026-11-04T00:00:00.000Z",
    status: "partial",
    error: null,
    completed_at: null,
    created_at: "2026-11-04T00:00:00.000Z",
    updated_at: "2026-11-04T00:00:00.000Z",
    ...overrides,
  };
}

function harness(rows: Row[] = [checkpoint()], overrides: Record<string, unknown> = {}) {
  const kv = new Map<string, string>();
  const send = vi.fn().mockResolvedValue(undefined);

  const env = {
    DB: new CheckpointD1(rows),
    SYNC_QUEUE: { send },
    CONNECTOR_STATUS: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => {
        kv.set(key, value);
      },
      list: async () => ({ keys: [] }),
    },
    CONNECTOR: { fetch: vi.fn() },
    ENVIRONMENT: "test",
    SERVICE_SECRET: "operator-secret",
    ...overrides,
  };

  return { env, send, kv };
}

function replayRequest(body: unknown, secret: string | null = "operator-secret") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret) headers["x-service-secret"] = secret;
  return new Request("https://sync.test/api/replay/org-a", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("connector-sync replay — operator guard", () => {
  it("rejects a replay without the service secret", async () => {
    const h = harness();
    const response = await worker.fetch(
      replayRequest({ provider: "hubspot" }, null),
      h.env as never
    );
    expect(response.status).toBe(401);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("closes the surface when SERVICE_SECRET is not configured", async () => {
    const h = harness([checkpoint()], { SERVICE_SECRET: undefined });
    const response = await worker.fetch(replayRequest({ provider: "hubspot" }), h.env as never);
    expect(response.status).toBe(503);
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("connector-sync replay — window", () => {
  it("reports an empty replay window when no checkpoint exists", async () => {
    const h = harness([]);
    const response = await worker.fetch(replayRequest({ provider: "hubspot" }), h.env as never);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(404);
    expect(payload.status).toBe("replay_window_empty");
    expect(h.send).not.toHaveBeenCalled();
  });

  it("rejects an unsupported provider", async () => {
    const h = harness();
    const response = await worker.fetch(
      replayRequest({ provider: "not-a-provider" }),
      h.env as never
    );
    expect(response.status).toBe(400);
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("connector-sync replay — re-enqueue", () => {
  it("re-enqueues the sync from the checkpoint cursor", async () => {
    const h = harness();
    const response = await worker.fetch(replayRequest({ provider: "hubspot" }), h.env as never);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(payload.status).toBe("replayed");
    expect(payload.checkpoint_id).toBe("checkpoint-1");
    expect(payload.cursor).toBe("cursor-42");
    expect(payload.phase).toBe("full");

    expect(h.send).toHaveBeenCalledTimes(1);
    const job = h.send.mock.calls[0][0] as Record<string, unknown>;
    expect(job.tenant_id).toBe("org-a");
    expect(job.provider).toBe("hubspot");
    expect(job.cursor).toBe("cursor-42");
    expect(job.phase).toBe("full");
    expect(job.entity_types).toEqual(["contact"]);
  });

  it("refuses to replay while a sync is already running", async () => {
    const h = harness();
    h.kv.set(
      "sync:org-a:hubspot",
      JSON.stringify({
        provider: "hubspot",
        status: "syncing",
        active_job: { job_id: "run-active" },
      })
    );

    const response = await worker.fetch(replayRequest({ provider: "hubspot" }), h.env as never);
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(409);
    expect(payload.jobId).toBe("run-active");
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("connector-sync checkpoints — inspection", () => {
  it("lists checkpoints for a tenant and provider", async () => {
    const h = harness([checkpoint(), checkpoint({ id: "checkpoint-2", created_at: "2026-11-05T00:00:00.000Z" })]);
    const response = await worker.fetch(
      new Request("https://sync.test/api/checkpoints/org-a/hubspot", {
        method: "GET",
        headers: { "x-service-secret": "operator-secret" },
      }),
      h.env as never
    );
    const payload = (await response.json()) as { count: number; checkpoints: Row[] };

    expect(response.status).toBe(200);
    expect(payload.count).toBe(2);
    expect(payload.checkpoints[0].id).toBe("checkpoint-2");
  });

  it("guards checkpoint inspection", async () => {
    const h = harness();
    const response = await worker.fetch(
      new Request("https://sync.test/api/checkpoints/org-a/hubspot", { method: "GET" }),
      h.env as never
    );
    expect(response.status).toBe(401);
  });
});
