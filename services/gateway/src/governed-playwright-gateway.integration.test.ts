/**
 * Invoke + approve through HTTP listener (Playwright proxy target surface).
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

import {
  GOVERNED_TEST_RSA_JWK,
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  governedActor,
  governedSalesforceId,
  mintGovernedGatewayJwt,
  startGovernedGatewayHttpServer,
  type GovernedGatewayHttpServer,
} from "./test/governed-workbench-harness";
import { createGovernedPlaywrightLedger } from "./test/governed-playwright-ledger";

let gatewayJwt = "";
let gatewayServer: GovernedGatewayHttpServer;
let closeLedger: (() => void) | undefined;
let providerTransport: ReturnType<typeof buildGovernedChainServices>["provider"];
let cacheDeletes: string[] = [];
let promotionQueue: ReturnType<typeof buildGovernedChainServices>["promotionQueue"];
let promotionCache: ReturnType<typeof buildGovernedChainServices>["promotionCache"];
let settleHermesWaitUntil: ReturnType<typeof buildGovernedChainServices>["settleHermesWaitUntil"];

beforeAll(async () => {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  gatewayJwt = await mintGovernedGatewayJwt();
});

describe("Governed Playwright gateway (invoke → approve HTTP)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    canonicalWrites.length = 0;
    proxy.mockResolvedValue({ id: "nango-should-not-run" });
    createNangoClientMock.mockReturnValue({ proxy });

    const { db, close } = createGovernedPlaywrightLedger();
    closeLedger = close;
    const chain = buildGovernedChainServices();
    providerTransport = chain.provider;
    promotionQueue = chain.promotionQueue;
    promotionCache = chain.promotionCache;
    settleHermesWaitUntil = chain.settleHermesWaitUntil;
    const { govern, hermes } = chain;
    cacheDeletes = [];
    const gatewayEnv = buildGovernedGatewayEnv(db, govern, hermes, {
      delete: vi.fn(async (key: string) => {
        cacheDeletes.push(key);
      }),
    });
    gatewayServer = await startGovernedGatewayHttpServer(gatewayEnv, gateway.fetch.bind(gateway), {
      health: true,
    });
  });

  afterEach(async () => {
    await gatewayServer?.close();
    closeLedger?.();
  });

  it("invokes Salesforce capability and approves through Govern → Hermes (JWT)", async () => {
    const invokeResponse = await fetch(
      `${gatewayServer.baseUrl}/api/v1/workbench/capabilities/salesforce.account.update/invoke`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: {
            source: "work-region-slot",
            bindingId: "sf-update",
            projectionId: "account-success",
            industry: "Renewal",
          },
        }),
      }
    );
    const invokeBody = (await invokeResponse.json()) as {
      status?: string;
      plan?: { id?: string };
    };
    expect(invokeResponse.status).toBe(201);
    expect(invokeBody.status).toBe("pending_approval");
    const planId = invokeBody.plan?.id;
    expect(planId).toMatch(/^wcp_/);

    const savedResponse = await fetch(
      `${gatewayServer.baseUrl}/api/v1/workbench/capability-plans?capabilityId=salesforce.account.update&viewId=cs-accounts-hub&entityId=spine-acme`,
      { headers: { Authorization: `Bearer ${gatewayJwt}` } }
    );
    expect(savedResponse.status).toBe(200);
    expect(await savedResponse.json()).toMatchObject({
      scope: { tenantId: "tenant-a", workspaceId: "wsp_tenant-a", principalId: "act_rep" },
      plans: [{ id: planId, status: "pending_approval", canApprove: true, review: { industry: "Renewal" } }],
      truncated: false,
    });
    expect(providerTransport.dispatches).toHaveLength(0);

    const approveResponse = await fetch(
      `${gatewayServer.baseUrl}/api/v1/workbench/capability-plans/${encodeURIComponent(planId!)}/approve`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmation: "approve" }),
      }
    );
    const approveBody = (await approveResponse.json()) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(approveResponse.status).toBe(200);
    expect(approveBody.status).toBe("reconciled");
    expect(approveBody.reconciled).toBe(true);
    expect(approveBody.verification?.state).toBe("reconciled");
    expect(proxy).not.toHaveBeenCalled();
    expect(governedActor.tenantId).toBe("tenant-a");
    expect(providerTransport.dispatches).toHaveLength(1);
    expect(cacheDeletes.length).toBeGreaterThan(0);
    expect(cacheDeletes.some((key) => key.includes("salesforce.account.update"))).toBe(true);
    await settleHermesWaitUntil();
    expect(promotionQueue.messages).toHaveLength(1);
    expect((promotionQueue.messages[0] as { stage?: string })?.stage).toBe("normalize");
    expect(promotionCache.deleted.length).toBeGreaterThan(0);
  });
});
