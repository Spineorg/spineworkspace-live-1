/** Real persisted policy lookup via SQLite; malformed authority never selects defaults. */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { D1PolicySource, type D1Like } from "./d1-stores";
import { policySnapshot } from "./governance";

describe("D1 persisted policy authority", () => {
  let raw: DatabaseSync;
  let source: D1PolicySource;
  beforeEach(() => {
    raw = new DatabaseSync(":memory:");
    raw.exec(
      "CREATE TABLE governance_policy_snapshots(tenant_id TEXT,snapshot_json TEXT,created_at TEXT,id TEXT DEFAULT 'fixture')"
    );
    const db = {
      prepare(sql: string) {
        let params: SQLInputValue[] = [];
        const stmt = {
          bind(...values: SQLInputValue[]) {
            params = values;
            return stmt;
          },
          async first() {
            return raw.prepare(sql).get(...params) ?? null;
          },
        };
        return stmt;
      },
    } as unknown as D1Like;
    source = new D1PolicySource(db);
  });
  afterEach(() => raw.close());
  const save = (value: unknown) =>
    raw
      .prepare("INSERT INTO governance_policy_snapshots(tenant_id,snapshot_json,created_at) VALUES ('t1',?,'2026-10-27')")
      .run(typeof value === "string" ? value : JSON.stringify(value));
  it("keeps platform defaults when no policy record exists", async () => {
    expect(await source.snapshotFor("t1")).toEqual(policySnapshot("t1"));
  });
  it("loads complete tenant policy and freezes nested authority lists", async () => {
    save(policySnapshot("t1", { blockedCapabilityIds: ["email.send"], decisionTtlSeconds: 60 }));
    const snapshot = await source.snapshotFor("t1");
    expect(snapshot.blockedCapabilityIds).toEqual(["email.send"]);
    expect(snapshot.decisionTtlSeconds).toBe(60);
    expect(Object.isFrozen(snapshot.blockedCapabilityIds)).toBe(true);
  });
  it.each(["", "   ", "{broken", "null", "[]", '"text"', "0", "false", "{}"])(
    "refuses malformed persisted snapshot %j",
    async (value) => {
      save(value);
      await expect(source.snapshotFor("t1")).rejects.toThrow("Invalid persisted governance policy");
    }
  );
  it.each([
    { tenantId: "t2" },
    { id: "" },
    { version: 0 },
    { approvalRiskThreshold: "none" },
    { blockedRiskThreshold: "never" },
    { approvalReversibilities: ["anything"] },
    { blockedCapabilityIds: null },
    { blockedCapabilityIds: "email.send" },
    { requiredPermissions: [false] },
    { approverRoles: [""] },
    { evidenceRequirements: {} },
    { delegatedCapabilityIds: [null] },
    { decisionTtlSeconds: 0 },
    { decisionTtlSeconds: -1 },
    { decisionTtlSeconds: 1.5 },
    { decisionTtlSeconds: "900" },
    { blockedCapabiltyIds: ["email.send"] },
  ])("refuses invalid shape/authority %j", async (change) => {
    save({ ...policySnapshot("t1"), ...change });
    await expect(source.snapshotFor("t1")).rejects.toThrow("Invalid persisted governance policy");
  });
  it("does not consult another tenant's valid policy to recover a corrupt own record", async () => {
    save("broken");
    raw
      .prepare("INSERT INTO governance_policy_snapshots(tenant_id,snapshot_json,created_at) VALUES ('t2',?,'2026-10-28')")
      .run(JSON.stringify(policySnapshot("t2")));
    await expect(source.snapshotFor("t1")).rejects.toThrow();
    expect((await source.snapshotFor("t2")).tenantId).toBe("t2");
  });
  it("propagates database unavailability instead of defaulting", async () => {
    raw.exec("DROP TABLE governance_policy_snapshots");
    await expect(source.snapshotFor("t1")).rejects.toThrow();
  });
  it("selects the same policy on tied timestamps using its stable ID", async () => {
    raw.prepare("INSERT INTO governance_policy_snapshots VALUES ('t1',?,'2026-10-27','a')")
      .run(JSON.stringify(policySnapshot("t1", { id: "a", decisionTtlSeconds: 60 })));
    raw.prepare("INSERT INTO governance_policy_snapshots VALUES ('t1',?,'2026-10-27','z')")
      .run(JSON.stringify(policySnapshot("t1", { id: "z", decisionTtlSeconds: 120 })));
    expect((await source.snapshotFor("t1")).id).toBe("z");
  });
});
