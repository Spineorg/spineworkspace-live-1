import { describe, expect, it } from "vitest";
import { handleUnifiedRegistryGateway, type UnifiedRegistryGatewayScope } from "./unified-registry-gateway";

const scope: UnifiedRegistryGatewayScope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "usr_1",
  membershipRole: "owner",
};

describe("unified registry gateway", () => {
  it("discovers runtime baseline capabilities for the caller role", async () => {
    const response = await handleUnifiedRegistryGateway(
      new Request("https://gateway/api/v1/registry/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: "runtime" }),
      }),
      scope
    );
    expect(response?.status).toBe(200);
    const body = (await response!.json()) as {
      capabilities: { id: string; profile: string }[];
    };
    expect(body.capabilities.some((c) => c.id === "account.context.get")).toBe(true);
    expect(body.capabilities.every((c) => c.profile === "runtime")).toBe(true);
  });

  it("rejects unknown registry capability invoke", async () => {
    const response = await handleUnifiedRegistryGateway(
      new Request("https://gateway/api/v1/registry/not.real.cap/invoke", { method: "POST" }),
      scope
    );
    expect(response?.status).toBe(404);
  });

  it("routes write-class capabilities to governed prepare", async () => {
    const response = await handleUnifiedRegistryGateway(
      new Request("https://gateway/api/v1/registry/twin.propose/invoke", { method: "POST" }),
      scope
    );
    expect(response?.status).toBe(409);
    const body = (await response!.json()) as { error: string };
    expect(body.error).toBe("governed_prepare_required");
  });

  it("returns client_invoke routing for read-class capabilities", async () => {
    const response = await handleUnifiedRegistryGateway(
      new Request("https://gateway/api/v1/registry/account.context.get/invoke", { method: "POST" }),
      scope
    );
    expect(response?.status).toBe(200);
    const body = (await response!.json()) as { mode: string; capabilityId: string };
    expect(body.mode).toBe("client_invoke");
    expect(body.capabilityId).toBe("account.context.get");
  });
});