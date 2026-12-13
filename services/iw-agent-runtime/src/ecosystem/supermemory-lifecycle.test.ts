import { afterEach, describe, expect, it, vi } from "vitest";
import {
  searchTwinMemories,
  getTwinProfile,
  ingestTwinTurn,
  TWIN_EXTERNAL_MEMORY_UNAVAILABLE,
} from "./supermemory";
import { assembleContinuity } from "./continuity";
import type { Env } from "../types";

afterEach(() => vi.unstubAllGlobals());
describe("legacy direct Twin mirror lifecycle boundary", () => {
  it.each([
    ["tenant/a", "u1"],
    ["tenant_a", "u1"],
    ["tenant".repeat(30), "u1"],
    ["tenant".repeat(30), "u2"],
  ])(
    "does not read/export/delete provider records for %s/%s without lifecycle authority",
    async (tenant, user) => {
      const provider = vi.fn();
      vi.stubGlobal("fetch", provider);
      const env = { SUPERMEMORY_API_KEY: "configured-fixture-key" } as Env;
      expect(await searchTwinMemories(env, tenant, user, "private query")).toEqual({
        context: "",
        count: 0,
        unavailableReason: TWIN_EXTERNAL_MEMORY_UNAVAILABLE,
      });
      expect(await getTwinProfile(env, tenant, user)).toEqual({
        staticFacts: [],
        dynamicFacts: [],
        context: "",
        unavailableReason: TWIN_EXTERNAL_MEMORY_UNAVAILABLE,
      });
      expect(
        await ingestTwinTurn(env, tenant, user, {
          sessionId: "same-session",
          turnId: "same-turn",
          userMessage: "private",
          assistantReply: "private",
        })
      ).toEqual({ status: TWIN_EXTERNAL_MEMORY_UNAVAILABLE });
      expect(provider).not.toHaveBeenCalled();
    }
  );
  it("preserves authenticated Continuity grounding while direct mirror is unavailable", async () => {
    const provider = vi.fn();
    vi.stubGlobal("fetch", provider);
    const context = {
      tenantId: "t1",
      scopes: { org: [{ id: "approved-context" }], personal: [], team: [], role: [] },
      totalMemories: 1,
    };
    const continuity = vi.fn(async () => Response.json(context));
    const env = {
      CONTINUITY: { fetch: continuity },
      GATEWAY_CONNECTOR_AUTH_SECRET: "local-test-assertion",
      SUPERMEMORY_API_KEY: "configured-fixture-key",
    } as unknown as Env;
    expect(await assembleContinuity(env, "t1", { userId: "u1" })).toEqual(context);
    expect(await searchTwinMemories(env, "t1", "u1", "private")).toMatchObject({
      unavailableReason: TWIN_EXTERNAL_MEMORY_UNAVAILABLE,
    });
    expect(continuity).toHaveBeenCalledOnce();
    expect(provider).not.toHaveBeenCalled();
  });
});
