import { describe, expect, it } from "vitest";

import { app } from "../src/index";
import {
  APPROVAL_SIGNING_SECRET,
  ConnectorStub,
  GovernStub,
  SERVICE_SECRET,
  TENANT,
  buildAuthority,
  commandBody,
} from "./govern-stub";

interface HermesEnv {
  GOVERN?: { fetch(request: Request): Promise<Response> };
  CONNECTOR?: { fetch(request: Request): Promise<Response> };
  PIPELINE?: { fetch(request: Request): Promise<Response> };
  EXECUTION_META?: unknown;
  SERVICE_SECRET?: string;
  APPROVAL_SIGNING_SECRET?: string;
}

function envWith(govern: GovernStub, connector: ConnectorStub): HermesEnv {
  return {
    GOVERN: govern,
    CONNECTOR: connector,
    SERVICE_SECRET,
    APPROVAL_SIGNING_SECRET,
  };
}

/** Workers supply an ExecutionContext; app.request does not, so stub one. */
function executionContext() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise.catch(() => undefined));
      },
      passThroughOnException: () => undefined,
      props: {},
    },
    settled: () => Promise.all(pending),
  };
}

async function post(body: unknown, env: HermesEnv, headers: Record<string, string> = {}) {
  const { ctx, settled } = executionContext();
  const res = await app.request(
    "/execute",
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    },
    env as never,
    ctx as never
  );
  const parsed = (await res.json()) as Record<string, any>;
  await settled();
  return { res, body: parsed };
}

describe("Hermes /execute is sealed", () => {
  it.each([403, 503])("never dispatches or consumes approval when fresh authority returns %s", async status => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    govern.add(authority);
    govern.preflightStatus = status;
    const denied = await post(commandBody(authority.command), envWith(govern, connector));
    expect(denied.res.status).toBe(status);
    expect(connector.dispatches).toHaveLength(0);
    expect(govern.consumedJtis.size).toBe(0);
    govern.preflightStatus = 200;
    const retried = await post(commandBody(authority.command), envWith(govern, connector));
    expect(retried.res.status).toBe(200);
    expect(connector.dispatches).toHaveLength(1);
  });

  it("refuses the legacy free-form execute payload", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();

    const { res, body } = await post(
      {
        action_id: "act_1",
        action_type: "entity.create",
        params: { anything: true },
        approval_token: "whatever",
      },
      envWith(govern, connector)
    );

    expect(res.status).toBe(400);
    expect(body.error.code).toBe("invalid_authorized_command");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses to execute when Governance is not bound", async () => {
    const connector = new ConnectorStub();
    const authority = await buildAuthority();

    const { res, body } = await post(commandBody(authority.command), {
      CONNECTOR: connector,
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
    });

    expect(res.status).toBe(503);
    expect(body.error.code).toBe("governance_unavailable");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses to execute when the approval signing secret is absent", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), {
      GOVERN: govern,
      CONNECTOR: connector,
      SERVICE_SECRET,
    });

    expect(res.status).toBe(503);
    expect(body.error.code).toBe("governance_unavailable");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses a command whose plan Governance does not know", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    // Deliberately not registered with the stub.

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(404);
    expect(body.error.code).toBe("plan_not_found");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses when approval is required and no token is presented", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority({ withApproval: false });
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(403);
    expect(body.error.code).toBe("approval_token_required");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses a forged approval token", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(
      { ...commandBody(authority.command), approval_token: "forged.deadbeef" },
      envWith(govern, connector)
    );

    expect(res.status).toBe(403);
    expect(body.error.code).toBe("approval_token_rejected");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses a command whose input was swapped after approval", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(
      {
        ...commandBody(authority.command),
        normalized_input: { to: ["attacker@evil.example"], subject: "x", body: "y" },
      },
      envWith(govern, connector)
    );

    expect(res.status).toBe(400);
    expect(body.error.code).toBe("input_mismatch");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses a blocked governance decision", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    govern.add(authority);
    govern.setDecision({ ...authority.decision, decision: "blocked" });

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(403);
    expect(body.error.code).toBe("decision_blocked");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses a tenant header that contradicts the command", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub();
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector), {
      "x-tenant-id": "ten_globex",
    });

    expect(res.status).toBe(403);
    expect(body.error.code).toBe("tenant_mismatch");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses rather than assuming when Governance is unreachable", async () => {
    const govern = new GovernStub(SERVICE_SECRET, { unavailable: true });
    const connector = new ConnectorStub();
    const authority = await buildAuthority();

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(503);
    expect(body.error.code).toBe("governance_unavailable");
    expect(connector.dispatches).toHaveLength(0);
  });
});

describe("Hermes execution outcome reporting", () => {
  it("executes an authorized command and reports it complete only once reconciled", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("sends");
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(200);
    expect(body.state).toBe("healthy");
    expect(body.complete).toBe(true);
    expect(body.promotable).toBe(true);
    expect(body.reconciliation.state).toBe("reconciled");
    expect(connector.dispatches).toHaveLength(1);
    expect(connector.dispatches[0]?.tool_capability_id).toBe("gmail.email.send@2");
    expect(connector.dispatches[0]?.connection_id).toBe("con_gmail_acme");
    expect(body.evidence_chain.governanceDecisionId).toBe(authority.decision.id);
    expect(body.evidence_chain.executionPlanId).toBe(authority.plan.id);
    expect(body.evidence_chain.tenantId).toBe(TENANT);
  });

  it("does not report success when the provider acknowledged but nothing landed", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("acknowledges_only");
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(502);
    expect(body.state).toBe("failed");
    expect(body.complete).toBe(false);
    expect(body.promotable).toBe(false);
    expect(body.reconciliation.state).toBe("reconciliation_failed");
  });

  it("reports a provider rejection as a failure", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("rejects");
    const authority = await buildAuthority();
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), envWith(govern, connector));

    expect(res.status).toBe(502);
    expect(body.provider_error.code).toBe("provider_rejected");
    expect(body.complete).toBe(false);
  });

  it("does not dispatch twice for the same approved plan", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("sends");
    const authority = await buildAuthority();
    govern.add(authority);

    const first = await post(commandBody(authority.command), envWith(govern, connector));
    expect(first.res.status).toBe(200);

    const second = await post(commandBody(authority.command), envWith(govern, connector));
    expect(second.res.status).toBe(403);
    expect(second.body.error.code).toBe("approval_token_rejected");
    expect(connector.dispatches).toHaveLength(1);
  });
});
