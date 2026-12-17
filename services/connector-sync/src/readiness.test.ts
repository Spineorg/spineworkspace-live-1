import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "./index";
import type { SyncQueueMessage } from "@spineworkspace/types";
const job: SyncQueueMessage = {
  message_version: 1,
  message_id: "message-1",
  tenant_id: "org-a",
  provider: "hubspot",
  connector_instance_id: "hubspot-org-a",
  entity_types: ["account", "contact"],
  phase: "full",
  job_id: "run-1",
  attempt: 0,
  enqueued_at: "2026-10-27T00:00:00Z",
  trace_id: "trace-1",
  limit: 25,
};
function fixture(status: Record<string, unknown> = {}) {
  const rows = new Map<string, string>([
    ["sync:org-a:hubspot", JSON.stringify({ provider: "hubspot", status: "healthy", ...status })],
  ]);
  const fetch = vi.fn(),
    send = vi.fn().mockResolvedValue(undefined);
  const env = {
    CONNECTOR: { fetch },
    SYNC_QUEUE: { send },
    CONNECTOR_STATUS: {
      get: async (k: string) => rows.get(k) ?? null,
      put: async (k: string, v: string) => {
        rows.set(k, v);
      },
      list: async ({ prefix }: { prefix: string }) => ({
        keys: [...rows.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
      }),
    },
  } as unknown as Parameters<typeof worker.queue>[1];
  const state = () => JSON.parse(rows.get("sync:org-a:hubspot")!);
  const run = async (body = job) => {
    const ack = vi.fn(),
      retry = vi.fn();
    await worker.queue(
      { messages: [{ body, ack, retry }] } as unknown as Parameters<typeof worker.queue>[0],
      env
    );
    return { ack, retry };
  };
  return { env, rows, fetch, send, state, run };
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());
it("keeps full sync pending across pages, then completes after remaining entity types", async () => {
  const f = fixture();
  f.fetch.mockResolvedValueOnce(Response.json({ synced: 25, next_cursor: "a-page2" }));
  const first = await f.run();
  expect(first.ack).toHaveBeenCalled();
  expect(f.state()).toMatchObject({
    status: "syncing",
    active_job: {
      job_id: "run-1",
      entity_types: ["account", "contact"],
      cursor: "a-page2",
      limit: 25,
    },
  });
  expect(f.state().last_full_sync_at).toBeUndefined();
  expect(f.state().lastSyncCompleted).toBeUndefined();
  const next = f.send.mock.calls[0][0];
  f.fetch
    .mockResolvedValueOnce(Response.json({ synced: 3 }))
    .mockResolvedValueOnce(Response.json({ synced: 4 }));
  await f.run(next);
  expect(f.state().last_full_sync_at).toBeUndefined();
  await f.run(f.send.mock.calls.at(-1)![0]);
  const requests = await Promise.all(
    f.fetch.mock.calls.map(async (c) => ({
      path: new URL(c[0].url).pathname,
      body: await c[0].json(),
    }))
  );
  expect(requests.map((r) => r.body.cursor)).toEqual([undefined, "a-page2", undefined]);
  expect(requests.every((r) => r.body.phase === "full" && r.body.limit === 25)).toBe(true);
  expect(f.state()).toMatchObject({
    status: "healthy",
    lastCompletedJobId: "run-1",
    entitiesSynced: 32,
  });
  expect(f.state().last_full_sync_at).toBeTruthy();
  expect(f.state().active_job).toBeUndefined();
  expect(f.state().entity_cursors).toBeUndefined();
  expect(f.state().last_full_entity_cursor).toBeUndefined();
  expect(f.state().error).toBeUndefined();
});
it.each([503, 429])(
  "preserves the last successful watermark and retries HTTP%s",
  async (status) => {
    const f = fixture({ lastSyncCompleted: "2026-10-26T00:00:00Z", entitiesSynced: 40 });
    f.fetch.mockResolvedValue(Response.json({}, { status }));
    const result = await f.run();
    expect(result.retry).toHaveBeenCalled();
    expect(result.ack).not.toHaveBeenCalled();
    expect(f.state()).toMatchObject({
      status: "error",
      lastSyncCompleted: "2026-10-26T00:00:00Z",
      entitiesSynced: 40,
    });
    expect(f.state().last_full_sync_at).toBeUndefined();
  }
);
it("requires reauthorization without advancing successful timestamps", async () => {
  const f = fixture({ lastSyncCompleted: "2026-10-26T00:00:00Z" });
  f.fetch.mockResolvedValue(Response.json({}, { status: 401 }));
  const result = await f.run();
  expect(result.ack).toHaveBeenCalled();
  expect(result.retry).not.toHaveBeenCalled();
  expect(f.state()).toMatchObject({
    status: "needs_reauth",
    lastSyncCompleted: "2026-10-26T00:00:00Z",
  });
  expect(f.state().last_full_sync_at).toBeUndefined();
});
it("retains a failed-to-send continuation and delivers it when the original page is retried", async () => {
  const f = fixture();
  f.fetch.mockResolvedValue(Response.json({ synced: 25, next_cursor: "next" }));
  f.send.mockRejectedValue(new Error("queue down"));
  expect((await f.run()).retry).toHaveBeenCalled();
  expect(f.state().active_job.cursor).toBe("next");
  f.send.mockResolvedValue(undefined);
  expect((await f.run()).ack).toHaveBeenCalled();
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect(f.send.mock.calls.at(-1)![0]).toMatchObject({
    cursor: "next",
    job_id: "run-1",
    limit: 25,
  });
});
it("stops a cursor that does not advance", async () => {
  const f = fixture();
  f.fetch.mockResolvedValue(Response.json({ synced: 1, next_cursor: "same" }));
  expect((await f.run({ ...job, cursor: "same" })).retry).toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
  expect(f.state().last_full_sync_at).toBeUndefined();
});
it("skips a completed duplicate without reading or writing source data again", async () => {
  const f = fixture({ lastCompletedJobId: "run-1" });
  expect((await f.run()).ack).toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});
it("does not overwrite a different active run", async () => {
  const f = fixture({ status: "syncing", active_job: { ...job, job_id: "other-run" } });
  expect((await f.run()).retry).toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.state()).toMatchObject({ status: "syncing", active_job: { job_id: "other-run" } });
});
it("honors scheduled due times and fresh active work", async () => {
  for (const status of [
    { nextSyncDue: new Date(Date.now() + 3600000).toISOString() },
    { active_job: job, lastSyncHeartbeat: new Date().toISOString() },
  ]) {
    const f = fixture(status);
    await worker.scheduled({} as ScheduledEvent, f.env);
    expect(f.send).not.toHaveBeenCalled();
  }
});
it("resumes a stale job using its exact persisted continuation", async () => {
  const continuation = { ...job, entity_types: ["contact"], cursor: "resume-here" };
  const f = fixture({ active_job: continuation, lastSyncHeartbeat: "2020-01-01T00:00:00Z" });
  await worker.scheduled({} as ScheduledEvent, f.env);
  expect(f.send).toHaveBeenCalledWith(continuation);
});

it("resumes at the next entity when that entity fails, without counting the first twice", async () => {
  const f = fixture();
  f.fetch.mockResolvedValueOnce(Response.json({ synced: 10 }));
  await f.run();
  const next = f.send.mock.calls[0][0];
  expect(next).toMatchObject({ entity_types: ["contact"] });
  f.fetch.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await f.run(next);
  f.fetch.mockResolvedValueOnce(Response.json({ synced: 2 }));
  await f.run(next);
  expect(f.state().entitiesSynced).toBe(12);
  expect(f.fetch.mock.calls.map((c) => new URL(c[0].url).pathname)).toEqual([
    "/api/v1/connector/sync/hubspot/account",
    "/api/v1/connector/sync/hubspot/contact",
    "/api/v1/connector/sync/hubspot/contact",
  ]);
});
it("does not repeat an older completed job after another job has completed", async () => {
  const f = fixture();
  f.fetch.mockImplementation(async () => Response.json({ synced: 1 }));
  const first = { ...job, entity_types: ["account"] };
  await f.run(first);
  const second = { ...first, job_id: "run-2" };
  await f.run(second);
  await f.run(first);
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.state().lastCompletedJobId).toBe("run-2");
});
it("uses run start as the next delta watermark so updates during pagination are included", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-27T10:00:00Z"));
  const f = fixture();
  f.fetch.mockResolvedValueOnce(Response.json({ synced: 10 }));
  await f.run();
  vi.setSystemTime(new Date("2026-10-27T10:30:00Z"));
  f.fetch.mockResolvedValueOnce(Response.json({ synced: 2 }));
  await f.run(f.send.mock.calls[0][0]);
  expect(f.state()).toMatchObject({
    lastSyncCompleted: "2026-10-27T10:30:00.000Z",
    lastSuccessfulSyncStarted: "2026-10-27T10:00:00.000Z",
  });
  vi.setSystemTime(new Date("2026-10-27T17:00:00Z"));
  await worker.scheduled({} as ScheduledEvent, f.env);
  expect(f.send.mock.calls.at(-1)![0].since).toBe("2026-10-27T10:00:00.000Z");
});
it("persists scheduled work before delivery without overwriting a fast completion", async () => {
  const f = fixture({ last_creamy_at: "2026-10-27T00:00:00Z" });
  f.fetch.mockImplementation(async () => Response.json({ synced: 1 }));
  f.send.mockImplementation(async (message: SyncQueueMessage) => {
    expect(f.state().active_job).toEqual(message);
    await f.run(message);
  });
  await worker.scheduled({} as ScheduledEvent, f.env);
  expect(f.state()).toMatchObject({ status: "healthy", phase: "full", entitiesSynced: 3 });
  expect(f.state().active_job).toBeUndefined();
});
it("does not overwrite a fast completion when resuming stale work", async () => {
  const pending = { ...job, entity_types: ["account"] };
  const f = fixture({
    active_job: pending,
    lastSyncStarted: "2026-10-26T00:00:00Z",
    lastSyncHeartbeat: "2026-10-26T00:00:00Z",
  });
  f.fetch.mockResolvedValue(Response.json({ synced: 1 }));
  f.send.mockImplementation(async (message: SyncQueueMessage) => {
    await f.run(message);
  });
  await worker.scheduled({} as ScheduledEvent, f.env);
  expect(f.state().status).toBe("healthy");
  expect(f.state().active_job).toBeUndefined();
});
it.each(["running", "failed"])(
  "does not start a new background run for a %s initial load",
  async (status) => {
    const f = fixture({ initial_load: { status } });
    await worker.scheduled({} as ScheduledEvent, f.env);
    expect(f.send).not.toHaveBeenCalled();
  }
);
it("returns the existing run for a repeated manual request", async () => {
  const f = fixture({ active_job: job });
  const response = await worker.fetch(
    new Request("https://sync/api/sync/org-a", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "hubspot" }),
    }),
    f.env
  );
  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({ jobId: job.job_id });
  expect(f.send).not.toHaveBeenCalled();
});
it("persists manual work before delivery and preserves a fast completion", async () => {
  const f = fixture();
  f.fetch.mockResolvedValue(Response.json({ synced: 1 }));
  f.send.mockImplementation(async (message: SyncQueueMessage) => {
    expect(f.state().active_job).toEqual(message);
    await f.run(message);
  });
  const response = await worker.fetch(
    new Request("https://sync/api/sync/org-a", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "hubspot", entities: ["account"], fullSync: true }),
    }),
    f.env
  );
  expect(response.status).toBe(200);
  expect(f.state().status).toBe("healthy");
  expect(f.state().active_job).toBeUndefined();
});
it("retains a manual job for scheduler recovery if queue delivery fails", async () => {
  const f = fixture();
  f.send.mockRejectedValue(new Error("queue down"));
  const response = await worker.fetch(
    new Request("https://sync/api/sync/org-a", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "hubspot", entities: ["account"] }),
    }),
    f.env
  );
  expect(response.status).toBe(503);
  expect(f.state().active_job.entity_types).toEqual(["account"]);
});

it("retains bounded source data without reporting full sync or repeatedly scheduling an unsupported traversal", async () => {
  const f = fixture({ last_creamy_at: "2026-10-27T00:00:00Z" });
  f.fetch.mockResolvedValue(Response.json({ synced: 5, coverage: "bounded" }));
  expect((await f.run()).ack).toHaveBeenCalled();
  expect(f.state()).toMatchObject({ status: "error", syncCoverage: "bounded", entitiesSynced: 5 });
  expect(f.state().active_job).toBeUndefined();
  expect(f.state().last_full_sync_at).toBeUndefined();
  expect(f.state().lastSuccessfulSyncStarted).toBeUndefined();
  await f.run();
  await worker.scheduled({} as ScheduledEvent, f.env);
  expect(f.fetch).toHaveBeenCalledTimes(1);
  expect(f.send).not.toHaveBeenCalled();
});

it("allows scheduled delta after a successful manual full run recovers an old failed initial load", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-27T10:00:00Z"));
  const f = fixture({ initial_load: { status: "failed" } });
  f.fetch.mockResolvedValue(Response.json({ synced: 1 }));
  await f.run({ ...job, entity_types: ["account"] });
  vi.setSystemTime(new Date("2026-10-27T17:00:00Z"));
  await worker.scheduled({} as ScheduledEvent, f.env);
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({ phase: "delta", since: "2026-10-27T10:00:00.000Z" })
  );
});
it("does not let a late failed duplicate overwrite a successful final page", async () => {
  const f = fixture();
  let resolveFirst!: (r: Response) => void;
  let resolveSecond!: (r: Response) => void;
  let startedFirst!: () => void;
  let startedSecond!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    startedFirst = resolve;
  });
  const secondStarted = new Promise<void>((resolve) => {
    startedSecond = resolve;
  });
  f.fetch
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFirst = resolve;
          startedFirst();
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveSecond = resolve;
          startedSecond();
        })
    );
  const finalPage = { ...job, entity_types: ["account"] };
  const first = f.run(finalPage);
  await firstStarted;
  const duplicate = f.run(finalPage);
  await secondStarted;
  resolveFirst(Response.json({ synced: 1 }));
  await first;
  resolveSecond(Response.json({}, { status: 503 }));
  const outcome = await duplicate;
  expect(outcome.ack).toHaveBeenCalled();
  expect(outcome.retry).not.toHaveBeenCalled();
  expect(f.state().status).toBe("healthy");
  expect(f.state().error).toBeUndefined();
});
