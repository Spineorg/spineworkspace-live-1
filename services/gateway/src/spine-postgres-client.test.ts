import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression: the Hyperdrive client must be request-scoped. A module-level
 * cached `pg` client reused by a later Worker request hangs on cross-request
 * I/O and the runtime cancels the request (N6 compose HTML 500).
 */
const pgState = vi.hoisted(() => ({
  instances: [] as Array<{ connected: boolean; ended: boolean; config: Record<string, unknown> }>,
  connect: (() => Promise.resolve()) as () => Promise<void>,
  query: (() => Promise.resolve({ rows: [] as unknown[] })) as (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>,
}));

vi.mock("pg", () => {
  class Client {
    state: { connected: boolean; ended: boolean; config: Record<string, unknown> };
    constructor(config: Record<string, unknown>) {
      this.state = { connected: false, ended: false, config };
      pgState.instances.push(this.state);
    }
    async connect() {
      await pgState.connect();
      this.state.connected = true;
    }
    query(text: string, params?: unknown[]) {
      return pgState.query(text, params);
    }
    async end() {
      this.state.ended = true;
    }
  }
  return { Client, default: { Client } };
});

import {
  SPINE_PG_TIMEOUTS,
  SpinePgTimeoutError,
  createHyperdriveKpiRecordReader,
  createHyperdriveSpineEntityReader,
} from "./spine-postgres";

const hyperdrive = { connectionString: "postgres://user:pass@hyperdrive.local/db" };

beforeEach(() => {
  pgState.instances.length = 0;
  pgState.connect = () => Promise.resolve();
  pgState.query = () => Promise.resolve({ rows: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Hyperdrive pg client is request-scoped", () => {
  it("opens and closes a fresh client per read (never reused across requests)", async () => {
    const reader = createHyperdriveSpineEntityReader(hyperdrive);
    // Brand-new tenant: no rows is a valid answer.
    await expect(reader({ tenantId: "tenant-new", entityTypes: ["account"], limit: 50 })).resolves.toEqual([]);
    await expect(reader({ tenantId: "tenant-new", entityTypes: ["account"], limit: 50 })).resolves.toEqual([]);
    const kpis = createHyperdriveKpiRecordReader(hyperdrive);
    await expect(kpis({ tenant_id: "tenant-new", department: "CUSTOMER_SUCCESS" })).resolves.toEqual([]);

    expect(pgState.instances).toHaveLength(3);
    for (const instance of pgState.instances) {
      expect(instance.connected).toBe(true);
      expect(instance.ended).toBe(true);
      expect(instance.config).toMatchObject({
        connectionTimeoutMillis: SPINE_PG_TIMEOUTS.connectMs,
        query_timeout: SPINE_PG_TIMEOUTS.queryMs,
      });
    }
  });

  it("closes the client when the query fails", async () => {
    pgState.query = () => Promise.reject(new Error("relation does not exist"));
    const reader = createHyperdriveSpineEntityReader(hyperdrive);
    await expect(reader({ tenantId: "tenant-new", entityTypes: ["account"], limit: 5 })).rejects.toThrow(
      "relation does not exist"
    );
    expect(pgState.instances[0]?.ended).toBe(true);
  });

  it("turns a stalled connect into a thrown timeout instead of a hung promise", async () => {
    vi.useFakeTimers();
    pgState.connect = () => new Promise<void>(() => undefined);
    const reader = createHyperdriveSpineEntityReader(hyperdrive);
    const pending = reader({ tenantId: "tenant-new", entityTypes: ["account"], limit: 5 });
    const assertion = expect(pending).rejects.toBeInstanceOf(SpinePgTimeoutError);
    await vi.advanceTimersByTimeAsync(SPINE_PG_TIMEOUTS.connectMs + 1);
    await assertion;
    expect(pgState.instances[0]?.ended).toBe(true);
  });

  it("turns a stalled query into a thrown timeout", async () => {
    vi.useFakeTimers();
    pgState.query = () => new Promise(() => undefined);
    const reader = createHyperdriveSpineEntityReader(hyperdrive);
    const pending = reader({ tenantId: "tenant-new", entityTypes: ["account"], limit: 5 });
    const assertion = expect(pending).rejects.toMatchObject({ name: "SpinePgTimeoutError", phase: "query" });
    await vi.advanceTimersByTimeAsync(SPINE_PG_TIMEOUTS.queryMs + 1);
    await assertion;
  });
});
