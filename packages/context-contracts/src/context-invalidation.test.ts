import { describe, expect, it } from "vitest";

import {
  deriveContextCacheKeys,
  matchesContextCacheTarget,
  parseContextInvalidationEvent,
} from "./context-invalidation.js";

const tenantA = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  principalId: "principal-a",
  entityId: "account-a",
  workId: "work-a",
};

describe("parseContextInvalidationEvent", () => {
  it("rejects events without a tenant or a known cause", () => {
    expect(parseContextInvalidationEvent(null)).toEqual({ error: "INVALID_INVALIDATION_EVENT" });
    expect(parseContextInvalidationEvent({ cause: "source", entityId: "account-a" })).toEqual({
      error: "TENANT_REQUIRED",
    });
    expect(parseContextInvalidationEvent({ tenantId: "tenant-a", cause: "invented" })).toEqual({
      error: "INVALID_INVALIDATION_CAUSE",
    });
  });

  it("requires the facet that names the cache slice", () => {
    expect(parseContextInvalidationEvent({ tenantId: "tenant-a", cause: "source" })).toEqual({
      error: "ENTITY_REQUIRED",
    });
    expect(parseContextInvalidationEvent({ tenantId: "tenant-a", cause: "permission" })).toEqual({
      error: "PRINCIPAL_REQUIRED",
    });
    expect(parseContextInvalidationEvent({ tenantId: "tenant-a", cause: "work" })).toEqual({
      error: "WORK_REQUIRED",
    });
    expect(parseContextInvalidationEvent({ tenantId: "tenant-a", cause: "approval" })).toEqual({
      error: "WORK_OR_ENTITY_REQUIRED",
    });
  });

  it("accepts a config change without a SHA (unsigned pin still invalidates)", () => {
    expect(parseContextInvalidationEvent({ tenantId: "tenant-a", cause: "config" })).toEqual({
      tenantId: "tenant-a",
      cause: "config",
    });
  });
});

describe("deriveContextCacheKeys", () => {
  it("is sorted and stable for the same event", () => {
    const event = {
      tenantId: "tenant-a",
      cause: "approval" as const,
      workspaceId: "workspace-a",
      workId: "work-a",
      entityId: "account-a",
    };
    const first = deriveContextCacheKeys(event);
    const second = deriveContextCacheKeys({ ...event });
    expect(first).toEqual(second);
    expect(first).toEqual([...first].sort());
    expect(first).toContain("context:tenant-a:work:work-a");
    expect(first).toContain("context:tenant-a:entity:account-a");
  });
});

describe("matchesContextCacheTarget", () => {
  it("never matches across tenants", () => {
    const event = parseContextInvalidationEvent({
      tenantId: "tenant-a",
      cause: "source",
      entityId: "account-a",
    });
    if ("error" in event) throw new Error(event.error);
    expect(
      matchesContextCacheTarget(event, { ...tenantA, tenantId: "tenant-b" })
    ).toBe(false);
  });

  it("does not let a workspace-scoped event hit another workspace", () => {
    const event = parseContextInvalidationEvent({
      tenantId: "tenant-a",
      cause: "work",
      workspaceId: "workspace-a",
      workId: "work-a",
    });
    if ("error" in event) throw new Error(event.error);
    expect(
      matchesContextCacheTarget(event, { ...tenantA, workspaceId: "workspace-b" })
    ).toBe(false);
    expect(
      matchesContextCacheTarget(event, { ...tenantA, workspaceId: null })
    ).toBe(false);
    expect(matchesContextCacheTarget(event, tenantA)).toBe(true);
  });

  it("matches approval on work or entity and config on the isolated tenant slice", () => {
    const approval = parseContextInvalidationEvent({
      tenantId: "tenant-a",
      cause: "approval",
      entityId: "account-a",
    });
    const config = parseContextInvalidationEvent({
      tenantId: "tenant-a",
      cause: "config",
      workspaceId: "workspace-a",
    });
    if ("error" in approval || "error" in config) throw new Error("parse");
    expect(matchesContextCacheTarget(approval, tenantA)).toBe(true);
    expect(
      matchesContextCacheTarget(approval, { ...tenantA, entityId: "account-b", workId: "work-b" })
    ).toBe(false);
    expect(matchesContextCacheTarget(config, tenantA)).toBe(true);
    expect(
      matchesContextCacheTarget(config, { ...tenantA, workspaceId: "workspace-b" })
    ).toBe(false);
  });
});
