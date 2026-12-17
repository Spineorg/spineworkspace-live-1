/**
 * TCP HTTP hop: client fetch → gateway listener → PIPELINE → canonical work write.
 * Parity with Workbench BFF forwarding Bearer + pipeline path (not in-process fetch only).
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { normalizerFetch, normalizerQueue, spineFetch, sqlCalls, workRows } = vi.hoisted(() => ({
  normalizerFetch: vi.fn(() => new Response("normalizer ok")),
  normalizerQueue: vi.fn(() => Promise.resolve()),
  spineFetch: vi.fn(() => new Response("spine ok")),
  sqlCalls: [] as string[],
  workRows: new Map<string, { work_id: string; write_revision: number; write_intent_id: string | null }>(),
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
      // Model the canonical revision readback; intent allocation and lifecycle
      // execute against the real migrated SQLite retry ledger below.
      if (sql.includes("INSERT INTO spine.work_records")) {
        workRows.set(`${values[2]}:${values[1]}`, {
          work_id: String(values[1]), write_revision: Number(values.at(-2)),
          write_intent_id: values.at(-1) as string | null,
        });
      }
      if (/SELECT work_id, write_revision, write_intent_id FROM spine\.work_records/i.test(sql)) {
        const row = workRows.get(`${values[1]}:${values[0]}`);
        return Promise.resolve(row ? [row] : []);
      }
      // Other canonical record types retain their independent fixture contract.
      if (/SELECT \w+_id FROM spine\.\w+_records/i.test(sql)) {
        return Promise.resolve([{ work_id: String(values[0] ?? "row") }] as unknown[]);
      }
      return Promise.resolve([] as unknown[]);
    };
    return handler as (...args: unknown[]) => Promise<unknown[]>;
  },
}));

import { createWorkRetryDatabase } from "../../pipeline/src/canonical/work-retry-test-fixtures";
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
const retryFixtures: ReturnType<typeof createWorkRetryDatabase>[] = [];
const pipelineContexts: ReturnType<typeof executionContext>[] = [];
async function closePipelineFixtures() {
  await Promise.all(pipelineContexts.splice(0).map(context => context.settled()));
  for (const fixture of retryFixtures.splice(0)) fixture.database.close();
}
let gatewayServer: GovernedGatewayHttpServer | undefined;

function buildPipelineBinding() {
  const pipelineWaitUntil = executionContext();
  pipelineContexts.push(pipelineWaitUntil);
  const retry = createWorkRetryDatabase();
  retryFixtures.push(retry);
  const pipelineEnv = {
    DATABASE_URL: "postgres://mock",
    CACHE_DB: {
      ...retry.d1,
      prepare(sql: string) {
        if (sql.includes("pipeline_work_")) return retry.d1.prepare(sql);
        // Unrelated cache tables are outside this canonical Work fixture.
        const statement = {
          bind(..._values: unknown[]) { return statement; },
          run: async () => ({}), first: async () => null,
          all: async () => ({ results: [] }),
        };
        return statement;
      },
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

describe("Gateway HTTP hop → Pipeline work write (BFF parity)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    sqlCalls.length = 0;
    workRows.clear();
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
    await closePipelineFixtures();
  });

  it("HTTP POST /api/v1/pipeline/v1/spine/work with Bearer reaches Pipeline work upsert", async () => {
    const response = await fetch(
      `${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/work`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          work: {
            work_id: "work-http-hop-probe",
            work_type: "task",
            title: "HTTP hop probe",
            objective: "BFF-shaped fetch",
            owner_id: "act_rep",
            initiator: "vitest",
            current_holder: "act_rep",
            status: "ready",
          },
        }),
      }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { success?: boolean; work_id?: string };
    expect(body.success).toBe(true);
    const intent = retryFixtures[0].database.prepare("SELECT * FROM pipeline_work_retry_events WHERE record_id=?").get(body.work_id);
    expect(intent).toMatchObject({ status: "succeeded", record_type: "work", tenant_id: "tenant-a" });
    expect(Number(intent.revision)).toBeGreaterThan(0);
    expect(workRows.get(`tenant-a:${body.work_id}`)).toMatchObject({ write_revision: intent.revision, write_intent_id: intent.id });
    expect(sqlCalls.some((q) => q.includes("spine.work_records"))).toBe(true);
  });

  it("HTTP hop rejects missing Bearer", async () => {
    const response = await fetch(
      `${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/work`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          work: { work_id: "w1", work_type: "task", title: "t" },
        }),
      }
    );
    expect(response.status).toBe(401);
  });

  it("HTTP hop rejects x-tenant-id mismatch vs JWT", async () => {
    const response = await fetch(
      `${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/work`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
          "x-tenant-id": "tenant-other",
        },
        body: JSON.stringify({
          work: { work_id: "w2", work_type: "task", title: "t" },
        }),
      }
    );
    expect(response.status).toBe(403);
  });
});
