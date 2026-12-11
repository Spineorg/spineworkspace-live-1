import { describe, expect, it } from "vitest";

import runtime from "../src/runtime";
import type { Env } from "../src/index";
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

const unavailableRegistry: Fetcher = {
  async fetch() {
    return Response.json({ error: "capability_registry_unavailable" }, { status: 503 });
  },
  connect() {
    throw new Error("not implemented");
  },
};

describe("govern runtime authority errors", () => {
  it("returns 503 when the durable registry is unavailable during resolution", async () => {
    const db = new FakeD1();
    const env = {
      DB: db,
      CONNECTIONS_DB: db,
      ENVIRONMENT: "production",
      SERVICE_SECRET: "svc-secret",
      APPROVAL_SIGNING_SECRET: "approval-secret",
      INTEGRATION_MANAGEMENT: unavailableRegistry,
    } satisfies Env;

    const res = await runtime.request(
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
});
