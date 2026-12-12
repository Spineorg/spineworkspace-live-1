/**
 * Role boundary on workbench capability approve (JWT member vs another preparer).
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import gateway from "./index";

vi.mock("./lib/nango-client", () => ({
  createNangoClient: vi.fn(),
}));

vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: () => null,
}));

import { ACTOR } from "../../conformance/src/lib/chain-harness";
import {
  GOVERNED_TEST_RSA_JWK,
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  buildGovernedSalesforceProposal,
  createGatewayTestCtx,
  createGovernedApproveDb,
  mintGovernedGatewayJwt,
} from "./test/governed-workbench-harness";

let memberJwt = "";
let viewerJwt = "";

beforeAll(async () => {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  memberJwt = await mintGovernedGatewayJwt({ userId: "user-b", role: "member" });
  viewerJwt = await mintGovernedGatewayJwt({ userId: "user-viewer", role: "viewer" });
});

describe("Workbench capability role denial (HTTP JWT)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns approval_not_authorized when member approves another user's governed plan", async () => {
    const { execution, ...proposal } = await buildGovernedSalesforceProposal("wcp-role-deny");
    expect(execution.preparedBy).toBe(ACTOR);

    const { db } = createGovernedApproveDb(proposal);
    const { govern, hermes } = buildGovernedChainServices();
    const env = buildGovernedGatewayEnv(db, govern, hermes, {
      delete: vi.fn(async () => {}),
    });

    const response = await gateway.fetch(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-role-deny/approve",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${memberJwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      env as never,
      createGatewayTestCtx()
    );

    const body = (await response.json()) as { error?: string };
    expect(response.status).toBe(403);
    expect(body.error).toBe("approval_not_authorized");
  });

  it("returns forbidden when viewer role attempts any approve", async () => {
    const { execution: _execution, ...proposal } =
      await buildGovernedSalesforceProposal("wcp-viewer-deny");
    const { db } = createGovernedApproveDb(proposal);
    const { govern, hermes } = buildGovernedChainServices();
    const env = buildGovernedGatewayEnv(db, govern, hermes, {
      delete: vi.fn(async () => {}),
    });

    const response = await gateway.fetch(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-viewer-deny/approve",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${viewerJwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      env as never,
      createGatewayTestCtx()
    );

    const body = (await response.json()) as { error?: string };
    expect(response.status).toBe(403);
    expect(body.error).toBe("forbidden");
  });
});
