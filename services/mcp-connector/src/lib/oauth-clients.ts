/**
 * OAuth 2.0 Client Registry backed by D1.
 *
 * Validates client_id, client_secret, redirect_uri, and allowed scopes
 * against registered OAuth clients in the spineworkspace-spine-cache D1 database.
 */

export interface OAuthClient {
  client_id: string;
  client_secret_hash: string;
  client_name: string;
  redirect_uris: string[];
  allowed_scopes: string[];
  tenant_id: string;
  grant_types: string[];
  is_active: boolean;
}

/**
 * Hash a client secret using SHA-256 for comparison against stored hash.
 */
export async function hashClientSecret(secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(secret);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Look up a client from D1 by client_id.
 */
export async function getClient(db: D1Database, clientId: string): Promise<OAuthClient | null> {
  const row = await db
    .prepare("SELECT * FROM oauth_clients WHERE client_id = ? AND is_active = 1")
    .bind(clientId)
    .first();

  if (!row) return null;

  return {
    client_id: row.client_id as string,
    client_secret_hash: row.client_secret_hash as string,
    client_name: row.client_name as string,
    redirect_uris: JSON.parse((row.redirect_uris as string) || "[]"),
    allowed_scopes: JSON.parse((row.allowed_scopes as string) || "[]"),
    tenant_id: row.tenant_id as string,
    grant_types: JSON.parse((row.grant_types as string) || '["authorization_code"]'),
    is_active: (row.is_active as number) === 1,
  };
}

/**
 * Verify a client_secret against the stored hash.
 */
export async function verifyClientSecret(client: OAuthClient, secret: string): Promise<boolean> {
  const hash = await hashClientSecret(secret);
  return hash === client.client_secret_hash;
}

/**
 * Check if a redirect_uri is in the client's allowed list.
 */
export function isRedirectUriAllowed(client: OAuthClient, redirectUri: string): boolean {
  // A confidential continuity client must have an exact registered redirect.
  // Allowing an empty list to mean "any" turns a client-record omission into
  // an authorization-code exfiltration path.
  if (client.redirect_uris.length === 0) return false;
  return client.redirect_uris.includes(redirectUri);
}

/**
 * Filter requested scopes down to what the client is allowed.
 * Returns the intersection of requested and allowed scopes. An empty result
 * means nothing may be granted; callers must reject with `invalid_scope`.
 * A client with no registered scopes is unconfigured, not unrestricted.
 */
export function resolveScopes(client: OAuthClient, requestedScope: string): string {
  const requested = requestedScope.split(" ").filter(Boolean);
  const allowed = new Set(client.allowed_scopes);
  return requested.filter((s) => allowed.has(s)).join(" ");
}

/**
 * Validate that a user's tenant is authorized to use an OAuth client.
 *
 * For v1: Single-tenant binding per client.
 * User's tenant MUST match client's registered tenant_id.
 *
 * Returns the authorized tenant_id if valid, throws otherwise.
 */
export function validateUserTenantAccess(client: OAuthClient, userTenantId: string): string {
  if (!userTenantId || userTenantId.trim().length === 0) {
    throw new Error("User tenant is required for OAuth consent");
  }

  // Dynamic/unpinned clients bind to the authorizing user's tenant
  if (!client.tenant_id) {
    return userTenantId;
  }

  // Pinned single-tenant clients: User's tenant MUST match client's registered tenant_id
  if (userTenantId !== client.tenant_id) {
    throw new Error(
      `User's workspace (${userTenantId}) is not authorized for this client (bound to ${client.tenant_id})`
    );
  }

  return userTenantId;
}

/**
 * Register a new OAuth client (admin operation).
 */
export async function registerClient(
  db: D1Database,
  params: {
    client_id: string;
    client_secret: string;
    client_name: string;
    redirect_uris: string[];
    allowed_scopes: string[];
    tenant_id: string;
    grant_types?: string[];
  }
): Promise<OAuthClient> {
  const secretHash = await hashClientSecret(params.client_secret);

  await db
    .prepare(
      `INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, allowed_scopes, tenant_id, grant_types)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.client_id,
      secretHash,
      params.client_name,
      JSON.stringify(params.redirect_uris),
      JSON.stringify(params.allowed_scopes),
      params.tenant_id,
      JSON.stringify(params.grant_types || ["authorization_code", "client_credentials"])
    )
    .run();

  return {
    client_id: params.client_id,
    client_secret_hash: secretHash,
    client_name: params.client_name,
    redirect_uris: params.redirect_uris,
    allowed_scopes: params.allowed_scopes,
    tenant_id: params.tenant_id,
    grant_types: params.grant_types || ["authorization_code", "client_credentials"],
    is_active: true,
  };
}
