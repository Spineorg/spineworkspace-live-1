import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ instances: [] as any[], fail: "", http: vi.fn() }));
vi.mock("pg", () => ({
  Client: class {
    calls: Array<{ text: string; values?: unknown[] }> = [];
    connect = vi.fn(async () => {
      if (mock.fail === "connect") throw new Error("connect failed");
    });
    end = vi.fn(async () => {
      if (mock.fail === "end") throw new Error("end failed");
    });
    query = vi.fn(async (text: string, values?: unknown[]) => {
      this.calls.push({ text, values });
      if (mock.fail && (mock.fail === "COMMIT" ? text === "COMMIT" : text.includes(mock.fail)))
        throw new Error("query failed");
      return { rows: [{ ok: 1 }] };
    });
    constructor(readonly config: unknown) {
      mock.instances.push(this);
    }
  },
}));
vi.mock("@neondatabase/serverless", () => ({ neon: mock.http }));
import { createCanonicalSql, hasCanonicalDatabase } from "./sql-client";
import pipeline from "../index";

const env = { HYPERDRIVE: { connectionString: "postgres://fixture:fixture@hyperdrive.local/db" } };
beforeEach(() => {
  mock.instances.length = 0;
  mock.fail = "";
  mock.http.mockReset();
});

it("keeps tagged queries lazy and executes a parameterized transaction on one TCP connection", async () => {
  const sql = await createCanonicalSql(env);
  const first = sql`INSERT INTO example VALUES (${"quote' ; DROP TABLE example"})`;
  const second = sql`UPDATE example SET value=${2}`;
  expect(mock.instances).toHaveLength(0);
  await sql.transaction([first, second], { isolationLevel: "ReadCommitted" });
  expect(mock.http).not.toHaveBeenCalled();
  expect(mock.instances).toHaveLength(1);
  const client = mock.instances[0];
  expect(client.calls).toEqual([
    { text: "BEGIN ISOLATION LEVEL READ COMMITTED" },
    { text: "INSERT INTO example VALUES ($1)", values: ["quote' ; DROP TABLE example"] },
    { text: "UPDATE example SET value=$1", values: [2] },
    { text: "COMMIT" },
  ]);
  expect(client.end).toHaveBeenCalledOnce();
});

it("rolls back failed transactions and closes the connection", async () => {
  const sql = await createCanonicalSql(env);
  mock.fail = "FAIL_QUERY";
  await expect(sql.transaction([sql`SELECT 1`, sql`FAIL_QUERY`])).rejects.toThrow("query failed");
  expect(mock.instances[0].calls.map((c: any) => c.text)).toEqual([
    "BEGIN ISOLATION LEVEL READ COMMITTED",
    "SELECT 1",
    "FAIL_QUERY",
    "ROLLBACK",
  ]);
  expect(mock.instances[0].end).toHaveBeenCalledOnce();
});

it("closes failed connections and executes an ordinary query only once", async () => {
  const sql = await createCanonicalSql(env);
  const query = sql`SELECT ${1}`;
  await Promise.all([query, query]);
  expect(mock.instances).toHaveLength(1);
  expect(mock.instances[0].end).toHaveBeenCalledOnce();
  mock.fail = "connect";
  await expect(sql`SELECT 2`).rejects.toThrow("connect failed");
  expect(mock.instances[1].end).toHaveBeenCalledOnce();
});

it("rejects foreign, duplicate and already executed batch entries before opening a connection", async () => {
  const sql = await createCanonicalSql(env);
  const q = sql`SELECT 1`;
  await expect(sql.transaction([q, q])).rejects.toThrow("fresh_queries");
  await expect(sql.transaction([Promise.resolve([])])).rejects.toThrow("fresh_queries");
  expect(mock.instances).toHaveLength(0);
  await q;
  await expect(sql.transaction([q])).rejects.toThrow("fresh_queries");
  expect(mock.instances).toHaveLength(1);
});

it("uses Neon HTTP only for an explicitly configured direct URL", async () => {
  const direct = vi.fn();
  mock.http.mockReturnValue(direct);
  expect(
    await createCanonicalSql({ DATABASE_URL: { get: async () => "postgres://direct.example/db" } })
  ).toBe(direct);
  expect(mock.http).toHaveBeenCalledWith("postgres://direct.example/db");
  expect(hasCanonicalDatabase(env)).toBe(true);
  await expect(createCanonicalSql({})).rejects.toThrow("not_configured");
});

it("admits a Hyperdrive-only KPI read through the actual Pipeline handler", async () => {
  const response = await pipeline.fetch(
    new Request("https://pipeline/v1/spine/kpis", {
      headers: { "cf-worker": "fixture", "x-tenant-id": "tenant-a" },
    }),
    env as never,
    {} as never
  );
  // Route assertions below intentionally prove the transport, not only config detection.
  expect(response.status).toBe(200);
  expect(mock.http).not.toHaveBeenCalled();
  expect(mock.instances.length).toBeGreaterThan(0);
  expect(mock.instances.every((c) => c.end.mock.calls.length === 1)).toBe(true);
  expect(mock.instances[0].calls[0].values).toContain("tenant-a");
});

it("rolls back a failed commit and does not turn cleanup failure into a query failure", async () => {
  const sql = await createCanonicalSql(env);
  mock.fail = "COMMIT";
  await expect(sql.transaction([sql`SELECT 1`])).rejects.toThrow("query failed");
  expect(mock.instances[0].calls.at(-1).text).toBe("ROLLBACK");
  expect(mock.instances[0].end).toHaveBeenCalledOnce();
  mock.fail = "end";
  await expect(sql`SELECT 2`).resolves.toEqual([{ ok: 1 }]);
});
