/**
 * Workspace-owned provider installations brokered by Vercel Connect.
 *
 * A second connection class beside per-user managed connection intents: an
 * owner/admin binds one provider installation (a Vercel Connect app subject,
 * e.g. the GitHub App installed on an organization) to one workspace. Vercel
 * Connect keeps the credential. Spine keeps only references, the binding
 * authority and resumable extraction state. No personal credential is shared.
 */
export const ORGANIZATION_INSTALLATION_PATH = "/api/v1/organization-installations";
/** Service surface for the Vercel `connect` runtime, authenticated by Vercel OIDC. */
export const CONNECT_SERVICE_PATH = "/internal/connect";

/** Entity types are swept in this order; each sweep is resumable per type. */
export const ORGANIZATION_INSTALLATION_PROVIDERS = {
  github: { entityTypes: ["repository", "task", "pull_request"] },
} as const satisfies Record<string, { entityTypes: readonly string[] }>;

export type OrganizationInstallationProviderKey = keyof typeof ORGANIZATION_INSTALLATION_PROVIDERS;
export type OrganizationInstallationSource = "operator_installation" | "installation_flow";
export type OrganizationInstallationRunStatus = "never_run" | "running" | "completed" | "yielded" | "failed";

export interface OrganizationInstallation {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly providerKey: OrganizationInstallationProviderKey;
  readonly connectorUid: string;
  readonly installationId: string;
  readonly source: OrganizationInstallationSource;
  readonly boundByActorId: string;
  readonly updatedByActorId: string;
  /** Provider account the installation belongs to, recorded from extraction. */
  readonly accountLogin: string | null;
  readonly enabled: boolean;
  /** Increments on every authority change; older runs are refused. */
  readonly version: number;
  readonly syncRequestedAt: string | null;
  readonly lastRun: {
    readonly status: OrganizationInstallationRunStatus;
    readonly at: string | null;
    readonly completedAt: string | null;
    readonly error: string | null;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OrganizationInstallationResponse {
  readonly installation: OrganizationInstallation;
}

export interface OrganizationInstallationListResponse {
  readonly installations: readonly OrganizationInstallation[];
}

export interface BindOrganizationInstallation {
  readonly providerKey: OrganizationInstallationProviderKey;
}

/** One leased unit of extraction work for the Vercel `connect` runtime. */
export interface ConnectJob {
  readonly installationRef: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly providerKey: OrganizationInstallationProviderKey;
  readonly connectorUid: string;
  readonly installationId: string;
  readonly version: number;
  readonly leaseId: string;
  readonly leaseUntil: string;
  /** Remaining entity types for this run, in sweep order, with resume cursors. */
  readonly pending: readonly { readonly entityType: string; readonly cursor: string | null }[];
}

export interface ConnectClaimResponse {
  readonly jobs: readonly ConnectJob[];
}

/** A normalized provider record. `observedAt` is the source's own modification time. */
export interface ConnectRecord {
  readonly entityType: string;
  readonly sourceId: string;
  readonly name: string;
  readonly observedAt: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface ConnectIntakeRequest {
  readonly leaseId: string;
  readonly version: number;
  readonly entityType: string;
  /** The position this page was read from; must equal the stored position. */
  readonly cursor: string | null;
  /** Null when the entity type is exhausted for this run. */
  readonly nextCursor: string | null;
  readonly accountLogin?: string;
  readonly records: readonly ConnectRecord[];
}

export interface ConnectIntakeResponse {
  readonly accepted: number;
  readonly leaseUntil: string;
}

export interface ConnectCompleteRequest {
  readonly leaseId: string;
  readonly version: number;
  readonly outcome: "completed" | "yielded" | "failed";
  readonly errorCode?: string;
}

/** Records per intake call; bounded so one call is one Queue batch. */
export const CONNECT_INTAKE_MAX_RECORDS = 100;
