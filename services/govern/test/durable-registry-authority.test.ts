import { describe, expect, it } from "vitest";

import app, { type Env } from "../src/index";
import { FakeD1 } from "./fake-d1";

const actorHeaders = {
  "content-type": "application/json",
  "x-tenant-id": "ten_acme",
  "x-workspace-id": "wsp_revenue",
  "x-actor-id": "act_rep",
  "x-actor-type": "human",
  "x-actor-roles": "Member",
  "x-actor-permissions": "capability.execute",
  "x-service-secret": "svc-secret",
};

describe("durable capability registry authority", () => {
  it("fails closed in production when Integration Management is not bound", async () => {
    const db = new FakeD1();
    const env = {
      DB: db,
      CONNECTIONS_DB: db,
      ENVIRONMENT: "production",
      SERVICE_SECRET: "svc-secret",
      APPROVAL_SIGNING_SECRET: "approval-secret",
    } satisfies Env;

    const res = await app.request(
      "/v1/capability/prepare",
      {
        method: "POST",
        headers: actorHeaders,
        body: JSON.stringify({
          capability_id: "email.send",
          input: {},
          expected_effects: [{ description: "Send email" }],
          evidence: [],
        }),
      },
      env
    );

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({
      error: "capability_registry_unavailable",
    });
  });

  it("reports degraded when the durable registry binding is absent", async () => {
    const db = new FakeD1();
    const env = {
      DB: db,
      CONNECTIONS_DB: db,
      ENVIRONMENT: "production",
      SERVICE_SECRET: "svc-secret",
      APPROVAL_SIGNING_SECRET: "approval-secret",
    } satisfies Env;

    const res = await app.request("/health", {}, env);
    const body = (await res.json()) as Record<string, unknown>;

    expect(body.status).toBe("degraded");
    expect(body.reason).toBe("capability_registry_unavailable");
  });
});
