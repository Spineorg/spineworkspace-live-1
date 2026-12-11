/** Real SQLite with migrations103+109; canonical fencing is proved separately on PostgreSQL. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkRetryDatabase, sqliteAvailable } from "./work-retry-test-fixtures";
import {
  drainWorkRetryOutbox,
  persistWorkRetryIntent,
  markWorkRetrySucceeded,
  WORK_RETRY_MAX_ATTEMPTS,
} from "./work-retry-outbox";
import { WorkCanonicalWriter } from "./work-continuity-writer";

const work = {
  work_id: "work-a",
  tenant_id: "tenant-a",
  work_type: "review",
  title: "First",
  objective: "Recover",
  owner_id: "person-a",
  initiator: "person-a",
  current_holder: "person-a",
};
const localSuite = sqliteAvailable ? describe : describe.skip;
localSuite("revisioned Work retry outbox", () => {
  let fixture: ReturnType<typeof createWorkRetryDatabase>;
  beforeEach(() => {
    fixture = createWorkRetryDatabase();
  });
  afterEach(() => {
    fixture.database.close();
  });

  it("creates immutable increasing intents for successive mutations after success", async () => {
    const first = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      work.work_id,
      work.tenant_id,
      work
    );
    await markWorkRetrySucceeded(fixture.d1, first.id);
    const second = await persistWorkRetryIntent(fixture.d1, "work", work.work_id, work.tenant_id, {
      ...work,
      title: "Second",
    });
    expect(second.id).not.toBe(first.id);
    expect(second.revision).toBeGreaterThan(first.revision);
    const rows = fixture.database
      .prepare("SELECT * FROM pipeline_work_retry_events ORDER BY revision")
      .all();
    expect(rows.map((row: any) => row.status)).toEqual(["succeeded", "pending"]);
    expect(rows.map((row: any) => JSON.parse(row.payload).title)).toEqual(["First", "Second"]);
  });

  it("rolls back the revision allocation when persisting its intent fails", async () => {
    fixture.database.exec(
      "CREATE TRIGGER reject_intent BEFORE INSERT ON pipeline_work_retry_events BEGIN SELECT RAISE(ABORT, 'fixture rejection'); END"
    );
    await expect(
      persistWorkRetryIntent(fixture.d1, "work", work.work_id, work.tenant_id, work)
    ).rejects.toThrow("fixture rejection");
    expect(
      fixture.database.prepare("SELECT COUNT(*) n FROM pipeline_work_write_revisions").get().n
    ).toBe(0);
    expect(
      fixture.database.prepare("SELECT COUNT(*) n FROM pipeline_work_retry_events").get().n
    ).toBe(0);
  });

  it("persists the immutable payload before canonical failure and keeps it replayable", async () => {
    const result = await new WorkCanonicalWriter(async () => {
      throw new Error("Neon unavailable");
    }, fixture.d1).write(work);
    expect(result).toMatchObject({ success: false, retry_persisted: true });
    expect(
      fixture.database.prepare("SELECT status, attempts FROM pipeline_work_retry_events").get()
    ).toMatchObject({ status: "pending", attempts: 1 });
  });

  it("replays the original revision without allocating or changing the payload", async () => {
    const intent = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      work.work_id,
      work.tenant_id,
      work
    );
    const result = await drainWorkRetryOutbox(fixture.d1, async (type, payload, replay) => {
      expect(type).toBe("work");
      expect(payload).toEqual(work);
      expect(replay).toMatchObject(intent);
      return { success: true };
    });
    expect(result).toEqual({ replayed: 1, failed: 0, exhausted: 0, superseded: 0, quarantined: 0 });
    expect(
      fixture.database.prepare("SELECT COUNT(*) n FROM pipeline_work_write_revisions").get().n
    ).toBe(1);
    expect(
      (
        await drainWorkRetryOutbox(fixture.d1, async () => {
          throw new Error("must not replay success");
        })
      ).replayed
    ).toBe(0);
  });

  it("never reuses another tenant's intent for a colliding record ID", async () => {
    const first = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      work.work_id,
      work.tenant_id,
      work
    );
    const before = fixture.database
      .prepare("SELECT * FROM pipeline_work_retry_events WHERE id = ?")
      .get(first.id);
    const second = await persistWorkRetryIntent(fixture.d1, "work", work.work_id, "tenant-b", {
      ...work,
      tenant_id: "tenant-b",
    });
    expect(second.id).not.toBe(first.id);
    expect(
      fixture.database
        .prepare("SELECT * FROM pipeline_work_retry_events WHERE id = ?")
        .get(first.id)
    ).toEqual(before);
  });

  it("rejects mismatched replay authority before any canonical query", async () => {
    const intent = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      work.work_id,
      work.tenant_id,
      work
    );
    const writer = new WorkCanonicalWriter(async () => {
      throw new Error("must not query");
    });
    await expect(writer.write({ ...work, tenant_id: "tenant-b" }, intent)).rejects.toThrow(
      "work_retry_ownership_conflict"
    );
  });

  it("rejects a corrupted payload tenant before dispatching replay", async () => {
    await persistWorkRetryIntent(fixture.d1, "work", work.work_id, work.tenant_id, {
      ...work,
      tenant_id: "tenant-b",
    });
    let called = false;
    const result = await drainWorkRetryOutbox(fixture.d1, async () => {
      called = true;
      return { success: true };
    });
    expect(called).toBe(false);
    expect(result.failed).toBe(1);
    expect(
      fixture.database.prepare("SELECT last_error FROM pipeline_work_retry_events").get().last_error
    ).toBe("work_retry_ownership_conflict");
  });

  it("records supersession without claiming replay success", async () => {
    await persistWorkRetryIntent(fixture.d1, "work", work.work_id, work.tenant_id, work);
    const result = await drainWorkRetryOutbox(fixture.d1, async () => ({
      success: false,
      superseded: true,
    }));
    expect(result).toEqual({ replayed: 0, failed: 0, exhausted: 0, superseded: 1, quarantined: 0 });
    expect(
      fixture.database.prepare("SELECT status, succeeded_at FROM pipeline_work_retry_events").get()
    ).toMatchObject({ status: "superseded", succeeded_at: null });
  });

  it("exhausts only the scoped tenant and does not attempt already exhausted writes", async () => {
    await persistWorkRetryIntent(fixture.d1, "work", work.work_id, work.tenant_id, work);
    await persistWorkRetryIntent(fixture.d1, "work", "work-b", "tenant-b", {
      ...work,
      work_id: "work-b",
      tenant_id: "tenant-b",
    });
    fixture.database
      .prepare("UPDATE pipeline_work_retry_events SET attempts = ?")
      .run(WORK_RETRY_MAX_ATTEMPTS);
    const before = fixture.database
      .prepare("SELECT * FROM pipeline_work_retry_events WHERE tenant_id = 'tenant-b'")
      .get();
    let called = false;
    const result = await drainWorkRetryOutbox(
      fixture.d1,
      async () => {
        called = true;
        return { success: true };
      },
      { tenantId: "tenant-a" }
    );
    expect(called).toBe(false);
    expect(result.exhausted).toBe(1);
    expect(
      fixture.database
        .prepare("SELECT * FROM pipeline_work_retry_events WHERE tenant_id = 'tenant-b'")
        .get()
    ).toEqual(before);
  });

  it("records an in-flight confirmed success even when another failed attempt exhausted its retry", async () => {
    const intent = await persistWorkRetryIntent(
      fixture.d1,
      "work",
      work.work_id,
      work.tenant_id,
      work
    );
    fixture.database
      .prepare(
        "UPDATE pipeline_work_retry_events SET status = 'exhausted', attempts = ? WHERE id = ?"
      )
      .run(WORK_RETRY_MAX_ATTEMPTS, intent.id);
    await markWorkRetrySucceeded(fixture.d1, intent.id);
    expect(
      fixture.database
        .prepare("SELECT status FROM pipeline_work_retry_events WHERE id = ?")
        .get(intent.id).status
    ).toBe("succeeded");
  });

  it("quarantines legacy intents created during rolling publication within the requested tenant", async () => {
    for (const tenant of ["tenant-a", "tenant-b"]) {
      fixture.database
        .prepare(
          `INSERT INTO pipeline_work_retry_events(id,tenant_id,record_type,record_id,payload,created_at)
        VALUES(?,?,'work','old',?,'now')`
        )
        .run(tenant, tenant, JSON.stringify({ ...work, tenant_id: tenant }));
    }
    const result = await drainWorkRetryOutbox(
      fixture.d1,
      async () => {
        throw new Error("legacy must not replay");
      },
      { tenantId: "tenant-a" }
    );
    expect(result.quarantined).toBe(1);
    expect(
      fixture.database
        .prepare("SELECT status FROM pipeline_work_retry_events WHERE tenant_id = 'tenant-a'")
        .get().status
    ).toBe("requires_review");
    expect(
      fixture.database
        .prepare("SELECT status FROM pipeline_work_retry_events WHERE tenant_id = 'tenant-b'")
        .get().status
    ).toBe("pending");
  });

  it("preserves legacy evidence but quarantines unfenced pending payloads", () => {
    const legacy = createWorkRetryDatabase(false);
    try {
      legacy.database
        .prepare(
          `INSERT INTO pipeline_work_retry_events(id,tenant_id,record_type,record_id,payload,created_at)
        VALUES('work:old','tenant-a','work','old',?, '2026-10-27')`
        )
        .run(JSON.stringify(work));
      legacy.migrate();
      const row = legacy.database.prepare("SELECT * FROM pipeline_work_retry_events").get();
      expect(row).toMatchObject({
        id: "work:old",
        payload: JSON.stringify(work),
        revision: 0,
        status: "requires_review",
        last_error: "legacy_unfenced_intent",
      });
    } finally {
      legacy.database.close();
    }
  });
});
