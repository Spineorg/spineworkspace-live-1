import { afterEach, expect, it, vi } from "vitest";
import worker from "../index";

afterEach(() => vi.unstubAllGlobals());
for (const prefix of ["/internal/nango", "/api/v1/connector/nango"]) {
  for (const action of ["session", "disconnect"]) {
    it(`production refuses legacy ${prefix}/${action} before broker or data access`, async () => {
      const broker = vi.fn(() => { throw new Error("Broker must not be called"); });
      const db = vi.fn(() => { throw new Error("Database must not be touched"); });
      vi.stubGlobal("fetch", broker);
      const env = {
        MANAGED_CONNECTION_ENVIRONMENT: "production", NANGO_SECRET_KEY: "fixture-enabled-broker-secret",
        EDGE_DB: { prepare: db },
      } as unknown as Parameters<typeof worker.fetch>[1];
      const response = await worker.fetch(new Request(`https://connector.test${prefix}/${action}`, {
        method: "POST", headers: { "content-type": "application/json", "x-tenant-id": "untrusted-tenant" },
        body: JSON.stringify({ integration_id: "github" }),
      }), env, {} as ExecutionContext);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "personal_connection_required" });
      expect(broker).not.toHaveBeenCalled();
      expect(db).not.toHaveBeenCalled();
    });
  }
}
