import { describe, expect, it, vi } from "vitest";
import type { SpineRequestContext } from "../gateway/request-context";
import { dispatchTool, type ToolBindings } from "./dispatch";

type StoredVector = { id: string; metadata?: Record<string, unknown> };

const principal = { userId: "user-a", tenantId: "tenant-a" } as SpineRequestContext;

function fabricBindings(existing: StoredVector[] = []) {
  const upsert = vi.fn(async (_vectors: StoredVector[]) => ({ mutationId: "mutation-1" }));
  const getByIds = vi.fn(async (ids: string[]) => existing.filter((vector) => ids.includes(vector.id)));
  const env = {
    AI: { run: vi.fn(async () => ({ data: [[0.1, 0.2, 0.3]] })) },
    VECTORIZE_INDEX: { upsert, getByIds },
  } as unknown as ToolBindings;
  return { env, upsert };
}

describe("fabric_embed tenant isolation", () => {
  it("stores the caller's own tenant even when the metadata names another tenant", async () => {
    const { env, upsert } = fabricBindings();

    const result = await dispatchTool(
      "fabric_embed",
      { text: "quarterly revenue", vector_id: "vector-1", metadata: { tenant_id: "tenant-b", topic: "kpi" } },
      principal,
      env,
    );

    expect(result).toMatchObject({ upserted: "vector-1" });
    expect(upsert).toHaveBeenCalledOnce();
    expect(upsert.mock.calls[0][0][0].metadata).toEqual({ topic: "kpi", tenant_id: "tenant-a" });
  });

  it("refuses a vector id that another tenant already owns", async () => {
    const { env, upsert } = fabricBindings([{ id: "vector-1", metadata: { tenant_id: "tenant-b" } }]);

    const result = await dispatchTool("fabric_embed", { text: "replacement", vector_id: "vector-1" }, principal, env);

    expect(result).toMatchObject({ status: "forbidden" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses a vector id already stored without a tenant key", async () => {
    const { env, upsert } = fabricBindings([{ id: "vector-1" }]);

    const result = await dispatchTool("fabric_embed", { text: "replacement", vector_id: "vector-1" }, principal, env);

    expect(result).toMatchObject({ status: "forbidden" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("lets a tenant update a vector it already owns", async () => {
    const { env, upsert } = fabricBindings([{ id: "vector-1", metadata: { tenant_id: "tenant-a" } }]);

    const result = await dispatchTool("fabric_embed", { text: "updated", vector_id: "vector-1" }, principal, env);

    expect(result).toMatchObject({ upserted: "vector-1" });
    expect(upsert).toHaveBeenCalledOnce();
  });
});
