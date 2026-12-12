import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { JsonFixtureKnowledgeStore } from "../../../../tools/fixtures/knowledge-json-store.mjs";
import { knowledgeSnapshotSchema, latestRecords, type KnowledgeRecord, type KnowledgeSource, type KnowledgeSyncPage, type SyntheticKnowledgeEvent } from "./contracts";
import { applySyncPage, enqueueRetry, getResumePosition, ingestVerifiedSyntheticEvents, reconcileLateEvents, runDueRetries } from "./service";

const source: KnowledgeSource = { tenantId: "tenant-a", workspaceId: "workspace-a", sourceId: "synthetic-notes" };
const scope = { tenantId: source.tenantId, workspaceId: source.workspaceId, actorId: "owner-a" };
function event(eventId = "event-1", revision = 1, changes: Partial<KnowledgeRecord> = {}, sourcePosition = revision): SyntheticKnowledgeEvent {
  return { schemaVersion: 1, eventId, sourcePosition, verification: { kind: "synthetic_fixture", verified: true, fixtureId: "knowledge-sync-fixture" }, record: {
    schemaVersion: 1, ...source, id: "note-1", revision, category: "knowledge", approval: "approved", title: "Synthetic test note", text: `Version ${revision}`,
    access: { scope: "organization", ownerActorId: "owner-a", allowedActorIds: ["reader-a"] },
    provenance: { sourceUrl: "https://fixtures.example.test/notes", sourceRevision: String(revision), link: "https://fixtures.example.test/notes/note-1" },
    updatedAt: "2026-12-12T00:00:00.000Z", ...changes,
  } };
}
const page = (events: SyntheticKnowledgeEvent[], throughPosition = 10, fromPosition = 0, pageSource = source): KnowledgeSyncPage => ({ source: pageSource, fromPosition, throughPosition, complete: true, events });
const temporary: string[] = [];
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "knowledge-sync-test-")); temporary.push(directory);
  const path = join(directory, "snapshot.json");
  return { path, store: new JsonFixtureKnowledgeStore(path) };
}
afterEach(async () => { await Promise.all(temporary.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });

describe("versioned synthetic knowledge sync", () => {
  it("persists versions, event replay receipts and overlap checkpoints across restart", async () => {
    const { path, store } = await fixture();
    expect(await applySyncPage(store, page([event()]))).toEqual({ applied: 1, duplicates: 0, stale: 0 });
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect(await restarted.listLatest(scope)).toEqual([event().record]);
    expect(await applySyncPage(restarted, page([event()]))).toEqual({ applied: 0, duplicates: 1, stale: 0 });
    expect((await restarted.snapshot()).receipts).toHaveLength(1);
    expect(await getResumePosition(restarted, source, 3)).toEqual({ highWatermark: 10, fromPosition: 7 });
    const adapter = new URL("../../../../tools/fixtures/knowledge-json-store.mjs", import.meta.url).href;
    const child = spawnSync(process.execPath, ["--input-type=module", "--eval",
      `import { JsonFixtureKnowledgeStore } from ${JSON.stringify(adapter)}; process.stdout.write(JSON.stringify(await new JsonFixtureKnowledgeStore(${JSON.stringify(path)}).snapshot()));`,
    ], { encoding: "utf8", timeout: 10_000 });
    expect(child.status, child.stderr).toBe(0);
    const recovered = JSON.parse(child.stdout);
    expect(recovered.records[0].revision).toBe(1);
    expect(recovered.checkpoints[0].highWatermark).toBe(10);
    expect(recovered.receipts).toHaveLength(1);
  });

  it("never rolls back to an older revision and exposes the latest refusal state", async () => {
    const { store } = await fixture();
    await ingestVerifiedSyntheticEvents(store, source, [event("newer", 3)]);
    expect(await ingestVerifiedSyntheticEvents(store, source, [event("older", 2, { approval: "pending" })])).toMatchObject({ stale: 1 });
    expect((await store.listLatest(scope))[0].revision).toBe(3);
    for (const [revision, approval] of [[4, "pending"], [5, "revoked"], [6, "tombstone"]] as const) {
      await ingestVerifiedSyntheticEvents(store, source, [event(`change-${revision}`, revision, { approval, ...(approval === "tombstone" ? { text: "" } : {}) })]);
      expect((await store.listLatest(scope)).map(record => [record.revision, record.approval])).toEqual([[revision, approval]]);
    }
  });

  it("retains older immutable versions so later conflicts cannot hide below the latest revision", async () => {
    const { path, store } = await fixture();
    await ingestVerifiedSyntheticEvents(store, source, [event("latest", 3)]);
    expect(await ingestVerifiedSyntheticEvents(store, source, [event("late-old", 1)])).toMatchObject({ stale: 1 });
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect((await restarted.snapshot()).records.map(record => record.revision).sort()).toEqual([1, 3]);
    await expect(ingestVerifiedSyntheticEvents(restarted, source, [event("conflicting-old", 1, { text: "changed old version" })])).rejects.toMatchObject({ code: "record_revision_conflict" });
    expect((await restarted.listLatest(scope))[0].revision).toBe(3);
  });

  it("rejects reused event IDs with different payloads and conflicting record revisions", async () => {
    const { path, store } = await fixture();
    await applySyncPage(store, page([event()]));
    const before = await readFile(path, "utf8");
    await expect(ingestVerifiedSyntheticEvents(store, source, [event("event-1", 2)])).rejects.toMatchObject({ code: "event_payload_conflict" });
    await expect(ingestVerifiedSyntheticEvents(store, source, [event("different-event", 1, { text: "conflicting text" })])).rejects.toMatchObject({ code: "record_revision_conflict" });
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("rolls back a whole page and its checkpoint when a later event conflicts", async () => {
    const { path, store } = await fixture();
    await applySyncPage(store, page([event()], 10));
    await expect(applySyncPage(store, page([event("new-note", 1, { id: "note-2" }, 11), event("conflict", 1, { text: "conflict" }, 12)], 20, 10))).rejects.toMatchObject({ code: "record_revision_conflict" });
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect(await getResumePosition(restarted, source, 0)).toEqual({ highWatermark: 10, fromPosition: 10 });
    expect((await restarted.listLatest(scope)).map(record => record.id)).toEqual(["note-1"]);
    expect((await restarted.snapshot()).receipts).toHaveLength(1);
  });

  it("leaves both records and checkpoints intact if durable commit fails", async () => {
    const { path, store } = await fixture();
    await applySyncPage(store, page([event()], 10));
    const failing = new JsonFixtureKnowledgeStore(path, { faultBeforeCommit() { throw new Error("injected fixture commit failure"); } });
    await expect(applySyncPage(failing, page([event("revision-2", 2, {}, 11)], 20, 10))).rejects.toThrow("fixture commit failure");
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect((await restarted.listLatest(scope))[0].revision).toBe(1);
    expect((await getResumePosition(restarted, source)).highWatermark).toBe(10);
    await applySyncPage(restarted, page([event("revision-2", 2, {}, 11)], 20, 10));
    expect((await restarted.listLatest(scope))[0].revision).toBe(2);
  });

  it("reconciles late newer revisions without advancing or rewinding the high-water mark", async () => {
    const { path, store } = await fixture();
    await applySyncPage(store, page([event()], 20));
    expect(await reconcileLateEvents(store, source, [event("late", 2, {}, 5)])).toMatchObject({ applied: 1 });
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect((await restarted.listLatest(scope))[0].revision).toBe(2);
    expect(await getResumePosition(restarted, source, 3)).toEqual({ highWatermark: 20, fromPosition: 17 });
    await expect(reconcileLateEvents(restarted, source, [event("future", 3, {}, 21)])).rejects.toMatchObject({ code: "page_position_invalid" });
  });

  it("rejects incomplete pages, cursor gaps, out-of-page positions and cross-scope records", async () => {
    const { store } = await fixture();
    await expect(applySyncPage(store, { ...page([event()]), complete: false })).rejects.toThrow();
    await expect(applySyncPage(store, page([event("gap", 1, {}, 11)], 20, 10))).rejects.toMatchObject({ code: "checkpoint_gap" });
    await expect(applySyncPage(store, page([event("outside", 1, {}, 11)], 10))).rejects.toMatchObject({ code: "page_position_invalid" });
    for (const changes of [{ tenantId: "tenant-b" }, { workspaceId: "workspace-b" }, { sourceId: "other-account" }]) {
      await expect(applySyncPage(store, page([event("cross-scope", 1, changes)]))).rejects.toMatchObject({ code: "scope_mismatch" });
    }
    expect((await store.snapshot()).records).toHaveLength(0);
  });

  it("keeps same record/event IDs isolated by tenant, workspace and source", async () => {
    const { store } = await fixture();
    const otherSource = { ...source, tenantId: "tenant-b" };
    await applySyncPage(store, page([event()]));
    await applySyncPage(store, page([event("event-1", 9, otherSource)], 10, 0, otherSource));
    expect((await store.listLatest(scope)).map(record => record.revision)).toEqual([1]);
    expect((await store.listLatest({ ...scope, tenantId: "tenant-b" })).map(record => record.revision)).toEqual([9]);
    expect(await store.listLatest({ ...scope, workspaceId: "workspace-b" })).toEqual([]);
    expect((await getResumePosition(store, { ...source, sourceId: "another-account" })).highWatermark).toBe(0);
  });

  it("rejects unverified/raw payloads and invalid record authority fields before persisting", async () => {
    const { store } = await fixture();
    const invalid = [
      { ...event(), rawProviderPayload: { token: "must-not-persist" } },
      { ...event(), verification: { kind: "synthetic_fixture", verified: false, fixtureId: "fixture" } },
      event("bad-revision", 1.5),
      event("bad-scope", 1, { access: { scope: "personal", ownerActorId: "", allowedActorIds: [] } }),
      event("bad-link", 1, { provenance: { sourceUrl: "https://user:secret@fixture.test", sourceRevision: "1", link: "https://fixture.test/item" } }),
      event("bad-tombstone", 1, { approval: "tombstone", text: "must be blank" }),
    ];
    for (const input of invalid) await expect(ingestVerifiedSyntheticEvents(store, source, [input])).rejects.toThrow();
    expect((await store.snapshot()).records).toHaveLength(0);
  });

  it("persists retry attempts, exponential backoff and dead letters across restarts", async () => {
    const { path, store } = await fixture();
    await applySyncPage(store, page([event()]));
    const conflictingPage = page([event("event-1", 2)]);
    await enqueueRetry(store, { id: "retry-conflict", page: conflictingPage, now: 1000, maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1000 });
    expect(await runDueRetries(store, { now: 1000 })).toEqual({ completed: 0, deferred: 1, deadLettered: 0 });
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect((await restarted.snapshot()).retries[0]).toMatchObject({ attempts: 1, nextAttemptAt: 1100, status: "pending", lastErrorCode: "event_payload_conflict" });
    expect(await runDueRetries(restarted, { now: 1099 })).toEqual({ completed: 0, deferred: 0, deadLettered: 0 });
    await runDueRetries(restarted, { now: 1100 });
    expect((await new JsonFixtureKnowledgeStore(path).snapshot()).retries[0]).toMatchObject({ attempts: 2, nextAttemptAt: 1300 });
    expect(await runDueRetries(new JsonFixtureKnowledgeStore(path), { now: 1300 })).toEqual({ completed: 0, deferred: 0, deadLettered: 1 });
    expect((await new JsonFixtureKnowledgeStore(path).snapshot()).retries[0]).toMatchObject({ attempts: 3, status: "dead_letter" });
    expect((await restarted.listLatest(scope))[0].revision).toBe(1);
  });

  it("atomically removes successful retry jobs with records/checkpoints and replays enqueue safely", async () => {
    const { path, store } = await fixture();
    const input = { id: "retry-1", page: page([event()]), now: 1000 };
    await enqueueRetry(store, input);
    await enqueueRetry(new JsonFixtureKnowledgeStore(path), input);
    expect((await store.snapshot()).retries).toHaveLength(1);
    expect(await runDueRetries(new JsonFixtureKnowledgeStore(path), { now: 1000 })).toEqual({ completed: 1, deferred: 0, deadLettered: 0 });
    const restarted = new JsonFixtureKnowledgeStore(path);
    expect((await restarted.snapshot()).retries).toHaveLength(0);
    expect((await restarted.listLatest(scope))[0].revision).toBe(1);
    expect((await getResumePosition(restarted, source)).highWatermark).toBe(10);
  });

  it("fails closed on corrupt snapshots and duplicate record/receipt/checkpoint/retry keys", async () => {
    const { path, store } = await fixture();
    await applySyncPage(store, page([event()]));
    await enqueueRetry(store, { id: "pending-retry", page: page([event()]), now: 1000 });
    const valid = await store.snapshot();
    const malformed = [
      { ...valid, records: [...valid.records, { ...valid.records[0], approval: "revoked" as const }] },
      { ...valid, receipts: [...valid.receipts, valid.receipts[0]] },
      { ...valid, checkpoints: [...valid.checkpoints, valid.checkpoints[0]] },
      { ...valid, retries: [...valid.retries, valid.retries[0]] },
    ];
    for (const snapshot of malformed) {
      expect(() => knowledgeSnapshotSchema.parse(snapshot)).toThrow("duplicate_knowledge_snapshot_key");
      expect(() => latestRecords(snapshot, scope)).toThrow("duplicate_knowledge_snapshot_key");
      await writeFile(path, JSON.stringify(snapshot));
      await expect(new JsonFixtureKnowledgeStore(path).listLatest(scope)).rejects.toThrow("duplicate_knowledge_snapshot_key");
    }
    await writeFile(path, "{invalid JSON");
    await expect(new JsonFixtureKnowledgeStore(path).listLatest(scope)).rejects.toThrow();
  });

  it("isolates concurrent fixture adapters sharing a snapshot path", async () => {
    const { path, store } = await fixture();
    const another = new JsonFixtureKnowledgeStore(path);
    await Promise.all([
      ingestVerifiedSyntheticEvents(store, source, [event("first", 1, { id: "first" })]),
      ingestVerifiedSyntheticEvents(another, source, [event("second", 1, { id: "second" })]),
    ]);
    expect((await new JsonFixtureKnowledgeStore(path).listLatest(scope)).map(record => record.id).sort()).toEqual(["first", "second"]);
  });
});
