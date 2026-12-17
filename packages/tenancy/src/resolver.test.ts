import { describe, expect, it } from "vitest";
import { resolveTenant } from "./resolver";
import { TenantResolutionErrorCode } from "./types";
import type { TenantId } from "@spineworkspace/types";

function jwtWith(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

describe("resolveTenant One Access", () => {
  it("does not grant tenant from a header alone", async () => {
    const result = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: { "x-tenant-id": "iw-customer-zero" },
      })
    );
    expect(result.success).toBe(false);
    expect(result.context).toBeNull();
  });

  it("does not fall through to defaultTenantId", async () => {
    const result = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: { Authorization: `Bearer ${jwtWith({ sub: "user-1" })}` },
      }),
      { defaultTenantId: "iw-customer-zero" as TenantId, requireTenant: true }
    );
    expect(result.success).toBe(false);
    expect(result.errorCode).toBe(TenantResolutionErrorCode.NOT_FOUND);
  });

  it("does not grant tenant from a work-host subdomain", async () => {
    const result = await resolveTenant(
      new Request("https://sales.spineworkspace.com/v1/work", {
        headers: { host: "sales.spineworkspace.com" },
      }),
      { baseDomain: "spineworkspace.com" }
    );
    expect(result.success).toBe(false);
  });

  it("grants the session tenant and treats a matching header as confirmation", async () => {
    const result = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: {
          Authorization: `Bearer ${jwtWith({ tenant_id: "tenant-acme", sub: "user-1" })}`,
          "x-tenant-id": "tenant-acme",
        },
      })
    );
    expect(result.success).toBe(true);
    expect(result.context?.tenantId).toBe("tenant-acme");
    expect(result.context?.method).toBe("jwt");
  });

  it("rejects a forged header that does not match the session tenant", async () => {
    const result = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: {
          Authorization: `Bearer ${jwtWith({ tenant_id: "tenant-a", sub: "user-1" })}`,
          "x-tenant-id": "tenant-b",
        },
      })
    );
    expect(result.success).toBe(false);
    expect(result.errorCode).toBe(TenantResolutionErrorCode.HEADER_MISMATCH);
  });

  it("allows an authenticated principal without tenant when requireTenant is false", async () => {
    const result = await resolveTenant(
      new Request("https://api.example.com/v1/onboarding", {
        headers: {
          Authorization: `Bearer ${jwtWith({ sub: "user-ada" })}`,
        },
      }),
      { requireTenant: false }
    );
    expect(result.success).toBe(true);
    expect(result.context?.metadata?.principalId).toBe("user-ada");
  });

  it("does not treat JWT sub as a tenant id", async () => {
    const result = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: {
          Authorization: `Bearer ${jwtWith({ sub: "550e8400-e29b-41d4-a716-446655440000" })}`,
        },
      }),
      { requireTenant: true }
    );
    expect(result.success).toBe(false);
    expect(result.errorCode).toBe(TenantResolutionErrorCode.NOT_FOUND);
  });

  it("maps many principals onto one tenant and rejects a forged user header", async () => {
    const ada = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: {
          Authorization: `Bearer ${jwtWith({ tenant_id: "tenant-acme", sub: "user-ada" })}`,
          "x-user-id": "user-ada",
        },
      })
    );
    const lin = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: {
          Authorization: `Bearer ${jwtWith({ tenant_id: "tenant-acme", sub: "user-lin" })}`,
        },
      })
    );
    expect(ada.success).toBe(true);
    expect(ada.context?.tenantId).toBe("tenant-acme");
    expect(ada.context?.metadata?.principalId).toBe("user-ada");
    expect(lin.success).toBe(true);
    expect(lin.context?.metadata?.principalId).toBe("user-lin");

    const forged = await resolveTenant(
      new Request("https://api.example.com/v1/work", {
        headers: {
          Authorization: `Bearer ${jwtWith({ tenant_id: "tenant-acme", sub: "user-ada" })}`,
          "x-user-id": "user-attacker",
        },
      })
    );
    expect(forged.success).toBe(false);
    expect(forged.errorCode).toBe(TenantResolutionErrorCode.PRINCIPAL_MISMATCH);
  });
});
