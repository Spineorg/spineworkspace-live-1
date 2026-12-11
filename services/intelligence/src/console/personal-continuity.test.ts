import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  PersonalContinuityAckSchema,
  TWIN_DOMAIN_CONTEXT_HEADER,
  twinDomainContextHeader,
} from "@spineworkspace/contracts";
import { personalContinuityFixture } from "../../../pipeline/test/personal-continuity-fixture";
import { handlePersonalContinuity } from "../../../pipeline/src/personal-continuity";
import { upsertActiveContext } from "../../../mcp-connector/src/active-context";
import { resolveTwinDomainContext } from "../../../gateway/src/twin-domain-context";
const mocks = vi.hoisted(() => ({
  stream: vi.fn(),
  recall: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@spineworkspace/cloudflare-adapters", async (original) => ({
  ...(await original<typeof import("@spineworkspace/cloudflare-adapters")>()),
  createTenantModelGateway: () => ({ stream: mocks.stream }),
}));
vi.mock("../lib/model-inventory", () => ({
  buildIntelligenceModelInventory: async () => ({
    routes: [{ id: "fixture-model" }],
    resolveCredential: async () => "fixture",
  }),
}));
vi.mock("./scoped-memory", () => ({
  recallWorkspaceMemory: mocks.recall,
  captureWorkspaceMemory: mocks.capture,
}));
import { handleWorkspaceTwinOperation } from "./workspace-twin";
import { handleWorkspaceTwinChat } from "./workspace-twin-chat";
let fixture: ReturnType<typeof personalContinuityFixture>,
  headers: Record<string, string>,
  recordId: string;
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
};
const env = () => ({
  DB: fixture.db,
  SERVICE_SECRET: "fixture",
  PIPELINE: {
    fetch: async (req: Request) =>
      handlePersonalContinuity(req, {
        CACHE_DB: fixture.db,
        SERVICE_SECRET: "fixture",
      }),
  },
});
const request = (body: unknown, overrides: Record<string, string> = {}) =>
  new Request("https://intelligence/internal/workspace-twin/ask", {
    method: "POST",
    headers: { ...headers, ...overrides },
    body: JSON.stringify(body),
  });
beforeEach(async () => {
  fixture = personalContinuityFixture();
  await upsertActiveContext(
    fixture.db,
    { tenantId: "tenant-a", userId: "actor-a", role: "member" },
    {
      eventId: "initial",
      route: "/workspace/personal/continuity",
      viewId: "personal-continuity",
      contextId: "personal-fixture",
      eventType: "view.opened",
      occurredAt: new Date().toISOString(),
    }
  );
  const access = await resolveTwinDomainContext(fixture.db, scope);
  headers = {
    "content-type": "application/json",
    "x-service-secret": "fixture",
    "x-tenant-id": "tenant-a",
    "x-workspace-id": "workspace-a",
    "x-actor-id": "actor-a",
    "x-actor-role": "member",
    [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader(access),
  };
  const saved = await handlePersonalContinuity(
    new Request("https://pipeline/internal/personal-continuity", {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestKey: crypto.randomUUID(),
        threadId: "11111111-1111-4111-8111-111111111111",
        title: "Private reading",
        content: "I stopped at chapter seven",
      }),
    }),
    { CACHE_DB: fixture.db, SERVICE_SECRET: "fixture" }
  );
  expect(saved.status).toBe(200);
  recordId = PersonalContinuityAckSchema.parse(await saved.json()).recordId;
  mocks.stream.mockReset().mockImplementation(async function* () {
    yield { content: "Continue with chapter eight" };
  });
  mocks.recall.mockReset();
  mocks.capture.mockReset();
});
afterEach(() => fixture.close());
it("resumes exact human record after owner restart, preserving provenance without business memory or AI capture", async () => {
  fixture.restart();
  const response = await handleWorkspaceTwinOperation(
    request({ query: "Where should I resume?", personal_memory_id: recordId }),
    env()
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    response: "Continue with chapter eight",
    citations: [`personal-continuity:${recordId}`],
    canonicalAuthority: false,
  });
  expect(mocks.stream.mock.calls[0][0].systemPrompt).toContain("I stopped at chapter seven");
  expect(mocks.stream.mock.calls[0][0].systemPrompt).toContain(
    "11111111-1111-4111-8111-111111111111"
  );
  expect(mocks.recall).not.toHaveBeenCalled();
  expect(mocks.capture).not.toHaveBeenCalled();
  expect(fixture.sql.prepare("SELECT count(*) n FROM personal_memory_records").get()?.n).toBe(1);
});
it.each([
  "UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'",
  "UPDATE tenants SET status='disabled'",
  "UPDATE active_work_context SET expires_at='2000-01-01T00:00:00Z'",
  "UPDATE active_work_context SET route='/workspace/work/sales/dashboard'",
])("suppresses resumed output if authority changes during inference: %s", async (change) => {
  mocks.stream.mockImplementation(async function* () {
    yield { content: "Sensitive generated continuation" };
    fixture.sql.exec(change);
  });
  const response = await handleWorkspaceTwinChat(
    request({ message: "Continue", personal_memory_id: recordId }),
    env()
  );
  const body = await response.text();
  expect(body).toContain('"type":"error"');
  expect(body).not.toContain("Sensitive generated continuation");
  expect(body).not.toContain('"type":"twin_complete"');
  expect(mocks.capture).not.toHaveBeenCalled();
});
it("suppresses output after explicit deletion and never invents an answer from missing memory", async () => {
  mocks.stream.mockImplementation(async function* () {
    yield { content: "not allowed" };
    await handlePersonalContinuity(
      new Request(`https://pipeline/internal/personal-continuity/${recordId}`, {
        method: "DELETE",
        headers,
        body: JSON.stringify({ requestKey: crypto.randomUUID() }),
      }),
      { CACHE_DB: fixture.db, SERVICE_SECRET: "fixture" }
    );
  });
  expect(
    (
      await handleWorkspaceTwinOperation(
        request({ query: "Continue", personal_memory_id: recordId }),
        env()
      )
    ).status
  ).toBe(503);
  mocks.stream.mockClear();
  expect(
    (
      await handleWorkspaceTwinOperation(
        request({ query: "Continue", personal_memory_id: recordId }),
        env()
      )
    ).status
  ).toBe(503);
  expect(mocks.stream).not.toHaveBeenCalled();
});
it("denies cross-principal or cross-workspace note resume before inference", async () => {
  for (const override of [
    { "x-actor-id": "actor-b" },
    { "x-workspace-id": "workspace-b" },
  ] as Array<Record<string, string>>)
    expect(
      (
        await handleWorkspaceTwinOperation(
          request({ query: "Read another note", personal_memory_id: recordId }, override),
          env()
        )
      ).status
    ).toBe(503);
  expect(mocks.stream).not.toHaveBeenCalled();
});
it("cannot mix Personal memory with business evidence, history or a business lane", async () => {
  for (const input of [
    {
      message: "Continue",
      personal_memory_id: recordId,
      entity_id: "business",
    },
    { message: "Continue", personal_memory_id: recordId, history: [] },
    { message: "Continue", entity_id: "business" },
  ])
    expect((await handleWorkspaceTwinChat(request(input), env())).status).toBe(409);
  const business = {
    ...headers,
    [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({
      version: 1,
      mode: "unrestricted",
      domainId: "sales",
      contextKey: "a".repeat(64),
    }),
  };
  expect(
    (
      await handleWorkspaceTwinOperation(
        request({ query: "Continue", personal_memory_id: recordId }, business),
        env()
      )
    ).status
  ).toBe(409);
  expect(mocks.stream).not.toHaveBeenCalled();
});
