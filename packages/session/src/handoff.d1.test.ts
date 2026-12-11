import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { createHandoff, d1HandoffStore, redeemHandoff } from "./handoff";

// The D1 store's single-use guarantee is a SQL property, so it is proved against
// SQLite with the exact shipped migrations rather than a mock.
const migrations = ["285_auth_handoffs.sql", "286_auth_handoffs_credential_binding.sql"].map((name) =>
  readFileSync(new NodeURL(`../../../sql-migrations/${name}`, import.meta.url), "utf8")
);

const AUD = "https://cs.spineworkspace.com";
const NOW = 1_800_000_000;
const BINDING = "a".repeat(64);

function d1() {
  const sqlite = new DatabaseSync(":memory:");
  for (const sql of migrations) sqlite.exec(sql);
  return {
    sqlite,
    db: {
      prepare(query: string) {
        let values: SQLInputValue[] = [];
        const statement = {
          bind(...next: SQLInputValue[]) {
            values = next;
            return statement;
          },
          async run() {
            return { meta: { changes: Number(sqlite.prepare(query).run(...values).changes) } };
          },
          async first<T>() {
            return (sqlite.prepare(query).get(...values) ?? null) as T | null;
          },
        };
        return statement;
      },
    },
  };
}

let open: DatabaseSync | undefined;
afterEach(() => {
  open?.close();
  open = undefined;
});

function store() {
  const fixture = d1();
  open = fixture.sqlite;
  return { store: d1HandoffStore(fixture.db), sqlite: fixture.sqlite };
}

const record = (over: Partial<Parameters<typeof createHandoff>[0]> = {}) =>
  createHandoff({
    actorId: "u1",
    tenantId: "t1",
    workspaceId: "w1",
    audience: AUD,
    credentialBinding: BINDING,
    credentialExpiresAt: NOW + 600,
    now: NOW,
    ...over,
  });

describe("D1 handoff store", () => {
  it("persists the credential binding and redeems it once", async () => {
    const { store: handoffs } = store();
    const issued = record();
    await handoffs.issue(issued);
    const redeemed = await redeemHandoff(handoffs, {
      id: issued.id,
      audience: AUD,
      credentialBinding: BINDING,
      tenantId: "t1",
      now: NOW + 1,
      revalidate: async () => ({ ok: true }),
    });
    expect(redeemed.credentialBinding).toBe(BINDING);
    expect(redeemed.actorId).toBe("u1");
  });

  it("returns the row to exactly one of two concurrent redemptions", async () => {
    const { store: handoffs } = store();
    const issued = record();
    await handoffs.issue(issued);
    const results = await Promise.allSettled([
      redeemHandoff(handoffs, {
        id: issued.id,
        audience: AUD,
        credentialBinding: BINDING,
        tenantId: "t1",
        now: NOW + 1,
        revalidate: async () => ({ ok: true }),
      }),
      redeemHandoff(handoffs, {
        id: issued.id,
        audience: AUD,
        credentialBinding: BINDING,
        tenantId: "t1",
        now: NOW + 1,
        revalidate: async () => ({ ok: true }),
      }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  });

  it("never returns an expired row, and purges it", async () => {
    const { store: handoffs } = store();
    const issued = record();
    await handoffs.issue(issued);
    expect(await handoffs.redeem(issued.id, NOW + 61)).toBeNull();
    // An expired attempt does not consume the row; a sweep removes it.
    expect(await handoffs.purgeExpired!(NOW + 61)).toBe(1);
    expect(await handoffs.redeem(issued.id, NOW + 1)).toBeNull();
  });

  it("refuses a replay after a successful redemption", async () => {
    const { store: handoffs } = store();
    const issued = record();
    await handoffs.issue(issued);
    const input = {
      id: issued.id,
      audience: AUD,
      credentialBinding: BINDING,
      tenantId: "t1",
      now: NOW + 1,
      revalidate: async () => ({ ok: true }),
    };
    await expect(redeemHandoff(handoffs, input)).resolves.toMatchObject({ actorId: "u1" });
    await expect(redeemHandoff(handoffs, input)).rejects.toThrow(/not-found/);
  });
});
