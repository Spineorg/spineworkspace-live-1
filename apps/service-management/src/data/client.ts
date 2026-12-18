import type { ControlPlaneInventory, InfraRegistriesSummary, McpControlPlaneRegistry, Runners, ServiceProbeResult, Topology } from "@spineworkspace/service-management/inventory";
import type { SecretsView } from "@spineworkspace/service-management/views";
import type { CloudflareActionExecutionResult, CloudflareActionInput, CloudflareActionPlanResult, CloudflareInventory } from "@contracts/cloudflare";
import type { GovernedActionPlan, GovernedExecutionReceipt } from "@contracts/governed-execution";
import type { ModelDelegationCatalog, ModelDelegationInput, ModelDelegationRecord, ModelDelegationResult } from "@contracts/model-delegation";
import type { RuntimeProfile } from "@contracts/platform";

/**
 * Why a view has no data: this build has no API, the API did not answer, or the API needs a signed-in
 * principal. Screens show the gate instead of data; they never substitute sample data.
 */
export type Gate =
  | { state: "api_not_connected" }
  | { state: "api_unavailable"; reason: string }
  | { state: "authorization_required"; reason: string };

export type Outcome<T> = { ok: true; data: T } | { ok: false; gate: Gate };

export type CloudflareExecuteResult = CloudflareActionExecutionResult | { state: "cloudflare_control_disabled"; reason: string };

/** Governed Cloudflare plans and receipts, and model runs, for the current tenant and workspace. */
export type Executions = { plans: GovernedActionPlan[]; receipts: GovernedExecutionReceipt[]; runs: ModelDelegationRecord[] };

export type Readiness = {
  status: "ready" | "not_ready";
  checks: { database: string; secrets: string; identity: string };
};
export type Session = { state: "signed_out" | "development" | "verified"; canProbe: boolean };

export interface ServiceManagementClient {
  readonly mode: "preview" | "api";
  readonly baseUrl: string | null;
  readiness(): Promise<Outcome<Readiness>>;
  session(): Promise<Outcome<Session>>;
  services(): Promise<Outcome<ControlPlaneInventory>>;
  probe(serviceId?: string): Promise<Outcome<ServiceProbeResult>>;
  runners(): Promise<Outcome<Runners>>;
  topology(): Promise<Outcome<Topology>>;
  mcpRegistry(): Promise<Outcome<McpControlPlaneRegistry>>;
  infraRegistries(): Promise<Outcome<InfraRegistriesSummary>>;
  cloudflareInventory(): Promise<Outcome<CloudflareInventory>>;
  planCloudflare(input: CloudflareActionInput): Promise<Outcome<CloudflareActionPlanResult>>;
  executeCloudflare(planHash: string, auditReason: string): Promise<Outcome<CloudflareExecuteResult>>;
  modelCatalog(profile?: RuntimeProfile): Promise<Outcome<ModelDelegationCatalog>>;
  delegate(input: ModelDelegationInput): Promise<Outcome<ModelDelegationResult>>;
  runs(limit?: number): Promise<Outcome<ModelDelegationRecord[]>>;
  run(id: string): Promise<Outcome<ModelDelegationRecord | null>>;
  executions(): Promise<Outcome<Executions>>;
  /** The API's declared secrets and their state in Infisical, by name only. */
  secrets(): Promise<Outcome<SecretsView>>;
}
