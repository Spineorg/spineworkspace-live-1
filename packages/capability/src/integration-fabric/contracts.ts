import type { JSONSchema } from "../contracts";

export type ApprovedEnvironment = "development" | "customer_zero" | "external" | "production";

export type DiscoveredToolSourceKind =
  | "approved_environment"
  | "host_capability"
  | "registered_mcp_server"
  | "provider_api";

export type BindingAccountCustody = "spine_held" | "host_held";

export type SingleHomeBindingStatus = "active" | "revoked" | "expired" | "degraded";

export type SingleHomeBindingHealth = "healthy" | "degraded" | "unavailable";

/**
 * Single authoritative ConnectionBinding record (ADR-2026-12-18-02 item D-02).
 *
 * Production home: Neon PostgreSQL `tenant_connector_bindings` (accessed
 * through the owning service via Hyperdrive). Local/fixture home:
 * `InMemoryConnectionBindingHome`. Never mirrored as truth in D1 or KV, and
 * never contains raw tokens or secrets.
 */
export interface SingleHomeConnectionBinding {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly environment: ApprovedEnvironment;
  readonly providerId: string;
  readonly accountId: string;
  readonly accountCustody: BindingAccountCustody;
  readonly grantedScopes: readonly string[];
  readonly status: SingleHomeBindingStatus;
  readonly health: SingleHomeBindingHealth;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revokedAt?: string;
  readonly revokedBy?: string;
  readonly revokedReason?: string;
}

export interface DiscoveredEnvironmentTool {
  readonly toolId: string;
  readonly name: string;
  readonly description: string;
  readonly providerId: string;
  readonly sourceKind: DiscoveredToolSourceKind;
  readonly environment: ApprovedEnvironment;
  readonly domain: string;
  readonly operation: string;
  readonly entityType: string;
  readonly readOnly: boolean;
  readonly requiredScopes: readonly string[];
  readonly inputSchema: JSONSchema;
  readonly fieldMap?: Readonly<Record<string, string>>;
}

export interface ApprovedEnvironmentToolSource {
  readonly environment: ApprovedEnvironment;
  readonly sourceId: string;
  listTools(): Promise<readonly DiscoveredEnvironmentTool[]>;
}

export interface DiscoveredToolCandidate {
  readonly tool: DiscoveredEnvironmentTool;
  readonly matchedCapabilityId: string | null;
  readonly requiresNewCapability: boolean;
  readonly discoveryIsNotEligibility: true;
  readonly permissionGranted: false;
}

export type DiscoveryScanResult =
  | {
      readonly ok: true;
      readonly scanId: string;
      readonly tenantId: string;
      readonly workspaceId: string;
      readonly environment: ApprovedEnvironment;
      readonly sourceId: string;
      readonly scannedAt: string;
      readonly discoveryIsNotEligibility: true;
      readonly permissionGranted: false;
      readonly candidates: readonly DiscoveredToolCandidate[];
      readonly skippedRegisteredToolIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: "environment_not_approved" | "source_scan_failed";
      readonly detail: string;
      readonly discoveryIsNotEligibility: true;
      readonly permissionGranted: false;
    };

export interface AdapterDraftProposal {
  readonly providerId: string;
  readonly toolId: string;
  readonly capabilityId: string;
  readonly deliveryTarget: "pull_request";
  readonly targetBranchPrefix: string;
  readonly summary: string;
}

export interface ProposedDataMapping {
  readonly entityType: string;
  readonly sourceIdField: string;
  readonly revisionField: string;
  readonly fieldMap: Readonly<Record<string, string>>;
}

export type ConnectionProposalStatus =
  | "ready_for_proof"
  | "approval_required"
  | "adapter_draft_required";

export interface ConnectionProposal {
  readonly proposalId: string;
  readonly status: ConnectionProposalStatus;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly environment: ApprovedEnvironment;
  readonly tool: DiscoveredEnvironmentTool;
  readonly capabilityId: string;
  readonly adapterId: string | null;
  readonly bindingId: string | null;
  readonly reusedExistingBinding: boolean;
  readonly secondConsentRequired: boolean;
  readonly requiredScopes: readonly string[];
  readonly missingScopes: readonly string[];
  readonly dataMapping: ProposedDataMapping;
  readonly approvalRequired: boolean;
  readonly approvalReasons: readonly string[];
  readonly adapterDraft?: AdapterDraftProposal;
  readonly proposedAt: string;
}

export interface ScopedReadResult {
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly entityType: string;
  readonly name: string;
  readonly status: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly observedAt: string;
}

export interface SourceVerificationResult {
  readonly matches: boolean;
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly verifiedAt: string;
  readonly reason?: string;
}

export interface ScopedReadAdapter {
  readonly adapterId: string;
  readonly providerId: string;
  readonly supportedOperations: readonly string[];
  executeScopedRead(input: {
    readonly binding: SingleHomeConnectionBinding;
    readonly tool: DiscoveredEnvironmentTool;
    readonly targetRecordId: string;
  }): Promise<ScopedReadResult>;
  verifySourceRecord(input: {
    readonly binding: SingleHomeConnectionBinding;
    readonly sourceId: string;
    readonly sourceRevision: string;
    readonly payloadDigest: string;
  }): Promise<SourceVerificationResult>;
}

export interface ProofEvidence {
  readonly proofId: string;
  readonly proposalId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly environment: ApprovedEnvironment;
  readonly bindingId: string;
  readonly adapterId: string;
  readonly capabilityId: string;
  readonly toolId: string;
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly payloadDigest: string;
  readonly attempts: number;
  readonly sourceVerified: true;
  readonly validatedAt: string;
}

export interface ProvenEntityRecord {
  readonly entityId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly entityType: string;
  readonly name: string;
  readonly status: string;
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly sourceBindingId: string;
  readonly proofId: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly storedAt: string;
}

export interface PublishedPoolCapability {
  readonly capabilityId: string;
  readonly toolId: string;
  readonly providerId: string;
  readonly adapterId: string;
  readonly connectionBindingId: string;
  readonly proofId: string;
  readonly publicReadTool: "get_entity_detail";
  readonly publicToolContractCount: 29;
  readonly health: SingleHomeBindingHealth;
  readonly publishedAt: string;
}

export interface FabricHostSession {
  readonly hostId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly mcpServerUrl: string;
  readonly cachedDisplayedTools: readonly string[];
  readonly configVersion: string;
}

export type HostEntityReadResult =
  | {
      readonly ok: true;
      readonly hostId: string;
      readonly publicTool: "get_entity_detail";
      readonly entity: ProvenEntityRecord;
    }
  | {
      readonly ok: false;
      readonly hostId: string;
      readonly publicTool: "get_entity_detail";
      readonly reason:
        | "entity_not_found"
        | "cross_tenant_denied"
        | "binding_missing"
        | "binding_revoked"
        | "binding_expired"
        | "binding_unhealthy";
      readonly detail: string;
    };
