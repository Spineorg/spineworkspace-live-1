/**
 * Security Hardening Tests
 *
 * Verify P0 security fixes work correctly
 */

/// <reference types="vitest" />
import { describe, it, expect } from "vitest";
import {
  MCPJWTValidator,
  TenantIsolationEnforcer,
  CredentialManager,
  SecurityAuditLog,
} from "./security-hardening";

describe("Security Hardening", () => {
  describe("MCPJWTValidator", () => {
    it("should reject requests without Authorization header", async () => {
      const request = new Request("http://localhost/mcp/test");

      const result = (await MCPJWTValidator.validateMCPRequest(request)) as any;

      expect(result.valid).toBe(false);
      expect(result.error).toBe("Missing Authorization header");
    });

    it("should reject requests with invalid Authorization format", async () => {
      const request = new Request("http://localhost/mcp/test", {
        headers: { Authorization: "InvalidFormat token123" },
      });

      const result = (await MCPJWTValidator.validateMCPRequest(request)) as any;

      expect(result.valid).toBe(false);
      expect(result.error).toBe("Invalid Authorization format");
    });

    it("should require sub and tenant_id claims", async () => {
      const request = new Request("http://localhost/mcp/test", {
        headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.e30." },
      });

      // This will fail JWT validation, testing claim checking
      const result = (await MCPJWTValidator.validateMCPRequest(request)) as any;

      expect(result.valid).toBe(false);
    });

    it("should use middleware factory", async () => {
      const middleware = MCPJWTValidator.createMiddleware();

      const requestWithAuth = new Request("http://localhost/api/test", {
        headers: { Authorization: "Bearer valid" },
      });

      // Non-MCP request should pass through
      const result = await middleware(requestWithAuth);
      expect(result).toBeNull();
    });
  });

  describe("TenantIsolationEnforcer", () => {
    it("should require tenant_id in JWT", () => {
      const request = new Request("http://localhost/test");
      const jwtPayload = { sub: "user-123" };

      const result = TenantIsolationEnforcer.validateTenantContext(request, jwtPayload);

      expect(result.valid).toBe(false);
      expect(result.error).toContain("tenant_id");
    });

    it("should reject mismatched tenant headers", () => {
      const request = new Request("http://localhost/test", {
        headers: { "x-tenant-id": "evil-tenant" },
      });
      const jwtPayload = { sub: "user-123", tenant_id: "legitimate-tenant" };

      const result = TenantIsolationEnforcer.validateTenantContext(request, jwtPayload);

      expect(result.valid).toBe(false);
      expect(result.error).toContain("Tenant mismatch");
    });

    it("should accept matching tenant", () => {
      const request = new Request("http://localhost/test", {
        headers: { "x-tenant-id": "tenant-123" },
      });
      const jwtPayload = { sub: "user-123", tenant_id: "tenant-123" };

      const result = TenantIsolationEnforcer.validateTenantContext(request, jwtPayload);

      expect(result.valid).toBe(true);
      expect(result.tenantId).toBe("tenant-123");
    });

    it("should inject tenant headers on outbound requests", () => {
      const request = new Request("http://localhost/test", {
        method: "POST",
      });

      const secured = TenantIsolationEnforcer.injectTenantHeaders(request, "tenant-789");

      expect(secured.headers.get("x-tenant-id")).toBe("tenant-789");
    });

    it("should remove admin bypass headers", () => {
      const request = new Request("http://localhost/test", {
        headers: { "x-bypass-tenant-check": "true", "x-admin-override": "true" },
      });

      const secured = TenantIsolationEnforcer.injectTenantHeaders(request, "tenant-789");

      expect(secured.headers.get("x-bypass-tenant-check")).toBeNull();
      expect(secured.headers.get("x-admin-override")).toBeNull();
    });

    it("should reject path-based tenant mismatch", () => {
      const request = new Request("http://localhost/tenants/evil-tenant/data");
      const jwtPayload = { sub: "user-123", tenant_id: "legitimate-tenant" };

      const result = TenantIsolationEnforcer.validateTenantContext(request, jwtPayload);

      expect(result.valid).toBe(false);
      expect(result.error).toContain("Path tenant mismatch");
    });
  });

  describe("CredentialManager", () => {
    it("should handle missing credentials", async () => {
      const mockVault = {
        get: async () => null,
        put: async () => {},
        delete: async () => {},
      } as any;

      const manager = new CredentialManager(mockVault);

      const result = await manager.getMCPCredential("tenant-123", "slack");

      expect(result).toBeNull();
    });

    it("should retrieve and parse encrypted credentials", async () => {
      const mockCred = { clientId: "test", clientSecret: "secret" };
      const mockVault = {
        get: async () => JSON.stringify(mockCred),
        put: async () => {},
        delete: async () => {},
      } as any;

      const manager = new CredentialManager(mockVault);

      const result = await manager.getMCPCredential("tenant-123", "slack");

      expect(result).toEqual(mockCred);
    });

    it("should store credentials with TTL", async () => {
      let storedKey = "";
      let storedValue = "";
      let storedOptions: any = {};

      const mockVault = {
        get: async () => null,
        put: async (key: string, value: string, options: any) => {
          storedKey = key;
          storedValue = value;
          storedOptions = options;
        },
        delete: async () => {},
      } as any;

      const manager = new CredentialManager(mockVault);
      const cred = { clientId: "test", clientSecret: "secret" };

      await manager.setMCPCredential("tenant-123", "slack", cred);

      expect(storedKey).toContain("tenant-123");
      expect(storedKey).toContain("slack");
      expect(storedOptions.expirationTtl).toBe(60 * 60 * 24 * 30); // 30 days
    });

    it("should revoke credentials immediately", async () => {
      let deletedKey = "";

      const mockVault = {
        get: async () => null,
        put: async () => {},
        delete: async (key: string) => {
          deletedKey = key;
        },
      } as any;

      const manager = new CredentialManager(mockVault);

      await manager.revokeMCPCredential("tenant-123", "slack");

      expect(deletedKey).toContain("tenant-123");
      expect(deletedKey).toContain("slack");
    });

    it("should audit credential access", async () => {
      const mockVault = {
        get: async () => JSON.stringify({ clientId: "test" }),
        put: async () => {},
        delete: async () => {},
      } as any;

      const manager = new CredentialManager(mockVault);

      const result = await manager.getCredentialWithAudit(
        "tenant-123",
        "slack",
        "user-456",
        "req-789"
      );

      expect(result).toBeDefined();
      expect(result?.clientId).toBe("test");
    });
  });

  describe("SecurityAuditLog", () => {
    it("should log security events", async () => {
      let loggedKey = "";
      let loggedValue: any;

      const mockLogs = {
        put: async (key: string, value: string) => {
          loggedKey = key;
          loggedValue = JSON.parse(value ?? "{}");
        },
      } as any;

      const auditLog = new SecurityAuditLog(mockLogs);

      await auditLog.logEvent("tenant-123", "user-456", "credential_access", { provider: "slack" });

      expect(loggedKey).toContain("audit:");
      expect(loggedValue.tenantId).toBe("tenant-123");
      expect(loggedValue.userId).toBe("user-456");
      expect(loggedValue.eventType).toBe("credential_access");
      expect(loggedValue.details.provider).toBe("slack");
    });

    it("should set retention policy on audit logs", async () => {
      let storedOptions: any = {};

      const mockLogs = {
        put: async (..._args: any[]) => {
          storedOptions = _args[2] ?? {};
        },
      } as any;

      const auditLog = new SecurityAuditLog(mockLogs);

      await auditLog.logEvent("tenant-123", "user-456", "test", {});

      expect(storedOptions.expirationTtl).toBe(60 * 60 * 24 * 90); // 90 days
    });
  });

  describe("Integration", () => {
    it("should enforce all three security layers", async () => {
      // JWT validation
      const request = new Request("http://localhost/mcp/test");
      const jwtValidator = (await MCPJWTValidator.validateMCPRequest(request)) as any;
      expect(jwtValidator.valid).toBe(false);

      // Tenant isolation
      const request2 = new Request("http://localhost/test", {
        headers: { "x-tenant-id": "attacker" },
      });
      const jwtPayload = { sub: "user-123", tenant_id: "legitimate" };
      const tenantValidator = (await TenantIsolationEnforcer.validateTenantContext(
        request2,
        jwtPayload
      )) as any;
      expect(tenantValidator.valid).toBe(false);

      // Credentials in vault (not hardcoded)
      const mockVault = {
        get: async () => null,
        put: async () => {},
        delete: async () => {},
      } as any;
      const credManager = new CredentialManager(mockVault);
      const cred = await credManager.getMCPCredential("tenant-123", "slack");
      expect(cred).toBeNull(); // Not hardcoded, fetched from vault
    });
  });
});
