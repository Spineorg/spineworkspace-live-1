import { describe, expect, it, vi } from "vitest";
import { createPlatformClient } from "../index.js";

const GATEWAY = "https://gateway.spineworkspace.com";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("registry API", () => {
  it("discovers capabilities from the gateway unified registry", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse({
        capabilities: [
          {
            id: "account.context.get",
            title: "Account 360 Context",
            profile: "runtime",
            category: "resource",
            requiresApproval: false,
          },
        ],
      })
    );
    const client = createPlatformClient({
      baseUrl: GATEWAY,
      getRequestContext: () => ({
        accessToken: "session-token",
        expectedWorkspaceId: "workspace-a",
      }),
      fetch,
    });
    const caps = await client.registry.discover({ profile: "runtime" });
    expect(caps.map((c) => c.id)).toContain("account.context.get");
    expect(String(fetch.mock.calls[0]?.[0])).toBe(`${GATEWAY}/api/v1/registry/discover`);
  });

  it("maps governance.approvals.list to the workspace approval queue", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse({ queue: [{ id: "appr-1" }] })
    );
    const client = createPlatformClient({
      baseUrl: GATEWAY,
      getRequestContext: () => ({
        accessToken: "session-token",
        expectedWorkspaceId: "workspace-a",
      }),
      fetch,
    });
    const queue = await client.invoke<{ queue: { id: string }[] }>("governance.approvals.list");
    expect(queue.queue[0]?.id).toBe("appr-1");
    expect(String(fetch.mock.calls[0]?.[0])).toBe(`${GATEWAY}/api/v1/govern/approvals`);
  });

  it("does not fall through to capability prepare for unknown registry ids", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({
      baseUrl: GATEWAY,
      getRequestContext: () => ({
        accessToken: "session-token",
        expectedWorkspaceId: "workspace-a",
      }),
      fetch,
    });
    await expect(client.invoke("not.a.registry.cap")).rejects.toMatchObject({
      name: "ApiError",
      status: 404,
      code: "registry_capability_unknown",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});