import { describe, expect, it } from "vitest";

import { parseContextInvalidationEvent } from "@spineworkspace/context-contracts";

import { buildInvalidationSnapshotQuery } from "./context-invalidation.js";

function query(input: Record<string, unknown>) {
  const event = parseContextInvalidationEvent(input);
  if ("error" in event) throw new Error(event.error);
  return buildInvalidationSnapshotQuery(event);
}

describe("CTX-01 bounded invalidation query", () => {
  it("scopes source invalidation to tenant, workspace, and selected entity", () => {
    const built = query({
      tenantId: "tenant-a",
      cause: "source",
      workspaceId: "workspace-a",
      entityId: "account-a",
    });
    expect(built.sql).toContain("tenant_id = ?1");
    expect(built.sql).toContain("workspace_id = ?2");
    expect(built.sql).toContain("selected_spine_id = ?3");
    expect(built.sql).toContain("LIMIT");
    expect(built.sql).not.toMatch(/WHERE tenant_id = \?1\s+LIMIT/);
    expect(built.binds).toEqual(["tenant-a", "workspace-a", "account-a", 80]);
  });

  it("fans source invalidation out across the invalidated entity set (CTX-02)", () => {
    const event = parseContextInvalidationEvent({
      tenantId: "tenant-a",
      cause: "source",
      entityId: "account-a",
    });
    if ("error" in event) throw new Error(event.error);
    const built = buildInvalidationSnapshotQuery(event, new Set(["account-a", "account-neighbor"]));
    expect(built.sql).toContain("selected_spine_id IN (?2, ?3)");
    expect(built.binds).toEqual(["tenant-a", "account-a", "account-neighbor", 80]);
  });

  it("scopes work invalidation through the bundle work id, not a tenant-wide scan", () => {
    const built = query({
      tenantId: "tenant-a",
      cause: "work",
      workId: "work-renewal-1",
    });
    expect(built.sql).toContain("json_extract(context_bundle_json, '$.assemblyIntent.workId')");
    expect(built.sql).toContain("json_extract(context_bundle_json, '$.workRoot.workId')");
    expect(built.sql).toContain("LIMIT");
    expect(built.binds).toEqual(["tenant-a", "work-renewal-1", 80]);
  });

  it("pages config invalidation instead of selecting every tenant snapshot at once", () => {
    const built = query({
      tenantId: "tenant-a",
      cause: "config",
    });
    expect(built.sql).toContain("tenant_id = ?1");
    expect(built.sql).toContain("LIMIT ?2");
    expect(built.binds).toEqual(["tenant-a", 80]);
  });
});
