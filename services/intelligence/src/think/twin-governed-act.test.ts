/**
 * Twin act execution enters the canonical Govern → Hermes chain.
 * ACT is present and fails the test if the route calls it.
 */
import { describe, expect, it } from "vitest";

import cognitiveBrain from "./cognitive-brain";
import governApp from "../../../govern/src/index";
import hermesWorker from "../../../hermes/src/index";
import connectorApp from "../../../connector/src/routes/capability";
import {
  APPROVAL_SIGNING_SECRET,
  ChainDb,
  executionContext,
  ProviderTransport,
  RecordingKv,
  RecordingQueue,
  SALESFORCE_CONNECTION,
  SERVICE_SECRET,
} from "../../../conformance/src/lib/chain-harness";
import {
  promoteExecutionOutcome,
  type PromotionEnv,
} from "../../../pipeline/src/promotion/execution-outcome";

const TENANT = "tenant-a";
const WORKSPACE = "wsp_revenue";
const ACCOUNT_REF = "001ABCDEF123456";

function chain(membershipRole = "Manager") {
  const chainDb = new ChainDb();
  chainDb.seedHumanAuthority(TENANT, WORKSPACE, ["user-a"]);
  // Govern independently reads current membership; a role header is not authority.
  for (const membership of chainDb.tables.tenant_users) membership.role = membershipRole;
  chainDb.seedConnection({ ...SALESFORCE_CONNECTION, tenant_id: TENANT, workspace_id: WORKSPACE });
  const provider = new ProviderTransport();
  provider.seedRecord(ACCOUNT_REF, { Id: ACCOUNT_REF, Status: "Prospect", Rating: "Warm" });
  const governEnv = {
    DB: chainDb,
    CONNECTIONS_DB: chainDb,
    ENVIRONMENT: "test",
    SERVICE_SECRET,
    APPROVAL_SIGNING_SECRET,
  };
  const govern = {
    fetch: (request: Request) =>
      governApp.fetch(request, governEnv as never, executionContext().ctx as never),
  };
  const connector = {
    fetch: (request: Request) =>
      connectorApp.fetch(
        request,
        { EDGE_DB: chainDb, LOADER: provider.fetch, SERVICE_SECRET, ENVIRONMENT: "test" } as never,
        executionContext().ctx as never
      ),
  };
  const queue = new RecordingQueue();
  const cache = new RecordingKv();
  const pipelineEnv = { SERVICE_SECRET, PIPELINE_QUEUE: queue, CACHE: cache };
  const pipeline = {
    fetch: async (request: Request) => {
      const body = (await request.json().catch(() => ({}))) as {
        envelope?: Parameters<typeof promoteExecutionOutcome>[0];
        projection_invalidation_keys?: string[];
      };
      if (!body.envelope) return Response.json({ error: "envelope required" }, { status: 400 });
      await promoteExecutionOutcome(
        body.envelope,
        body.projection_invalidation_keys ?? [],
        pipelineEnv as unknown as PromotionEnv
      );
      return Response.json({ queued: true }, { status: 202 });
    },
  };
  const { ctx, settled } = executionContext();
  const hermes = {
    fetch: (request: Request) =>
      hermesWorker.fetch(
        request,
        {
          GOVERN: govern,
          CONNECTOR: connector,
          PIPELINE: pipeline,
          SERVICE_SECRET,
          APPROVAL_SIGNING_SECRET,
          EXECUTION_META: new RecordingKv(),
        } as never,
        ctx as never
      ),
  };
  return { provider, queue, cache, govern, hermes, settled };
}

function envFor(parts: ReturnType<typeof chain> | null) {
  return {
    DB: {} as never,
    THINK: { fetch: async () => new Response("no") },
    ACT: {
      fetch: async () => {
        throw new Error("ACT must not execute Twin actions");
      },
    },
    GOVERN: { fetch: async () => new Response("local-govern") },
    KNOWLEDGE: { fetch: async () => new Response("no") },
    CONNECTOR: { fetch: async () => new Response("no") },
    CANONICAL_GOVERN: parts?.govern,
    HERMES: parts?.hermes,
    SERVICE_SECRET,
    WORKSPACE_ID: WORKSPACE,
    ENVIRONMENT: "test",
  };
}

async function act(body: Record<string, unknown>, parts: ReturnType<typeof chain> | null, role = "manager") {
  const response = await cognitiveBrain.fetch(
    new Request("https://intelligence.internal/v1/twin/act", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": TENANT,
        "x-user-id": "user-a",
        "x-user-role": role,
        "x-workspace-id": WORKSPACE,
      },
      body: JSON.stringify(body),
    }),
    envFor(parts) as never,
    executionContext().ctx as never
  );
  return { status: response.status, body: (await response.json()) as {
    executed?: boolean; reason?: string; governed?: { reconciliation_state?: string };
  } };
}

describe("Twin act", () => {
  it("executes crm.account.update through Govern and Hermes", async () => {
    const parts = chain();
    const result = await act(
      {
        action_key: "crm.account.update",
        entity_type: "account",
        entity_id: "spine-acme",
        draft_only: false,
        parameters: {
          accountId: ACCOUNT_REF,
          fields: { Status: "Active", Rating: "Hot" },
        },
      },
      parts
    );
    await parts.settled();

    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.executed).toBe(true);
    expect(result.body.governed?.reconciliation_state).toBe("reconciled");
    expect(parts.provider.dispatches).toHaveLength(1);
    expect(parts.provider.dispatches[0]?.input).toMatchObject({
      accountId: ACCOUNT_REF,
      fields: { Status: "Active", Rating: "Hot" },
    });
    expect(parts.provider.records.get(ACCOUNT_REF)).toMatchObject({ Status: "Active", Rating: "Hot" });
    expect(parts.queue.messages.length).toBeGreaterThan(0);
  });

  it.each(["member", "manager"])("does not execute for a current member even with a claimed %s role", async claimedRole => {
    const parts = chain("Member");
    const result = await act(
      {
        action_key: "crm.account.update",
        draft_only: false,
        parameters: {
          accountId: ACCOUNT_REF,
          fields: { Status: "Active" },
        },
      },
      parts,
      claimedRole
    );
    expect(result.status).toBe(403);
    expect(result.body.reason).toBe("approval_not_issued");
    expect(result.body.executed).toBe(false);
    expect(parts.provider.dispatches).toHaveLength(0);
  });

  it("does not execute a tenant that has no governed connection", async () => {
    const parts = chain();
    const response = await cognitiveBrain.fetch(
      new Request("https://intelligence.internal/v1/twin/act", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": "tenant-b",
          "x-user-id": "user-b",
          "x-user-role": "manager",
          "x-workspace-id": WORKSPACE,
        },
        body: JSON.stringify({
          action_key: "crm.account.update",
          draft_only: false,
          parameters: {
            accountId: ACCOUNT_REF,
            fields: { Status: "Active" },
          },
        }),
      }),
      envFor(parts) as never,
      executionContext().ctx as never
    );
    const body = (await response.json()) as { executed?: boolean; reason?: string };
    expect(response.status).toBe(409);
    expect(body.reason).toBe("governed_prepare_refused");
    expect(body.executed).toBe(false);
    expect(parts.provider.dispatches).toHaveLength(0);
  });

  it("refuses an unmapped Twin action and does not call ACT", async () => {
    const parts = chain();
    const result = await act(
      { action_key: "schedule_health_call", draft_only: false, parameters: {} },
      parts
    );
    expect(result.status).toBe(409);
    expect(result.body.reason).toBe("capability_not_on_governed_chain");
    expect(result.body.executed).toBe(false);
    expect(parts.provider.dispatches).toHaveLength(0);
  });

  it("refuses execution when Govern and Hermes are not bound", async () => {
    const result = await act(
      {
        action_key: "update_account",
        draft_only: false,
        parameters: { accountId: ACCOUNT_REF, fields: { Status: "Active" } },
      },
      null
    );
    expect(result.status).toBe(503);
    expect(result.body.reason).toBe("governed_execution_unavailable");
    expect(result.body.executed).toBe(false);
  });
});
