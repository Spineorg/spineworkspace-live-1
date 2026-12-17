import { describe, expect, it } from "vitest";

import { resolveActiveTenant } from "./resolve-active-tenant.js";

function mockDb(rows: Array<{ status: string; tenant_id: string; tenant_slug: string }>) {
  return {
    prepare(_sql: string) {
      return {
        bind(tenantId: string) {
          return {
            async first<T>() {
              const row = rows.find(
                (r) => r.tenant_id === tenantId || r.tenant_slug === tenantId
              );
              return (row as T | undefined) ?? null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

describe("resolveActiveTenant", () => {
  it("resolves Customer Zero by tenant_slug and returns canonical tenant_id for registry lookups", async () => {
    const db = mockDb([
      {
        tenant_id: "iw-customer-zero",
        tenant_slug: "integratewise",
        status: "active",
      },
    ]);

    const tenant = await resolveActiveTenant(db, "integratewise");
    expect(tenant).toEqual({ status: "active", registryTenantId: "iw-customer-zero" });
  });

  it("returns null when no tenant row matches", async () => {
    const db = mockDb([]);
    expect(await resolveActiveTenant(db, "missing")).toBeNull();
  });
});
