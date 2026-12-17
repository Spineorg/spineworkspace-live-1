/**
 * Simulates the Next.js BFF hop: browser session token → HTTP fetch → gateway Worker.
 * Uses a real Node HTTP listener wrapping gateway.fetch (not in-process fetch only).
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import gateway from "./index";

const { proxy, createNangoClientMock } = vi.hoisted(() => ({
  proxy: vi.fn(),
  createNangoClientMock: vi.fn(),
}));

vi.mock("./lib/nango-client", () => ({
  createNangoClient: createNangoClientMock,
}));

vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: (hyperdrive: unknown) => {
    if (!hyperdrive) return null;
    return async () => ({
      id: "uuid-mock",
      canonicalId: "mock",
      version: 1,
      deduplicated: false,
    });
  },
}));

import { projectionCacheKeysForWorkbenchClosure } from "./workbench-hermes-closure";
import {
  GOVERNED_TEST_RSA_JWK,
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  buildGovernedSalesforceProposal,
  createGovernedApproveDb,
  governedActor,
  mintGovernedGatewayJwt,
  startGovernedGatewayHttpServer,
  type GovernedGatewayHttpServer,
} from "./test/governed-workbench-harness";

let gatewayJwt = "";
let gatewayServer: GovernedGatewayHttpServer;
let hopProvider: ReturnType<typeof buildGovernedChainServices>["provider"];
let hopExecution: Awaited<ReturnType<typeof buildGovernedSalesforceProposal>>["execution"];
let hopCacheDeletes: string[] = [];

beforeAll(async () => {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  gatewayJwt = await mintGovernedGatewayJwt();
});

describe("Workbench BFF HTTP hop (session Bearer → gateway listener)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    proxy.mockResolvedValue({ id: "nango-should-not-run" });
    createNangoClientMock.mockReturnValue({ proxy });

    if (gatewayServer) {
      await gatewayServer.close();
    }

    const { execution, ...proposal } = await buildGovernedSalesforceProposal("wcp-bff-hop", {
      eventId: "evt-bff-hop",
    });
    hopExecution = execution;
    const { db } = createGovernedApproveDb(proposal);
    const { provider, govern, hermes } = buildGovernedChainServices();
    hopProvider = provider;
    hopCacheDeletes = [];
    const cache = {
      delete: vi.fn(async (key: string) => {
        hopCacheDeletes.push(key);
      }),
    };
    const gatewayEnv = buildGovernedGatewayEnv(db, govern, hermes, cache);
    gatewayServer = await startGovernedGatewayHttpServer(gatewayEnv, gateway.fetch.bind(gateway));
  });

  it("HTTP client approve reaches Govern → Hermes through TCP hop with JWT (BFF parity)", async () => {
    const response = await fetch(
      `${gatewayServer.baseUrl}/api/v1/workbench/capability-plans/wcp-bff-hop/approve`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gatewayJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmation: "approve" }),
      }
    );

    const raw = await response.text();
    const body = JSON.parse(raw) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(response.status).toBe(200);
    expect(body.status).toBe("reconciled");
    expect(body.reconciled).toBe(true);
    expect(body.verification?.state).toBe("reconciled");
    expect(proxy).not.toHaveBeenCalled();
    expect(hopProvider.dispatches).toHaveLength(1);

    const expectedKeys = projectionCacheKeysForWorkbenchClosure(
      governedActor,
      hopExecution.activeContext.route,
      hopExecution.capabilityId,
      hopExecution.activeContext.entityId
    );
    expect([...hopCacheDeletes].sort()).toEqual([...expectedKeys].sort());
  });
});
