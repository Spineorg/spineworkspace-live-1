/**
 * The queue handler acknowledges a message only when the sub-service accepted it. A refused delivery, a test-environment
 * queue and an unknown queue are retried, so the queue's retry limit and dead-letter policy decide what happens next.
 */
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class DurableObject {},
  WorkflowEntrypoint: class WorkflowEntrypoint {},
  WorkflowEvent: class WorkflowEvent {},
  WorkflowStep: class WorkflowStep {},
}));
vi.mock("./think/index", () => ({ default: { fetch: vi.fn(), queue: vi.fn() } }));
vi.mock("./act/index", () => ({ default: { fetch: vi.fn() } }));
vi.mock("./govern/index", () => ({ default: { fetch: vi.fn() } }));
vi.mock("./agents/index", () => ({ default: { fetch: vi.fn() } }));

import actApp from "./act/index";
import governApp from "./govern/index";
import intelligence from "./index";

function batch(queue: string) {
  const message = { body: { tenant_id: "tenant" }, ack: vi.fn(), retry: vi.fn() };
  return { message, batch: { queue, messages: [message] } as unknown as MessageBatch<unknown> };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

it.each([
  ["intelligence-act", actApp],
  ["intelligence-act-test", actApp],
  ["ops-dlq", governApp],
  ["ops-dlq-test", governApp],
])("acknowledges a %s message only after the sub-service accepts it", async (queue, app) => {
  vi.mocked(app.fetch).mockResolvedValueOnce(new Response("ok"));
  const accepted = batch(queue);
  await intelligence.queue!(accepted.batch, {} as never);
  expect(accepted.message.ack).toHaveBeenCalledOnce();
  expect(accepted.message.retry).not.toHaveBeenCalled();

  vi.mocked(app.fetch).mockResolvedValueOnce(new Response("refused", { status: 404 }));
  const refused = batch(queue);
  await intelligence.queue!(refused.batch, {} as never);
  expect(refused.message.ack).not.toHaveBeenCalled();
  expect(refused.message.retry).toHaveBeenCalledOnce();
});

it("retries a message from a queue it does not consume instead of dropping it", async () => {
  const unknown = batch("not-a-consumed-queue");
  await intelligence.queue!(unknown.batch, {} as never);
  expect(unknown.message.retry).toHaveBeenCalledOnce();
  expect(unknown.message.ack).not.toHaveBeenCalled();
});
