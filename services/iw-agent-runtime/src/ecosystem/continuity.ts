/**
 * Twin → Continuity client (spine-hydration-lifecycle Wave 6 / R8, R20).
 *
 * The Twin reads its PRIMARY operating context from governed Continuity
 * (assembled from promoted Memory in the continuity service), never from raw
 * connector/tool APIs. This module calls the continuity assembler endpoint.
 */

import type { CurrentBusinessContext } from "@spineworkspace/spine-schema";

import type { Env } from "../types";
import { continuityHeaders } from "./continuity-auth.ts";

export type ContinuityScope = "org" | "team" | "role" | "personal";

export interface ContinuityMemory {
  id: string;
  topic: string;
  category: string;
  content: string;
  confidence: number | null;
  updatedAt: string;
  lineageRef: string | null;
}

export interface ContinuityBundle {
  tenantId: string;
  role: string | null;
  scopes: Record<ContinuityScope, ContinuityMemory[]>;
  counts: Record<ContinuityScope, number>;
  totalMemories: number;
  generatedAt: string;
  twinContext?: Record<string, unknown>;
  businessContext: Record<string, unknown>;
  entityBusinessContext?: Record<string, unknown>;
  activationThresholds?: { minMemories: number; minSignals: number; requireCreamy: boolean };
}

export async function assembleContinuity(
  env: Env,
  tenantId: string,
  opts?: {
    userId?: string;
    role?: string;
    limit?: number;
    entityId?: string;
    accountId?: string;
    groundingContext?: CurrentBusinessContext;
  }
): Promise<ContinuityBundle | null> {
  if (!env.CONTINUITY) return null;
  const headers = continuityHeaders(env, tenantId, opts?.userId);
  if (!headers) return null;
  const qs = new URLSearchParams();
  if (opts?.userId) qs.set("user_id", opts.userId);
  // Department hints are not verified grants to role/team memory.
  if (opts?.limit) qs.set("limit", String(opts.limit));
  if (opts?.entityId) qs.set("entity_id", opts.entityId);
  if (opts?.accountId) qs.set("account_id", opts.accountId);
  if (opts?.groundingContext) {
    qs.set("grounding_context", JSON.stringify(opts.groundingContext));
  }

  try {
    const res = await env.CONTINUITY.fetch(
      `http://internal/v1/continuity/assemble?${qs.toString()}`,
      {
        method: "GET",
        headers,
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as ContinuityBundle;
  } catch {
    return null;
  }
}

/**
 * Format a Continuity bundle into grounding text for the Twin's system prompt.
 * Empty bundle → "" (the caller reports the gap rather than inventing context).
 */
export function continuityContext(bundle: ContinuityBundle | null): string {
  if (!bundle) return "";
  const lines: string[] = [];
  const businessContext = Object.entries(bundle.businessContext || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .sort(([left], [right]) => left.localeCompare(right));

  if (businessContext.length) {
    lines.push("Tenant Business Context (governed dimensions):");
    for (const [key, value] of businessContext.slice(0, 24)) {
      const rendered = Array.isArray(value)
        ? value.map(String).join(", ")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
      lines.push(`- ${key}: ${rendered.slice(0, 1_000)}`);
    }
  }

  if (bundle.entityBusinessContext) {
    if (lines.length) lines.push("");
    const eb = bundle.entityBusinessContext;
    lines.push(
      `Entity Business Context (§11.1a Interpretive Lens for ${eb.entity_name || eb.entity_id || "Account"}):`
    );
    if (eb.market_position) lines.push(`- Market Position: ${eb.market_position}`);
    if (eb.cloud_strategy) lines.push(`- Cloud Strategy: ${eb.cloud_strategy}`);
    if (eb.it_complexity_score !== undefined && eb.it_complexity_score !== null) {
      lines.push(`- IT Complexity Score: ${eb.it_complexity_score}/10`);
    }
    if (eb.legacy_system_count !== undefined && eb.legacy_system_count !== null) {
      lines.push(`- Legacy System Count: ${eb.legacy_system_count}`);
    }
    if (eb.tech_maturity) lines.push(`- Technical Maturity: ${eb.tech_maturity}`);
    if (eb.business_model) lines.push(`- Business Model: ${eb.business_model}`);
    if (eb.growth_stage) lines.push(`- Growth Stage: ${eb.growth_stage}`);
    if (eb.tier) lines.push(`- Tier: ${eb.tier}`);
    lines.push(
      `- Interpretive Law (§11.1a): Do NOT evaluate raw health/renewal signals identically across accounts. Same metrics imply opposite actions: high maturity/cloud-native accounts with low health indicate configuration bottlenecks and expansion needs, whereas low maturity/legacy on-premise accounts indicate adoption overload and hands-on operational coaching.`
    );
  }

  if (bundle.totalMemories === 0) return lines.join("\n");
  if (lines.length) lines.push("");
  lines.push("Continuity (governed memory — primary grounding):");
  const sections: Array<[ContinuityScope, string]> = [
    ["org", "Org memory"],
    ["role", "Role memory"],
    ["team", "Team memory"],
    ["personal", "Personal memory"],
  ];
  for (const [scope, label] of sections) {
    const items = bundle.scopes[scope] || [];
    if (!items.length) continue;
    lines.push(`- ${label} (${items.length}):`);
    for (const m of items.slice(0, 8)) {
      lines.push(`  • [${m.category}] ${m.topic}: ${m.content}`);
    }
  }
  return lines.join("\n");
}
