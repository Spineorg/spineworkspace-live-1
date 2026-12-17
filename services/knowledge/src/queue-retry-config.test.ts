import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unstable_readConfig } from "wrangler";
import worker from "./index";

const lanes = [
  { name: "root", env: undefined, suffix: "" },
  { name: "test", env: "test", suffix: "-test" },
  { name: "prod", env: "prod", suffix: "" },
] as const;
const families = ["knowledge-ingest", "memory-consolidation-tasks"] as const;

type QueueConfiguration = {
  consumers: {
    queue: string;
    max_retries?: number;
    dead_letter_queue?: string;
  }[];
  producers: { queue: string }[];
};

function configuration(env: string | undefined): {
  queues: QueueConfiguration;
} {
  // Use Wrangler's actual TOML/environment resolution, not a text-pattern proxy.
  return unstable_readConfig(
    {
      config: fileURLToPath(new URL("../wrangler.toml", import.meta.url).href),
      env,
    },
    { hideWarnings: true },
  ) as unknown as { queues: QueueConfiguration };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Network is forbidden in queue configuration tests");
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Knowledge retry exhaustion configuration", () => {
  it.each(lanes)(
    "$name gives both queue families bounded retries and separate terminal destinations",
    (lane) => {
      const { queues } = configuration(lane.env);
      expect(queues.consumers.map((consumer) => consumer.queue).sort()).toEqual(
        families.map((family) => `${family}${lane.suffix}`).sort(),
      );

      const terminalQueues = [];
      for (const family of families) {
        const consumer = queues.consumers.find(
          (item) => item.queue === `${family}${lane.suffix}`,
        )!;
        expect(consumer.max_retries).toBe(3);
        expect(consumer.dead_letter_queue).toBe(`${family}-dlq${lane.suffix}`);
        terminalQueues.push(consumer.dead_letter_queue);
        // No automatic replay or mistaken reuse of an unrelated consumer/producer.
        expect(
          queues.consumers.some(
            (item) => item.queue === consumer.dead_letter_queue,
          ),
        ).toBe(false);
        expect(
          queues.producers.some(
            (item) => item.queue === consumer.dead_letter_queue,
          ),
        ).toBe(false);
      }
      expect(new Set(terminalQueues).size).toBe(families.length);
    },
  );

  it.each(
    lanes.flatMap((lane) => families.map((family) => ({ ...lane, family }))),
  )(
    "$name $family leaves an exhausted consolidation delivery to its configured DLQ policy",
    async (lane) => {
      const { queues } = configuration(lane.env);
      const consumer = queues.consumers.find(
        (item) => item.queue === `${lane.family}${lane.suffix}`,
      )!;
      expect(consumer.max_retries).toBe(3);
      expect(consumer.dead_letter_queue).toBe(
        `${lane.family}-dlq${lane.suffix}`,
      );
      const message = {
        id: "queue-delivery-at-retry-limit",
        timestamp: new Date("2026-10-28T00:00:00.000Z"),
        attempts: consumer.max_retries! + 1,
        body: {
          type: "immediate_consolidation",
          tenant_id: "tenant-a",
          triage_id: "triage-a",
        },
        ack: vi.fn(),
        retry: vi.fn(),
      };
      const batch = {
        queue: consumer.queue,
        messages: [message],
        metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
        ackAll: vi.fn(),
        retryAll: vi.fn(),
      };

      await worker.queue(batch, {} as any);

      expect(message.ack).not.toHaveBeenCalled();
      expect(batch.ackAll).not.toHaveBeenCalled();
      expect(message.retry).toHaveBeenCalledExactlyOnceWith({
        delaySeconds: 300,
      });
      expect(fetch).not.toHaveBeenCalled();
      // This proves the application/configuration contract. Actual terminal
      // transfer and retention are Cloudflare acceptance checks, not a mock.
    },
  );
});
