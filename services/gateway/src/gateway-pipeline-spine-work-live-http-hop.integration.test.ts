/**
 * Optional live Neon — TCP HTTP hop → gateway listener → PIPELINE → work readback.
 * BFF-shaped client fetch with real DATABASE_URL (Customer Zero dev Neon).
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

describe.skipIf(!liveDatabaseUrl)("Live Gateway HTTP hop → Pipeline work (DATABASE_URL)", () => {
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

  it("HTTP POST work upserts spine.work_records and readbacks title", async () => {
    const tenantId = process.env.FULL_STACK_WIRING_TENANT_ID ?? governedTenantId;
    const workId = `work_gw_http_live_${Date.now()}`;
    const title = "Gateway HTTP hop live probe";

    const response = await fetch(`${gatewayServer!.baseUrl}/api/v1/pipeline/v1/spine/work`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${gatewayJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        work: {
          work_id: workId,
          work_type: "task",
          title,
          objective: title,
          owner_id: "act_live_probe",
          initiator: "full-stack-wiring-probe",
          current_holder: "act_live_probe",
          status: "ready",
        },
      }),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { success?: boolean };
    expect(body.success).toBe(true);

    const sql = neon(liveDatabaseUrl!);
    const rows = await sql`
      SELECT work_id, title, status, tenant_id
      FROM spine.work_records
      WHERE work_id = ${workId} AND tenant_id = ${tenantId}
      LIMIT 1
    `;
    expect(rows.length).toBe(1);
    expect(rows[0]?.title).toBe(title);
    expect(rows[0]?.status).toBe("ready");
  });
});
