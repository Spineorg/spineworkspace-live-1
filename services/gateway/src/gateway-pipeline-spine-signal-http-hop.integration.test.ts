/**
 * TCP HTTP hop: client fetch → gateway listener → PIPELINE → canonical signal write.
 * Parity with Notifications BFF forwarding Bearer + pipeline path (not in-process fetch only).
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { normalizerFetch, normalizerQueue, spineFetch, sqlCalls } = vi.hoisted(() => ({
  normalizerFetch: vi.fn(() => new Response("normalizer ok")),
  normalizerQueue: vi.fn(() => Promise.resolve()),
  spineFetch: vi.fn(() => new Response("spine ok")),
  sqlCalls: [] as string[],
}));

vi.mock("../../pipeline/src/normalizer/index", () => ({
  default: { fetch: normalizerFetch, queue: normalizerQueue },
}));

vi.mock("../../pipeline/src/spine/index", () => ({
  default: { fetch: spineFetch },
  getSpineTarget: vi.fn(() => null),
  resolveEntityType: vi.fn((value: string) => value),
  getMatchingTypesForQuery: vi.fn(() => []),
  getDomainForType: vi.fn(() => "general"),
  extractTypedFields: vi.fn(() => ({})),
}));

vi.mock("@neondatabase/serverless", () => ({
  neon: () => {
    const handler = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?").replace(/\s+/g, " ").trim();
      sqlCalls.push(sql);
      // Post-write readback verification (durable Work recovery): confirm the row.
      if (/SELECT \w+_id FROM spine\.\w+_records/i.test(sql)) {
        return Promise.resolve([{ work_id: String(values[0] ?? "row") }] as unknown[]);
      }
      return Promise.resolve([] as unknown[]);
    };
    return handler as (...args: unknown[]) => Promise<unknown[]>;
  },
}));

import gateway from "./index";
import pipelineWorker from "../../pipeline/src/index";
import { executionContext } from "../../conformance/src/lib/chain-harness";
import {
  GOVERNED_TEST_RSA_JWK,
  createGovernedWorkbenchDb,
  governedGatewayPublicJwk,
  mintGovernedGatewayJwt,
  startGovernedGatewayHttpServer,
  type GovernedGatewayHttpServer,
} from "./test/governed-workbench-harness";

let gatewayJwt = "";
let gatewayServer: GovernedGatewayHttpServer | undefined;

function buildPipelineBinding() {
  const pipelineWaitUntil = executionContext();
  const pipelineEnv = {
    DATABASE_URL: "postgresql://mock:mock@localhost.localdomain/mock",
    CACHE_DB: {
      prepare: () => ({ bind: () => ({ run: async () => ({}) }) }),
    },
    CACHE: { put: async () => undefined },
    CANONICAL_SPINE_DB: undefined,
  };
  return {
    fetch: (request: Request) =>
      pipelineWorker.fetch(request, pipelineEnv as never, pipelineWaitUntil.ctx as never),
  };
}

function buildGatewayEnv() {
  const pipeline = buildPipelineBinding();
  return {
    DB: createGovernedWorkbenchDb().db,
    CONNECTOR: { fetch: vi.fn(() => new Response("connector ok")) },
    PIPELINE: pipeline,
    INTELLIGENCE: { fetch: vi.fn(() => new Response("intelligence ok")) },
    KNOWLEDGE: { fetch: vi.fn(() => new Response("knowledge ok")) },
    BFF: { fetch: vi.fn(() => new Response("bff ok")) },
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: {
      get: vi.fn(() => Promise.resolve("0")),
      put: vi.fn(() => Promise.resolve()),
    },
    SESSIONS: {
      get: vi.fn(() => Promise.resolve(null)),
      put: vi.fn(() => Promise.resolve()),
    },
    ALLOWED_ORIGINS: "https://app.spineworkspace.com,http://localhost:3000",
    OAUTH_PRIVATE_KEY: process.env.OAUTH_PRIVATE_KEY,
    OAUTH_PUBLIC_JWK: governedGatewayPublicJwk(),
  };
}

beforeAll(async () => {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  gatewayJwt = await mintGovernedGatewayJwt();
});

describe("Gateway HTTP hop → Pipeline signal canonical write (BFF parity)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    sqlCalls.length = 0;
    if (gatewayServer) {
      await gatewayServer.close();
    }
    gatewayServer = await startGovernedGatewayHttpServer(
      buildGatewayEnv() as never,
      gateway.fetch.bind(gateway)
    );
  });

  afterEach(async () => {
    if (gatewayServer) {
      await gatewayServer.close();
      gatewayServer = undefined;
    }
  });

  it("HTTP POST /api/v1/pipeline/v1/spine/signal/canonical with Bearer reaches signal upsert", async () => {
    const response = await fetch(
      `${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/signal/canonical`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          signal: {
            signal_id: "sig-http-hop-probe",
            signal_type: "renewal_attention",
            domain: "Customer Success",
            severity: "high",
            status: "acknowledged",
            priority: "medium",
          },
        }),
      }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { success?: boolean; via?: string };
    expect(body.success).toBe(true);
    expect(body.via).toBe("signal-canonical-writer");
    expect(sqlCalls.some((q) => q.includes("spine.signal_records"))).toBe(true);
  });

  it("HTTP hop rejects missing Bearer on signal POST", async () => {
    const response = await fetch(
      `${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/signal/canonical`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signal: {
            signal_id: "sig-1",
            signal_type: "renewal_attention",
            domain: "Customer Success",
            severity: "high",
            status: "acknowledged",
            priority: "medium",
          },
        }),
      }
    );
    expect(response.status).toBe(401);
  });

  it("HTTP hop rejects x-tenant-id mismatch vs JWT on signal POST", async () => {
    const response = await fetch(
      `${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/signal/canonical`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
          "x-tenant-id": "tenant-other",
        },
        body: JSON.stringify({
          signal: {
            signal_id: "sig-2",
            signal_type: "renewal_attention",
            domain: "Customer Success",
            severity: "high",
            status: "acknowledged",
            priority: "medium",
          },
        }),
      }
    );
    expect(response.status).toBe(403);
  });
});
