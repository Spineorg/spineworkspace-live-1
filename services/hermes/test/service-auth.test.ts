import { describe, expect, it } from "vitest";
import { app } from "../src/index";
import { SERVICE_SECRET } from "./govern-stub";

describe("Hermes S5 Ingress Service Authentication", () => {
  const env = {
    SERVICE_SECRET,
  };

  it("denies unauthenticated calls to /orchestrate without x-service-secret", async () => {
    const res = await app.request(
      "/orchestrate",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": "tenant-test",
        },
        body: JSON.stringify({}),
      },
      env as never
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.code).toBe("SERVICE_AUTH_REQUIRED");
  });

  it("denies calls to /orchestrate with invalid x-service-secret", async () => {
    const res = await app.request(
      "/orchestrate",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": "tenant-test",
          "x-service-secret": "forged-secret",
        },
        body: JSON.stringify({}),
      },
      env as never
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.code).toBe("SERVICE_AUTH_REQUIRED");
  });

  it("denies unauthenticated calls to /workflows without x-service-secret", async () => {
    const res = await app.request(
      "/workflows",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ workflow: { id: "w1", name: "w", active: true, nodes: [], connections: {} } }),
      },
      env as never
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.code).toBe("SERVICE_AUTH_REQUIRED");
  });

  it("denies unauthenticated calls to /executions/:id without x-service-secret", async () => {
    const res = await app.request(
      "/executions/exec-123",
      {
        method: "GET",
        headers: {
          "x-tenant-id": "tenant-test",
        },
      },
      env as never
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.code).toBe("SERVICE_AUTH_REQUIRED");
  });

  it("denies unauthenticated calls to /stream/:id without x-service-secret", async () => {
    const res = await app.request(
      "/stream/exec-123",
      {
        method: "GET",
      },
      env as never
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.code).toBe("SERVICE_AUTH_REQUIRED");
  });

  it("accepts calls with valid x-service-secret past auth gate", async () => {
    // Valid service secret passes auth; should proceed to payload validation
    const res = await app.request(
      "/orchestrate",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": "tenant-test",
          "x-service-secret": SERVICE_SECRET,
        },
        body: JSON.stringify({}),
      },
      env as never
    );
    // 400 because body validation failed, NOT 403
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toBe("Invalid orchestration payload");
  });
});
