/**
 * Contract generation consistency.
 *
 * The catalogue, the OpenAPI document and the SDK bindings are three views of
 * one registry. These tests assert they describe the same operation set, so a
 * change to one cannot silently diverge from the others.
 *
 * Cross-file drift (handler existence, SDK route literals, public exposure) is
 * covered by `scripts/validate/check-platform-contract.mjs`.
 */

import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  INTERNAL_OPERATIONS,
  PUBLIC_OPERATIONS,
  createOpenApi,
  filterPublicOperations,
} from "./platform-contract";
import { routePlatformDiscoveryRequest } from "./platform-catalog";

const ORIGIN = "https://gateway.spineworkspace.com";

function discovery(path: string): Promise<Response> {
  const response = routePlatformDiscoveryRequest(new Request(`${ORIGIN}${path}`));
  if (!response) throw new Error(`no discovery handler for ${path}`);
  return Promise.resolve(response);
}

describe("Platform contract generation", () => {
  it("publishes retained authority writes with concrete bodies and independent readbacks", () => {
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<
        string,
        Record<
          string,
          {
            requestBody?: { content: Record<string, { schema: { $ref: string } }> };
            responses: Record<string, unknown>;
            parameters?: Array<{ name: string; required: boolean }>;
          }
        >
      >;
    };
    for (const [path, method, schema] of [
      ["/api/v1/keys", "post", "ApiKeyIssue"],
      ["/api/v1/keys/{keyId}", "delete", "ApiKeyRevoke"],
      ["/api/v1/access/domain-roles/{memberId}", "put", "DomainRoleCommand"],
      ["/api/v1/control-registries", "post", "RegistryReviewCommand"],
      ["/api/v1/personal-continuity/context", "post", "PersonalContextSelect"],
      ["/api/v1/personal-continuity", "post", "PersonalMemorySave"],
      ["/api/v1/personal-continuity/{recordId}", "delete", "PersonalMemoryDelete"],
    ]) {
      const route = spec.paths[path][method];
      expect(route.requestBody?.content["application/json"].schema).toEqual({
        $ref: `#/components/schemas/${schema}`,
      });
      expect(route.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "x-expected-workspace-id", required: true }),
        ])
      );
    }
    expect(spec.paths["/api/v1/keys"].post.responses).toHaveProperty("201");
    expect(spec.paths["/api/v1/keys"].post.responses).toHaveProperty("200");
    for (const path of [
      "/api/v1/keys/{keyId}",
      "/api/v1/access/domain-roles/{memberId}",
      "/api/v1/control-registries/reviews/{requestKey}",
      "/api/v1/personal-continuity",
      "/api/v1/personal-continuity/{recordId}",
    ]) {
      expect(spec.paths[path].get.responses).toHaveProperty("200");
    }
  });

  it("documents machine access as bounded audited reads with exact scope", () => {
    const machine = INTERNAL_OPERATIONS.filter((operation) =>
      operation.path.startsWith("/api/v1/key-access/")
    );
    expect(machine).toHaveLength(2);
    for (const operation of machine) {
      expect(operation.method).toBe("GET");
      expect(operation.behavior.sideEffects).toBe("write");
      expect(operation.request.requiredHeaders).toEqual(["x-expected-workspace-id", "x-tenant-id"]);
      expect(operation.response.errors).toEqual(
        expect.arrayContaining([{ status: 429, code: "rate_limited" }])
      );
    }
  });

  it("describes direct Twin SSE without inventing a background job or JSON response", () => {
    const operation = INTERNAL_OPERATIONS.find(
      (entry) => entry.operationId === "twin_workspace_chat"
    );
    expect(operation).toMatchObject({
      behavior: { kind: "stream" },
      stream: {
        mediaType: "text/event-stream",
        completionEvent: "twin_complete",
        errorEvent: "error",
      },
    });
    expect(operation?.async).toBeUndefined();
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<
        string,
        { post: { responses: Record<string, { content: Record<string, unknown> }> } }
      >;
    };
    expect(
      Object.keys(spec.paths["/api/v1/cognitive/twin/chat"].post.responses["200"].content)
    ).toEqual(["text/event-stream"]);
    expect(
      Object.keys(spec.paths["/api/v1/cognitive/twin/chat"].post.responses["503"].content)
    ).toEqual(["application/json"]);
  });

  it("requires workspace selection for independent SDK reasoning and configuration writes", () => {
    for (const id of [
      "twin_ask",
      "twin_plan",
      "twin_signals",
      "twin_plan_read",
      "configuration_apply",
    ]) {
      const operation = INTERNAL_OPERATIONS.find((entry) => entry.operationId === id);
      expect(operation?.request.requiredHeaders).toContain("x-expected-workspace-id");
    }
    const plan = INTERNAL_OPERATIONS.find((entry) => entry.operationId === "twin_plan");
    expect(plan?.behavior.sideEffects).toBe("write");
    expect(plan?.evidence.readback).toBe("/api/v1/cognitive/twin/plans/{planId}");
  });

  it("publishes scoped decision writes and separate durable outcome readback", () => {
    const operation = INTERNAL_OPERATIONS.find(
      (entry) => entry.operationId === "workspace_approval_decide"
    );
    expect(operation).toMatchObject({
      method: "POST",
      path: "/api/v1/govern/approvals/{planId}/decide",
      sdk: null,
      request: {
        body: { $ref: "WorkspaceApprovalDecisionRequest" },
        requiredHeaders: ["x-expected-workspace-id"],
      },
      behavior: { approval: "required", sideEffects: "external" },
      async: {
        acceptance: { status: 202 },
        status: { method: "GET", path: "/api/v1/govern/approvals/{planId}/outcome" },
      },
    });
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<string, { post: { parameters: unknown[] } }>;
      components: { schemas: Record<string, { properties: Record<string, unknown> }> };
    };
    expect(spec.paths["/api/v1/govern/approvals/{planId}/decide"].post.parameters).toContainEqual({
      name: "x-expected-workspace-id",
      in: "header",
      required: true,
      schema: { type: "string", minLength: 1 },
    });
    expect(
      Object.keys(spec.components.schemas.WorkspaceApprovalDecisionRequest.properties).sort()
    ).toEqual(["decision", "governance_decision_id", "idempotency_key", "plan_hash", "reason"]);
  });
  it("documents the Knowledge owner's envelope and the required bounded search query", () => {
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<string, { get: { parameters: unknown[] } }>;
      components: { schemas: Record<string, unknown> };
    };
    expect(spec.paths["/api/v1/knowledge/search"].get.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "q",
          required: true,
          schema: expect.objectContaining({ type: "string", minLength: 1, maxLength: 1000 }),
        }),
        expect.objectContaining({
          name: "limit",
          required: false,
          schema: { type: "integer", minimum: 1, maximum: 100 },
        }),
      ])
    );
    expect(spec.components.schemas.KnowledgeSearchResponse).toMatchObject({
      required: ["success", "data", "correlation_id"],
      properties: {
        success: { const: true },
        data: {
          required: ["query", "results", "totalResults", "searchType", "processingTimeMs"],
          properties: { totalResults: { type: "integer", minimum: 0 } },
        },
      },
    });
  });

  it("publishes approval summaries as scoped read-only projections without an SDK decision binding", () => {
    const operation = INTERNAL_OPERATIONS.find(
      (entry) => entry.operationId === "workspace_approval_review"
    );
    expect(operation).toMatchObject({
      method: "GET",
      path: "/api/v1/govern/approvals/{planId}",
      sdk: null,
      behavior: { sideEffects: "read", approval: "none" },
      response: { success: { schema: "WorkspaceApprovalReviewResponse" } },
    });
    const spec = createOpenApi(ORIGIN) as {
      components: {
        schemas: Record<
          string,
          { properties: Record<string, { properties: Record<string, unknown> }> }
        >;
      };
    };
    const schema = spec.components.schemas.WorkspaceApprovalReviewResponse;
    expect(schema.properties.mode).toMatchObject({ const: "review_only" });
    expect(Object.keys(schema.properties.review.properties).sort()).toEqual([
      "capabilityId",
      "createdAt",
      "effects",
      "planHash",
      "planId",
      "reversibility",
      "risk",
      "toolCapabilityId",
    ]);
    const planId = schema.properties.review.properties.planId as { pattern: string };
    expect(new RegExp(planId.pattern).test("xpl_review-123")).toBe(true);
    expect(new RegExp(planId.pattern).test("wcp_review-123")).toBe(false);
    expect(schema.properties.review.properties.effects).toMatchObject({
      items: { properties: { description: { minLength: 1, maxLength: 2000 } } },
    });
  });

  it("publishes the required pending selectors and cancellation confirmation accepted by the owner", () => {
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<
        string,
        Record<string, { parameters: { name: string; required: boolean }[]; requestBody?: unknown }>
      >;
      components: { schemas: Record<string, unknown> };
    };
    expect(
      spec.paths["/api/v1/workbench/capability-plans"].get.parameters.map(({ name, required }) => ({
        name,
        required,
      }))
    ).toEqual([
      { name: "capabilityId", required: true },
      { name: "viewId", required: true },
      { name: "entityId", required: false },
      { name: "cursor", required: false },
    ]);
    expect(
      spec.paths["/api/v1/workbench/capability-plans/{planId}/cancel"].post.requestBody
    ).toMatchObject({
      required: true,
      content: {
        "application/json": { schema: { $ref: "#/components/schemas/CapabilityCancelRequest" } },
      },
    });
    expect(spec.components.schemas.CapabilityCancelRequest).toEqual({
      type: "object",
      required: ["confirmation"],
      properties: { confirmation: { type: "string", const: "cancel" } },
      additionalProperties: false,
    });
  });

  it("publishes the strict MCP endpoint registration shape accepted by the handler", () => {
    const spec = createOpenApi(ORIGIN) as { components: { schemas: Record<string, unknown> } };
    expect(spec.components.schemas.McpServerRegistrationRequest).toEqual({
      type: "object",
      required: ["name", "url"],
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 120 },
        url: {
          type: "string",
          format: "uri",
          minLength: 1,
          maxLength: 2048,
          description: "HTTPS endpoint without credentials, query parameters or fragments.",
        },
      },
    });
  });

  it("publishes every registry operation exactly once", () => {
    const ids = INTERNAL_OPERATIONS.map((operation) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(PUBLIC_OPERATIONS).toHaveLength(INTERNAL_OPERATIONS.length);
  });

  it("describes the same operation set in OpenAPI and in the catalogue", async () => {
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const openApiIds = new Set<string>();
    for (const pathItem of Object.values(spec.paths)) {
      for (const operation of Object.values(pathItem)) {
        openApiIds.add(operation.operationId);
      }
    }

    const body = (await (await discovery("/api/v1/platform/endpoints")).json()) as {
      operations: { operationId: string }[];
    };
    const catalogueIds = new Set(body.operations.map((operation) => operation.operationId));

    expect([...openApiIds].sort()).toEqual([...catalogueIds].sort());
    expect(openApiIds.size).toBe(INTERNAL_OPERATIONS.length);
  });

  it("keeps method, path and security identical between the registry and OpenAPI", () => {
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<string, Record<string, { security: unknown[] }>>;
    };

    for (const operation of INTERNAL_OPERATIONS) {
      const entry = spec.paths[operation.path]?.[operation.method.toLowerCase()];
      expect(entry, `${operation.operationId} missing from OpenAPI`).toBeDefined();

      const expectedSecurity =
        operation.access.authentication === "bearer"
          ? [{ bearerAuth: [] }]
          : operation.access.authentication === "oauth"
            ? [{ oauth2: [] }]
            : [];
      expect(entry.security, `${operation.operationId} security mismatch`).toEqual(
        expectedSecurity
      );
    }
  });

  it("carries the async command contract into OpenAPI", () => {
    const spec = createOpenApi(ORIGIN) as {
      paths: Record<string, Record<string, { "x-async"?: Record<string, unknown> }>>;
    };

    for (const operation of INTERNAL_OPERATIONS.filter((entry) => entry.async)) {
      const entry = spec.paths[operation.path]?.[operation.method.toLowerCase()];
      const asyncBlock = entry?.["x-async"] as
        | { acceptance: { operationIdField: string }; terminalStates: string[] }
        | undefined;

      expect(asyncBlock, `${operation.operationId} lost its async block`).toBeDefined();
      expect(asyncBlock?.acceptance.operationIdField).toBe(
        operation.async?.acceptance.operationIdField
      );
      expect(asyncBlock?.terminalStates).toEqual(operation.async?.terminalStates);
    }
  });

  it("never serves the handler path or the state writer", async () => {
    const body = await (await discovery("/api/v1/platform/endpoints")).text();

    for (const operation of INTERNAL_OPERATIONS) {
      expect(body).not.toContain(operation.evidence.handler);
    }
    // The state writer is a storage substrate, not a contract field. Assert the
    // public evidence object carries exactly the client-safe keys.
    const parsed = JSON.parse(body) as {
      operations: { evidence: Record<string, unknown> }[];
    };
    for (const operation of parsed.operations) {
      expect(Object.keys(operation.evidence).sort()).toEqual([
        "handlerVerified",
        "owner",
        "projection",
        "readback",
      ]);
    }
    expect(body).not.toContain("workers.dev");
    expect(body).not.toContain("postgres://");
  });

  it("filters by audience, service, stability and operationId", async () => {
    const publicOnly = filterPublicOperations({ audience: "public" });
    expect(publicOnly.length).toBeGreaterThan(0);
    expect(publicOnly.every((operation) => operation.audience === "public")).toBe(true);

    const single = (await (
      await discovery("/api/v1/platform/endpoints?operationId=execution_prepare")
    ).json()) as { operationCount: number; operations: { operationId: string }[] };
    expect(single.operationCount).toBe(1);
    expect(single.operations[0]?.operationId).toBe("execution_prepare");

    const missing = await discovery("/api/v1/platform/endpoints?operationId=does_not_exist");
    expect(missing.status).toBe(404);
  });

  it("keeps the compact descriptor list in step with the full contracts", async () => {
    const body = (await (await discovery("/api/v1/platform/endpoints")).json()) as {
      operations: { operationId: string; method: string; path: string }[];
      endpoints: { id: string; methods: string[]; path: string }[];
    };

    expect(body.endpoints).toHaveLength(body.operations.length);
    for (const [index, operation] of body.operations.entries()) {
      expect(body.endpoints[index]?.id).toBe(operation.operationId);
      expect(body.endpoints[index]?.methods).toEqual([operation.method]);
      expect(body.endpoints[index]?.path).toBe(operation.path);
    }
  });

  it("reports the contract version and operation count on the catalogue", async () => {
    const body = (await (await discovery("/api/v1/platform")).json()) as {
      version: string;
      contractVersion: string;
      operationCount: number;
      resources: Record<string, string>;
    };

    expect(body.version).toBe("spineworkspace-platform-catalog.v1");
    expect(body.contractVersion).toBe(CONTRACT_VERSION);
    expect(body.operationCount).toBe(INTERNAL_OPERATIONS.length);
    expect(body.resources.endpoints).toBe("/api/v1/platform/endpoints");
  });

  it("serves the OpenAPI document with the contract version attached", async () => {
    const response = await discovery("/api/v1/platform/openapi.json");
    const spec = (await response.json()) as {
      openapi: string;
      info: Record<string, string>;
      components: { schemas: Record<string, unknown> };
    };

    expect(response.headers.get("Content-Type")).toContain("openapi+json");
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info["x-contract-version"]).toBe(CONTRACT_VERSION);
    expect(Object.keys(spec.components.schemas).length).toBeGreaterThan(20);
  });
});

it("publishes both new and replay success responses for durable personal intake creation", () => {
  const spec = createOpenApi(ORIGIN) as {
    paths: Record<string, { post?: { responses: Record<string, { content: unknown }> } }>;
  };
  const responses = spec.paths["/api/v1/activation/personal/hubspot"].post!.responses;
  expect(responses["200"].content).toEqual(responses["201"].content);
  expect(responses["409"].content).not.toEqual(responses["201"].content);
});
