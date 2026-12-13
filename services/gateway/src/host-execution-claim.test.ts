import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { claimHostExecution, ownedHostClaim } from "./host-execution-claim";

let sqlite: DatabaseSync;
let db: D1Database;
const now = new Date("2026-10-27T12:00:00.000Z");
const actor = { tenantId: "tenant-a", userId: "executor-a", hostAdapter: "host-a" };
const pkg = { package_id: "package-a", adapter_target: "host:host-a" };
let beforeBatch: (() => void) | undefined;

beforeEach(() => {
  beforeBatch = undefined;
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE handoff_packages (package_id TEXT PRIMARY KEY, tenant_id TEXT, adapter_target TEXT, state TEXT, expires_at TEXT, updated_at TEXT);
    CREATE TABLE handoff_state_log (id TEXT, package_id TEXT, from_state TEXT, to_state TEXT, actor TEXT, reason TEXT, occurred_at TEXT);
    CREATE TABLE tenant_integrations (tenant_id TEXT, provider_config_key TEXT, status TEXT);
    INSERT INTO handoff_packages VALUES ('package-a', 'tenant-a', 'host:host-a', 'APPROVED', '2026-10-27T13:00:00.000Z', '2026-10-27T11:00:00.000Z');
    INSERT INTO tenant_integrations VALUES ('tenant-a', 'host-a', 'active');`);
  db = {
    prepare(sql: string) {
      let values: any[] = [];
      const statement = {
        bind(...args: any[]) {
          values = args;
          return statement;
        },
        async first() {
          return sqlite.prepare(sql).get(...values) ?? null;
        },
        runSync() {
          const result = sqlite.prepare(sql).run(...values);
          return { success: true, meta: { changes: result.changes } };
        },
        async run() {
          return statement.runSync();
        },
      };
      return statement;
    },
    async batch(statements: any[]) {
      beforeBatch?.();
      beforeBatch = undefined;
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.runSync());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
});
afterEach(() => sqlite.close());

describe("durable host claim ownership", () => {
  it("admits exactly one concurrent principal and records a server claim time", async () => {
    const results = await Promise.all([
      claimHostExecution(db, actor, pkg.package_id, now),
      claimHostExecution(db, { ...actor, userId: "executor-b" }, pkg.package_id, now),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const row = sqlite.prepare("SELECT * FROM handoff_state_log").get() as any;
    expect(row).toMatchObject({
      from_state: "APPROVED",
      to_state: "EXECUTING",
      actor: "host:executor-a",
      occurred_at: now.toISOString(),
    });
    expect(sqlite.prepare("SELECT count(*) AS total FROM handoff_state_log").get()).toEqual({
      total: 1,
    });
    expect(await ownedHostClaim(db, actor, pkg)).toEqual({ occurred_at: now.toISOString() });
    expect(await ownedHostClaim(db, { ...actor, userId: "executor-b" }, pkg)).toBeNull();
  });

  it.each([
    ["2026-10-27T11:59:59.000Z", "handoff_expired"],
    ["not-a-date", "handoff_expired"],
  ])("refuses expired or malformed expiry %s", async (expires, error) => {
    sqlite.prepare("UPDATE handoff_packages SET expires_at=?").run(expires);
    expect(await claimHostExecution(db, actor, pkg.package_id, now)).toMatchObject({
      ok: false,
      error,
    });
    expect(sqlite.prepare("SELECT state FROM handoff_packages").get()).toEqual({
      state: "APPROVED",
    });
  });

  it.each(["revoked", "expired", "unavailable"])(
    "refuses a currently %s executor",
    async (status) => {
      sqlite.prepare("UPDATE tenant_integrations SET status=?").run(status);
      expect(await claimHostExecution(db, actor, pkg.package_id, now)).toMatchObject({
        ok: false,
        status: 403,
      });
    }
  );

  it("rechecks revocation inside the atomic admission write", async () => {
    beforeBatch = () => sqlite.exec("UPDATE tenant_integrations SET status='revoked'");
    expect(await claimHostExecution(db, actor, pkg.package_id, now)).toMatchObject({
      ok: false,
      error: "handoff_claim_conflict",
    });
    expect(sqlite.prepare("SELECT count(*) AS total FROM handoff_state_log").get()).toEqual({
      total: 0,
    });
  });

  it("does not claim for an operator, another host, another tenant or without approval", async () => {
    expect(
      await claimHostExecution(db, { ...actor, hostAdapter: undefined }, pkg.package_id, now)
    ).toMatchObject({ status: 403 });
    expect(
      await claimHostExecution(db, { ...actor, hostAdapter: "host-b" }, pkg.package_id, now)
    ).toMatchObject({ status: 403 });
    expect(
      await claimHostExecution(db, { ...actor, tenantId: "tenant-b" }, pkg.package_id, now)
    ).toMatchObject({ status: 404 });
    sqlite.exec("UPDATE handoff_packages SET state='PROPOSED'");
    expect(await claimHostExecution(db, actor, pkg.package_id, now)).toMatchObject({ status: 409 });
  });

  it("does not transfer outcome ownership across tenants or after executor revocation", async () => {
    expect((await claimHostExecution(db, actor, pkg.package_id, now)).ok).toBe(true);
    sqlite.exec("INSERT INTO tenant_integrations VALUES ('tenant-b','host-a','active')");
    expect(await ownedHostClaim(db, { ...actor, tenantId: "tenant-b" }, pkg)).toBeNull();
    sqlite.exec("UPDATE tenant_integrations SET status='revoked' WHERE tenant_id='tenant-a'");
    expect(await ownedHostClaim(db, actor, pkg)).toBeNull();
  });
});
