/**
 * Twin act → Govern prepare → Hermes (same harness as gateway conformance).
 */

import { describe, expect, it } from "vitest";

import governRuntime from "../../../govern/src/runtime";
import hermesApp from "../../../hermes/src/index";
import connectorApp from "../../../connector/src/routes/capability";

import {
  ACTOR,
  APPROVAL_SIGNING_SECRET,
  ChainDb,
  ProviderTransport,
  SALESFORCE_CONNECTION,
  SERVICE_SECRET,
  TENANT,
  executionContext,
} from "../../../conformance/src/lib/chain-harness";

import { executeTwinActViaGovernedChain } from "./twin-governed-act";

describe("twin governed act (in-process)", () => {
  it("executes salesforce.account.update via CAPABILITY_GOVERN + HERMES", async () => {
    const db = new ChainDb();
  db.seedHumanAuthority(TENANT, "wsp_acme", [ACTOR]);
    db.seedConnection({ ...SALESFORCE_CONNECTION, workspace_id: "wsp_acme" });

    const provider = new ProviderTransport();
    provider.seedRecord("001XK0042", { Id: "001XK0042", Industry: "Legacy" });

    const governEnv = {
      DB: db,
      CONNECTIONS_DB: db,
      ENVIRONMENT: "test",
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
    };
    const capabilityGovern = {
      fetch: (request: Request) =>
        governRuntime.fetch(request, governEnv as never, executionContext().ctx as never),
    };

    const connectorEnv = {
      EDGE_DB: db,
      LOADER: provider.fetch,
      SERVICE_SECRET,
      ENVIRONMENT: "test",
    };
    const connector = {
      fetch: (request: Request) =>
        connectorApp.fetch(request, connectorEnv as never, executionContext().ctx as never),
    };

    const hermesEnv = {
      GOVERN: capabilityGovern,
      CONNECTOR: connector,
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
      EXECUTION_META: { get: async () => null, put: async () => {} },
    };
    const hermes = {
      fetch: (request: Request) =>
        hermesApp.fetch(request, hermesEnv as never, executionContext().ctx as never),
    };

    const result = await executeTwinActViaGovernedChain(
      { CAPABILITY_GOVERN: capabilityGovern, HERMES: hermes, SERVICE_SECRET },
      {
        tenantId: TENANT,
        userId: ACTOR,
        role: "Manager",
        actionKey: "salesforce.account.update",
        entityType: "account",
        entityId: "ent_account_88",
        parameters: { accountId: "001XK0042", Industry: "Renewal" },
        correlationId: "twin-act-governed-int",
      }
    );

    expect(result.state).toBe("healthy");
    expect(result.reconciliation).toMatchObject({ state: "reconciled" });
    expect(provider.dispatches).toHaveLength(1);
  });
});
