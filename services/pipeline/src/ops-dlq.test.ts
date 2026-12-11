import { describe, expect, it, vi } from "vitest";

import { d1DeadLetterStore, handleDeadLetterBatch, type DeadLetterBatchMessage } from "./ops-dlq";

function message(id: string, body: unknown, attempts = 3): DeadLetterBatchMessage & { acked: boolean; retried: boolean } {
  const message = {
    id,
    attempts,
    body,
    acked: false,
    retried: false,
    ack() { message.acked = true; },
    retry() { message.retried = true; },
  };
  return message;
}

function store(changes: number | (() => number) = 1) {
  const inserts: unknown[] = [];
  let call = 0;
  return {
    inserts,
    store: {
      async insert(envelope: any) {
        inserts.push(envelope);
        const value = typeof changes === "function" ? changes() : changes;
        call += 1;
        return value > 0 ? "inserted" as const : "duplicate" as const;
      },
    },
  };
}

describe("dead-letter intake", () => {
  it("records a failed message and only then acks it", async () => {
    const sink = store(1);
    const failed = message("m1", { error: "connector timeout", correlationId: "c1" });
    const result = await handleDeadLetterBatch("pipeline-process", [failed], sink.store, () => new Date("2026-12-02T00:00:00Z"));
    expect(result).toEqual({ recorded: 1, duplicates: 0, retried: 0 });
    expect(failed.acked).toBe(true);
    expect(failed.retried).toBe(false);
    expect(sink.inserts[0]).toMatchObject({
      queue: "pipeline-process",
      messageId: "m1",
      attempts: 3,
      error: "connector timeout",
      correlationId: "c1",
      receivedAt: "2026-12-02T00:00:00.000Z",
    });
    expect((sink.inserts[0] as any).payloadSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stores a digest, never the payload itself", async () => {
    const sink = store(1);
    await handleDeadLetterBatch("ops-dlq", [message("m2", { secret: "customer-data", error: "boom" })], sink.store);
    const serialized = JSON.stringify(sink.inserts[0]);
    expect(serialized).not.toContain("customer-data");
  });

  it("treats redelivery as a duplicate instead of a second row", async () => {
    const sink = store(0);
    const again = message("m1", { error: "boom" });
    const result = await handleDeadLetterBatch("ops-dlq", [again], sink.store);
    expect(result).toEqual({ recorded: 0, duplicates: 1, retried: 0 });
    expect(again.acked).toBe(true);
  });

  it("retries, never acks, when the record cannot be written", async () => {
    const failing = { async insert() { throw new Error("D1 unavailable"); } };
    const msg = message("m3", { error: "boom" });
    const result = await handleDeadLetterBatch("ops-dlq", [msg], failing as any);
    expect(result).toEqual({ recorded: 0, duplicates: 0, retried: 1 });
    expect(msg.acked).toBe(false);
    expect(msg.retried).toBe(true);
  });

  it("uses INSERT OR IGNORE so D1 decides duplicate rather than the caller", async () => {
    const run = vi.fn(async () => ({ meta: { changes: 0 } }));
    const bind = vi.fn((..._values: unknown[]) => ({ run }));
    const prepare = vi.fn((_sql: string) => ({ bind }));
    const sink = d1DeadLetterStore({ prepare });
    const outcome = await sink.insert({
      queue: "ops-dlq", messageId: "m1", attempts: 3, payloadSha256: "a".repeat(64),
      error: "boom", correlationId: null, receivedAt: "2026-12-02T00:00:00.000Z",
    });
    expect(outcome).toBe("duplicate");
    expect(prepare.mock.calls[0][0]).toContain("INSERT OR IGNORE INTO ops_dead_letters");
    expect(bind.mock.calls[0]).toHaveLength(7);
  });
});
