/**
 * Spine Entity — Connector.
 *
 * A registered connector integration. Describes what a connector
 * can do, its configuration, and its current state.
 */

export type ConnectorStatus = "installed" | "configured" | "active" | "disabled" | "error";

/** Capability a connector supports. */
export interface ConnectorCapability {
  name: string;
  version: string;
  description?: string;
  requiresOAuth: boolean;
  providerRef?: string;
}

/** A canonical connector entity. */
export interface Connector {
  /** Unique identifier (e.g. "conn_github_abc123"). */
  id: string;
  /** Human-readable name. */
  name: string;
  /** Provider this connector connects to. */
  provider: string;
  /** Connector version. */
  version: string;
  /** Current status. */
  status: ConnectorStatus;
  /** Configuration key-value pairs (non-sensitive). */
  configuration: Record<string, unknown>;
  /** Capabilities this connector supports. */
  capabilities: ConnectorCapability[];
  /** Entity types this connector can sync (e.g. "issue", "pull_request"). */
  supportedEntities: string[];
  /** Event types this connector can receive (e.g. "push", "pull_request"). */
  supportedEvents: string[];
  /** Tenant this connector belongs to. */
  tenantId: string;
  /** Timestamp of last sync. */
  lastSyncAt: string | null;
  /** Timestamp of last successful sync. */
  lastSuccessAt: string | null;
  /** Error message if status is "error". */
  error?: string;
  /** Timestamp of creation. */
  createdAt: string;
  /** Timestamp of last update. */
  updatedAt: string;
}

/** Create a new Connector with defaults. */
export function createConnector(
  overrides: Partial<Connector> & {
    id: string;
    name: string;
    provider: string;
    tenantId: string;
  }
): Connector {
  const now = new Date().toISOString();
  return {
    version: "1.0.0",
    status: "installed",
    configuration: {},
    capabilities: [],
    supportedEntities: [],
    supportedEvents: [],
    lastSyncAt: null,
    lastSuccessAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
