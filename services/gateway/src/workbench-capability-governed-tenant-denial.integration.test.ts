/**
 * Tenant boundary on workbench capability HTTP surface (JWT actor vs plan tenant).
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import gateway from "./index";

vi.mock("./lib/nango-client", () => ({
  createNangoClient: vi.fn(),
}));

vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: () => null,
}));

import {
  GOVERNED_TEST_RSA_JWK,
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  buildGovernedSalesforceProposal,
  createGatewayTestCtx,
  createGovernedApproveDb,
  mintGovernedGatewayJwt,
} from "./test/governed-workbench-harness";

let tenantBJwt = "";

beforeAll(async () => {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  tenantBJwt = await mintGovernedGatewayJwt({ tenantId: "tenant-b" });
});

describe("Workbench capability tenant denial (HTTP JWT)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns plan_not_found when JWT tenant does not own the pending plan", async () => {
    const { execution: _execution, ...proposal } = await buildGovernedSalesforceProposal(
      "wcp-tenant-a-only"
    );
    const { db } = createGovernedApproveDb(proposal);
    const { govern, hermes } = buildGovernedChainServices();
    const env = buildGovernedGatewayEnv(db, govern, hermes, {
      delete: vi.fn(async () => {}),
    });

    const response = await gateway.fetch(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-tenant-a-only/approve",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tenantBJwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      env as never,
      createGatewayTestCtx()
    );

    const body = (await response.json()) as { error?: string };
    expect(response.status).toBe(404);
    expect(body.error).toBe("plan_not_found");
  });
});
