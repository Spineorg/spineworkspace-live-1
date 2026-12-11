/**
 * Frontend-safe Connected Ecosystem evidence — GET /api/v1/workbench/connected-ecosystem.
 * Shared by Gateway, Web BFF, and Platform UI. No credentials or connection IDs.
 */

export interface ConnectedEcosystemRouteEvidence {
  capabilityId: string;
  provider: string;
  contribution: string;
  capabilities: readonly string[];
  path: readonly string[];
  health: {
    state: "active" | "connected";
    source: "tenant_integration_registry";
  };
}

export interface ConnectedEcosystemIntegrationEvidence {
  provider: string;
  activatedCapabilityIds: readonly string[];
  health: "active" | "connected";
}

export type ConnectedEcosystemWorkContext =
  | {
      state: "active";
      contextId: string;
      route: string;
      viewId: string;
      entity?: { id: string; type: string };
    }
  | { state: "none" }
  | { state: "unavailable" };

export interface ConnectedEcosystemRelationshipSummary {
  verification: "verified";
  entity: { id: string; type: string };
  relationshipCount: number;
  byType: ReadonlyArray<{ type: string; count: number }>;
}

export interface ConnectedEcosystemEstate {
  generatedAt: string;
  authoritySet: ReadonlyArray<Record<string, unknown>>;
  principals: readonly string[];
  bindingsByStatus: Record<string, number>;
  routesByStatus: Record<string, number>;
  providers: ReadonlyArray<{
    id: string;
    name: string;
    category?: string;
    declared: boolean;
    accounts: ReadonlyArray<{
      fingerprint: string | null;
      displayName?: string;
      accountType?: string;
      confidence?: number;
      ecosystemState?: string;
      routes: ReadonlyArray<{
        routeId: string;
        host: string;
        accessSurface: string;
        serverId: string;
        routeStatus: string;
        classification: string;
        confidence?: number;
        authBindingId?: string;
        evidenceCount: number;
      }>;
    }>;
  }>;
  bindings: ReadonlyArray<{
    id: string;
    provider: string;
    principalId: string;
    externalAccountId?: string;
    authType: string;
    credentialOwner: string;
    status: string;
    hosts: readonly string[];
    routeCount: number;
  }>;
}

export interface ConnectedEcosystemResponse {
  version: "connected-ecosystem-evidence.v1";
  generatedAt: string;
  activation: {
    source: "bootstrap" | "tenant_spine_config";
    configVersion: string;
    routeCount: number;
  };
  routes: readonly ConnectedEcosystemRouteEvidence[];
  integrations: readonly ConnectedEcosystemIntegrationEvidence[];
  activeWorkContext: ConnectedEcosystemWorkContext;
  verifiedRelationshipSummary?: ConnectedEcosystemRelationshipSummary;
  estate?: ConnectedEcosystemEstate;
}
