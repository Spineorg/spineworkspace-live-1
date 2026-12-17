import {
  PersonalContextEvidenceSchema,
  PersonalContinuityAckSchema,
  PersonalContinuityEvidenceSchema,
} from "@spineworkspace/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { personalContinuityFixture } from "../../pipeline/test/personal-continuity-fixture";
import { handlePersonalContinuity } from "../../pipeline/src/personal-continuity";
import {
  upsertActiveContext,
  ActiveContextEventSchema,
} from "../../mcp-connector/src/active-context";
import { handlePersonalContinuityGateway } from "./personal-continuity";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "member",
  productSessionVerified: true,
};
const command = {
  requestKey: "11111111-1111-4111-8111-111111111111",
  threadId: "22222222-2222-4222-8222-222222222222",
  title: "Private next step",
  content: "I want to finish my reading plan",
};
let fixture: ReturnType<typeof personalContinuityFixture>,
  deps: Parameters<typeof handlePersonalContinuityGateway>[2];
const request = (
  suffix = "",
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {}
) =>
  new Request(`https://gateway/api/v1/personal-continuity${suffix}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-expected-workspace-id": "workspace-a",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const call = (req: Request) => handlePersonalContinuityGateway(req, scope, deps);
async function select() {
  const response = await call(request("/context", "POST", { requestKey: command.requestKey }));
  expect(response.status).toBe(200);
  return PersonalContextEvidenceSchema.parse(await response.json());
}
beforeEach(() => {
  fixture = personalContinuityFixture();
  deps = {
    DB: fixture.db,
    serviceSecret: "fixture-service",
    gatewayConnectorSecret: "fixture-mcp",
    pipeline: {
      fetch: vi.fn(async (req) =>
        handlePersonalContinuity(req, {
          CACHE_DB: fixture.db,
          SERVICE_SECRET: "fixture-service",
        })
      ),
    },
    mcpConnector: {
      fetch: vi.fn(async (req) => {
        expect(req.headers.get("x-iw-gateway-auth")).toBe("fixture-mcp");
        expect(req.headers.get("cf-worker")).toBe("spineworkspace-gateway");
        const input = (await req.json()) as { event: unknown };
        const event = ActiveContextEventSchema.parse(input.event);
        const activeContext = await upsertActiveContext(
          fixture.db,
          {
            tenantId: req.headers.get("x-tenant-id")!,
            userId: req.headers.get("x-user-id")!,
            role: "member",
          },
          event
        );
        return Response.json({ activeContext }, { status: 202 });
      }),
    },
  };
});
afterEach(() => fixture.close());
it("selects through the retained context writer, independently reads owner data and survives restart", async () => {
  const selected = await select();
  expect(selected.version).toBe("personal-context.v1");
  expect(
    fixture.sql.prepare("SELECT department FROM active_work_context").get()?.department
  ).toBeNull();
  const ack = PersonalContinuityAckSchema.parse(
    await (await call(request("", "POST", command))).json()
  );
  expect(ack.recordId).toMatch(/^pmr_/);
  fixture.restart();
  const data = PersonalContinuityEvidenceSchema.parse(
    await (await call(request(`/${ack.recordId}`))).json()
  );
  expect(data.records[0]).toMatchObject({
    content: command.content,
    authorship: "human",
    threadId: command.threadId,
  });
  expect(
    (
      await call(
        request(`/${ack.recordId}`, "DELETE", {
          requestKey: crypto.randomUUID(),
        })
      )
    ).status
  ).toBe(200);
  expect(
    PersonalContinuityEvidenceSchema.parse(await (await call(request(`/${ack.recordId}`))).json())
      .records[0].state
  ).toBe("deleted");
});
it("ignores forged scope and private context headers and requires a verified current workspace", async () => {
  expect(
    (
      await handlePersonalContinuityGateway(
        request(),
        { ...scope, productSessionVerified: false },
        deps
      )
    ).status
  ).toBe(401);
  expect(
    (
      await call(
        request(
          "/context",
          "POST",
          { requestKey: command.requestKey },
          { "x-expected-workspace-id": "other" }
        )
      )
    ).status
  ).toBe(409);
  expect(deps.mcpConnector!.fetch).not.toHaveBeenCalled();
  await select();
  expect(
    (
      await call(
        request("", "POST", command, {
          "x-actor-id": "actor-b",
          "x-tenant-id": "other",
          "x-twin-domain-context": "forged",
        })
      )
    ).status
  ).toBe(200);
  expect(
    fixture.sql.prepare("SELECT principal_id,tenant_id FROM personal_memory_records").get()
  ).toEqual({ principal_id: "actor-a", tenant_id: "tenant-a" });
});
it("does not report selection from an acknowledgement without persisted context", async () => {
  deps.mcpConnector = {
    fetch: vi.fn(async () => Response.json({ activeContext: { route: "/workspace/personal" } })),
  };
  expect((await call(request("/context", "POST", { requestKey: command.requestKey }))).status).toBe(
    409
  );
});
it("rejects revoked membership before selecting and after an owner read", async () => {
  fixture.sql.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'");
  expect((await call(request("/context", "POST", { requestKey: command.requestKey }))).status).toBe(
    403
  );
  expect(deps.mcpConnector!.fetch).not.toHaveBeenCalled();
  fixture.sql.exec("UPDATE tenant_users SET status='active' WHERE principal_id='actor-a'");
  await select();
  await call(request("", "POST", command));
  const real = deps.pipeline!;
  deps.pipeline = {
    fetch: async (req) => {
      const response = await real.fetch(req);
      fixture.sql.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'");
      return response;
    },
  };
  const response = await call(request());
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain(command.content);
});
it("rejects a selection overwritten before independent readback", async () => {
  const original = deps.mcpConnector!;
  deps.mcpConnector = {
    fetch: async (req) => {
      const response = await original.fetch(req);
      fixture.sql.exec("UPDATE active_work_context SET route='/workspace/work/sales/dashboard'");
      return response;
    },
  };
  expect((await call(request("/context", "POST", { requestKey: command.requestKey }))).status).toBe(
    409
  );
});
it("does not serve forged owner evidence or execute a command in business context", async () => {
  await select();
  fixture.sql.exec("UPDATE active_work_context SET route='/workspace/work/sales/dashboard'");
  expect((await call(request("", "POST", command))).status).toBe(409);
  expect(deps.pipeline!.fetch).not.toHaveBeenCalled();
  await select();
  deps.pipeline = {
    fetch: async () =>
      Response.json({
        version: "personal-continuity.v1",
        scope: {
          tenantId: "tenant-a",
          workspaceId: "workspace-a",
          principalId: "other",
        },
        records: [],
      }),
  };
  expect((await call(request())).status).toBe(503);
});
