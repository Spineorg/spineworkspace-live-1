import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { contentHash, PERSONAL_HUBSPOT_UPDATE_TOOL, type D1Like } from "@spineworkspace/capability";
import govern, { type Env as GovernEnv } from "../../govern/src/index";
import {
  handleWorkspaceApprovalReview,
  type ApprovalReviewScope,
} from "./workspace-approval-review";

const scope: ApprovalReviewScope = {
  tenantId: "tenant-review",
  workspaceId: "workspace-review",
  actorId: "reviewer",
  membershipRole: "admin",
  productSessionVerified: true,
};
const planId = "xpl_review";
const path = `/api/v1/govern/approvals/${planId}`;
const serviceSecret = "fixture-internal-secret";
let raw: DatabaseSync;
let env: GovernEnv;
let plan: Record<string, unknown>;

beforeEach(async () => {
  raw = new DatabaseSync(":memory:");
  raw.exec(
    readFileSync(
      new NodeURL(
        "../../../sql-migrations/d1/013_capability_fabric_authority.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  const db: D1Like = {
    prepare(sql) {
      let values: SQLInputValue[] = [];
      const statement = {
        bind(...args: unknown[]) {
          values = args as SQLInputValue[];
          return statement;
        },
        async first<T>() {
          return (raw.prepare(sql).get(...values) ?? null) as T | null;
        },
        async all<T>() {
          return { results: raw.prepare(sql).all(...values) as T[] };
        },
        async run() {
          throw new Error("Plan review must not write");
        },
      };
      return statement;
    },
  };
  env = {
    DB: db,
    CONNECTIONS_DB: db,
    SERVICE_SECRET: serviceSecret,
    APPROVAL_SIGNING_SECRET: "fixture-signing",
  };
  const contents = {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    actorId: "preparer",
    actorType: "human",
    capabilityId: "ticket.create",
    toolCapabilityId: "jira.ticket.create",
    connectionId: "private-connection",
    normalizedInput: { description: "Private complete input", token: "private-input-token" },
    expectedEffects: [
      {
        kind: "ticket",
        operation: "create",
        targetType: "ticket",
        description: "Create the reviewed ticket",
        assertions: { private: "private-assertion" },
      },
    ],
    evidenceContext: [
      {
        id: "evidence",
        uri: "https://private.fixture?token=private-uri",
        capturedAt: "2026-11-10T00:00:00Z",
      },
    ],
    riskClass: "medium",
    reversibility: "reversible",
    route: "connector",
    idempotencyKey: "private-idempotency",
    correlationId: "private-correlation",
    createdAt: "2026-11-10T00:00:00Z",
  };
  plan = { id: planId, ...contents, planHash: await contentHash(contents) };
  save();
});
afterEach(() => raw.close());

function save() {
  raw
    .prepare(
      "INSERT OR REPLACE INTO execution_plans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run(
      planId,
      String(plan.tenantId),
      String(plan.workspaceId),
      String(plan.actorId),
      String(plan.capabilityId),
      String(plan.toolCapabilityId),
      "connection",
      "idempotency",
      "correlation",
      "medium",
      "reversible",
      String(plan.planHash),
      JSON.stringify(plan),
      String(plan.createdAt)
    );
}
function fixture() {
  const fetch = vi.fn(async (request: Request) => govern.request(request, {}, env));
  const call = (
    overrides: Partial<ApprovalReviewScope> = {},
    route = path,
    init: RequestInit = {}
  ) =>
    handleWorkspaceApprovalReview(
      new Request(`https://gateway.fixture${route}`, init),
      { ...scope, ...overrides },
      { govern: { fetch }, serviceSecret }
    );
  return { call, fetch };
}

it("reads the persisted exact plan through Govern and projects a safe, immutable summary without a write", async () => {
  const { call, fetch } = fixture();
  const response = await call({}, path, {
    headers: {
      "x-tenant-id": "forged",
      "x-actor-id": "forged",
      authorization: "Bearer private-browser-token",
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body).toEqual({
    mode: "review_only",
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
    review: {
      planId,
      planHash: plan.planHash,
      capabilityId: "ticket.create",
      toolCapabilityId: "jira.ticket.create",
      risk: "medium",
      reversibility: "reversible",
      createdAt: plan.createdAt,
      effects: [
        { operation: "create", targetType: "ticket", description: "Create the reviewed ticket" },
      ],
    },
  });
  expect(JSON.stringify(body)).not.toMatch(
    /private-|normalizedInput|connectionId|evidenceContext|approval_token/
  );
  const forwarded = fetch.mock.calls[0]![0];
  expect(forwarded.method).toBe("GET");
  expect(forwarded.headers.get("x-tenant-id")).toBe(scope.tenantId);
  expect(forwarded.headers.get("x-actor-id")).toBe(scope.actorId);
  expect(forwarded.headers.has("authorization")).toBe(false);
  expect(raw.prepare("SELECT * FROM execution_idempotency").all()).toEqual([]);
});

it("denies stale sessions, non-admin actors and changed workspace before owner access", async () => {
  const { call, fetch } = fixture();
  expect((await call({ productSessionVerified: false })).status).toBe(401);
  expect((await call({ membershipRole: "member" })).status).toBe(403);
  expect((await call({ workspaceId: "" })).status).toBe(401);
  expect(
    (await call({}, path, { headers: { "x-expected-workspace-id": "old-workspace" } })).status
  ).toBe(409);
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps cross-tenant, cross-workspace and another actor's personal grant plans private", async () => {
  const { call } = fixture();
  expect((await call({ tenantId: "foreign-tenant" })).status).toBe(404);
  expect((await call({ workspaceId: "foreign-workspace" })).status).toBe(404);
  plan.toolCapabilityId = PERSONAL_HUBSPOT_UPDATE_TOOL;
  const { id: _id, planHash: _hash, ...contents } = plan;
  plan.planHash = await contentHash(contents);
  save();
  expect((await call()).status).toBe(404);
  expect((await call({ actorId: "preparer", membershipRole: "owner" })).status).toBe(200);
});

it("refuses mutated persisted input even when the displayed fields did not change", async () => {
  plan.normalizedInput = { description: "Changed input" };
  save();
  const response = await fixture().call();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "approval_review_unavailable" });
});

it.each([2_000, 2_001])("honors Govern's effect description boundary at %s characters", async (length) => {
  const description = "d".repeat(length);
  plan.expectedEffects = (plan.expectedEffects as Record<string, unknown>[]).map((effect) => ({
    ...effect, description,
  }));
  const contents = { ...plan };
  delete contents.id;
  delete contents.planHash;
  plan.planHash = await contentHash(contents);
  save();
  const response = await fixture().call();
  expect(response.status).toBe(length === 2_000 ? 200 : 503);
  if (length === 2_000) {
    expect(await response.json()).toMatchObject({ review: { effects: [{ description }] } });
  } else {
    expect(await response.json()).toEqual({ error: "approval_review_unavailable" });
  }
});

it("does not accept Workbench proposal IDs, selectors, or decision writes", async () => {
  const { call, fetch } = fixture();
  expect((await call({}, "/api/v1/govern/approvals/wcp_review")).status).toBe(400);
  expect((await call({}, `${path}?workspaceId=foreign`)).status).toBe(400);
  expect(
    (await call({}, path, { method: "POST", body: JSON.stringify({ decision: "approve" }) })).status
  ).toBe(405);
  expect(fetch).not.toHaveBeenCalled();
});

it("fails closed for unavailable or malformed owner responses", async () => {
  const request = new Request(`https://gateway.fixture${path}`);
  expect((await handleWorkspaceApprovalReview(request, scope, { serviceSecret })).status).toBe(503);
  for (const response of [
    Response.json({ found: true, plan: {} }),
    Response.json({ private: "failure" }, { status: 500 }),
  ]) {
    const result = await handleWorkspaceApprovalReview(request, scope, {
      serviceSecret,
      govern: { fetch: async () => response },
    });
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "approval_review_unavailable" });
  }
});
