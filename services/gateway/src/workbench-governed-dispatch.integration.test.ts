/**
 * Proves Workbench governed dispatch reaches the same Govern → Hermes chain
 * as services/conformance execution-chain.test.ts (in-process bindings).
 */

import { describe, expect, it } from "vitest";

import { ACTOR } from "../../conformance/src/lib/chain-harness";

import {
  buildGovernedChainServices,
  governedActor,
  governedSalesforceId,
} from "./test/governed-workbench-harness";
import { dispatchViaGovernedChain } from "./workbench-governed-dispatch";
import {
  parseHermesExecutePayload,
  verificationFromHermesPayload,
} from "./workbench-hermes-closure";
import { SERVICE_SECRET } from "../../conformance/src/lib/chain-harness";

describe("workbench governed dispatch (in-process)", () => {
  it("prepares, approves, and executes crm.account.update via service bindings", async () => {
    const { govern, hermes, provider, promotionQueue, settleHermesWaitUntil } =
      buildGovernedChainServices();
    const result = await dispatchViaGovernedChain(
      { GOVERN: govern, HERMES: hermes, SERVICE_SECRET },
      {
        actor: { ...governedActor, userId: ACTOR, role: "Manager" },
        execution: {
          capabilityId: "salesforce.account.update",
          activeContext: { entityType: "account", entityId: "ent_account_88" },
          request: { data: { Industry: "Renewal" } },
        },
        correlationId: "wcp-governed-int",
        origin: "workbench",
        salesforceAccountRef: governedSalesforceId,
        semanticCapabilityId: "crm.account.update",
        workspaceId: "wsp_tenant-a",
      }
    );

    expect(result.state).toBe("healthy");
    expect(result.reconciliation).toMatchObject({ state: "reconciled" });
    expect(provider.dispatches).toHaveLength(1);

    const hermesPayload = parseHermesExecutePayload(result);
    expect(hermesPayload?.reconciliation?.state).toBe("reconciled");
    expect(
      verificationFromHermesPayload(hermesPayload!, "2026-10-03T00:00:00.000Z").state
    ).toBe("reconciled");
    await settleHermesWaitUntil();
    expect(promotionQueue.messages).toHaveLength(1);
  });
});
