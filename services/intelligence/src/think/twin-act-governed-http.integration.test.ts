/**
 * HTTP POST /v1/twin/act (draft_only=false) → Govern prepare → Hermes execute.
 */

import { describe, expect, it, vi } from "vitest";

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

import cognitiveBrain from "./cognitive-brain";

function buildTwinActEnv() {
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

  return { provider, env: { CAPABILITY_GOVERN: capabilityGovern, HERMES: hermes, SERVICE_SECRET } };
}

describe("POST /v1/twin/act governed HTTP", () => {
  it("executes salesforce.account.update via govern_prepare_hermes when bindings present", async () => {
    const { provider, env } = buildTwinActEnv();
    const actFetch = vi.fn();
    const request = new Request("http://intelligence/v1/twin/act", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": TENANT,
        "x-user-id": ACTOR,
        "x-actor-role": "Manager",
      },
      body: JSON.stringify({
        action_key: "salesforce.account.update",
        entity_type: "account",
        entity_id: "001XK0042",
        parameters: { Industry: "Renewal" },
        draft_only: false,
      }),
    });

    const response = await cognitiveBrain.fetch(request, {
      ...env,
      GOVERN: null,
      ACT: { fetch: actFetch },
      ENVIRONMENT: "test",
    } as never);

    const body = (await response.json()) as {
      executed?: boolean;
      execution_path?: string;
      reconciliation_state?: string;
    };

    expect(response.status).toBe(200);
    expect(body.executed).toBe(true);
    expect(body.execution_path).toBe("govern_prepare_hermes");
    expect(body.reconciliation_state).toBe("reconciled");
    expect(provider.dispatches).toHaveLength(1);
    expect(actFetch).not.toHaveBeenCalled();
  });

  it("returns 503 and never calls ACT when Govern/Hermes bindings are absent", async () => {
    const actFetch = vi.fn(async () => new Response("must not run", { status: 500 }));
    const request = new Request("http://intelligence/v1/twin/act", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": TENANT,
        "x-user-id": ACTOR,
        "x-actor-role": "Manager",
      },
      body: JSON.stringify({
        action_key: "update_account",
        draft_only: false,
        parameters: { accountId: "001XK0042", fields: { Industry: "Renewal" } },
      }),
    });

    const response = await cognitiveBrain.fetch(request, {
      GOVERN: null,
      CAPABILITY_GOVERN: undefined,
      HERMES: undefined,
      ACT: { fetch: actFetch },
      SERVICE_SECRET,
      ENVIRONMENT: "test",
    } as never);

    const body = (await response.json()) as { executed?: boolean; reason?: string };
    expect(response.status).toBe(503);
    expect(body.executed).toBe(false);
    expect(body.reason).toBe("governed_execution_unavailable");
    expect(actFetch).not.toHaveBeenCalled();
  });
});
