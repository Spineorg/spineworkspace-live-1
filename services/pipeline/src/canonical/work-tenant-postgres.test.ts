import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CommitmentCanonicalWriter,
  ContinuityRunCanonicalWriter,
  DecisionCanonicalWriter,
  WorkCanonicalWriter,
} from "./work-continuity-writer";

// Explicitly opt in with a disposable local PostgreSQL database. Never use
// DATABASE_URL, a deployed service binding, or a customer database for this test.
import { createWorkRetryDatabase, sqliteAvailable } from "./work-retry-test-fixtures";
import { drainWorkRetryOutbox, persistWorkRetryIntent } from "./work-retry-outbox";

const databaseUrl = process.env.SPINE_LOCAL_STORAGE_TEST_DATABASE_URL;
if (
  (databaseUrl || process.env.SPINE_LOCAL_STORAGE_TEST_REQUIRED === "true") &&
  (!databaseUrl || !sqliteAvailable)
) {
  throw new Error(
    "Required Work storage proof needs the owned local PostgreSQL URL and Node 22 SQLite"
  );
}
const localSuite = databaseUrl && sqliteAvailable ? describe : describe.skip;

localSuite("canonical Work tenant isolation (local PostgreSQL)", () => {
  let client: Client;
  let fixture: ReturnType<typeof createWorkRetryDatabase>;
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.reduce(
      (text, part, index) => text + (index ? `$${index}` : "") + part,
      ""
    );
    return (await client.query(query, values)).rows;
  };
  const baseWork = {
    work_id: "work-fixture",
    tenant_id: "tenant-a",
    work_type: "review",
    title: "Owned work",
    objective: "Local isolation proof",
    owner_id: "person-a",
    initiator: "person-a",
    current_holder: "person-a",
  };

  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (
      !["postgres:", "postgresql:"].includes(target.protocol) ||
      target.hostname !== "127.0.0.1" ||
      target.pathname !== "/storage_review" ||
      target.search ||
      target.username !== "postgres" ||
      target.password ||
      process.env.SPINE_LOCAL_STORAGE_TEST_OWNED !== "true"
    ) {
      throw new Error("A disposable owned local storage_review database is required");
    }
    client = new Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    });
    await client.connect();
    await client.query(
      "CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine; CREATE TABLE IF NOT EXISTS platform.tenants(id TEXT PRIMARY KEY)"
    );
    await client.query(
      readFileSync(
        new NodeURL(
          "../../../../sql-migrations/091_spine_work_continuity_run.sql",
          import.meta.url
        ),
        "utf8"
      )
    );
    await client.query(
      readFileSync(
        new NodeURL(
          "../../../../sql-migrations/110_work_canonical_revision_fence.sql",
          import.meta.url
        ),
        "utf8"
      )
    );
  });
  beforeEach(async () => {
    fixture = createWorkRetryDatabase();
    await client.query(
      "TRUNCATE spine.continuity_runs, spine.commitment_records, spine.decision_records, spine.work_records, platform.tenants CASCADE"
    );
    await client.query("INSERT INTO platform.tenants(id) VALUES('tenant-a'),('tenant-b')");
    expect((await new WorkCanonicalWriter(sql).write(baseWork)).success).toBe(true);
  });
  afterEach(() => {
    fixture.database.close();
  });
  afterAll(async () => {
    await client?.end();
  });

  it("preserves another tenant's complete Work row on a colliding ID", async () => {
    const before = (
      await client.query("SELECT * FROM spine.work_records WHERE work_id='work-fixture'")
    ).rows[0];
    const result = await new WorkCanonicalWriter(sql).write({
      ...baseWork,
      tenant_id: "tenant-b",
      title: "Foreign replacement",
    });
    expect(result.success).toBe(false);
    expect(
      (await client.query("SELECT * FROM spine.work_records WHERE work_id='work-fixture'")).rows[0]
    ).toEqual(before);
    expect(
      (await new WorkCanonicalWriter(sql).write({ ...baseWork, title: "Authorized update" }))
        .success
    ).toBe(true);
    expect(
      (await client.query("SELECT title FROM spine.work_records WHERE work_id='work-fixture'"))
        .rows[0].title
    ).toBe("Authorized update");
  });

  it("preserves another tenant's Decision row on a colliding ID", async () => {
    const writer = new DecisionCanonicalWriter(sql);
    const record = {
      decision_id: "decision-fixture",
      tenant_id: "tenant-a",
      title: "Owned decision",
      question: "Proceed?",
      decision: "Wait",
      rationale: "Review",
      decided_by: "person-a",
      decided_at: "2026-10-28T00:00:00Z",
      status: "active",
    };
    expect((await writer.write(record)).success).toBe(true);
    const before = (await client.query("SELECT * FROM spine.decision_records")).rows[0];
    expect(
      (await writer.write({ ...record, tenant_id: "tenant-b", status: "revoked" })).success
    ).toBe(false);
    expect((await client.query("SELECT * FROM spine.decision_records")).rows[0]).toEqual(before);
    expect((await writer.write({ ...record, status: "superseded" })).success).toBe(true);
  });

  it("preserves another tenant's Commitment row on a colliding ID", async () => {
    const writer = new CommitmentCanonicalWriter(sql);
    const record = {
      commitment_id: "commitment-fixture",
      tenant_id: "tenant-a",
      statement: "Review",
      committed_by: "person-a",
      committed_to: "person-b",
      due_at: "2026-11-01T00:00:00Z",
      owner_id: "person-a",
      status: "pending",
    };
    expect((await writer.write(record)).success).toBe(true);
    const before = (await client.query("SELECT * FROM spine.commitment_records")).rows[0];
    expect(
      (await writer.write({ ...record, tenant_id: "tenant-b", status: "fulfilled" })).success
    ).toBe(false);
    expect((await client.query("SELECT * FROM spine.commitment_records")).rows[0]).toEqual(before);
    expect((await writer.write({ ...record, status: "fulfilled" })).success).toBe(true);
  });

  it("preserves another tenant's ContinuityRun row on a colliding ID", async () => {
    const writer = new ContinuityRunCanonicalWriter(sql);
    const record = {
      run_id: "run-fixture",
      tenant_id: "tenant-a",
      work_id: baseWork.work_id,
      trace_id: "trace-fixture",
      correlation_id: "correlation-fixture",
      intent_source: "human",
      intent_description: "Review",
      status: "in_progress",
    };
    expect((await writer.write(record)).success).toBe(true);
    const before = (await client.query("SELECT * FROM spine.continuity_runs")).rows[0];
    expect(
      (await writer.write({ ...record, tenant_id: "tenant-b", status: "completed" })).success
    ).toBe(false);
    expect((await client.query("SELECT * FROM spine.continuity_runs")).rows[0]).toEqual(before);
    expect((await writer.write({ ...record, status: "completed" })).success).toBe(true);
  });

  const records = [
    {
      type: "work" as const,
      Writer: WorkCanonicalWriter,
      table: "work_records",
      field: "title",
      id: "work-fixture",
      record: baseWork,
      old: "Old title",
      next: "Newest title",
    },
    {
      type: "decision" as const,
      Writer: DecisionCanonicalWriter,
      table: "decision_records",
      field: "status",
      id: "decision-fixture",
      record: {
        decision_id: "decision-fixture",
        tenant_id: "tenant-a",
        title: "Decision",
        question: "Proceed?",
        decision: "Wait",
        rationale: "Review",
        decided_by: "person-a",
        decided_at: "2026-10-28T00:00:00Z",
      },
      old: "active",
      next: "superseded",
    },
    {
      type: "commitment" as const,
      Writer: CommitmentCanonicalWriter,
      table: "commitment_records",
      field: "status",
      id: "commitment-fixture",
      record: {
        commitment_id: "commitment-fixture",
        tenant_id: "tenant-a",
        statement: "Review",
        committed_by: "person-a",
        committed_to: "person-b",
        due_at: "2026-11-01T00:00:00Z",
        owner_id: "person-a",
      },
      old: "pending",
      next: "fulfilled",
    },
    {
      type: "continuity_run" as const,
      Writer: ContinuityRunCanonicalWriter,
      table: "continuity_runs",
      field: "current_stage",
      id: "run-fixture",
      record: {
        run_id: "run-fixture",
        tenant_id: "tenant-a",
        work_id: baseWork.work_id,
        trace_id: "trace-fixture",
        correlation_id: "correlation-fixture",
        intent_source: "human",
        intent_description: "Review",
      },
      old: "intent",
      next: "execution",
    },
  ];

  for (const example of records) {
    it(`${example.type}: recovers a new failed mutation after a previous success`, async () => {
      const first = { ...example.record, [example.field]: example.old };
      const next = { ...example.record, [example.field]: example.next };
      const writer = new example.Writer(sql, fixture.d1);
      expect((await writer.write(first as never)).success).toBe(true);
      const failing = new example.Writer(async () => {
        throw new Error("offline");
      }, fixture.d1);
      expect(await failing.write(next as never)).toMatchObject({
        success: false,
        retry_persisted: true,
      });
      const queued = fixture.database
        .prepare("SELECT * FROM pipeline_work_retry_events ORDER BY revision")
        .all();
      expect(queued.map((row: any) => row.status)).toEqual(["succeeded", "pending"]);
      expect(queued[1].revision).toBeGreaterThan(queued[0].revision);
      const freshWriter = new example.Writer(sql);
      const result = await drainWorkRetryOutbox(fixture.d1, (_type, payload, intent) =>
        freshWriter.write(payload as never, intent)
      );
      expect(result).toMatchObject({ replayed: 1, failed: 0 });
      const stored = (await client.query(`SELECT * FROM spine.${example.table}`)).rows[0];
      expect(stored[example.field]).toBe(example.next);
      expect(Number(stored.write_revision)).toBe(queued[1].revision);
      expect(
        fixture.database.prepare("SELECT COUNT(*) n FROM pipeline_work_write_revisions").get().n
      ).toBe(2);
    });

    it(`${example.type}: old replay and unfenced writer cannot undo a newer successful mutation`, async () => {
      const old = { ...example.record, [example.field]: example.old };
      const next = { ...example.record, [example.field]: example.next };
      const failing = new example.Writer(async () => {
        throw new Error("offline");
      }, fixture.d1);
      expect((await failing.write(old as never)).success).toBe(false);
      expect((await new example.Writer(sql, fixture.d1).write(next as never)).success).toBe(true);
      const before = (await client.query(`SELECT * FROM spine.${example.table}`)).rows[0];
      const replayWriter = new example.Writer(sql);
      const result = await drainWorkRetryOutbox(fixture.d1, (_type, payload, intent) =>
        replayWriter.write(payload as never, intent)
      );
      expect(result).toEqual({
        replayed: 0,
        failed: 0,
        exhausted: 0,
        superseded: 1,
        quarantined: 0,
      });
      expect(await replayWriter.write(old as never)).toMatchObject({
        success: false,
        neon_written: false,
        superseded: true,
      });
      expect((await client.query(`SELECT * FROM spine.${example.table}`)).rows[0]).toEqual(before);
      // Simulate an old deployed writer that does not know the fence columns.
      await expect(
        client.query(
          `UPDATE spine.${example.table} SET ${example.field} = $1 WHERE tenant_id = 'tenant-a'`,
          [example.old]
        )
      ).rejects.toThrow("work_write_revision_must_advance");
      expect((await client.query(`SELECT * FROM spine.${example.table}`)).rows[0]).toEqual(before);
    });
  }

  it("fences an older in-flight SQL write after a newer write commits", async () => {
    let allowOld!: () => void;
    let sawOld!: () => void;
    const release = new Promise<void>((resolve) => {
      allowOld = resolve;
    });
    const started = new Promise<void>((resolve) => {
      sawOld = resolve;
    });
    const delayed = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (strings.join("").includes("INSERT INTO")) {
        sawOld();
        await release;
      }
      return sql(strings, ...values);
    };
    const older = new WorkCanonicalWriter(delayed, fixture.d1).write({
      ...baseWork,
      title: "Old in flight",
    });
    await started;
    expect(
      (
        await new WorkCanonicalWriter(sql, fixture.d1).write({
          ...baseWork,
          title: "New committed",
        })
      ).success
    ).toBe(true);
    allowOld();
    expect(await older).toMatchObject({ success: false, superseded: true });
    expect((await client.query("SELECT title FROM spine.work_records")).rows[0].title).toBe(
      "New committed"
    );
  });

  it("retries a committed but unacknowledged write without rewriting timestamps", async () => {
    const intent = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      baseWork.work_id,
      baseWork.tenant_id,
      baseWork
    );
    // Simulate process loss after Neon commit but before marking D1 succeeded.
    expect((await new WorkCanonicalWriter(sql).write(baseWork, intent)).success).toBe(true);
    const before = (await client.query("SELECT * FROM spine.work_records")).rows[0];
    const result = await drainWorkRetryOutbox(fixture.d1, (_type, payload, original) =>
      new WorkCanonicalWriter(sql).write(payload as never, original)
    );
    expect(result.replayed).toBe(1);
    expect((await client.query("SELECT * FROM spine.work_records")).rows[0]).toEqual(before);
    expect(
      fixture.database.prepare("SELECT COUNT(*) n FROM pipeline_work_write_revisions").get().n
    ).toBe(1);
  });

  it("never acknowledges an equal revision owned by a different intent", async () => {
    const intent = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      baseWork.work_id,
      baseWork.tenant_id,
      baseWork
    );
    expect((await new WorkCanonicalWriter(sql).write(baseWork, intent)).success).toBe(true);
    const result = await new WorkCanonicalWriter(sql).write(
      { ...baseWork, title: "Collision" },
      { ...intent, id: "other-intent" }
    );
    expect(result).toMatchObject({ success: false, neon_written: false });
    expect(result.error).toContain("revision not confirmed");
    expect((await client.query("SELECT title FROM spine.work_records")).rows[0].title).toBe(
      baseWork.title
    );
  });

  it("a newer stage append survives a stale full-run replay", async () => {
    const run = records[3].record;
    expect((await new ContinuityRunCanonicalWriter(sql).write(run as never)).success).toBe(true);
    await new ContinuityRunCanonicalWriter(async () => {
      throw new Error("offline");
    }, fixture.d1).write(run as never);
    expect(
      await new ContinuityRunCanonicalWriter(sql, fixture.d1).appendStage(
        "tenant-a",
        "run-fixture",
        "execution",
        "hermes",
        "started",
        undefined,
        { workId: baseWork.work_id }
      )
    ).toBe(true);
    const result = await drainWorkRetryOutbox(fixture.d1, (_type, payload, intent) =>
      new ContinuityRunCanonicalWriter(sql).write(payload as never, intent)
    );
    expect(result.superseded).toBe(1);
    const stored = (await client.query("SELECT * FROM spine.continuity_runs")).rows[0];
    expect(stored.current_stage).toBe("execution");
    expect(stored.stage_history).toHaveLength(1);
    expect(stored.stage_history[0]).toMatchObject({ stage: "execution", actor: "hermes" });
  });

  it("two concurrent drains of one stage intent append exactly once", async () => {
    expect(
      (await new ContinuityRunCanonicalWriter(sql).write(records[3].record as never)).success
    ).toBe(true);
    const transition = {
      tenant_id: "tenant-a",
      run_id: "run-fixture",
      work_id: baseWork.work_id,
      stage: "governance",
      actor: "govern",
      entered_at: "2026-10-28T01:00:00.000Z",
    };
    expect(
      (
        await new ContinuityRunCanonicalWriter(async () => {
          throw new Error("offline");
        }, fixture.d1).writeStage(transition)
      ).success
    ).toBe(false);
    const replay = (
      _type: unknown,
      payload: unknown,
      intent: Parameters<ContinuityRunCanonicalWriter["writeStage"]>[1]
    ) => new ContinuityRunCanonicalWriter(sql).writeStage(payload as never, intent);
    const [first, second] = await Promise.all([
      drainWorkRetryOutbox(fixture.d1, replay),
      drainWorkRetryOutbox(fixture.d1, replay),
    ]);
    expect(first.failed + second.failed).toBe(0);
    const stored = (await client.query("SELECT stage_history FROM spine.continuity_runs")).rows[0];
    expect(stored.stage_history).toEqual([
      { stage: "governance", actor: "govern", entered_at: transition.entered_at },
    ]);
    expect(
      fixture.database.prepare("SELECT COUNT(*) n FROM pipeline_work_write_revisions").get().n
    ).toBe(1);
  });

  it("stage retry is scoped to tenant and work and cannot undo a newer snapshot", async () => {
    const run = records[3].record;
    expect((await new ContinuityRunCanonicalWriter(sql).write(run as never)).success).toBe(true);
    const transition = {
      tenant_id: "tenant-a",
      run_id: "run-fixture",
      work_id: baseWork.work_id,
      stage: "governance",
      actor: "govern",
      entered_at: "2026-10-28T01:00:00.000Z",
    };
    await new ContinuityRunCanonicalWriter(async () => {
      throw new Error("offline");
    }, fixture.d1).writeStage(transition);
    const fresh = new ContinuityRunCanonicalWriter(sql, fixture.d1);
    expect((await fresh.write({ ...run, current_stage: "execution" } as never)).success).toBe(true);
    const before = (await client.query("SELECT * FROM spine.continuity_runs")).rows[0];
    const result = await drainWorkRetryOutbox(fixture.d1, (_type, payload, intent) =>
      new ContinuityRunCanonicalWriter(sql).writeStage(payload as never, intent)
    );
    expect(result.superseded).toBe(1);
    expect(await fresh.appendStage("tenant-b", "run-fixture", "verification", "foreign")).toBe(
      false
    );
    expect(
      await fresh.appendStage(
        "tenant-a",
        "run-fixture",
        "verification",
        "foreign-work",
        undefined,
        undefined,
        { workId: "other-work" }
      )
    ).toBe(false);
    expect((await client.query("SELECT * FROM spine.continuity_runs")).rows[0]).toEqual(before);
  });
});
