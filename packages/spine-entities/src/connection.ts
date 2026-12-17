/**
 * Spine Entity — Connection.
 *
 * A canonical authorized connection to an external provider.
 * Stored in the Spine as the single source of truth.
 * MCPs read/write through this entity — no provider-specific payloads.
 */

/** Connection status lifecycle. */
export type ConnectionStatus = "pending" | "active" | "expired" | "revoked" | "suspended";

/** A canonical connection entity. */
export interface Connection {
  /** Unique identifier (e.g. "conn_github_abc123"). */
  id: string;
  /** Provider this connection is to (e.g. "github", "salesforce"). */
  provider: string;
  /** Credential provider reference (e.g. "descope"). */
  credentialProvider: string;
  /** Authorization reference — handle to the credential vault. */
  authorizationRef: string;
  /** Current status. */
  status: ConnectionStatus;
  /** Tenant this connection belongs to. */
  tenantId: string;
  /** User who owns this connection. */
  userId: string;
  /** Scopes granted by the authorization. */
  scopes: string[];
  /** Health status. */
  health: ConnectionHealth;
  /** When the connection was last validated. */
  lastValidatedAt: string | null;
  /** Timestamp of creation. */
  createdAt: string;
  /** Timestamp of last update. */
  updatedAt: string;
}

/** Connection health indicator. */
export interface ConnectionHealth {
  healthy: boolean;
  lastChecked: string | null;
  error?: string;
}

/** Create a new Connection with defaults. */
export function createConnection(
  overrides: Partial<Connection> & {
    id: string;
    provider: string;
    credentialProvider: string;
    authorizationRef: string;
    tenantId: string;
    userId: string;
  }
): Connection {
  const now = new Date().toISOString();
  return {
    status: "pending",
    scopes: [],
    health: { healthy: false, lastChecked: null },
    lastValidatedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
