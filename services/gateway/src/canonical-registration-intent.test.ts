import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetCanonicalTenantMemoForTests,
  ensureCanonicalTenant,
} from "./canonical-registration";
import { scheduleCanonicalTenantRegistration } from "./canonical-registration-intent";

const TARGET = "hyperdrive:11111111111111111111111111111111:platform.tenants:v1";
const OTHER_TARGET = "hyperdrive:22222222222222222222222222222222:platform.tenants:v1";
const databases: DatabaseSync[] = [];
function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, metadata TEXT, updated_at TEXT)");
  raw
    .prepare("INSERT INTO tenants (id, metadata) VALUES (?, ?)")
    .run("tenant-a", JSON.stringify({ owner: "person-a" }));
  raw
    .prepare("INSERT INTO tenants (id, metadata) VALUES (?, ?)")
    .run("tenant-b", JSON.stringify({ owner: "person-b" }));
  const db = {
    prepare: (sql: string) => ({
      bind: (...params: Array<string | number | null>) => ({
        first: async () => raw.prepare(sql).get(...params) ?? null,
        run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...params).changes) } }),
      }),
    }),
  } as unknown as D1Database;
  const metadata = (tenant = "tenant-a") =>
    JSON.parse(
      (raw.prepare("SELECT metadata FROM tenants WHERE id = ?").get(tenant) as { metadata: string })
        .metadata
    );
  const tasks: Promise<unknown>[] = [];
  const waitUntil = (task: Promise<unknown>) => {
    tasks.push(task);
  };
  const binding = { connectionString: "postgres://user:transient-secret@transient-host/db" };
  return { raw, db, metadata, tasks, waitUntil, binding };
}
function deferred() {
  let resolve!: (value: { tenantId: string; created: boolean }) => void;
  const promise = new Promise<{ tenantId: string; created: boolean }>((done) => {
    resolve = done;
  });
  return { promise, resolve: () => resolve({ tenantId: "tenant-a", created: true }) };
}
beforeEach(() => {
  __resetCanonicalTenantMemoForTests();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-28T00:00:00Z"));
});
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  vi.useRealTimers();
});

describe("durable D1-first canonical registration", () => {
  it.each([null, "null"])(
    "recovers legacy nullable metadata %j without losing another tenant's data",
    async (value) => {
      const f = fixture();
      f.raw.prepare("UPDATE tenants SET metadata = ? WHERE id = 'tenant-a'").run(value);
      const registrar = vi.fn(async () => ({ tenantId: "tenant-a", created: false }));
      expect(
        await scheduleCanonicalTenantRegistration(
          f.db,
          f.binding,
          "tenant-a",
          TARGET,
          f.waitUntil,
          { registrar }
        )
      ).toBe("pending");
      await Promise.all(f.tasks);
      expect(f.metadata()).toMatchObject({ canonical_tenant_registration: { state: "completed" } });
      expect(f.metadata("tenant-b")).toEqual({ owner: "person-b" });
      expect(registrar).toHaveBeenCalledOnce();
    }
  );
  it.each(["invalid-json", "[]", '"text"'])(
    "preserves invalid nonobject metadata %s without starting registration",
    async (value) => {
      const f = fixture();
      f.raw.prepare("UPDATE tenants SET metadata = ? WHERE id = 'tenant-a'").run(value);
      const registrar = vi.fn();
      expect(
        await scheduleCanonicalTenantRegistration(
          f.db,
          f.binding,
          "tenant-a",
          TARGET,
          f.waitUntil,
          { registrar }
        )
      ).toBe("failed");
      expect(f.raw.prepare("SELECT metadata FROM tenants WHERE id = 'tenant-a'").get()).toEqual({
        metadata: value,
      });
      expect(registrar).not.toHaveBeenCalled();
    }
  );
  it("returns pending before PostgreSQL settles and persists the exact nonsecret intent", async () => {
    const f = fixture(),
      remote = deferred();
    const registrar = vi.fn(() => remote.promise);
    expect(
      await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
        registrar,
      })
    ).toBe("pending");
    expect(f.metadata()).toMatchObject({
      owner: "person-a",
      canonical_tenant_registration: { target: TARGET, state: "pending" },
    });
    expect(JSON.stringify(f.metadata())).not.toContain("transient-secret");
    expect(f.metadata("tenant-b")).toEqual({ owner: "person-b" });
    remote.resolve();
    await Promise.all(f.tasks);
    expect(f.metadata().canonical_tenant_registration.state).toBe("completed");
    expect(
      await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
        registrar,
      })
    ).toBe("registered");
    expect(registrar).toHaveBeenCalledOnce();
  });
  it("admits one concurrent claimant using the persisted metadata snapshot", async () => {
    const f = fixture(),
      remote = deferred();
    const registrar = vi.fn(() => remote.promise);
    await Promise.all(
      [1, 2].map(() =>
        scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
          registrar,
        })
      )
    );
    expect(registrar).toHaveBeenCalledOnce();
    expect(f.tasks).toHaveLength(1);
    remote.resolve();
    await Promise.all(f.tasks);
  });
  it("backs off a failed attempt and retries it on a later return visit", async () => {
    const f = fixture();
    const registrar = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ tenantId: "tenant-a", created: false });
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    await Promise.all(f.tasks);
    expect(f.metadata().canonical_tenant_registration.state).toBe("failed");
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    expect(registrar).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 30_001);
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    await Promise.all(f.tasks);
    expect(registrar).toHaveBeenCalledTimes(2);
    expect(f.metadata().canonical_tenant_registration.state).toBe("completed");
  });
  it("recovers an expired lease without letting its stale completion acknowledge the retry", async () => {
    const f = fixture(),
      first = deferred(),
      second = deferred();
    const registrar = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    vi.setSystemTime(Date.now() + 60_001);
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    const activeAttempt = f.metadata().canonical_tenant_registration.attempt;
    first.resolve();
    await f.tasks[0];
    expect(f.metadata().canonical_tenant_registration).toMatchObject({
      attempt: activeAttempt,
      state: "pending",
    });
    second.resolve();
    await f.tasks[1];
    expect(f.metadata().canonical_tenant_registration.state).toBe("completed");
  });
  it("preserves unrelated metadata updated while registration is in flight", async () => {
    const f = fixture(),
      remote = deferred();
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar: () => remote.promise,
    });
    f.raw
      .prepare("UPDATE tenants SET metadata = ? WHERE id = ?")
      .run(JSON.stringify({ ...f.metadata(), preference: "latest" }), "tenant-a");
    remote.resolve();
    await Promise.all(f.tasks);
    expect(f.metadata()).toMatchObject({
      owner: "person-a",
      preference: "latest",
      canonical_tenant_registration: { state: "completed" },
    });
  });
  it("never reuses success across a new runtime binding or changed target", async () => {
    const f = fixture();
    const registrar = vi.fn(async () => ({ tenantId: "tenant-a", created: false }));
    for (const [binding, target] of [
      [f.binding, TARGET],
      [{ ...f.binding }, TARGET],
      [f.binding, OTHER_TARGET],
    ] as const) {
      expect(
        await scheduleCanonicalTenantRegistration(f.db, binding, "tenant-a", target, f.waitUntil, {
          registrar,
        })
      ).toBe("pending");
      await Promise.all(f.tasks);
    }
    expect(registrar).toHaveBeenCalledTimes(3);
    expect(f.metadata().canonical_tenant_registration.target).toBe(OTHER_TARGET);
  });
  it("revalidates the same binding after the bounded success memo expires", async () => {
    const f = fixture();
    const registrar = vi.fn(async () => ({ tenantId: "tenant-a", created: false }));
    await ensureCanonicalTenant(
      f.binding,
      { tenantId: "tenant-a" },
      { registrar, targetRef: TARGET }
    );
    vi.setSystemTime(Date.now() + 300_001);
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    await Promise.all(f.tasks);
    expect(registrar).toHaveBeenCalledTimes(2);
  });
  it("cannot start remote work without an explicit target, existing tenant, or persisted intent", async () => {
    const f = fixture();
    const registrar = vi.fn();
    expect(
      await scheduleCanonicalTenantRegistration(
        f.db,
        f.binding,
        "tenant-a",
        undefined,
        f.waitUntil,
        { registrar }
      )
    ).toBe("unbound");
    expect(
      await scheduleCanonicalTenantRegistration(f.db, f.binding, "unknown", TARGET, f.waitUntil, {
        registrar,
      })
    ).toBe("failed");
    f.raw.exec("DROP TABLE tenants");
    expect(
      await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
        registrar,
      })
    ).toBe("failed");
    expect(registrar).not.toHaveBeenCalled();
  });
  it("keeps an unscheduled intent durable when no background lifetime is available", async () => {
    const f = fixture(),
      registrar = vi.fn(async () => ({ tenantId: "tenant-a", created: true }));
    expect(
      await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, undefined, {
        registrar,
      })
    ).toBe("pending");
    expect(registrar).not.toHaveBeenCalled();
    expect(f.metadata().canonical_tenant_registration.leaseUntil).toBe(0);
    await scheduleCanonicalTenantRegistration(f.db, f.binding, "tenant-a", TARGET, f.waitUntil, {
      registrar,
    });
    await Promise.all(f.tasks);
    expect(registrar).toHaveBeenCalledOnce();
  });
});
