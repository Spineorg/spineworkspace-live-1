import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const DEAD_LETTER_QUEUE: Record<string, string> = {
  "": "ops-dlq",
  "env.test.": "ops-dlq-test",
  "env.prod.": "ops-dlq",
};

function consumerBlocks(config: string) {
  return [...config.matchAll(/\[\[((?:env\.(?:test|prod)\.)?)queues\.consumers\]\]([^[]+)/g)].map(
    ([, environment, block]) => ({
      environment,
      block,
      queue: block.match(/^queue = "([^"]+)"/m)?.[1],
    })
  );
}

it("retains all consumer environments' exhausted deliveries in their already-declared dead-letter queue", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  for (const environment of ["", "env.test.", "env.prod."]) {
    expect(config).toContain(`[${environment}triggers]\ncrons = ["*/5 * * * *"]`);
  }
  const blocks = consumerBlocks(config).filter(
    ({ environment, queue }) => queue !== DEAD_LETTER_QUEUE[environment]
  );
  expect(blocks).toHaveLength(9);
  for (const { environment, block } of blocks) {
    const expected = DEAD_LETTER_QUEUE[environment];
    expect(block).toContain("max_retries = 3"); // first delivery + three retries reaches the application fourth-delivery cutoff
    expect(block).toContain(`dead_letter_queue = "${expected}"`);
    expect(config).toContain(
      `[[${environment}queues.producers]]\nqueue = "${expected}"\nbinding = "DLQ_QUEUE"`
    );
  }
});

it("consumes each deployed environment's dead-letter queue without dead-lettering it into itself", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const intake = consumerBlocks(config).filter(
    ({ environment, queue }) => queue === DEAD_LETTER_QUEUE[environment]
  );
  expect(intake.map(({ environment, queue }) => `${environment}${queue}`).sort()).toEqual([
    "env.prod.ops-dlq",
    "env.test.ops-dlq-test",
  ]);
  for (const { block } of intake) expect(block).not.toContain("dead_letter_queue");
});
