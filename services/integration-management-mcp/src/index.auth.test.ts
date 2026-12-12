import { describe, expect, it } from "vitest";

import worker, { type Bindings } from "./worker";

describe("capability registry internal auth", () => {
  it("rejects unauthenticated registry reads before touching the database", async () => {
    const env = {
      ENVIRONMENT: "production",
      SERVICE_SECRET: "svc-secret",
    } satisfies Bindings;

    const res = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/tools"),
      env
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ error: "forbidden" });
  });

  it("allows an authenticated internal caller to reach registry availability checks", async () => {
    const env = {
      ENVIRONMENT: "production",
      SERVICE_SECRET: "svc-secret",
    } satisfies Bindings;

    const res = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/tools", {
        headers: { "x-service-secret": "svc-secret" },
      }),
      env
    );

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({
      error: "capability_registry_unavailable",
    });
  });

  it("rejects a service-binding header without verified internal credentials", async () => {
    const env = { ENVIRONMENT: "production" } satisfies Bindings;

    const res = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/tools", {
        headers: { "cf-worker": "spineworkspace-govern-worker" },
      }),
      env
    );

    expect(res.status).toBe(403);
  });
});

describe("host environment inventory endpoint", () => {
  const env = {
    ENVIRONMENT: "production",
    SERVICE_SECRET: "svc-secret",
    DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db",
  } satisfies Bindings;

  const auth = { "x-service-secret": "svc-secret" };
  const scope = {
    "x-tenant-id": "iw-customer-zero",
    "x-workspace-id": "iw-customer-zero",
  };

  it("rejects unauthenticated inventory reads and writes", async () => {
    const get = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/host-inventory"),
      env
    );
    const post = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/host-inventory", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      env
    );
    expect(get.status).toBe(403);
    expect(post.status).toBe(403);
  });

  it("requires tenant and workspace scope headers", async () => {
    const res = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/host-inventory", {
        headers: { ...auth },
      }),
      env
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: "missing x-tenant-id or x-workspace-id",
    });
  });

  it("rejects assets with unknown asset kinds", async () => {
    const res = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/host-inventory", {
        method: "POST",
        headers: { "content-type": "application/json", ...auth, ...scope },
        body: JSON.stringify({
          asset: {
            id: "hei_test",
            host: "devin",
            assetId: "something",
            assetKind: "not_a_kind",
            capabilityClasses: ["repo.read"],
            lifecycleState: "discovered",
            authorizationState: "unknown",
            healthState: "unknown",
          },
        }),
      }),
      env
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: "invalid_host_environment_asset",
    });
  });

  it("rejects empty asset payloads", async () => {
    const res = await worker.fetch(
      new Request("https://integration-management/api/v1/capability-registry/host-inventory", {
        method: "POST",
        headers: { "content-type": "application/json", ...auth, ...scope },
        body: JSON.stringify({ assets: [] }),
      }),
      env
    );
    expect(res.status).toBe(400);
  });
});
