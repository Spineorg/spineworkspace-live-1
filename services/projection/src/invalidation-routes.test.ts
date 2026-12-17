import { describe, expect, it } from "vitest";

import { PROJECTION_ASSERTION_HEADER, routeProjectionState } from "./invalidation-routes";

const SECRET = "test-assertion-secret";

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://projection.internal${path}`, init);
}

describe("routeProjectionState — internal surface only", () => {
  it("ignores paths outside the projection state surface", async () => {
    const response = await routeProjectionState(request("/health"), {});
    expect(response).toBeNull();
  });

  it("fails closed when the assertion secret is not bound", async () => {
    const response = await routeProjectionState(
      request("/v1/projections/invalidate", { method: "POST" }),
      {}
    );
    expect(response?.status).toBe(503);
    const body = (await response!.json()) as { error: string };
    expect(body.error).toBe("projection_assertion_not_configured");
  });

  it("rejects a request with no assertion", async () => {
    const response = await routeProjectionState(
      request("/v1/projections/invalidate", { method: "POST" }),
      { PROJECTION_ASSERTION_SECRET: SECRET }
    );
    expect(response?.status).toBe(401);
    const body = (await response!.json()) as { error: string };
    expect(body.error).toBe("projection_assertion_invalid");
  });

  it("rejects a request with the wrong assertion", async () => {
    const response = await routeProjectionState(
      request("/v1/projections/invalidate", {
        method: "POST",
        headers: { [PROJECTION_ASSERTION_HEADER]: "not-the-secret" },
      }),
      { PROJECTION_ASSERTION_SECRET: SECRET }
    );
    expect(response?.status).toBe(401);
  });

  it("reports the state store unavailable rather than an empty, fresh answer", async () => {
    const response = await routeProjectionState(
      request("/v1/projections/stale?tenantId=tenant-a", {
        headers: { [PROJECTION_ASSERTION_HEADER]: SECRET },
      }),
      { PROJECTION_ASSERTION_SECRET: SECRET }
    );
    expect(response?.status).toBe(503);
    const body = (await response!.json()) as { error: string };
    expect(body.error).toBe("projection_state_store_unavailable");
  });

  it("accepts a secret supplied as a secret binding", async () => {
    const response = await routeProjectionState(
      request("/v1/projections/stale?tenantId=tenant-a", {
        headers: { [PROJECTION_ASSERTION_HEADER]: SECRET },
      }),
      { PROJECTION_ASSERTION_SECRET: { get: async () => SECRET } }
    );
    // Auth passed; the store is still unbound in this fixture.
    expect(response?.status).toBe(503);
    const body = (await response!.json()) as { error: string };
    expect(body.error).toBe("projection_state_store_unavailable");
  });
});
