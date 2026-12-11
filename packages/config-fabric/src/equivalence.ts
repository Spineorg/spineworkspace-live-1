import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { EffectiveConfigBundle } from "./compile-effective-config.ts";
import { loadGatewayWebRuntimeAuthority } from "./runtime-authority.ts";
import { compileGatewayServiceBindings, parseWranglerTestServiceBinding } from "./wrangler-bindings.ts";

export type EquivalenceComparison = {
  key: string;
  compiled: string;
  runtimeAuthority: string;
  authoritySource: string;
  equal: boolean;
};

export type EquivalenceReport = {
  environment: string;
  result: "PASS" | "FAIL";
  comparisons: EquivalenceComparison[];
};

export function verifyGatewayWebEquivalence(
  bundle: EffectiveConfigBundle,
  repoRoot: string
): EquivalenceReport {
  const authority = loadGatewayWebRuntimeAuthority(repoRoot);
  const services = bundle.effective.services as Record<
    string,
    { url?: string; host?: string }
  >;
  const gatewayUrl = services?.gateway?.url ?? bundle.deploymentVars.GATEWAY_URL ?? "";
  const gatewayHost = services?.gateway?.host ?? "";
  const envName = (bundle.effective.env as { name?: string })?.name ?? bundle.provenance.environment;
  const domainRoot = (bundle.effective.domain as { root?: string })?.root ?? "spineworkspace.com";
  const descope =
    (bundle.effective.identity as { descope?: { projectId?: string } })?.descope?.projectId ?? "";

  const deploymentWorkers =
    (bundle.effective.workers as Record<string, string> | undefined) ??
    (bundle.effective.deployment as { workers?: Record<string, string> })?.workers;

  const comparisons: EquivalenceComparison[] = [
    {
      key: "environment.identity",
      compiled: envName,
      runtimeAuthority: authority.values.environmentIdentity,
      authoritySource: authority.sources.environmentIdentity,
      equal: envName === authority.values.environmentIdentity,
    },
    {
      key: "domain.root",
      compiled: domainRoot,
      runtimeAuthority: authority.values.domainRoot,
      authoritySource: authority.sources.domainRoot,
      equal: domainRoot === authority.values.domainRoot,
    },
    {
      key: "gateway.workerName",
      compiled: deploymentWorkers?.gateway ?? "",
      runtimeAuthority: authority.values.gatewayWorkerName,
      authoritySource: authority.sources.gatewayWorkerName,
      equal: (deploymentWorkers?.gateway ?? "") === authority.values.gatewayWorkerName,
    },
    {
      key: "gateway.hostname",
      compiled: gatewayHost,
      runtimeAuthority: authority.values.gatewayHostname,
      authoritySource: authority.sources.gatewayHostname,
      equal: gatewayHost === authority.values.gatewayHostname,
    },
    {
      key: "gateway.baseUrl",
      compiled: gatewayUrl,
      runtimeAuthority: authority.values.gatewayBaseUrl,
      authoritySource: authority.sources.gatewayBaseUrl,
      equal: gatewayUrl === authority.values.gatewayBaseUrl,
    },
    {
      key: "web.workerName",
      compiled: deploymentWorkers?.web ?? "",
      runtimeAuthority: authority.values.webWorkerName,
      authoritySource: authority.sources.webWorkerName,
      equal: (deploymentWorkers?.web ?? "") === authority.values.webWorkerName,
    },
    {
      key: "web.gatewayUrl",
      compiled: bundle.deploymentVars.NEXT_PUBLIC_GATEWAY_URL ?? gatewayUrl,
      runtimeAuthority: authority.values.webGatewayUrl,
      authoritySource: authority.sources.webGatewayUrl,
      equal: (bundle.deploymentVars.NEXT_PUBLIC_GATEWAY_URL ?? gatewayUrl) === authority.values.webGatewayUrl,
    },
    {
      key: "identity.descope.projectId",
      compiled: descope,
      runtimeAuthority: authority.values.descopeProjectId,
      authoritySource: authority.sources.descopeProjectId,
      equal: descope === authority.values.descopeProjectId,
    },
  ];

  const compiledPa = compileGatewayServiceBindings(bundle.effective).find(
    (b) => b.binding === "PROJECTION_AUTHORITY",
  );
  const wranglerText = readFileSync(join(repoRoot, "services/gateway/wrangler.toml"), "utf8");
  const wranglerPa = parseWranglerTestServiceBinding(wranglerText, "PROJECTION_AUTHORITY");
  if (compiledPa && wranglerPa) {
    comparisons.push({
      key: "gateway.binding.PROJECTION_AUTHORITY.service",
      compiled: compiledPa.service,
      runtimeAuthority: wranglerPa.service,
      authoritySource: "services/gateway/wrangler.toml [env.test.services] PROJECTION_AUTHORITY",
      equal: compiledPa.service === wranglerPa.service,
    });
  }

  const result = comparisons.every((c) => c.equal) ? "PASS" : "FAIL";
  return {
    environment: bundle.provenance.environment,
    result,
    comparisons,
  };
}
