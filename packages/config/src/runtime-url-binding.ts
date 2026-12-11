/**
 * Edge/client-safe URL binding reader — no YAML/fs. Use from marketing/platform
 * runtime-url-bindings modules only.
 *
 * When SPINE_URL_BINDINGS_STRICT=1, missing env vars throw instead of using
 * bootstrap fallbacks (production deploy contract).
 *
 * Uses static process.env.<KEY> reads only (no dynamic indexing) so client
 * bundles can inline NEXT_PUBLIC_* at build time.
 */

import type { CompiledUrlBindingKey } from "./compiled-url-binding-keys.ts";

export type { CompiledUrlBindingKey } from "./compiled-url-binding-keys.ts";

function isStrictCompiledBindings(): boolean {
  const flag = process.env.SPINE_URL_BINDINGS_STRICT;
  return flag === "1" || flag === "true";
}

function readStaticCompiledEnv(name: CompiledUrlBindingKey): string | undefined {
  switch (name) {
    case "GATEWAY_URL":
      return process.env.GATEWAY_URL;
    case "IW_GATEWAY_URL":
      return process.env.IW_GATEWAY_URL;
    case "NEXT_PUBLIC_GATEWAY_URL":
      return process.env.NEXT_PUBLIC_GATEWAY_URL;
    case "NEXT_PUBLIC_IW_API_URL":
      return process.env.NEXT_PUBLIC_IW_API_URL;
    case "PLATFORM_API_BASE_URL":
      return process.env.PLATFORM_API_BASE_URL;
    case "MCP_GATEWAY_URL":
      return process.env.MCP_GATEWAY_URL;
    case "IW_MCP_URL":
      return process.env.IW_MCP_URL;
    case "NEXT_PUBLIC_MCP_GATEWAY_URL":
      return process.env.NEXT_PUBLIC_MCP_GATEWAY_URL;
    case "AGENT_GATEWAY_URL":
      return process.env.AGENT_GATEWAY_URL;
    case "AUTH_ORIGIN":
      return process.env.AUTH_ORIGIN;
    case "NEXT_PUBLIC_AUTH_ORIGIN":
      return process.env.NEXT_PUBLIC_AUTH_ORIGIN;
    case "WEB_APP_URL":
      return process.env.WEB_APP_URL;
    case "NEXT_PUBLIC_WEB_URL":
      return process.env.NEXT_PUBLIC_WEB_URL;
    case "PLATFORM_ORIGIN":
      return process.env.PLATFORM_ORIGIN;
    case "NEXT_PUBLIC_PLATFORM_URL":
      return process.env.NEXT_PUBLIC_PLATFORM_URL;
    case "NEXT_PUBLIC_PLATFORM_ORIGIN":
      return process.env.NEXT_PUBLIC_PLATFORM_ORIGIN;
    case "SPINE_WORKSPACE_APEX":
      return process.env.SPINE_WORKSPACE_APEX;
    case "NEXT_PUBLIC_SPINE_WORKSPACE_APEX":
      return process.env.NEXT_PUBLIC_SPINE_WORKSPACE_APEX;
    case "SPINE_INNOVLABS_SITE":
      return process.env.SPINE_INNOVLABS_SITE;
    case "NEXT_PUBLIC_SPINE_INNOVLABS_SITE":
      return process.env.NEXT_PUBLIC_SPINE_INNOVLABS_SITE;
    case "SPINE_INNOVLABS_CANONICAL_URL":
      return process.env.SPINE_INNOVLABS_CANONICAL_URL;
    case "NEXT_PUBLIC_SPINE_INNOVLABS_CANONICAL_URL":
      return process.env.NEXT_PUBLIC_SPINE_INNOVLABS_CANONICAL_URL;
    case "SPINE_WORKSPACE_DOMAIN":
      return process.env.SPINE_WORKSPACE_DOMAIN;
    case "SPINE_WORKSPACE_PROTOCOL":
      return process.env.SPINE_WORKSPACE_PROTOCOL;
    case "CONTEXT_FETCH_URL":
      return process.env.CONTEXT_FETCH_URL;
    case "SPINE_SERVICE_URL":
      return process.env.SPINE_SERVICE_URL;
    case "PIPELINE_SERVICE_URL":
      return process.env.PIPELINE_SERVICE_URL;
    case "HERMES_SERVICE_URL":
      return process.env.HERMES_SERVICE_URL;
    case "INTELLIGENCE_SERVICE_URL":
      return process.env.INTELLIGENCE_SERVICE_URL;
    default: {
      const _exhaustive: never = name;
      return _exhaustive;
    }
  }
}

export function compiledUrlBinding(name: CompiledUrlBindingKey, fallback: string): string {
  const raw = readStaticCompiledEnv(name);
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length > 0) {
    return value;
  }
  if (isStrictCompiledBindings()) {
    throw new Error(
      `Missing required compiled URL binding "${name}" while SPINE_URL_BINDINGS_STRICT is enabled`,
    );
  }
  return fallback;
}
