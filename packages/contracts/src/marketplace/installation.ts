export type InstallationChannel =
  | "chatgpt"
  | "claude"
  | "perplexity"
  | "cloud"
  | "github"
  | "notion"
  | "coda"
  | "mcp-directory";

export type InstallationStatus =
  | "initiated"
  | "identity_required"
  | "workspace_required"
  | "consent_required"
  | "binding"
  | "hydrating"
  | "active"
  | "degraded"
  | "revoked"
  | "failed";

export interface MarketplaceInstallation {
  installationId: string;
  installationAttemptId: string;
  channel: InstallationChannel;
  status: InstallationStatus;

  externalInstallationId: string;
  externalAccountId?: string;
  externalTeamId?: string;

  tenantId: string;
  workspaceId: string;
  spineNetworkId: string;

  connectorBindingId?: string;
  spineConnectionId?: string;
  credentialRef?: string;

  grantedScopes: string[];
  requestedScopes: string[];

  consentPayload: Record<string, unknown>;

  returnUrl?: string;
  continueUrl?: string;
  redirectUrl?: string;

  errorCode?: string;
  errorMessage?: string;

  createdAt: string;
  updatedAt: string;
  activatedAt?: string;
  expiresAt?: string;
}

export interface StartInstallationRequest {
  channel: InstallationChannel;
  externalInstallationId: string;
  externalTeamId?: string;
  requestedScopes: string[];
  returnUrl: string;
}

export interface StartInstallationResponse {
  installationAttemptId: string;
  nextStep: InstallationStatus;
  continueUrl: string;
  expiresAt: string;
}
