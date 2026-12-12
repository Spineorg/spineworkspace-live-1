/**
 * Unified connection registry: one connection identity across every class.
 *
 * Two ownership modes (who owns the provider connection and its credentials):
 * - `platform_managed`: Spine runs the authorization; a broker (Composio by default, Vercel Connect for retained organization
 *   installations, or Nango for legacy paths) holds the credential.
 * - `host_managed`: the customer's host or MCP server owns the provider
 *   connection; Spine holds only a delegation reference.
 *
 * Independent of ownership, `subject` says whose grant it is (one user or the
 * organization). Roles are never stored on a connection: every use is
 * authorized against the caller's current membership.
 */
import type { ConnectionRevocationEvidence } from "./connection-revocation";

export const CONNECTION_REGISTRY_PATH = "/api/v1/connections";

export type ConnectionOwnershipMode = "platform_managed" | "host_managed";
export type ConnectionSubject = "user" | "organization";
export type ConnectionBroker = "composio" | "vercel_connect" | "nango" | "host" | "legacy";
export type ConnectionRegistryStatus = "pending" | "active" | "degraded" | "disabled" | "revoked";
/** How `status` is known: a durable readback, a live check at use, or not at all. */
export type ConnectionVerification = "readback" | "runtime" | "none";
export type ConnectionSource =
  | "organization_installation"
  | "managed_intent"
  | "tenant_connection"
  | "mcp_server";

export interface ConnectionCredentialReference {
  readonly broker: Exclude<ConnectionBroker, "host">;
  /** Broker connector or configuration identifier; never a credential. */
  readonly reference: string;
  readonly installationId?: string;
}

export interface SpineConnection {
  /** Stable registry identity: `<source>:<source id>`. */
  readonly id: string;
  readonly source: ConnectionSource;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly ownershipMode: ConnectionOwnershipMode;
  readonly subject: ConnectionSubject;
  readonly broker: ConnectionBroker;
  readonly providerKey: string;
  /** The user who authorized (user subject) or bound/registered it (organization subject). */
  readonly actorId: string | null;
  readonly grantedScopes: readonly string[] | null;
  /** Platform-managed only. */
  readonly credentialReference: ConnectionCredentialReference | null;
  /** Host-managed only: the delegating host or server registration. */
  readonly delegationReference: string | null;
  readonly status: ConnectionRegistryStatus;
  readonly verification: ConnectionVerification;
  readonly lastVerifiedAt: string | null;
  readonly version: number | null;
  readonly updatedAt: string;
  /**
   * Durable revocation evidence for this connection's current version (connection-revocation-evidence
   * v1, proposed). Absent means not reported: a disabled row proves only that Spine access is disabled.
   */
  readonly revocation?: ConnectionRevocationEvidence;
}

export interface ConnectionRegistryResponse {
  readonly connections: readonly SpineConnection[];
  /** A source that cannot be read is reported, never silently treated as empty. */
  readonly sources: Readonly<Record<ConnectionSource, "available" | "unavailable">>;
}
