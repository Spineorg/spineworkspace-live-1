import type { PlatformConfigDocument } from "@spineworkspace/config/platform-config";

export type WranglerServiceBinding = {
  binding: string;
  service: string;
  entrypoint?: string;
};

/** Gateway consumer binding name ← fabric `bindings.gateway` key. */
/** One Access authority resolves on gateway via ctx.exports — not an external Worker binding on test. */
const GATEWAY_WRANGLER_BINDING: Record<string, string> = {
  projection_audience: "PROJECTION_AUDIENCE",
  spine: "SPINE",
  continuity: "CONTINUITY",
  govern: "GOVERN",
  hermes: "HERMES",
  context_fetch: "CONTEXT_FETCH",
};

function serviceSlugToWorkerKey(serviceSlug: string): string {
  return serviceSlug.replace(/-/g, "_");
}

/** Resolve worker deployment script name from merged effective config. */
export function resolveWorkerDeployment(
  workers: unknown,
  workerKey: string,
): string | undefined {
  if (!workers || typeof workers !== "object") return undefined;
  const entry = (workers as Record<string, unknown>)[workerKey];
  if (typeof entry === "string" && entry.length > 0) return entry;
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const deployment = (entry as { deployment?: unknown }).deployment;
    if (typeof deployment === "string" && deployment.length > 0) return deployment;
  }
  return undefined;
}

export function compileGatewayServiceBindings(
  effective: PlatformConfigDocument,
): WranglerServiceBinding[] {
  const bindingsRoot = effective.bindings as { gateway?: Record<string, { service?: string }> } | undefined;
  const gatewayBindings = bindingsRoot?.gateway;
  if (!gatewayBindings) return [];

  const workers = effective.workers;
  const out: WranglerServiceBinding[] = [];

  for (const [fabricKey, spec] of Object.entries(gatewayBindings)) {
    if (fabricKey === "projection_authority") continue;
    const serviceSlug = spec?.service;
    if (!serviceSlug) continue;
    const wranglerBinding = GATEWAY_WRANGLER_BINDING[fabricKey] ?? fabricKey.toUpperCase();
    const workerKey = serviceSlugToWorkerKey(serviceSlug);
    const deployment = resolveWorkerDeployment(workers, workerKey) ?? resolveWorkerDeployment(workers, fabricKey);
    if (!deployment) continue;

    const row: WranglerServiceBinding = { binding: wranglerBinding, service: deployment };
    if (fabricKey === "projection_authority" && deployment.includes("gateway")) {
      row.entrypoint = "AuthorityResolver";
    }
    if (fabricKey === "projection_audience" && deployment.includes("gateway")) {
      row.entrypoint = "AudienceResolver";
    }
    out.push(row);
  }

  return out.sort((a, b) => a.binding.localeCompare(b.binding));
}

export function formatWranglerServiceBindingsToml(bindings: WranglerServiceBinding[]): string {
  return bindings
    .map((b) => {
      const lines = [`[[env.test.services]]`, `binding = "${b.binding}"`, `service = "${b.service}"`];
      if (b.entrypoint) lines.push(`entrypoint = "${b.entrypoint}"`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export function parseWranglerTestServiceBinding(
  wranglerToml: string,
  wranglerBinding: string,
): { service: string; entrypoint?: string } | undefined {
  const testStart = wranglerToml.indexOf("\n[env.test]\n");
  const prodStart = wranglerToml.indexOf("\n[env.prod]\n");
  if (testStart < 0) return undefined;
  const testSection =
    prodStart > testStart ? wranglerToml.slice(testStart, prodStart) : wranglerToml.slice(testStart);

  for (const match of testSection.matchAll(/\[\[env\.test\.services\]\]\s*\n([\s\S]*?)(?=\n\[\[env\.test\.services\]\]|\n\[\[env\.test\.|\n\[env\.prod\]|$)/g)) {
    const block = match[1] ?? "";
    if (/^\s*#/.test(block.split("\n")[0] ?? "")) continue;
    const binding = block.match(/^\s*binding\s*=\s*"([^"]+)"/m)?.[1];
    if (binding !== wranglerBinding) continue;
    const service = block.match(/^\s*service\s*=\s*"([^"]+)"/m)?.[1];
    if (!service) continue;
    const entrypoint = block.match(/^\s*entrypoint\s*=\s*"([^"]+)"/m)?.[1];
    return entrypoint ? { service, entrypoint } : { service };
  }
  return undefined;
}
