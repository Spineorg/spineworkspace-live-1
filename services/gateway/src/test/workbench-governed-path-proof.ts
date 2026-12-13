/**
 * Executable Workbench governed-path proof — shared by gateway and web BFF tests.
 * Maps to: Browser → BFF → Gateway → Govern → Hermes → Capability → Provider → Reconcile → Projection.
 */

import { expect, type Mock } from "vitest";
import gateway from "../index";
import { projectionCacheKeysForWorkbenchClosure } from "../workbench-hermes-closure";
import { routeWorkbenchCapabilityRequest } from "../workbench-capabilities";
import {
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  buildGovernedSalesforceProposal,
  createGatewayTestCtx,
  createGovernedApproveDb,
  governedActor,
  mintGovernedGatewayJwt,
  startGovernedGatewayHttpServer,
  type GovernedGatewayHttpServer,
  type GovernedSalesforceExecution,
} from "./governed-workbench-harness";
import { SERVICE_SECRET } from "../../../conformance/src/lib/chain-harness";

/** Ordered spine layers this proof is intended to cover (dev/test harness). */
export const WORKBENCH_GOVERNED_PATH_LAYERS = [
  "browser",
  "workbench_bff",
  "gateway",
  "govern",
  "hermes",
  "connector_capability",
  "provider",
  "reconcile",
  "workbench_projection",
] as const;

export type WorkbenchGovernedPathLayer = (typeof WORKBENCH_GOVERNED_PATH_LAYERS)[number];

export type GovernedPathTrace = {
  governPaths: string[];
  hermesPaths: string[];
};

export type GovernedPathProofContext = {
  planId: string;
  execution: GovernedSalesforceExecution;
  jwt: string;
  trace: GovernedPathTrace;
  provider: ReturnType<typeof buildGovernedChainServices>["provider"];
  promotionQueue: ReturnType<typeof buildGovernedChainServices>["promotionQueue"];
  promotionCache: ReturnType<typeof buildGovernedChainServices>["promotionCache"];
  settleHermesWaitUntil: () => Promise<void>;
  gatewayEnv: ReturnType<typeof buildGovernedGatewayEnv>;
  nangoProxy: Mock;
  cacheDeletes: string[];
};

export async function setupGovernedPathProof(
  planId: string,
  options: { eventId?: string; nangoProxy: Mock; cacheDelete?: Mock }
): Promise<GovernedPathProofContext> {
  const { execution, ...proposal } = await buildGovernedSalesforceProposal(planId, {
    eventId: options.eventId ?? `evt-${planId}`,
  });
  const { db } = createGovernedApproveDb(proposal);
  const chain = buildGovernedChainServices();
  const trace: GovernedPathTrace = { governPaths: [], hermesPaths: [] };

  const govern = {
    fetch: (request: Request) => {
      trace.governPaths.push(new URL(request.url).pathname);
      return chain.govern.fetch(request);
    },
  };
  const hermes = {
    fetch: (request: Request) => {
      trace.hermesPaths.push(new URL(request.url).pathname);
      return chain.hermes.fetch(request);
    },
  };

  const cacheDeletes: string[] = [];
  const cache = {
    delete:
      options.cacheDelete ??
      (async (key: string) => {
        cacheDeletes.push(key);
      }),
  };

  const jwt = await mintGovernedGatewayJwt();
  const gatewayEnv = buildGovernedGatewayEnv(db, govern, hermes, cache);

  return {
    planId,
    execution,
    jwt,
    trace,
    provider: chain.provider,
    promotionQueue: chain.promotionQueue,
    promotionCache: chain.promotionCache,
    settleHermesWaitUntil: chain.settleHermesWaitUntil,
    gatewayEnv,
    nangoProxy: options.nangoProxy,
    cacheDeletes,
  };
}

export type GovernedApproveBody = {
  status?: string;
  reconciled?: boolean;
  acknowledged?: boolean;
  verification?: { state?: string; verified_at?: string | null; verifiedAt?: string };
  error?: string;
};

export async function approveViaGatewayHttp(
  ctx: GovernedPathProofContext,
  authorization: string
): Promise<{ response: Response; body: GovernedApproveBody }> {
  const response = await gateway.fetch(
    new Request(
      `https://app.spineworkspace.com/api/v1/workbench/capability-plans/${ctx.planId}/approve`,
      {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
          "x-correlation-id": ctx.planId,
        },
        body: JSON.stringify({ confirmation: "approve" }),
      }
    ),
    ctx.gatewayEnv as never,
    createGatewayTestCtx()
  );
  const body = (await response.json()) as GovernedApproveBody;
  return { response, body };
}

export async function approveViaGatewayRoute(
  ctx: GovernedPathProofContext
): Promise<{ response: Response | undefined; body: GovernedApproveBody }> {
  const response = await routeWorkbenchCapabilityRequest(
    new Request(
      `https://app.spineworkspace.com/api/v1/workbench/capability-plans/${ctx.planId}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-correlation-id": ctx.planId,
        },
        body: JSON.stringify({ confirmation: "approve" }),
      }
    ),
    {
      DB: ctx.gatewayEnv.DB as never,
      SERVICE_SECRET,
      GOVERN: ctx.gatewayEnv.GOVERN as never,
      HERMES: ctx.gatewayEnv.HERMES as never,
      HYPERDRIVE: ctx.gatewayEnv.HYPERDRIVE as never,
      CACHE: ctx.gatewayEnv.CACHE as never,
    },
    governedActor
  );
  const body = (response ? await response.json() : {}) as GovernedApproveBody;
  return { response: response ?? undefined, body };
}

export type GovernedPathProofExpectations = {
  /** When false, expect tenant/plan denial without provider dispatch. */
  success?: boolean;
};

/** Requirement-level assertions for the Workbench governed path (success or degraded). */
export async function assertWorkbenchGovernedPathProof(
  ctx: GovernedPathProofContext,
  result: { response: Response | undefined; body: GovernedApproveBody },
  expectations: GovernedPathProofExpectations = { success: true }
): Promise<void> {
  const { success = true } = expectations;

  if (!success) {
    if (result.response) {
      expect(result.response.status).toBeGreaterThanOrEqual(400);
    }
    expect(ctx.provider.dispatches).toHaveLength(0);
    expect(ctx.trace.governPaths.length + ctx.trace.hermesPaths.length).toBe(0);
    expect(ctx.nangoProxy).not.toHaveBeenCalled();
    return;
  }

  expect(result.response?.status ?? 0).toBe(200);
  expect(result.body.acknowledged).toBe(true);
  expect(result.body.status).toBe("reconciled");
  expect(result.body.reconciled).toBe(true);
  expect(result.body.verification?.state).toBe("reconciled");
  const verifiedAt = result.body.verification?.verified_at ?? result.body.verification?.verifiedAt;
  expect(verifiedAt).toBeTruthy();

  expect(ctx.nangoProxy).not.toHaveBeenCalled();
  expect(ctx.provider.dispatches).toHaveLength(1);

  expect(ctx.trace.governPaths.length).toBeGreaterThan(0);
  expect(ctx.trace.hermesPaths.length).toBeGreaterThan(0);

  await ctx.settleHermesWaitUntil();
  expect(ctx.promotionQueue.messages).toHaveLength(1);

  const promotionMessage = ctx.promotionQueue.messages[0] as {
    source_type?: string;
    tenant_id?: string;
    payload?: {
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
  expect(promotionMessage.payload?.reconciliation_state).toBe("reconciled");
  expect(promotionMessage.payload?.observed_effects?.length).toBeGreaterThan(0);
  expect(promotionMessage.payload?.chain?.correlationId).toBe(ctx.planId);
  expect(promotionMessage.payload?.chain?.tenantId).toBe(governedActor.tenantId);
  expect(promotionMessage.payload?.chain?.entityId).toBe(ctx.execution.activeContext.entityId);

  const expectedKeys = projectionCacheKeysForWorkbenchClosure(
    governedActor,
    ctx.execution.activeContext.route,
    ctx.execution.capabilityId,
    ctx.execution.activeContext.entityId
  );
  expect([...ctx.cacheDeletes].sort()).toEqual([...expectedKeys].sort());
}

export async function startProofGatewayHttpServer(
  ctx: GovernedPathProofContext
): Promise<GovernedGatewayHttpServer> {
  return startGovernedGatewayHttpServer(ctx.gatewayEnv, gateway.fetch.bind(gateway));
}
