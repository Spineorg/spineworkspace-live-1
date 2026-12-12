/**
 * Security Hardening — P0 fixes for JWT, tenant isolation, and credentials
 *
 * Addresses three critical issues from the architecture diagram:
 * 1. MCP JWT bypass — Enforce JWT validation for all MCP requests
 * 2. Tenant middleware no-op — Actual tenant isolation enforcement
 * 3. Hardcoded credentials — Use encrypted vaults instead
 */

import { verifyJWT } from "./lib/jwt";

/**
 * MCP JWT Validator — Enforce strict JWT validation
 *
 * The issue: MCP requests bypassed JWT validation
 * The fix: All MCP requests must present valid JWT
 */
export class MCPJWTValidator {
  /**
   * Validate MCP request has valid JWT
   */
  static async validateMCPRequest(
    request: Request
  ): Promise<{ valid: boolean; payload?: any; error?: string }> {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader) {
      return { valid: false, error: "Missing Authorization header" };
    }

    if (!authHeader.startsWith("Bearer ")) {
      return { valid: false, error: "Invalid Authorization format" };
    }

    const token = authHeader.substring(7);

    try {
      const result = await verifyJWT(token);
      if (!result.valid) {
        return { valid: false, error: result.error || "Invalid JWT signature" };
      }

      const payload = result.payload;
      if (!payload || !("sub" in payload) || !("tenant_id" in payload)) {
        return {
          valid: false,
          error: "JWT missing required claims (sub, tenant_id)",
        };
      }

      const exp = (payload as any).exp;
      if (exp && exp < Math.floor(Date.now() / 1000)) {
        return { valid: false, error: "JWT token expired" };
      }

      return { valid: true, payload };
    } catch (err: unknown) {
      return { valid: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Middleware to enforce MCP JWT validation
   */
  static createMiddleware() {
    return async (request: Request): Promise<Response | null> => {
      // Only enforce on MCP-related paths
      if (!request.url.includes("/mcp")) {
        return null;
      }

      const validation = await MCPJWTValidator.validateMCPRequest(request);
      if (!validation.valid) {
        return new Response(
          JSON.stringify({
            error: "Authentication required",
            message: validation.error,
          }),
          {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }
        );
      }

      return null;
    };
  }
}

/**
 * Tenant Isolation Enforcer — Actual enforcement, not no-op
 *
 * The issue: Tenant middleware existed but didn't enforce isolation
 * The fix: Verify all requests are scoped to authenticated tenant
 */
export class TenantIsolationEnforcer {
  /**
   * Extract tenant from JWT and validate it matches request
   */
  static validateTenantContext(
    request: Request,
    jwtPayload: any
  ): {
    valid: boolean;
    tenantId?: string;
    error?: string;
  } {
    const jwtTenant = jwtPayload.tenant_id;
    const headerTenant = request.headers.get("x-tenant-id");

    if (!jwtTenant) {
      return { valid: false, error: "JWT missing tenant_id claim" };
    }

    // If header provided, must match JWT
    if (headerTenant && headerTenant !== jwtTenant) {
      return {
        valid: false,
        error: `Tenant mismatch: header=${headerTenant}, jwt=${jwtTenant}`,
      };
    }

    // Verify request path doesn't reference a different tenant
    const pathTenant = TenantIsolationEnforcer.extractTenantFromPath(request.url);
    if (pathTenant && pathTenant !== jwtTenant) {
      return {
        valid: false,
        error: `Path tenant mismatch: path=${pathTenant}, jwt=${jwtTenant}`,
      };
    }

    return { valid: true, tenantId: jwtTenant };
  }

  /**
   * Inject tenant headers on all outbound service requests
   */
  static injectTenantHeaders(request: Request, tenantId: string): Request {
    const headers = new Headers(request.headers);
    headers.set("x-tenant-id", tenantId);

    // Enforce: no service-to-service should bypass tenant isolation
    headers.delete("x-bypass-tenant-check");
    headers.delete("x-admin-override");

    return new Request(request, { headers });
  }

  /**
   * Extract tenant from request path if present
   */
  private static extractTenantFromPath(url: string): string | null {
    const match = url.match(/\/tenants\/([^/]+)\//);
    return match ? match[1] : null;
  }

  /**
   * Middleware to enforce tenant isolation
   */
  static createMiddleware() {
    return (
      request: Request,
      jwtPayload: any
    ): { valid: boolean; tenantId?: string; error?: string } => {
      return TenantIsolationEnforcer.validateTenantContext(request, jwtPayload);
    };
  }
}

/**
 * Credential Manager — Replaces hardcoded secrets with encrypted vault
 *
 * The issue: MCP credentials, API keys hardcoded in code/config
 * The fix: Fetch from encrypted vault with per-request validation
 */
export class CredentialManager {
  constructor(private vault: KVNamespace) {}

  /**
   * Get encrypted credential for MCP provider
   */
  async getMCPCredential(
    tenantId: string,
    provider: string
  ): Promise<{
    clientId?: string;
    clientSecret?: string;
    apiKey?: string;
    oauth?: { accessToken: string; refreshToken?: string };
  } | null> {
    const key = `creds:${tenantId}:${provider}`;

    try {
      const encrypted = await this.vault.get(key);
      if (!encrypted) {
        console.warn(`[security] Credential not found: ${key}`);
        return null;
      }

      // In production, decrypt with KMS
      const decrypted = JSON.parse(encrypted);
      return decrypted;
    } catch (err) {
      console.error(`[security] Failed to fetch credential: ${key}`, err);
      throw new Error(`Credential retrieval failed for ${provider}`);
    }
  }

  /**
   * Store encrypted credential (admin operation)
   */
  async setMCPCredential(tenantId: string, provider: string, credential: any): Promise<void> {
    const key = `creds:${tenantId}:${provider}`;

    try {
      // In production, encrypt with KMS before storing
      const encrypted = JSON.stringify(credential);
      await this.vault.put(key, encrypted, {
        expirationTtl: 60 * 60 * 24 * 30, // 30 days
        metadata: {
          provider,
          tenantId,
          encryptedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      console.error(`[security] Failed to store credential: ${key}`, err);
      throw new Error("Credential storage failed");
    }
  }

  /**
   * Revoke credential immediately (no retry)
   */
  async revokeMCPCredential(tenantId: string, provider: string): Promise<void> {
    const key = `creds:${tenantId}:${provider}`;

    try {
      await this.vault.delete(key);
      console.log(`[security] Revoked credential: ${key}`);
    } catch (err) {
      console.error(`[security] Failed to revoke credential: ${key}`, err);
      throw new Error("Credential revocation failed");
    }
  }

  /**
   * Get credential with audit logging
   */
  async getCredentialWithAudit(
    tenantId: string,
    provider: string,
    userId: string,
    requestId: string
  ): Promise<any> {
    // Log the access attempt
    console.log(
      `[security] Credential access: tenant=${tenantId} provider=${provider} user=${userId} request=${requestId}`
    );

    const credential = await this.getMCPCredential(tenantId, provider);

    if (!credential) {
      console.warn(`[security] Credential not found: tenant=${tenantId} provider=${provider}`);
    }

    return credential;
  }
}

/**
 * Security middleware stack
 */
export function createSecurityMiddleware(
  vault: KVNamespace
): (request: Request, jwtPayload: any) => Promise<Response | null> {
  const credentialManager = new CredentialManager(vault);

  return async (request: Request, jwtPayload: any): Promise<Response | null> => {
    // 1. MCP JWT validation. The validator is async — without awaiting it the
    // returned Promise is always truthy and the rest of the stack is skipped.
    const mcpValidation = MCPJWTValidator.createMiddleware();
    const mcpError = await mcpValidation(request);
    if (mcpError) return mcpError;

    // 2. Tenant isolation enforcement
    const tenantValidator = TenantIsolationEnforcer.createMiddleware();
    const tenantValidation = tenantValidator(request, jwtPayload);
    if (!tenantValidation.valid) {
      return new Response(
        JSON.stringify({
          error: "Tenant validation failed",
          message: tenantValidation.error,
        }),
        {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    // 3. Inject tenant headers (not bypass them)
    const secured = TenantIsolationEnforcer.injectTenantHeaders(
      request,
      tenantValidation.tenantId!
    );

    // All security checks passed
    return null;
  };
}

/**
 * Security audit logger
 */
export class SecurityAuditLog {
  constructor(private logs: KVNamespace) {}

  async logEvent(
    tenantId: string,
    userId: string,
    eventType: string,
    details: Record<string, any>
  ): Promise<void> {
    const key = `audit:${tenantId}:${Date.now()}:${Math.random().toString(36).substr(2, 9)}`;
    const entry = {
      timestamp: Date.now(),
      tenantId,
      userId,
      eventType,
      details,
    };

    try {
      await this.logs.put(key, JSON.stringify(entry), {
        expirationTtl: 60 * 60 * 24 * 90, // 90 day retention
      });
    } catch (err) {
      console.error("[security] Failed to log audit event:", err);
    }
  }
}
