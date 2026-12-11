import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import legacyConsolidator from "./memory-consolidator";
import { processAndStoreDocument } from "./embedding";

vi.mock("./embedding", () => ({
  createOpenAIEmbedder: vi.fn(),
  createOpenRouterEmbedder: vi.fn(),
  storeChunks: vi.fn(),
  storeEmbeddings: vi.fn(),
  storeSessionEmbedding: vi.fn(),
  processAndStoreDocument: vi.fn(),
}));

function message(body: unknown, attempts = 1) {
  return {
    body,
    id: crypto.randomUUID(),
    timestamp: new Date("2026-10-28T00:00:00.000Z"),
    attempts,
    ack: vi.fn(),
    retry: vi.fn(),
  };
}

function batch(queue: string, messages: ReturnType<typeof message>[]) {
  return {
    queue,
    messages,
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  };
}

function isolatedEnv() {
  return {
    DATABASE_URL: "",
    ENVIRONMENT: "test",
    AI: { run: vi.fn() },
    DB: { prepare: vi.fn() },
    IQ_HUB: { fetch: vi.fn() },
    THINK: { fetch: vi.fn() },
    TASKS_QUEUE: { send: vi.fn() },
  };
}

const tasks = [
  ...["hourly", "daily", "weekly"].map((type) => ({
    type,
    tenant_id: "tenant-a",
    start_time: "2026-10-27T00:00:00.000Z",
    end_time: "2026-10-28T00:00:00.000Z",
  })),
  {
    type: "immediate_consolidation",
    tenant_id: "tenant-a",
    triage_id: "triage-a",
    priority: "high",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Network is forbidden in queue boundary tests");
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Knowledge memory consolidation queue boundary", () => {
  it.each(["memory-consolidation-tasks", "memory-consolidation-tasks-test"])(
    "%s retries every actual producer payload without reporting a memory outcome",
    async (queue) => {
      const env = isolatedEnv();
      const messages = tasks.map((task) => message(task));
      const delivery = batch(queue, messages);

      await worker.queue(delivery, env as any);

      for (const item of messages) {
        expect(item.ack).not.toHaveBeenCalled();
        expect(item.retry).toHaveBeenCalledExactlyOnceWith({
          delaySeconds: 300,
        });
      }
      expect(delivery.ackAll).not.toHaveBeenCalled();
      expect(env.DB.prepare).not.toHaveBeenCalled();
      expect(env.AI.run).not.toHaveBeenCalled();
      expect(env.IQ_HUB.fetch).not.toHaveBeenCalled();
      expect(env.THINK.fetch).not.toHaveBeenCalled();
      expect(env.TASKS_QUEUE.send).not.toHaveBeenCalled();
      expect(processAndStoreDocument).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("does not interpret a consolidation queue payload as document or session ingestion", async () => {
    const item = message({
      tenant_id: "tenant-b",
      source_type: "file",
      content: "private source content",
      session_id: "session-a",
      summary: "private session summary",
    });
    const env = isolatedEnv();

    await worker.queue(batch("memory-consolidation-tasks", [item]), env as any);

    expect(item.ack).not.toHaveBeenCalled();
    expect(item.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 300 });
    expect(processAndStoreDocument).not.toHaveBeenCalled();
    expect(env.DB.prepare).not.toHaveBeenCalled();
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it("handles malformed and unscoped jobs independently without acknowledging them", async () => {
    const messages = [
      null,
      undefined,
      "bad payload",
      {},
      { type: "hourly" },
      { ...tasks[0], tenant_id: " " },
      { type: "future_consolidation" },
      tasks[3],
    ].map((body) => message(body));

    await worker.queue(
      batch("memory-consolidation-tasks-test", messages),
      {} as any,
    );

    for (const item of messages) {
      expect(item.ack).not.toHaveBeenCalled();
      expect(item.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 300 });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(tasks)("does not ingest a misrouted $type job", async (task) => {
    const item = message({ ...task, content: "not an authorized document" });

    await worker.queue(
      batch("knowledge-ingest-test", [item]),
      isolatedEnv() as any,
    );

    expect(item.ack).not.toHaveBeenCalled();
    expect(item.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 300 });
    expect(processAndStoreDocument).not.toHaveBeenCalled();
  });

  it("does not acknowledge exhausted retries or log tenant memory payloads", async () => {
    const item = message(
      { ...tasks[3], content: "sensitive-private-memory" },
      4,
    );

    await worker.queue(batch("memory-consolidation-tasks", [item]), {} as any);

    expect(item.ack).not.toHaveBeenCalled();
    expect(item.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 300 });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        service: "knowledge",
        code: "MEMORY_CONSOLIDATION_UNAVAILABLE",
        queue: "memory-consolidation-tasks",
        message_id: item.id,
        attempts: 4,
        action: "retry",
      }),
    );
    // Cloudflare, not application code, owns retry exhaustion and DLQ transfer.
  });

  it("keeps the legacy export behind the same unavailable-processing boundary", async () => {
    const env = isolatedEnv();
    const messages = tasks.map((task) => message(task));

    await legacyConsolidator.queue(
      batch("memory-consolidation-tasks", messages),
      env as any,
    );

    for (const item of messages) {
      expect(item.ack).not.toHaveBeenCalled();
      expect(item.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 300 });
    }
    expect(env.DB.prepare).not.toHaveBeenCalled();
    expect(env.IQ_HUB.fetch).not.toHaveBeenCalled();
    expect(env.THINK.fetch).not.toHaveBeenCalled();
  });
});

describe("existing Knowledge document queue behavior", () => {
  it("acknowledges document ingestion only after persistence completes", async () => {
    let complete!: (value: any) => void;
    vi.mocked(processAndStoreDocument).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const item = message({
      tenant_id: "tenant-a",
      content: "document",
      source_type: "file",
    });
    const pending = worker.queue(
      batch("knowledge-ingest-test", [item]),
      isolatedEnv() as any,
    );

    expect(processAndStoreDocument).toHaveBeenCalledOnce();
    expect(item.ack).not.toHaveBeenCalled();
    complete({ totalChunks: 1, totalTokens: 2 });
    await pending;

    expect(item.ack).toHaveBeenCalledOnce();
    expect(item.retry).not.toHaveBeenCalled();
  });

  it("retries document persistence failure", async () => {
    vi.mocked(processAndStoreDocument).mockRejectedValueOnce(
      new Error("persistence unavailable"),
    );
    const item = message({
      tenant_id: "tenant-a",
      content: "document",
      source_type: "file",
    });

    await worker.queue(
      batch("knowledge-ingest-test", [item]),
      isolatedEnv() as any,
    );

    expect(item.ack).not.toHaveBeenCalled();
    expect(item.retry).toHaveBeenCalledOnce();
  });
});
