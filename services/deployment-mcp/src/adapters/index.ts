/**
 * Deployment provider adapters.
 *
 * Adding a deployment target (Kubernetes, AWS, on-prem) adds an adapter here;
 * no client changes (doctrine: coding agents are deployment clients).
 */

export interface DeploySpec {
  service: string;
  environment: string;
  version: string;
  gitCommit?: string;
}

export interface DeployResult {
  providerDeploymentId: string;
  status: "building" | "deploying" | "failed";
  error?: string;
}

export interface VerifyResult {
  health: "healthy" | "degraded" | "unhealthy" | "unknown";
  detail?: string;
}

export interface RollbackResult {
  providerDeploymentId: string;
  status: "deploying" | "failed";
  error?: string;
}

export interface ProviderAdapter {
  readonly id: string;
  /** Kick off a build+deploy for the spec. Never blocks on completion. */
  deploy(spec: DeploySpec): Promise<DeployResult>;
  /** Health verification for a provider-side deployment. */
  verify(providerDeploymentId: string): Promise<VerifyResult>;
  /** Promote a previous provider-side deployment back to an environment. */
  rollback(providerDeploymentId: string): Promise<RollbackResult>;
}

export class AdapterRegistry {
  private adapters = new Map<string, ProviderAdapter>();

  register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(provider: string): ProviderAdapter | undefined {
    return this.adapters.get(provider);
  }

  list(): string[] {
    return [...this.adapters.keys()].sort();
  }
}
