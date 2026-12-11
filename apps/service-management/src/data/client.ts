import type { ControlPlaneInventory, Runners, ServiceProbeResult, Topology } from "@spineworkspace/service-management/inventory";
import type { CloudflareActionExecutionResult, CloudflareActionInput, CloudflareActionPlanResult, CloudflareInventory } from "@contracts/cloudflare";
import type { GovernedActionPlan, GovernedExecutionReceipt } from "@contracts/governed-execution";
import type { ModelDelegationCatalog, ModelDelegationInput, ModelDelegationRecord, ModelDelegationResult } from "@contracts/model-delegation";
import type { RuntimeProfile } from "@contracts/platform";
import { createPreviewClient } from "./preview";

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

export interface ServiceManagementClient {
  readonly mode: "preview" | "api";
  readonly baseUrl: string | null;
  services(): Promise<Outcome<ControlPlaneInventory>>;
  probe(serviceId?: string): Promise<Outcome<ServiceProbeResult>>;
  runners(): Promise<Outcome<Runners>>;
  topology(): Promise<Outcome<Topology>>;
  cloudflareInventory(): Promise<Outcome<CloudflareInventory>>;
  planCloudflare(input: CloudflareActionInput): Promise<Outcome<CloudflareActionPlanResult>>;
  executeCloudflare(planHash: string, auditReason: string): Promise<Outcome<CloudflareExecuteResult>>;
  modelCatalog(profile?: RuntimeProfile): Promise<Outcome<ModelDelegationCatalog>>;
  delegate(input: ModelDelegationInput): Promise<Outcome<ModelDelegationResult>>;
  runs(limit?: number): Promise<Outcome<ModelDelegationRecord[]>>;
  run(id: string): Promise<Outcome<ModelDelegationRecord | null>>;
  executions(): Promise<Outcome<Executions>>;
}

/** With no API URL the app is a preview of what the repository declares. The HTTP client arrives with the API Worker. */
export function createClient(baseUrl: string | null): ServiceManagementClient {
  if (baseUrl) throw new Error("The HTTP client is not available in this build");
  return createPreviewClient();
}
