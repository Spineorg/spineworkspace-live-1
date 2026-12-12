export const WORKSPACE_DISCOVERY_CONTRACT_VERSION = "2026-07-29.1";

export type ConnectionStatus = "pending" | "connected" | "degraded" | "expired" | "revoked";

export type HealthStatus = "healthy" | "degraded" | "unknown";

export type DiscoveryState = "ready" | "partial" | "degraded" | "pending";

export interface Principal {
  userId: string;
  displayName: string;
  email?: string;
  roles: string[];
  permissions: string[];
}

export interface Workspace {
  tenantId: string;
  workspaceId: string;
  spineNetworkId: string;
  name: string;
  environment: "development" | "customer-zero" | "production";
}

export interface NavigationSection {
  id: string;
  label: string;
  items: {
    id: string;
    label: string;
    route: string;
    projectionId?: string;
    visibility: "visible" | "hidden" | "disabled";
    access: "read" | "operate" | "admin";
    badge?: { value: number; severity?: "info" | "warning" | "critical" };
    reasonDisabled?: string;
  }[];
}

export interface ConnectorStatus {
  available: number;
  connected: number;
  degraded: number;
  syncRunning: number;
}

export interface CapabilityDescriptor {
  id: string;
  name: string;
  description: string;
  mode: "read" | "propose" | "execute";
  availability:
    | "available"
    | "requires-approval"
    | "missing-connection"
    | "not-authorized"
    | "unavailable";
  requiredPermissions: string[];
  requiredConnections: string[];
  governance?: { approvalRequired: boolean; policyId?: string };
  inputSchema?: Record<string, unknown>;
}

export interface ApprovalSummary {
  pending: number;
  urgent: number;
}

export interface ContinuityStatus {
  freshness: string;
  lastHydratedAt?: string;
  contextAvailable: boolean;
}

export interface ActivationStatus {
  complete: boolean;
  blockers: { code: string; message: string }[];
}

export interface HealthStatuses {
  gateway: "healthy" | "degraded" | "unavailable";
  spine: "healthy" | "degraded" | "unavailable";
  integrations: "healthy" | "degraded" | "unavailable";
}

export interface MarketplaceInstallationRef {
  channel: string;
  status: string;
}

export interface WorkspaceDiscoveryResponse {
  contractVersion: string;
  traceId: string;
  generatedAt: string;
  state: DiscoveryState;

  principal: Principal;
  workspace: Workspace;
  navigation: NavigationSection[];
  connectors: ConnectorStatus;
  capabilities: CapabilityDescriptor[];
  approvals: ApprovalSummary;
  continuity: ContinuityStatus;
  activation: ActivationStatus;
  health: HealthStatuses;
  marketplaceInstallations: MarketplaceInstallationRef[];
}
