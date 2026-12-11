import { describe, expect, it } from "vitest";
import type { ContextBoundary } from "@spineworkspace/types";
import type { StoredActiveContext } from "./active-context";
import { hasProjectableContextScope, projectBoundaryContext } from "./context-boundary";

const activeContext: StoredActiveContext = {
  tenantId: "tenant-a",
  userId: "user-a",
  role: "Member",
  contextId: "account:acc-1",
  route: "/work/accounts",
  viewId: "accounts",
  contextType: "account",
  entityType: "account",
  entityId: "acc-1",
  eventType: "entity.focused",
  eventId: "event-1",
  occurredAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
  expiresAt: "2026-07-13T12:15:00.000Z",
};

function boundary(scope: ContextBoundary["scope"]): ContextBoundary {
  return {
    boundaryId: "boundary-1",
    subject: { tenantId: "tenant-a", actorId: "user-a", actorType: "human" },
    source: { type: "account", id: "acc-1", route: "/work/accounts" },
    target: { tenantId: "tenant-a", actorId: "crm", actorType: "tool" },
    scope,
    purpose: "Sync the active customer risk to the CRM",
    permissions: { read: true, derive: false, store: true, invoke: [] },
    policyRefs: ["continuity.minimum-necessary.v1"],
    createdAt: "2026-07-13T12:00:00.000Z",
    expiresAt: "2026-07-13T12:15:00.000Z",
  };
}

describe("Context Boundary projection", () => {
  it("does not report relationship-only scope as projectable", () => {
    expect(
      hasProjectableContextScope({
        entities: [],
        fields: [],
        relationships: [{ type: "account_has_ticket" }],
        memoryScopes: [],
      })
    ).toBe(false);
  });

  it("does not project an active reference when no entity scope is approved", () => {
    const projection = projectBoundaryContext(
      boundary({ entities: [], fields: [], relationships: [], memoryScopes: [] }),
      activeContext,
      "CONTEXT_SHARE"
    );

    expect(projection.contextRefs).toEqual([]);
    expect(projection.facts).toEqual([]);
    expect(projection.redactions).toContain(
      "No active source reference was released because the requested scope did not authorize it."
    );
  });

  it("projects only the active entity reference when that entity is explicitly scoped", () => {
    const projection = projectBoundaryContext(
      boundary({
        entities: [{ type: "account", ids: ["acc-1"] }],
        fields: [],
        relationships: [],
        memoryScopes: [],
      }),
      activeContext,
      "STATE_RELAY"
    );

    expect(projection.contextRefs).toEqual([
      { type: "account", id: "acc-1", route: "/work/accounts" },
    ]);
    expect(projection.facts).toHaveLength(1);
    expect(projection.facts[0]?.summary).not.toContain("credentials");
  });
});
