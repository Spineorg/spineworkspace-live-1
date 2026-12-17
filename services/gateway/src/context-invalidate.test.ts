import { describe, expect, it, vi } from "vitest";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";

import {
  approvalContextInvalidationEvent,
  hopContextInvalidation,
} from "./context-invalidate.js";
import type { OneAccessContext } from "./context-fetch.js";

const oneAccess: OneAccessContext = {
  tenantId: "tenant-a",
  principalId: "principal-1",
  sessionId: "one-access:principal-1",
  workspaceId: "workspace-a",
  roles: ["member"],
  permissions: ["context:read"],
};

describe("Gateway context invalidation hop", () => {
  it("builds an approval event that requires an entity or work id", () => {
    expect(
      approvalContextInvalidationEvent({
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
        entityId: "account-a",
      })
    ).toEqual({
      tenantId: "tenant-a",
      cause: "approval",
      workspaceId: "workspace-a",
      entityId: "account-a",
    });
  });

  it("skips when context-fetch is unbound and hops a signed invalidate when bound", async () => {
    expect(await hopContextInvalidation({}, oneAccess, { tenantId: "tenant-a", cause: "config" })).toEqual({
      skipped: "CONTEXT_FETCH_UNAVAILABLE",
    });

    const binding = {
      fetch: vi.fn(async () =>
        new Response(
          JSON.stringify({
            tenantId: "tenant-a",
            cause: "approval",
            keys: ["context:tenant-a"],
            deletedSnapshotIds: ["ctx-1"],
            deletedEntity360Anchors: ["account-a"],
            isolated: true,
          })
        )
      ),
    } as unknown as Fetcher;

    const result = await hopContextInvalidation(
      {
        CONTEXT_FETCH: binding,
        CONTEXT_FETCH_ASSERTION_SECRET: "context-secret-at-least-16",
      },
      oneAccess,
      approvalContextInvalidationEvent({
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
        entityId: "account-a",
      })
    );

    expect(result).toMatchObject({ tenantId: "tenant-a", cause: "approval", isolated: true });
    const forwarded = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/v1/tenants/tenant-a/context:invalidate");
    const claim = await verifyContextGatewayAssertion(
      "context-secret-at-least-16",
      forwarded.headers.get("x-iw-context-assertion")!
    );
    expect(claim?.path).toBe("/v1/tenants/tenant-a/context:invalidate");
    expect(claim?.tenantId).toBe("tenant-a");
    expect(await forwarded.json()).toMatchObject({
      tenantId: "tenant-a",
      cause: "approval",
      entityId: "account-a",
    });
  });
});
