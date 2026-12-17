/**
 * Workbench approve → Hermes promotion queue → Pipeline normalizer gate.
 * Proves the Workbench hot-path envelope is structurally accepted (reaches
 * canonical write gate), not quarantined as promotion_envelope_invalid.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleExecutionOutcome, type PipelineMessage } from "../../pipeline/src/normalizer/index";

import { routeWorkbenchCapabilityRequest } from "./workbench-capabilities";
import {
  buildGovernedChainServices,
  buildGovernedSalesforceProposal,
  createGovernedApproveDb,
  governedActor,
  hyperdrive,
} from "./test/governed-workbench-harness";
import { SERVICE_SECRET } from "../../conformance/src/lib/chain-harness";

const { proxy, createNangoClientMock, continuityWrite } = vi.hoisted(() => ({
  proxy: vi.fn(),
  createNangoClientMock: vi.fn(),
  continuityWrite: vi.fn().mockResolvedValue({ success: true, run_id: "run-wb-promo" }),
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

vi.mock("@neondatabase/serverless", () => ({
  neon: () => vi.fn().mockResolvedValue([]),
}));

vi.mock("../../pipeline/src/canonical/work-continuity-writer", () => ({
  ContinuityRunCanonicalWriter: class {
    write = continuityWrite;
  },
}));

function makeQuarantineDb(captured: { sql: string; params: unknown[] }[]) {
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const api: {
        bind: (...args: unknown[]) => typeof api;
        run: () => Promise<{ success: boolean; meta: Record<string, never> }>;
        first: () => Promise<null>;
        all: () => Promise<{ results: never[]; success: boolean; meta: Record<string, never> }>;
      } = {
        bind(...args: unknown[]) {
          params = args;
          return api;
        },
        async run() {
          captured.push({ sql, params });
          return { success: true, meta: {} };
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [], success: true, meta: {} };
        },
      };
      return api;
    },
  } as unknown as D1Database;
}

async function approveGovernedPromotion(planId: string) {
  const { execution: _execution, ...proposal } = await buildGovernedSalesforceProposal(planId);
  const { db } = createGovernedApproveDb(proposal);
  const { govern, hermes, promotionQueue, settleHermesWaitUntil } = buildGovernedChainServices();

  const approveResponse = await routeWorkbenchCapabilityRequest(
    new Request(
      `https://app.spineworkspace.com/api/v1/workbench/capability-plans/${encodeURIComponent(planId)}/approve`,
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
  expect(approveResponse?.status).toBe(200);
  await settleHermesWaitUntil();
  expect(promotionQueue.messages).toHaveLength(1);
  return promotionQueue.messages[0] as PipelineMessage;
}

describe("Workbench promotion → normalizer execution-outcome gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    proxy.mockResolvedValue({ id: "nango-should-not-run" });
    createNangoClientMock.mockReturnValue({ proxy });
  });

  it("accepts the Workbench governed promotion envelope through validation", async () => {
    const promotionMessage = await approveGovernedPromotion("wcp-promotion-norm");

    const quarantineWrites: { sql: string; params: unknown[] }[] = [];
    await handleExecutionOutcome(promotionMessage, {
      D1: makeQuarantineDb(quarantineWrites),
    } as never);

    expect(quarantineWrites).toHaveLength(1);
    expect(quarantineWrites[0].params[6]).toBe("sectorize_write_failed");
    expect(String(quarantineWrites[0].params[7])).toContain("neon_unavailable");
    expect(quarantineWrites[0].params[6]).not.toBe("promotion_envelope_invalid");
  });

  it("writes a ContinuityRun when Neon is available (mocked writer)", async () => {
    continuityWrite.mockClear();
    const promotionMessage = await approveGovernedPromotion("wcp-promotion-write");

    const quarantineWrites: { sql: string; params: unknown[] }[] = [];
    await handleExecutionOutcome(promotionMessage, {
      D1: makeQuarantineDb(quarantineWrites),
      DATABASE_URL: "postgresql://user:password@host.neon.tech/neondb",
    } as never);

    expect(quarantineWrites).toHaveLength(0);
    expect(continuityWrite).toHaveBeenCalledTimes(1);
    const writeInput = continuityWrite.mock.calls[0]?.[0] as {
      intent_source?: string;
      correlation_id?: string;
      reconciliation_state?: string;
      tenant_id?: string;
    };
    expect(writeInput.intent_source).toBe("hermes-execution-outcome");
    expect(writeInput.correlation_id).toBe("wcp-promotion-write");
    expect(writeInput.reconciliation_state).toBe("reconciled");
    expect(writeInput.tenant_id).toBe(governedActor.tenantId);
  });
});
