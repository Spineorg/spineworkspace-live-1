/**
 * Deployment MCP — domain types and state machine.
 *
 * Doctrine (spine-model/1.3.1): coding agents are deployment clients, never
 * deployment systems. They invoke deployments.* capabilities; this MCP owns
 * build, gates, migrations, provider adapters, health verification, spine
 * recording, and timeline emission. Production provider credentials live
 * HERE alone — agents never carry them.
 */

import type { ProviderAdapter } from "./adapters";

// ─── Domain model (canonical schema: entity_type "deployment") ───────────────

export type DeploymentEnvironment = "development" | "integration" | "qa" | "staging" | "production";

export type DeploymentStatus =
  | "requested"
  | "building"
  | "deploying"
  | "verifying"
  | "live"
  | "failed"
  | "rolled_back";

export interface DeploymentRecord {
  id: string; // dep_ prefixed ULID
  service: string;
  environment: DeploymentEnvironment;
  version: string;
  gitCommit?: string;
  status: DeploymentStatus;
  deployed_by: string; // actor id from the trusted ingress
  provider: string; // adapter id, e.g. "cloudflare"
  rollback_available: boolean;
  rollback_version?: string;
  health?: "healthy" | "degraded" | "unhealthy" | "unknown";
  provider_deployment_id?: string; // adapter-side id
  error?: string;
  created_at: string;
  updated_at: string;
}

/** State machine — one transition table, no reinterpretation downstream. */
const TRANSITIONS: Record<DeploymentStatus, DeploymentStatus[]> = {
  requested: ["building", "deploying", "failed"],
  building: ["deploying", "failed"],
  deploying: ["verifying", "failed"],
  verifying: ["live", "failed"],
  live: ["rolled_back"],
  failed: ["rolled_back"],
  rolled_back: [],
};

export function canTransition(from: DeploymentStatus, to: DeploymentStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: DeploymentStatus, to: DeploymentStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`ILLEGAL_TRANSITION: ${from} → ${to}`);
  }
}

// ─── Capability contracts (zod) ──────────────────────────────────────────────

import { z } from "zod";

export const DeploymentCreateSchema = z.object({
  service: z.string().min(1),
  environment: z.enum(["development", "integration", "qa", "staging", "production"]),
  version: z.string().min(1),
  gitCommit: z.string().optional(),
});

export const DeploymentIdSchema = z.object({
  deployment_id: z.string().min(1),
});

export const DeploymentListSchema = z
  .object({
    service: z.string().optional(),
    environment: z.enum(["development", "integration", "qa", "staging", "production"]).optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
  })
  .partial({ service: true, environment: true, limit: true });

export const DeploymentRollbackSchema = z.object({
  deployment_id: z.string().min(1),
  to_version: z.string().optional(),
});

// ─── Service wiring ──────────────────────────────────────────────────────────

export interface Env {
  /** Canonical Spine entities + timeline (single source of truth). */
  SPINE?: Fetcher;
  /** Governance — every consequential invocation resolves through it. */
  GOVERN?: Fetcher;
  /** Deployment records (platform-operator tenant). */
  DB: D1Database;
  /** Secrets — held by THIS service alone; agents never carry them. */
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  /** Internal caller secrets — fails closed in test/production if unset. */
  SERVICE_SECRET?: string | { get(): Promise<string> };
  MCP_POOL_API_KEY?: string | { get(): Promise<string> };
  ENVIRONMENT?: string;
  /** Platform-operator tenant per the deployment-domain scoping freeze. */
  PLATFORM_TENANT_ID?: string;
}

export interface AdapterRegistry {
  get(provider: string): ProviderAdapter | undefined;
}

export interface InvocationContextHeaders {
  "x-actor-id"?: string;
  "x-actor-type"?: string;
  "x-tenant-id"?: string;
  "x-workspace-id"?: string;
}
