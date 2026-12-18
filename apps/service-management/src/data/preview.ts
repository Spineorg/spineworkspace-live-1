import {
  getInfraRegistriesSummary,
  getMcpControlPlaneRegistry,
  getRunners,
  getServiceInventory,
  getTopology,
} from "@spineworkspace/service-management/inventory";
import type { Gate, Outcome, ServiceManagementClient } from "./client";

const notConnected: Gate = { state: "api_not_connected" };
const ok = <T,>(data: T): Promise<Outcome<T>> => Promise.resolve({ ok: true, data });
const gated = <T,>(): Promise<Outcome<T>> => Promise.resolve({ ok: false, gate: notConnected });

/**
 * Serves only what the repository declares. Probes, Cloudflare, model routes and executions need the
 * control-plane API, so they report that it is not connected instead of inventing an answer.
 */
export function createPreviewClient(): ServiceManagementClient {
  return {
    mode: "preview",
    baseUrl: null,
    readiness: () => gated(),
    session: () => gated(),
    services: () => ok(getServiceInventory()),
    probe: () => gated(),
    runners: () => ok(getRunners()),
    topology: () => ok(getTopology()),
    mcpRegistry: () => ok(getMcpControlPlaneRegistry()),
    infraRegistries: () => ok(getInfraRegistriesSummary()),
    cloudflareInventory: () => gated(),
    planCloudflare: () => gated(),
    executeCloudflare: () => gated(),
    modelCatalog: () => gated(),
    delegate: () => gated(),
    runs: () => gated(),
    run: () => gated(),
    executions: () => gated(),
    secrets: () => gated(),
  };
}
