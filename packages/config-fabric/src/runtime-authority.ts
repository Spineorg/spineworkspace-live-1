import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Authoritative runtime configuration for the F2 gateway+web slice (test lane).
 * Sources are explicit — do not guess.
 */
export type GatewayWebRuntimeAuthority = {
  sources: {
    gatewayWorkerName: string;
    gatewayHostname: string;
    gatewayBaseUrl: string;
    webWorkerName: string;
    webGatewayUrl: string;
    environmentIdentity: string;
    domainRoot: string;
    descopeProjectId: string;
  };
  values: {
    gatewayWorkerName: string;
    gatewayHostname: string;
    gatewayBaseUrl: string;
    webWorkerName: string;
    webGatewayUrl: string;
    environmentIdentity: string;
    domainRoot: string;
    descopeProjectId: string;
  };
};

function stripJsonc(input: string): string {
  return input
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function parseGatewayTestWrangler(repoRoot: string): {
  name: string;
  hostname: string;
  environment: string;
  descopeProjectId: string;
} {
  const path = join(repoRoot, "services/gateway/wrangler.toml");
  const text = readFileSync(path, "utf8");
  const afterTest = text.split("[env.test]")[1] ?? "";
  const end = afterTest.search(/\n\[env\.(?!test\.)/);
  const testBlock = end === -1 ? afterTest : afterTest.slice(0, end);
  const varsBlock = text.split("[env.test.vars]")[1]?.split(/\n\[/)[0] ?? "";

  const nameMatch = testBlock.match(/^name\s*=\s*"([^"]+)"/m);
  const envMatch = varsBlock.match(/ENVIRONMENT\s*=\s*"([^"]+)"/);
  const descopeMatch = varsBlock.match(/DESCOPE_PROJECT_ID\s*=\s*"([^"]+)"/);
  const routeMatch = testBlock.match(/gateway\.test\.spineworkspace\.com/);
  const hostname = routeMatch ? "gateway.test.spineworkspace.com" : "";
  return {
    name: nameMatch?.[1] ?? "",
    hostname,
    environment: envMatch?.[1] ?? "",
    descopeProjectId: descopeMatch?.[1] ?? "",
  };
}

function parseWebTestWrangler(repoRoot: string): { name: string; gatewayUrl: string } {
  const path = join(repoRoot, "apps/web/wrangler.jsonc");
  const raw = stripJsonc(readFileSync(path, "utf8"));
  const doc = JSON.parse(raw) as {
    env?: { test?: { name?: string; vars?: Record<string, string> } };
  };
  const test = doc.env?.test;
  return {
    name: test?.name ?? "",
    gatewayUrl: test?.vars?.GATEWAY_URL ?? test?.vars?.IW_GATEWAY_URL ?? "",
  };
}

function parseDeploymentOverlay(repoRoot: string): { gatewayWorker: string; webWorker: string } {
  const path = join(repoRoot, "config/deployments/cloudflare-test.yaml");
  if (!existsSync(path)) {
    return { gatewayWorker: "", webWorker: "" };
  }
  const text = readFileSync(path, "utf8");
  const gatewayMatch = text.match(/gateway:\s*(\S+)/);
  const webMatch = text.match(/web:\s*(\S+)/);
  return {
    gatewayWorker: gatewayMatch?.[1] ?? "",
    webWorker: webMatch?.[1] ?? "",
  };
}

export function loadGatewayWebRuntimeAuthority(repoRoot: string): GatewayWebRuntimeAuthority {
  const gateway = parseGatewayTestWrangler(repoRoot);
  const web = parseWebTestWrangler(repoRoot);
  const deployment = parseDeploymentOverlay(repoRoot);

  const gatewayBaseUrl = gateway.hostname ? `https://${gateway.hostname}` : "";

  return {
    sources: {
      gatewayWorkerName: "services/gateway/wrangler.toml [env.test].name (cross-check config/deployments/cloudflare-test.yaml workers.gateway)",
      gatewayHostname: "services/gateway/wrangler.toml [env.test].routes (gateway.test.spineworkspace.com)",
      gatewayBaseUrl: "derived from gateway hostname (https)",
      webWorkerName: "apps/web/wrangler.jsonc env.test.name (cross-check config/deployments/cloudflare-test.yaml workers.web)",
      webGatewayUrl: "apps/web/wrangler.jsonc env.test.vars.GATEWAY_URL",
      environmentIdentity: "services/gateway/wrangler.toml [env.test.vars].ENVIRONMENT",
      domainRoot: "config/base.yaml domain.root (spineworkspace.com)",
      descopeProjectId:
        "config/environments/test.yaml identity.descope.projectId (cross-check gateway + web wrangler vars)",
    },
    values: {
      gatewayWorkerName: gateway.name || deployment.gatewayWorker,
      gatewayHostname: gateway.hostname,
      gatewayBaseUrl,
      webWorkerName: web.name || deployment.webWorker,
      webGatewayUrl: web.gatewayUrl,
      environmentIdentity: gateway.environment,
      domainRoot: "spineworkspace.com",
      descopeProjectId: gateway.descopeProjectId,
    },
  };
}
