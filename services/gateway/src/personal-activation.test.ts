import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { PipelineQueueMessage } from "@spineworkspace/types";
import { type PersonalHubSpotIntakeRow } from "@spineworkspace/capability";
import { handlePersonalActivation, type PersonalActivationDeps } from "./personal-activation";
import { enqueuePersonalHubSpotActivation } from "../../loader/src/personal-intake";
import {
  readPersonalIntakeReceipt,
  handlePersonalIntakeRead,
} from "../../pipeline/src/personal-intake-read";
import {
  personalActivationFixture,
  personalFixtureScope as scope,
  personalFixtureGrant as grantId,
} from "./test/personal-activation-fixture";
let fixture: ReturnType<typeof personalActivationFixture>,
  deps: PersonalActivationDeps,
  readCompany: ReturnType<typeof vi.fn>,
  queue: ReturnType<typeof vi.fn>,
  messages: PipelineQueueMessage[];
beforeEach(() => {
  fixture = personalActivationFixture();
  messages = [];
  readCompany = vi.fn(async () => ({
    id: "71021",
    properties: { name: "Fixture company", industry: "Software" },
  }));
  queue = vi.fn(async (message: PipelineQueueMessage) => {
    messages.push(message);
  });
  deps = {
    DB: fixture.db,
    SERVICE_SECRET: "fixture-service-key",
    HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development",
    CONNECTOR: {
      fetch: async (request: RequestInfo | URL, init?: RequestInit) => {
        const input = request instanceof Request ? request : new Request(request, init);
        const body = (await input.json()) as { activationId: string };
        try {
          return Response.json(
            await enqueuePersonalHubSpotActivation(
              fixture.db,
              scope,
              body.activationId,
              grantId,
              readCompany,
              queue
            ),
            { status: 202 }
          );
        } catch {
          return Response.json({ error: "unconfirmed" }, { status: 503 });
        }
      },
    },
    PIPELINE: {
      fetch: async () =>
        Response.json({
          scope: {
            tenantId: scope.tenantId,
            workspaceId: scope.workspaceId,
            actorId: scope.actorId,
          },
          activationId: row().id,
          grantId,
          workId: "work-a",
          receipt: null,
        }),
    },
  };
});
afterEach(() => fixture.raw.close());
function call(path = "", body?: unknown, actor = scope) {
  return handlePersonalActivation(
    new Request(`https://gateway.example.com/api/v1/activation/personal/hubspot${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-expected-workspace-id": actor.workspaceId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    actor,
    deps
  );
}
function row() {
  return fixture.raw
    .prepare("SELECT * FROM personal_hubspot_activations")
    .get() as unknown as PersonalHubSpotIntakeRow;
}
async function create() {
  const response = await call("", { grantId, workId: "work-a" });
  expect(response.status).toBe(201);
  return row().id;
}
it("creates one durable actor/grant/Work intake and reuses it across clicks", async () => {
  const responses = await Promise.all([
    call("", { grantId, workId: "work-a" }),
    call("", { grantId, workId: "work-a" }),
  ]);
  expect(responses.map((result) => result.status).sort()).toEqual([200, 201]);
  expect(
    fixture.raw.prepare("SELECT COUNT(*) count FROM personal_hubspot_activations").get()
  ).toEqual({ count: 1 });
  expect(readCompany).not.toHaveBeenCalled();
  expect(row().work_id).toBe("work-a");
});
it("projects current HubSpot authority without inferring catalog registration or verification", async () => {
  const response = await call("", { grantId, workId: "work-a" });
  const result = (await response.json()) as {
    provisioningBindings: Array<{
      resourceId: string;
      provisioner: string;
      authority: { tenantId: string; workspaceId: string; principalId: string };
      workflowState: string;
      facts: Array<{ dimension: string; state: string }>;
    }>;
  };
  expect(result.provisioningBindings).toHaveLength(1);
  expect(result.provisioningBindings[0]).toMatchObject({
    resourceId: "connector:hubspot",
    provisioner: "gateway_activation",
    authority: {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
    },
    workflowState: "authorized",
  });
  expect(
    Object.fromEntries(
      result.provisioningBindings[0].facts.map(({ dimension, state }) => [dimension, state])
    )
  ).toEqual({
    registered: "not_reported",
    configured: "confirmed",
    authorized: "confirmed",
    connected: "confirmed",
    healthy: "confirmed",
    executable: "pending",
    verified: "pending",
  });
});
it("retains exact provenance and never creates a shared hydration grant", async () => {
  const id = await create();
  expect((await call(`/${id}/intake`, {})).status).toBe(202);
  expect(messages).toHaveLength(1);
  expect(messages[0].metadata).toMatchObject({
    workspace_id: scope.workspaceId,
    actor_id: scope.actorId,
    binding_id: grantId,
    personal_intake: {
      activationId: id,
      workId: "work-a",
      grantId,
      companyId: "71021",
      portalId: "42",
    },
  });
  expect(messages[0].metadata).not.toHaveProperty("workspace_hydration");
  expect(messages[0].metadata).not.toHaveProperty("intake_event_id");
  expect(row().envelope_json).toBe(JSON.stringify(messages[0]));
  expect(row().intake_event_id).toMatch(/^[a-f0-9]{64}$/);
  expect(await (await call(`/${id}`)).json()).toMatchObject({
    activations: [{ id, workId: "work-a", state: "queued", receipt: null }],
  });
});
it("replays the same retained queue envelope after a lost acknowledgement without rereading the provider", async () => {
  const id = await create();
  queue.mockImplementationOnce(async (message: PipelineQueueMessage) => {
    messages.push(message);
    throw new Error("lost ack");
  });
  expect((await call(`/${id}/intake`, {})).status).toBe(503);
  const first = row();
  expect(first.state).toBe("delivery_unconfirmed");
  expect((await call(`/${id}/intake`, {})).status).toBe(202);
  expect(readCompany).toHaveBeenCalledTimes(1);
  expect(messages[1]).toEqual(messages[0]);
  expect(row().intake_event_id).toBe(first.intake_event_id);
});
it("allows only an exact independent canonical receipt to mark the same Work verified", async () => {
  const id = await create();
  await call(`/${id}/intake`, {});
  const stored = row();
  deps.PIPELINE = {
    fetch: async () =>
      Response.json({
        scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actorId: scope.actorId },
        activationId: id,
        grantId,
        workId: "work-a",
        receipt: {
          eventId: stored.intake_event_id,
          eventHash: stored.envelope_hash,
          canonicalId: "account:fixture",
          entityVersion: 1,
          projectionVersion: 1,
          committedAt: "2026-11-10T14:00:00.000Z",
        },
      }),
  };
  expect(await (await call(`/${id}`)).json()).toMatchObject({
    activations: [
      { id, state: "verified", workId: "work-a", receipt: { canonicalId: "account:fixture" } },
    ],
    provisioningBindings: [
      {
        bindingId: id,
        workflowState: "active",
        facts: expect.arrayContaining([
          expect.objectContaining({ dimension: "executable", state: "confirmed" }),
          expect.objectContaining({ dimension: "verified", state: "confirmed" }),
        ]),
      },
    ],
  });
  expect(row().state).toBe("queued");
});
it.each(["tenantId", "workspaceId", "actorId"])("denies cross-%s reads and intake", async (key) => {
  const id = await create(),
    actor = { ...scope, [key]: "other" };
  expect((await call(`/${id}`, undefined, actor)).status).toBe(403);
  expect((await call(`/${id}/intake`, {}, actor)).status).toBe(403);
  expect(queue).not.toHaveBeenCalled();
});
it.each([
  "UPDATE tenants SET status='suspended'",
  "UPDATE tenant_users SET status='revoked'",
  "UPDATE personal_hubspot_company_grants SET revoked_at='2026-11-10'",
  "UPDATE entity_spine SET owner_user_id='other'",
  "UPDATE spine_entities SET status='done'",
])("rechecks current authority before provider reads: %s", async (mutation) => {
  const id = await create();
  fixture.raw.exec(mutation);
  expect((await call(`/${id}/intake`, {})).status).toBeGreaterThanOrEqual(400);
  expect(readCompany).not.toHaveBeenCalled();
  expect(queue).not.toHaveBeenCalled();
});
it("fences grant revocation while the provider read is in flight", async () => {
  const id = await create();
  readCompany.mockImplementationOnce(async () => {
    fixture.raw.exec("UPDATE personal_hubspot_company_grants SET revoked_at='2026-11-10'");
    return { id: "71021", properties: { name: "Late" } };
  });
  expect((await call(`/${id}/intake`, {})).status).toBe(503);
  expect(row().envelope_json).toBeNull();
  expect(queue).not.toHaveBeenCalled();
});
it("prevents an expired old worker from overwriting a new preparation", async () => {
  const id = await create();
  let release: (() => void) | undefined;
  let clock = Date.now();
  const old = enqueuePersonalHubSpotActivation(
    fixture.db,
    scope,
    id,
    grantId,
    async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { id: "71021", properties: { name: "Old" } };
    },
    queue,
    () => clock
  ).catch(() => null);
  await vi.waitFor(() => expect(release).toBeTruthy());
  clock += 61_000;
  await enqueuePersonalHubSpotActivation(
    fixture.db,
    scope,
    id,
    grantId,
    readCompany,
    queue,
    () => clock
  );
  release!();
  await old;
  expect(messages).toHaveLength(1);
  expect(messages[0].payload.name).toBe("Fixture company");
  expect(row().state).toBe("queued");
});
it("requires exact stored evidence and filters unrelated canonical receipts", async () => {
  const id = await create();
  await call(`/${id}/intake`, {});
  const stored = row();
  const sql = vi.fn(async (_parts: TemplateStringsArray, ..._values: unknown[]) => []);
  expect(await readPersonalIntakeReceipt(sql, stored)).toBeNull();
  expect(sql.mock.calls[0][0].join("")).toContain("t.correlation_id=");
  await expect(
    readPersonalIntakeReceipt(sql, { ...stored, envelope_hash: "0".repeat(64) })
  ).rejects.toThrow("identity_conflict");
});
it("does not expose ledger envelope payloads or provider credentials", async () => {
  const id = await create();
  await call(`/${id}/intake`, {});
  const text = await (await call()).text();
  expect(text).not.toContain("envelope_json");
  expect(text).not.toContain("Fixture company");
  expect(text).not.toContain("fixture-service-key");
});
it("fences ownership revocation at the exact create boundary", async () => {
  const prepare = fixture.db.prepare.bind(fixture.db);
  vi.spyOn(fixture.db, "prepare").mockImplementation((query) => {
    if (query.startsWith("INSERT INTO personal_hubspot_activations"))
      fixture.raw.exec("UPDATE tenant_users SET status='revoked'");
    return prepare(query);
  });
  expect((await call("", { grantId, workId: "work-a" })).status).toBe(409);
  expect(row()).toBeUndefined();
});
it("denies unauthenticated private receipt requests and unconfigured canonical reads", async () => {
  const id = await create(),
    path = `https://pipeline/internal/personal-intake/${id}`;
  expect(
    (
      await handlePersonalIntakeRead(new Request(path), {
        DB: fixture.db,
        SERVICE_SECRET: "fixture",
      })
    ).status
  ).toBe(403);
  expect(
    (
      await handlePersonalIntakeRead(
        new Request(path, {
          headers: {
            "x-service-secret": "fixture",
            "x-tenant-id": scope.tenantId,
            "x-workspace-id": scope.workspaceId,
            "x-actor-id": scope.actorId,
          },
        }),
        { DB: fixture.db, SERVICE_SECRET: "fixture" }
      )
    ).status
  ).toBe(503);
});
it.each(["workId", "grantId", "activationId"])(
  "refuses mismatched %s in independent readback",
  async (field) => {
    const id = await create();
    await call(`/${id}/intake`, {});
    deps.PIPELINE = {
      fetch: async () =>
        Response.json({
          scope: {
            tenantId: scope.tenantId,
            workspaceId: scope.workspaceId,
            actorId: scope.actorId,
          },
          workId: "work-a",
          grantId,
          activationId: id,
          receipt: null,
          [field]: "wrong",
        }),
    };
    expect((await call(`/${id}`)).status).toBe(503);
  }
);
it("does not return a receipt after a grant is revoked during independent readback", async () => {
  const id = await create();
  await call(`/${id}/intake`, {});
  deps.PIPELINE = {
    fetch: async () => {
      fixture.raw.exec("UPDATE personal_hubspot_company_grants SET revoked_at='2026-11-10'");
      return Response.json({
        scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actorId: scope.actorId },
        workId: "work-a",
        grantId,
        activationId: id,
        receipt: null,
      });
    },
  };
  expect((await call(`/${id}`)).status).toBe(404);
});
