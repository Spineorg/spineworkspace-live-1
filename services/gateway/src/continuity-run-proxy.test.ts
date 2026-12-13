import { describe, expect, it } from "vitest";
import { proxyContinuityRunRead } from "./continuity-run-proxy";

describe("proxyContinuityRunRead", () => {
  it("forwards the resolved tenant and drops a client tenant", async () => {
    let seen: { tenant: string | null; search: string; worker: string | null } | null = null;
    const pipeline = {
      fetch: async (request: Request) => {
        const url = new URL(request.url);
        seen = {
          tenant: request.headers.get("x-tenant-id"),
          search: url.search,
          worker: request.headers.get("cf-worker"),
        };
        return Response.json({ tenant_id: request.headers.get("x-tenant-id"), runs: [] });
      },
    };

    const response = await proxyContinuityRunRead(
      new Request("https://gateway.spineworkspace.com/api/v1/spine/continuity-runs?tenant_id=tenant-b", {
        headers: { "x-tenant-id": "tenant-b" },
      }),
      { PIPELINE: pipeline },
      "tenant-a"
    );

    expect(response.status).toBe(200);
    expect(seen).toEqual({
      tenant: "tenant-a",
      search: "",
      worker: "spineworkspace-gateway",
    });
  });

  it("refuses when the caller has no resolved tenant", async () => {
    const response = await proxyContinuityRunRead(
      new Request("https://gateway.spineworkspace.com/api/v1/spine/continuity-runs"),
      { PIPELINE: { fetch: async () => Response.json({ runs: [] }) } },
      ""
    );
    expect(response.status).toBe(401);
  });
});
