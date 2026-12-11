/**
 * Pipeline handler → canonical Signal write (G-19)
 *
 * Proves POST /v1/spine/signal/canonical matches the Workbench Notifications BFF
 * contract ({ signal } upsert), distinct from mock gateway :8786 only.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { normalizerFetch, normalizerQueue, spineFetch } = vi.hoisted(() => ({
  normalizerFetch: vi.fn(() => new Response("normalizer ok")),
  normalizerQueue: vi.fn(() => Promise.resolve()),
  spineFetch: vi.fn(() => new Response("spine ok")),
}));

vi.mock("./normalizer/index", () => ({
  default: { fetch: normalizerFetch, queue: normalizerQueue },
}));

vi.mock("./spine/index", () => ({
  default: { fetch: spineFetch },
  getSpineTarget: vi.fn(() => null),
  resolveEntityType: vi.fn((value: string) => value),
  getMatchingTypesForQuery: vi.fn(() => []),
  getDomainForType: vi.fn(() => "general"),
  extractTypedFields: vi.fn(() => ({})),
}));

const sqlCalls: string[] = [];
vi.mock("@neondatabase/serverless", () => ({
  neon: () => {
    const handler = (strings: TemplateStringsArray, ..._values: unknown[]) => {
      sqlCalls.push(strings.join("?").replace(/\s+/g, " ").trim());
      return Promise.resolve([] as any[]);
    };
    return handler as any;
  },
}));

import pipeline from "./index";

const ctx: ExecutionContext = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;

function makeEnv() {
  return {
    DATABASE_URL: "postgres://mock",
    CACHE_DB: {
      prepare: () => ({ bind: () => ({ run: async () => ({}) }) }),
    },
    CACHE: { put: async () => undefined },
    CANONICAL_SPINE_DB: undefined,
  } as any;
}

describe("Pipeline handler: canonical Signal write (G-19)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlCalls.length = 0;
  });

  it("POST /v1/spine/signal/canonical upserts spine.signal_records (Notifications BFF contract)", async () => {
    const req = new Request("http://pipeline/v1/spine/signal/canonical", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        signal: {
          signal_id: "sig-notify-ack-probe",
          tenant_id: "ignored",
          signal_type: "renewal_attention",
          domain: "Customer Success",
          severity: "high",
          status: "acknowledged",
          priority: "medium",
        },
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success?: boolean; signal_id?: string; via?: string };
    expect(body.success).toBe(true);
    expect(body.signal_id).toBeTruthy();
    expect(body.via).toBe("signal-canonical-writer");
    expect(sqlCalls.some((q) => q.includes("spine.signal_records"))).toBe(true);
  });

  it("POST /api/v1/pipeline/v1/spine/signal/canonical (Gateway path) hits canonical Signal route", async () => {
    const req = new Request("http://pipeline/api/v1/pipeline/v1/spine/signal/canonical", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        signal: {
          signal_id: "sig-gateway-prefix-probe",
          signal_type: "renewal_attention",
          domain: "Customer Success",
          severity: "high",
          status: "acknowledged",
        },
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);
    expect(sqlCalls.some((q) => q.includes("spine.signal_records"))).toBe(true);
  });

  it("POST /v1/spine/signal/canonical rejects missing x-tenant-id (tenant boundary guard)", async () => {
    const req = new Request("http://pipeline/v1/spine/signal/canonical", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        signal: {
          signal_id: "sig-1",
          signal_type: "test",
          severity: "low",
        },
      }),
    });
    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(401);
  });
});
