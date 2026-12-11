import { afterEach, describe, expect, it, vi } from "vitest";
import { CanonicalSpineWriter, type CanonicalWriteResult } from "../canonical/canonical-writer";
import normalizer, { type Env, type PipelineMessage } from "./index";
const cacheWrite = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../index", () => ({ writeToEntityCache: cacheWrite }));
vi.mock("../canonical/sql-client", async importOriginal => ({ ...await importOriginal<typeof import("../canonical/sql-client")>(), createCanonicalSql: async () => Object.assign(async () => [], { transaction: async () => [] }) }));
const inputEvent = { id: "a".repeat(64), hash: "b".repeat(64), workspaceId: "workspace-a" };
function message(): PipelineMessage { return { stage: "sectorize", tenant_id: "tenant-a", source: "fixture-provider", source_type: "webhook", payload: { _entity_type: "account", _source_id: "source-a", name: "Private fixture account" }, metadata: { trace_id: "fixture-trace", attempt: 0, received_at: "2026-11-10T12:00:00.000Z", workspace_id: inputEvent.workspaceId, intake_event_id: inputEvent.id, intake_event_hash: inputEvent.hash } }; }
function delivery(body = message()) { const item = { id: "fixture-delivery", attempts: 1, timestamp: new Date(), body, ack: vi.fn(), retry: vi.fn() }; return { item, batch: { queue: "fixture-pipeline", messages: [item], ackAll: vi.fn(), retryAll: vi.fn() } }; }
function env() { return { CACHE_DB: {}, CACHE: {}, DATABASE_URL: "postgresql://fixture.invalid/test", PIPELINE_QUEUE: { send: vi.fn() }, DLQ_QUEUE: { send: vi.fn() }, KNOWLEDGE_QUEUE: { send: vi.fn() }, INTELLIGENCE_QUEUE: { send: vi.fn() }, ACCELERATOR_QUEUE: { send: vi.fn() } } as unknown as Env; }
const receipt: CanonicalWriteResult = { success: true, canonical_id: "account:fixture:source-a", entity_type: "Account", version: 1, relationships_created: 0, neon_written: true, d1_written: false, input_event_id: inputEvent.id, intake_receipt_verified: true, input_event_replayed: true, canonical_committed_at: "2026-11-10T12:00:00.000Z", canonical_data: { name: "Private fixture account" } };
afterEach(() => { vi.restoreAllMocks(); cacheWrite.mockClear(); });
describe("resumed intake canonical acceptance gate", () => {
  it("hands the retained exact event identity to canonical acceptance before any domain cache or optional fanout", async () => {
    const write = vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue(receipt), d = delivery(), runtime = env();
    await normalizer.queue(d.batch, runtime);
    expect(write).toHaveBeenCalledOnce(); expect(write.mock.calls[0][1]?.inputEvent).toEqual(inputEvent);
    expect(write.mock.calls[0][0]).toMatchObject({ tenant_id: "tenant-a", source_id: "source-a" });
    expect(d.item.ack).toHaveBeenCalledOnce(); expect(d.item.retry).not.toHaveBeenCalled();
    expect(cacheWrite).toHaveBeenCalledOnce();
    expect(cacheWrite).toHaveBeenCalledWith(runtime.CACHE_DB, runtime.CACHE,
      expect.objectContaining({ updated_at: receipt.canonical_committed_at, version: receipt.version }),
      undefined, { canonical: { canonicalId: receipt.canonical_id, version: receipt.version,
        eventId: inputEvent.id, eventHash: inputEvent.hash } });
    expect(runtime.KNOWLEDGE_QUEUE?.send).not.toHaveBeenCalled(); expect(runtime.INTELLIGENCE_QUEUE.send).not.toHaveBeenCalled();
  });
  it.each([{ ...receipt, success: false }, { ...receipt, neon_written: false }, { ...receipt, intake_receipt_verified: undefined }, { ...receipt, canonical_committed_at: undefined }, { ...receipt, input_event_id: "c".repeat(64) }, { ...receipt, canonical_data: undefined }])("does not acknowledge or update a cache without canonical receipt confirmation", async result => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue(result);
    const d = delivery(); await normalizer.queue(d.batch, env());
    expect(d.item.ack).not.toHaveBeenCalled(); expect(d.item.retry).toHaveBeenCalledOnce(); expect(cacheWrite).not.toHaveBeenCalled();
  });
  it("does not fall back to the legacy write path when the resumed canonical store is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); const write = vi.spyOn(CanonicalSpineWriter.prototype, "write"), d = delivery(), runtime = env(); delete runtime.DATABASE_URL;
    await normalizer.queue(d.batch, runtime); expect(d.item.retry).toHaveBeenCalledOnce(); expect(write).not.toHaveBeenCalled(); expect(cacheWrite).not.toHaveBeenCalled();
  });
  it("rejects incomplete event identities before canonical or operational writes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); const write = vi.spyOn(CanonicalSpineWriter.prototype, "write"), body = message(); delete body.metadata.intake_event_hash;
    const d = delivery(body); await normalizer.queue(d.batch, env()); expect(d.item.retry).toHaveBeenCalledOnce(); expect(write).not.toHaveBeenCalled(); expect(cacheWrite).not.toHaveBeenCalled();
  });
});

describe("delivery retry exhaustion", () => {
  it("uses the actual delivery count even when the immutable envelope still says attempt zero", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({ ...receipt, success: false });
    const d = delivery(), runtime = env(); d.item.attempts = 4;
    await normalizer.queue(d.batch, runtime); expect(runtime.DLQ_QUEUE.send).toHaveBeenCalledOnce(); expect(d.item.ack).toHaveBeenCalledOnce(); expect(d.item.retry).not.toHaveBeenCalled();
  });
  it("does not let stale producer metadata prematurely exhaust a new delivery", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({ ...receipt, success: false });
    const d = delivery(), runtime = env(); d.item.attempts = 2; d.item.body.metadata.attempt = 99;
    await normalizer.queue(d.batch, runtime); expect(runtime.DLQ_QUEUE.send).not.toHaveBeenCalled(); expect(d.item.ack).not.toHaveBeenCalled(); expect(d.item.retry).toHaveBeenCalledWith({ delaySeconds: 60 });
  });
  it("never acknowledges failed application dead-letter transfer; native retry/dead-letter handling remains responsible", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({ ...receipt, success: false });
    const d = delivery(), runtime = env(); d.item.attempts = 4; vi.mocked(runtime.DLQ_QUEUE.send).mockRejectedValueOnce(new Error("dead-letter transfer unavailable"));
    await expect(normalizer.queue(d.batch, runtime)).rejects.toThrow("dead-letter transfer unavailable"); expect(d.item.ack).not.toHaveBeenCalled(); expect(d.item.retry).not.toHaveBeenCalled();
  });
});
