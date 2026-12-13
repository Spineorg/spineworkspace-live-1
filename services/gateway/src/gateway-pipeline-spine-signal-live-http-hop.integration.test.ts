/**
 * Optional live Neon — TCP HTTP hop → gateway listener → PIPELINE → signal readback.
 */

import { neon } from "@neondatabase/serverless";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import gateway from "./index";
import pipelineWorker from "../../pipeline/src/index";
import { executionContext } from "../../conformance/src/lib/chain-harness";
import {
  GOVERNED_TEST_RSA_JWK,
  governedGatewayPublicJwk,
  governedTenantId,
  mintGovernedGatewayJwt,
  startGovernedGatewayHttpServer,
  type GovernedGatewayHttpServer,
} from "./test/governed-workbench-harness";

const liveDatabaseUrl = process.env.DATABASE_URL?.trim();

function buildLivePipelineBinding() {
  const pipelineWaitUntil = executionContext();
  const pipelineEnv = {
    DATABASE_URL: liveDatabaseUrl,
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
  const pipeline = buildLivePipelineBinding();
  return {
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

let gatewayJwt = "";
let gatewayServer: GovernedGatewayHttpServer | undefined;

describe.skipIf(!liveDatabaseUrl)("Live Gateway HTTP hop → Pipeline signal (DATABASE_URL)", () => {
  beforeAll(async () => {
    process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
    gatewayJwt = await mintGovernedGatewayJwt({
      tenantId: process.env.FULL_STACK_WIRING_TENANT_ID ?? governedTenantId,
    });
  });

  beforeEach(async () => {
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

  it("HTTP POST signal canonical upserts spine.signal_records and readbacks status", async () => {
    const tenantId = process.env.FULL_STACK_WIRING_TENANT_ID ?? governedTenantId;
    const signalId = `sig_gw_http_live_${Date.now()}`;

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
            signal_id: signalId,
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
    const body = (await response.json()) as { success?: boolean };
    expect(body.success).toBe(true);

    const sql = neon(liveDatabaseUrl!);
    const rows = await sql`
      SELECT signal_id, status, tenant_id
      FROM spine.signal_records
      WHERE signal_id = ${signalId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    expect(rows.length).toBe(1);
    expect(rows[0]?.status).toBe("acknowledged");
  });
});
