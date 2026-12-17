/**
 * One Access Network — typed access-context models.
 * Frontend-only view models shared by auth, activation, and connector surfaces.
 * No secrets, tokens, or server concerns.
 * Moved from @spineworkspace/one-access-ui (deprecated) into the design system's
 * platform layer. If these grow into domain contracts, they should move to a
 * dedicated one-access domain package.
 */

export type HostClientId =
  | "spineworkspace-web"
  | "spineworkspace-platform"
  | "chatgpt"
  | "claude"
  | "mcp-client"
  | "agent-runtime"
  | "cloud-marketplace-app"
  | "external-application";

export type Environment = "production" | "staging" | "development";

export type HealthStatus =
  | "healthy"
  | "degraded"
  | "expired"
  | "suspended"
  | "configuration-required"
  | "unknown";

export type LifecycleStatus =
  | "available"
  | "connected"
  | "installed"
  | "draft"
  | "in-review"
  | "approved"
  | "published"
  | "deprecated"
  | "rejected";

export type GrantStatus =
  | "active"
  | "pending-approval"
  | "denied"
  | "revoked"
  | "expired"
  | "restricted";

export type MatrixCellState =
  | "available"
  | "connected"
  | "missing-auth"
  | "approval-required"
  | "denied"
  | "degraded"
  | "not-installed"
  | "unsupported-host"
  | "configuration-required"
  | "shared"
  | "expired"
  | "revoked"
  | "restricted";

export interface HostClient {
  id: HostClientId;
  name: string;
  kind:
    | "first-party-web"
    | "first-party-platform"
    | "ai-assistant"
    | "mcp-client"
    | "agent-runtime"
    | "marketplace-app"
    | "external-app";
  description: string;
  trusted: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
}

export interface Workspace {
  id: string;
  tenantId: string;
  name: string;
  environment: Environment;
}

export interface AccessContext {
  tenant: Tenant;
  workspace: Workspace;
  host: HostClient;
  environment: Environment;
}

export interface CrossAppUrls {
  auth: string;
  activation: string;
  connector: string;
}
