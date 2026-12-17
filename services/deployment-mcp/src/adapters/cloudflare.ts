/**
 * Cloudflare adapter — deploys Workers via the Cloudflare API.
 *
 * This service holds CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID as wrangler
 * secrets (doctrine: provider credentials live with the Deployment MCP alone).
 * Deploys run through the Cloudflare REST API — Workers cannot exec `wrangler`.
 */

import type {
  ProviderAdapter,
  DeploySpec,
  DeployResult,
  VerifyResult,
  RollbackResult,
} from "./index";

const API_BASE = "https://api.cloudflare.com/client/v4";

export class CloudflareAdapter implements ProviderAdapter {
  readonly id = "cloudflare";

  constructor(
    private readonly apiToken: string | undefined,
    private readonly accountId: string | undefined
  ) {}

  private assertConfigured(): void {
    if (!this.apiToken || !this.accountId) {
      throw new Error(
        "CREDENTIALS_UNAVAILABLE: Cloudflare credentials are held by the Deployment MCP; set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID via wrangler secret put"
      );
    }
  }

  private async cf(path: string, init?: RequestInit): Promise<any> {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || body?.success === false) {
      const detail = body?.errors?.[0]?.message ?? res.statusText;
      throw new Error(`CLOUDFLARE_API_ERROR: ${res.status} ${detail}`);
    }
    return body;
  }

  async deploy(spec: DeploySpec): Promise<DeployResult> {
    this.assertConfigured();
    // TODO(service-mapping): resolve service → Cloudflare Worker name + build
    // config from the deployment service registry, not a hard-coded slug.
    const workerName = spec.service;
    const body = await this.cf(
      `/accounts/${this.accountId}/workers/scripts/${encodeURIComponent(workerName)}/versions`,
      {
        method: "POST",
        body: JSON.stringify({
          // Workers version upload requires either complete module metadata or
          // a build pipeline; the build stage is owned by this MCP, not the agent.
          metadata: { main_module: "index.js", bindings: [] },
          comment: `deploy ${spec.service}@${spec.version} → ${spec.environment}${spec.gitCommit ? ` (${spec.gitCommit})` : ""}`,
        }),
      }
    ).catch((e: Error) => {
      return { failure: true, error: e };
    });

    if (body?.failure) {
      return { providerDeploymentId: "", status: "failed", error: String(body.error) };
    }
    return {
      providerDeploymentId: body?.result?.id ?? "",
      status: "deploying",
    };
  }

  async verify(providerDeploymentId: string): Promise<VerifyResult> {
    this.assertConfigured();
    try {
      // Health = the worker script version exists and the script is present.
      await this.cf(
        `/accounts/${this.accountId}/workers/scripts/${encodeURIComponent(providerDeploymentId)}`
      );
      return { health: "healthy" };
    } catch {
      return { health: "unhealthy", detail: "provider deployment not found" };
    }
  }

  async rollback(providerDeploymentId: string): Promise<RollbackResult> {
    this.assertConfigured();
    try {
      await this.cf(
        `/accounts/${this.accountId}/workers/scripts/${encodeURIComponent(providerDeploymentId)}/rollback`,
        { method: "POST", body: JSON.stringify({}) }
      );
      return { providerDeploymentId, status: "deploying" };
    } catch (e: any) {
      return { providerDeploymentId, status: "failed", error: String(e?.message ?? e) };
    }
  }
}
