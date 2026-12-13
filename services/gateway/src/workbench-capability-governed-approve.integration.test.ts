/**
 * Workbench HTTP approve → Govern prepare → Hermes execute (no Nango proxy).
 * Closes the gap between dispatchViaGovernedChain and routeWorkbenchCapabilityRequest.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import gateway from "./index";

const { proxy, createNangoClientMock, canonicalWrites } = vi.hoisted(() => ({
  proxy: vi.fn(),
  createNangoClientMock: vi.fn(),
  canonicalWrites: [] as Record<string, unknown>[],
}));

vi.mock("./lib/nango-client", () => ({
  createNangoClient: createNangoClientMock,
}));

vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: (hyperdrive: unknown) => {
    if (!hyperdrive) return null;
    return async (write: Record<string, unknown>) => {
      canonicalWrites.push(write);
      return { id: "uuid-mock", canonicalId: write.canonicalId, version: 1, deduplicated: false };
    };
  },
}));

import { routeWorkbenchCapabilityRequest } from "./workbench-capabilities";
import { projectionCacheKeysForWorkbenchClosure } from "./workbench-hermes-closure";
import {
  GOVERNED_TEST_RSA_JWK,
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  buildGovernedSalesforceProposal,
  createGatewayTestCtx,
  createGovernedApproveDb,
  governedActor,
  hyperdrive,
  mintGovernedGatewayJwt,
} from "./test/governed-workbench-harness";
import { SERVICE_SECRET } from "../../conformance/src/lib/chain-harness";

let gatewayJwt = "";

beforeAll(async () => {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  gatewayJwt = await mintGovernedGatewayJwt();
});

describe("Workbench capability approve (governed hot path)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canonicalWrites.length = 0;
    proxy.mockResolvedValue({ id: "nango-should-not-run" });
    createNangoClientMock.mockReturnValue({ proxy });
  });

  it("approves Salesforce update via Govern → Hermes without Nango proxy", async () => {
    const { execution, ...proposal } = await buildGovernedSalesforceProposal("wcp-governed-hot", {
      eventId: "evt-1",
    });

    const { db } = createGovernedApproveDb(proposal);
    const { provider, govern, hermes, promotionQueue, promotionCache, settleHermesWaitUntil } =
      buildGovernedChainServices();
    const cacheDeletes: string[] = [];
    const cache = {
      delete: vi.fn(async (key: string) => {
        cacheDeletes.push(key);
      }),
    };

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-governed-hot/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      {
        DB: db as never,
        SERVICE_SECRET,
        GOVERN: govern as never,
        HERMES: hermes as never,
        HYPERDRIVE: hyperdrive as never,
        CACHE: cache as never,
      },
      governedActor
    );

    const body = (await response?.json()) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(response?.status).toBe(200);
    expect(body.status).toBe("reconciled");
    expect(body.reconciled).toBe(true);
    expect(body.verification?.state).toBe("reconciled");
    expect(proxy).not.toHaveBeenCalled();
    expect(provider.dispatches).toHaveLength(1);
    const expectedKeys = projectionCacheKeysForWorkbenchClosure(
      governedActor,
      execution.activeContext.route,
      execution.capabilityId,
      execution.activeContext.entityId
    );
    expect([...cacheDeletes].sort()).toEqual([...expectedKeys].sort());
    await settleHermesWaitUntil();
    expect(promotionQueue.messages).toHaveLength(1);
    const promotionMessage = promotionQueue.messages[0] as {
      source_type?: string;
      tenant_id?: string;
      payload?: {
        plan_hash?: string;
        reconciliation_state?: string;
        observed_effects?: unknown[];
        chain?: {
          capabilityId?: string;
          entityId?: string;
          correlationId?: string;
          tenantId?: string;
        };
      };
    };
    expect(promotionMessage.source_type).toBe("execution_outcome");
    expect(promotionMessage.tenant_id).toBe(governedActor.tenantId);
    expect(promotionMessage.payload?.plan_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(promotionMessage.payload?.reconciliation_state).toBe("reconciled");
    expect(promotionMessage.payload?.observed_effects?.length).toBeGreaterThan(0);
    expect(promotionMessage.payload?.chain?.capabilityId).toBe("crm.account.update");
    expect(promotionMessage.payload?.chain?.entityId).toBe(execution.activeContext.entityId);
    expect(promotionMessage.payload?.chain?.correlationId).toBe("wcp-governed-hot");
    expect(promotionMessage.payload?.chain?.tenantId).toBe(governedActor.tenantId);
    expect(promotionCache.deleted.length).toBeGreaterThan(0);
  });

  it("approves governed Salesforce plan when Nango secret is absent (service-secret signing)", async () => {
    const { execution: _execution, ...proposal } = await buildGovernedSalesforceProposal(
      "wcp-governed-no-nango"
    );

    const { db } = createGovernedApproveDb(proposal);
    const { provider, govern, hermes, promotionQueue, promotionCache, settleHermesWaitUntil } =
      buildGovernedChainServices();

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-governed-no-nango/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      {
        DB: db as never,
        SERVICE_SECRET,
        GOVERN: govern as never,
        HERMES: hermes as never,
        HYPERDRIVE: hyperdrive as never,
        CACHE: { delete: vi.fn(async () => {}) } as never,
      },
      governedActor
    );

    expect(response?.status).toBe(200);
    expect(proxy).not.toHaveBeenCalled();
    expect(provider.dispatches).toHaveLength(1);
    await settleHermesWaitUntil();
    expect(promotionQueue.messages).toHaveLength(1);
  });

  it("HTTP gateway.fetch approves governed Salesforce plan with JWT auth (BFF target surface)", async () => {
    const { execution, ...proposal } = await buildGovernedSalesforceProposal("wcp-governed-http", {
      eventId: "evt-http",
    });

    const { db } = createGovernedApproveDb(proposal);
    const { provider, govern, hermes, promotionQueue, promotionCache, settleHermesWaitUntil } =
      buildGovernedChainServices();
    const cacheDeletes: string[] = [];
    const cache = {
      delete: vi.fn(async (key: string) => {
        cacheDeletes.push(key);
      }),
    };

    const env = buildGovernedGatewayEnv(db, govern, hermes, cache);

    const response = await gateway.fetch(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-governed-http/approve",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${gatewayJwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      env as never,
      createGatewayTestCtx()
    );

    const body = (await response.json()) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(response.status).toBe(200);
    expect(body.status).toBe("reconciled");
    expect(body.reconciled).toBe(true);
    expect(body.verification?.state).toBe("reconciled");
    expect(proxy).not.toHaveBeenCalled();
    expect(provider.dispatches).toHaveLength(1);
    const expectedKeys = projectionCacheKeysForWorkbenchClosure(
      governedActor,
      execution.activeContext.route,
      execution.capabilityId,
      execution.activeContext.entityId
    );
    expect([...cacheDeletes].sort()).toEqual([...expectedKeys].sort());
    await settleHermesWaitUntil();
    expect(promotionQueue.messages).toHaveLength(1);
  });
});
