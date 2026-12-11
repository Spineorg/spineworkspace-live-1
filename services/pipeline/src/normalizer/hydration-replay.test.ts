import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hubSpotCompanyCacheId } from "@spineworkspace/capability";
import { CanonicalSpineWriter, type CanonicalWriteResult } from "../canonical/canonical-writer";
import { handleHydrationCoverage } from "../hydration-coverage";
import { writeToEntityCache } from "../index";
import normalizer, { type Env, type PipelineMessage } from "./index";

vi.mock("../canonical/sql-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../canonical/sql-client")>()),
  createCanonicalSql: async () => Object.assign(async () => [], { transaction: async () => [] }),
}));

const tenantId = "tenant-hydration";
const workspaceId = "workspace-hydration";
const bindingId = `nango:hubspot:${tenantId}`;
const bindingRevision = "2026-11-11T08:00:00.000Z";
const observedAt = "2026-11-11T08:01:00.000Z";
const committedAt = "2026-11-11T08:02:00.000Z";
const recordId = hubSpotCompanyCacheId(tenantId, "123");
const inputEvent = { id: "a".repeat(64), hash: "b".repeat(64), workspaceId };
const admission: CanonicalWriteResult = {
  success: true,
  canonical_id: "account:hubspot:123",
  entity_type: "Account",
  version: 1,
  relationships_created: 0,
  neon_written: true,
  d1_written: false,
  input_event_id: inputEvent.id,
  intake_receipt_verified: true,
  input_event_replayed: false,
  canonical_committed_at: committedAt,
  canonical_data: { id: "123", name: "Fixture company" },
  canonical_hydration: { workspaceId, bindingId, bindingRevision, observedAt },
};

function fixture() {
  const sql = new DatabaseSync(":memory:");
  for (const file of [
    "0003_entity_spine.sql",
    "0013_domain_data_tenant_id.sql",
    "0016_workspace_hydration_evidence.sql",
    "0017_pipeline_console.sql",
    "0018_canonical_cache_handoffs.sql",
  ]) {
    sql.exec(readFileSync(new NodeURL(`../../migrations/${file}`, import.meta.url), "utf8"));
  }
  sql.exec(`CREATE TABLE tenant_connections (id TEXT, tenant_id TEXT, workspace_id TEXT,
    last_checked_at TEXT, updated_at TEXT, provider TEXT, connector_id TEXT, connection_type TEXT,
    authorization_status TEXT, status TEXT, granted_scopes TEXT)`);
  sql
    .prepare(
      `INSERT INTO tenant_connections VALUES (?, ?, ?, ?, ?, 'hubspot', 'hubspot',
    'oauth2', 'active', 'healthy', '["crm.objects.companies.read"]')`
    )
    .run(bindingId, tenantId, workspaceId, bindingRevision, bindingRevision);
  const failure: { batch: boolean; beforeCacheBatch?: () => Promise<void> } = { batch: false };
  const db = {
    prepare(query: string) {
      const normalized = query.replace(/\?\d+/g, "?");
      let values: SQLInputValue[] = [];
      const statement = {
        query,
        bind(...args: SQLInputValue[]) {
          values = args;
          return statement;
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(sql.prepare(normalized).run(...values).changes) },
          };
        },
        async first() {
          return sql.prepare(normalized).get(...values) ?? null;
        },
        async all() {
          return { success: true, results: sql.prepare(normalized).all(...values) };
        },
      };
      return statement;
    },
    async batch(statements: { query: string; run(): Promise<unknown> }[]) {
      if (
        failure.beforeCacheBatch &&
        statements.some((statement) => statement.query.includes("INSERT INTO grow_data"))
      ) {
        const before = failure.beforeCacheBatch;
        failure.beforeCacheBatch = undefined;
        await before();
      }
      sql.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        if (
          failure.batch &&
          statements.some((statement) => statement.query.includes("INSERT INTO grow_data"))
        ) {
          failure.batch = false;
          throw new Error("fixture cache transaction failure");
        }
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const kv = { put: vi.fn(async () => {}), delete: vi.fn(async () => {}) };
  const env = {
    CACHE_DB: db,
    CACHE: kv,
    DATABASE_URL: "postgresql://fixture.invalid/test",
    ENABLE_SIGNALS: "false",
    PIPELINE_QUEUE: { send: vi.fn() },
    DLQ_QUEUE: { send: vi.fn() },
    KNOWLEDGE_QUEUE: { send: vi.fn() },
    INTELLIGENCE_QUEUE: { send: vi.fn() },
    ACCELERATOR_QUEUE: { send: vi.fn() },
  } as unknown as Env;
  return { sql, db, kv, env, failure };
}

function message(): PipelineMessage {
  return {
    stage: "sectorize",
    tenant_id: tenantId,
    source: "hubspot",
    source_type: "connector_sync",
    payload: { id: "123", name: "Fixture company", _entity_type: "account", _source_id: "123" },
    metadata: {
      trace_id: "fixture-hydration",
      attempt: 0,
      received_at: observedAt,
      extracted_at: observedAt,
      workspace_id: workspaceId,
      intake_event_id: inputEvent.id,
      intake_event_hash: inputEvent.hash,
      workspace_hydration: { workspaceId, bindingId, bindingRevision },
    },
  };
}
async function deliver(env: Env, body = message()) {
  const item = {
    id: "fixture-delivery",
    attempts: 1,
    timestamp: new Date(),
    body,
    ack: vi.fn(),
    retry: vi.fn(),
  };
  await normalizer.queue(
    { queue: "fixture-pipeline", messages: [item], ackAll: vi.fn(), retryAll: vi.fn() },
    env
  );
  return item;
}
async function coverage(db: D1Database) {
  const params = new URLSearchParams({
    tenantId,
    workspaceId,
    bindingId,
    notBefore: bindingRevision,
  });
  return (
    await handleHydrationCoverage(
      new Request(`https://pipeline/internal/hydration?${params}`, {
        headers: { "x-service-secret": "fixture-only" },
      }),
      db,
      "fixture-only"
    )
  ).json();
}

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-11T09:00:00.000Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  f.sql.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("admitted hydration cache handoff replay", () => {
  it.each(["equal-time-equal-data", "equal-time-new-data", "reversed-time"])(
    "orders canonical versions instead of clocks for %s",
    async (scenario) => {
      const second = {
        ...admission,
        version: 2,
        input_event_id: "c".repeat(64),
        canonical_committed_at:
          scenario === "reversed-time" ? "2026-11-11T08:01:40.000Z" : committedAt,
        canonical_data: {
          id: "123",
          name: scenario === "equal-time-equal-data" ? "Fixture company" : "Newer company",
        },
        canonical_hydration: {
          workspaceId,
          bindingId,
          bindingRevision,
          observedAt: "2026-11-11T08:01:30.000Z",
        },
      };
      vi.spyOn(CanonicalSpineWriter.prototype, "write")
        .mockResolvedValueOnce(admission)
        .mockResolvedValueOnce(second)
        .mockResolvedValue({ ...admission, input_event_replayed: true });
      expect((await deliver(f.env)).ack).toHaveBeenCalledOnce();
      const body = message();
      body.metadata.intake_event_id = second.input_event_id;
      body.metadata.extracted_at = second.canonical_hydration.observedAt;
      expect((await deliver(f.env, body)).ack).toHaveBeenCalledOnce();
      const row = f.sql.prepare("SELECT * FROM grow_data").get();
      const evidence = f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get();
      expect(row).toMatchObject({
        name: second.canonical_data.name,
        updated_at: second.canonical_committed_at,
      });
      expect(
        f.sql.prepare("SELECT canonical_version FROM pipeline_entity_cache_handoffs").get()
          ?.canonical_version
      ).toBe(2);
      expect((await deliver(f.env)).ack).toHaveBeenCalledOnce();
      expect(f.sql.prepare("SELECT * FROM grow_data").get()).toEqual(row);
      expect(f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get()).toEqual(evidence);
      expect(await coverage(f.db)).toMatchObject({
        evidence: { freshnessAt: second.canonical_hydration.observedAt },
      });
    }
  );

  it("does not rewrite newer hydration after losing the prepared version CAS", async () => {
    const writer = vi
      .spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce(admission);
    expect((await deliver(f.env)).ack).toHaveBeenCalledOnce();
    const second = {
      ...admission,
      version: 2,
      input_event_id: "c".repeat(64),
      canonical_hydration: {
        workspaceId,
        bindingId,
        bindingRevision,
        observedAt: "2026-11-11T08:01:15.000Z",
      },
    };
    const third = {
      ...admission,
      version: 3,
      input_event_id: "d".repeat(64),
      canonical_hydration: {
        workspaceId,
        bindingId,
        bindingRevision,
        observedAt: "2026-11-11T08:01:30.000Z",
      },
    };
    writer.mockResolvedValueOnce(second).mockResolvedValueOnce(third);
    const secondBody = message();
    secondBody.metadata.intake_event_id = second.input_event_id;
    secondBody.metadata.extracted_at = second.canonical_hydration.observedAt;
    f.failure.beforeCacheBatch = async () => {
      const thirdBody = message();
      thirdBody.metadata.intake_event_id = third.input_event_id;
      thirdBody.metadata.extracted_at = third.canonical_hydration.observedAt;
      expect((await deliver(f.env, thirdBody)).ack).toHaveBeenCalledOnce();
    };
    expect((await deliver(f.env, secondBody)).ack).toHaveBeenCalledOnce();
    expect(
      f.sql.prepare("SELECT canonical_version, event_id FROM pipeline_entity_cache_handoffs").get()
    ).toEqual({ canonical_version: 3, event_id: third.input_event_id });
    expect(await coverage(f.db)).toMatchObject({
      evidence: { freshnessAt: third.canonical_hydration.observedAt },
    });
  });

  it.each(["unmarked", "diverged"])(
    "never certifies or replaces an existing %s legacy row",
    async (state) => {
      vi.spyOn(CanonicalSpineWriter.prototype, "write")
        .mockResolvedValueOnce(admission)
        .mockResolvedValue({ ...admission, input_event_replayed: true });
      if (state === "diverged") expect((await deliver(f.env)).ack).toHaveBeenCalledOnce();
      await writeToEntityCache(f.db, f.env.CACHE!, {
        id: recordId,
        tenant_id: tenantId,
        type: "account",
        source_tool: "hubspot",
        source_id: "123",
        data: { id: "123", name: "Legacy contents" },
        updated_at: "2026-11-11T08:05:00.000Z",
      });
      const replay = await deliver(f.env);
      expect(replay.retry).toHaveBeenCalledOnce();
      expect(replay.ack).not.toHaveBeenCalled();
      expect(f.sql.prepare("SELECT name FROM grow_data").get()?.name).toBe("Legacy contents");
      expect(await coverage(f.db)).toMatchObject({ evidence: null });
    }
  );

  it("fences a legacy row change between preparation and the atomic handoff", async () => {
    const writer = vi
      .spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce(admission);
    expect((await deliver(f.env)).ack).toHaveBeenCalledOnce();
    writer.mockResolvedValue({ ...admission, version: 2, input_event_id: "c".repeat(64) });
    f.failure.beforeCacheBatch = async () => {
      await writeToEntityCache(f.db, f.env.CACHE!, {
        id: recordId,
        tenant_id: tenantId,
        type: "account",
        source_tool: "hubspot",
        source_id: "123",
        data: { id: "123", name: "Concurrent legacy" },
        updated_at: "2026-11-11T08:05:00.000Z",
      });
    };
    const body = message();
    body.metadata.intake_event_id = "c".repeat(64);
    const delivery = await deliver(f.env, body);
    expect(delivery.retry).toHaveBeenCalledOnce();
    expect(delivery.ack).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT name FROM grow_data").get()?.name).toBe("Concurrent legacy");
    expect(
      f.sql.prepare("SELECT canonical_version FROM pipeline_entity_cache_handoffs").get()
        ?.canonical_version
    ).toBe(1);
    expect(await coverage(f.db)).toMatchObject({ evidence: null });
  });

  it("repairs an atomic D1 failure after canonical admission before acknowledging replay", async () => {
    const writer = vi
      .spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce(admission)
      .mockResolvedValue({ ...admission, input_event_replayed: true });
    f.failure.batch = true;
    const first = await deliver(f.env);
    expect(first.retry).toHaveBeenCalledOnce();
    expect(first.ack).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT count(*) AS n FROM grow_data").get()?.n).toBe(0);
    expect(f.sql.prepare("SELECT count(*) AS n FROM workspace_hydration_evidence").get()?.n).toBe(
      0
    );

    const replay = await deliver(f.env);
    expect(replay.ack).toHaveBeenCalledOnce();
    expect(replay.retry).not.toHaveBeenCalled();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(
      f.sql.prepare("SELECT name, updated_at FROM grow_data WHERE id = ?").get(recordId)
    ).toEqual({ name: "Fixture company", updated_at: committedAt });
    expect(await coverage(f.db)).toMatchObject({ evidence: { freshnessAt: observedAt } });
    expect(f.env.KNOWLEDGE_QUEUE?.send).not.toHaveBeenCalled();
    expect(f.env.INTELLIGENCE_QUEUE.send).not.toHaveBeenCalled();
    expect(f.kv.put).not.toHaveBeenCalled();
    expect(f.kv.delete).toHaveBeenCalledOnce();
  });

  it("repairs lost cache acknowledgement without refreshing the row or hydration observation", async () => {
    vi.spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce(admission)
      .mockResolvedValue({ ...admission, input_event_replayed: true });
    f.kv.delete.mockRejectedValueOnce(new Error("fixture KV acknowledgement unavailable"));
    const first = await deliver(f.env);
    expect(first.retry).toHaveBeenCalledOnce();
    expect(first.ack).not.toHaveBeenCalled();
    const retained = f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get();
    expect(retained).toMatchObject({ observed_at: observedAt, record_updated_at: committedAt });

    vi.setSystemTime(new Date("2026-11-11T10:00:00.000Z"));
    const replay = await deliver(f.env);
    expect(replay.ack).toHaveBeenCalledOnce();
    expect(replay.retry).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get()).toEqual(retained);
    expect(await coverage(f.db)).toMatchObject({
      evidence: {
        freshnessAt: observedAt,
        expiresAt: "2026-11-12T08:01:00.000Z",
      },
    });
    expect(f.env.KNOWLEDGE_QUEUE?.send).not.toHaveBeenCalled();
    expect(f.kv.put).not.toHaveBeenCalled();
    expect(f.kv.delete).toHaveBeenCalledTimes(2);
  });

  it("never replaces a newer committed cache row or its evidence with an old replay", async () => {
    const newer = {
      ...admission,
      version: 2,
      input_event_id: "c".repeat(64),
      canonical_committed_at: "2026-11-11T08:04:00.000Z",
      canonical_data: { id: "123", name: "Newer company" },
      canonical_hydration: {
        workspaceId,
        bindingId,
        bindingRevision,
        observedAt: "2026-11-11T08:03:00.000Z",
      },
    };
    const writer = vi
      .spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce(newer)
      .mockResolvedValue({ ...admission, input_event_replayed: true });
    const body = message();
    body.payload.name = "Newer company";
    body.metadata.extracted_at = "2026-11-11T08:03:00.000Z";
    body.metadata.intake_event_id = newer.input_event_id;
    expect((await deliver(f.env, body)).ack).toHaveBeenCalledOnce();
    const retainedRow = f.sql.prepare("SELECT * FROM grow_data").get();
    const retainedEvidence = f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get();
    vi.mocked(f.env.KNOWLEDGE_QUEUE!.send).mockClear();
    const replay = await deliver(f.env);
    expect(replay.ack).toHaveBeenCalledOnce();
    expect(replay.retry).not.toHaveBeenCalled();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(f.sql.prepare("SELECT * FROM grow_data").get()).toEqual(retainedRow);
    expect(f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get()).toEqual(
      retainedEvidence
    );
    expect(await coverage(f.db)).toMatchObject({
      evidence: { freshnessAt: body.metadata.extracted_at },
    });
    expect(f.env.KNOWLEDGE_QUEUE?.send).not.toHaveBeenCalled();
    expect(f.kv.put).not.toHaveBeenCalled();
  });

  it("replaces an older cache row with the retained canonical event on replay", async () => {
    const older = {
      ...admission,
      input_event_id: "c".repeat(64),
      canonical_committed_at: bindingRevision,
      canonical_data: { id: "123", name: "Old company" },
      canonical_hydration: { workspaceId, bindingId, bindingRevision, observedAt: bindingRevision },
    };
    vi.spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce(older)
      .mockResolvedValue({ ...admission, version: 2, input_event_replayed: true });
    const body = message();
    body.payload.name = "Old company";
    body.metadata.intake_event_id = older.input_event_id;
    body.metadata.extracted_at = bindingRevision;
    expect((await deliver(f.env, body)).ack).toHaveBeenCalledOnce();
    vi.mocked(f.env.KNOWLEDGE_QUEUE!.send).mockClear();
    expect((await deliver(f.env)).ack).toHaveBeenCalledOnce();
    expect(f.sql.prepare("SELECT name, updated_at FROM grow_data").get()).toEqual({
      name: "Fixture company",
      updated_at: committedAt,
    });
    expect(await coverage(f.db)).toMatchObject({ evidence: { freshnessAt: observedAt } });
    expect(f.env.KNOWLEDGE_QUEUE?.send).not.toHaveBeenCalled();
  });

  it("fails closed on conflicting contents for the same canonical version", async () => {
    vi.spyOn(CanonicalSpineWriter.prototype, "write")
      .mockResolvedValueOnce({
        ...admission,
        canonical_data: { id: "123", name: "Conflicting company" },
      })
      .mockResolvedValue({ ...admission, input_event_replayed: true });
    const body = message();
    body.payload.name = "Conflicting company";
    expect((await deliver(f.env, body)).ack).toHaveBeenCalledOnce();
    const retained = f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get();
    const replay = await deliver(f.env);
    expect(replay.retry).toHaveBeenCalledOnce();
    expect(replay.ack).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT name FROM grow_data").get()?.name).toBe("Conflicting company");
    expect(f.sql.prepare("SELECT * FROM workspace_hydration_evidence").get()).toEqual(retained);
  });

  it("does not acknowledge a replay while the required cache transaction still fails", async () => {
    vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({
      ...admission,
      input_event_replayed: true,
    });
    f.failure.batch = true;
    const replay = await deliver(f.env);
    expect(replay.retry).toHaveBeenCalledOnce();
    expect(replay.ack).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT count(*) AS n FROM grow_data").get()?.n).toBe(0);
    expect(f.sql.prepare("SELECT count(*) AS n FROM workspace_hydration_evidence").get()?.n).toBe(
      0
    );
    expect(f.kv.put).not.toHaveBeenCalled();
    expect(f.kv.delete).not.toHaveBeenCalled();
  });

  it("does not replace an unrelated tenant row even if an inconsistent ID collides", async () => {
    f.sql
      .prepare(
        `INSERT INTO grow_data (id, tenant_id, type, name, data, source_tool, source_id, created_at, updated_at)
      VALUES (?, 'other-tenant', 'account', 'Other company', '{}', 'hubspot', '123', ?, ?)`
      )
      .run(recordId, bindingRevision, bindingRevision);
    vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({
      ...admission,
      input_event_replayed: true,
    });
    const replay = await deliver(f.env);
    expect(replay.retry).toHaveBeenCalledOnce();
    expect(replay.ack).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT tenant_id, name FROM grow_data").get()).toEqual({
      tenant_id: "other-tenant",
      name: "Other company",
    });
    expect(f.sql.prepare("SELECT count(*) AS n FROM workspace_hydration_evidence").get()?.n).toBe(
      0
    );
  });

  it("repairs from retained canonical contents rather than changed replay input", async () => {
    vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({
      ...admission,
      input_event_replayed: true,
    });
    const altered = message();
    altered.payload.name = "Uncommitted changed contents";
    expect((await deliver(f.env, altered)).ack).toHaveBeenCalledOnce();
    expect(f.sql.prepare("SELECT name, data FROM grow_data").get()).toEqual({
      name: "Fixture company",
      data: JSON.stringify(admission.canonical_data),
    });
    expect(await coverage(f.db)).toMatchObject({ evidence: { freshnessAt: observedAt } });
  });

  it.each(["observation", "binding", "missing-proof"])(
    "never relabels hydration with changed or unproven %s",
    async (change) => {
      vi.spyOn(CanonicalSpineWriter.prototype, "write").mockResolvedValue({
        ...admission,
        input_event_replayed: true,
        ...(change === "missing-proof" ? { canonical_hydration: undefined } : {}),
      });
      const altered = message();
      if (change === "observation") altered.metadata.extracted_at = "2026-11-11T08:59:00.000Z";
      if (change === "binding")
        altered.metadata.workspace_hydration!.bindingRevision = "2026-11-11T08:00:30.000Z";
      const delivery = await deliver(f.env, altered);
      expect(delivery.retry).toHaveBeenCalledOnce();
      expect(delivery.ack).not.toHaveBeenCalled();
      expect(f.sql.prepare("SELECT count(*) AS n FROM grow_data").get()?.n).toBe(0);
      expect(await coverage(f.db)).toMatchObject({ evidence: null });
    }
  );
});
