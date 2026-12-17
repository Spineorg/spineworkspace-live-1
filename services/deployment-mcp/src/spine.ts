/**
 * Spine recording — the deployment domain writes to the canonical Spine.
 *
 * Doctrine: deployment-domain records belong to the platform-operator tenant;
 * secret material is NEVER a spine record (only rotation/validation events).
 */

import type { DeploymentRecord, Env } from "./types";

function platformTenantId(env: Env): string {
  return env.PLATFORM_TENANT_ID ?? "iw-platform-operator";
}

export async function spineFetch(
  env: Env,
  path: string,
  init?: RequestInit
): Promise<Response | null> {
  if (!env.SPINE) return null;
  return env.SPINE.fetch(`https://spine${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-tenant-id": platformTenantId(env),
      ...(init?.headers ?? {}),
    },
  });
}

/** Create (or upsert) the canonical deployment entity for a record. */
export async function recordDeployment(env: Env, record: DeploymentRecord): Promise<boolean> {
  const res = await spineFetch(env, "/api/entities", {
    method: "POST",
    body: JSON.stringify({
      entity_type: "deployment",
      name: `${record.service}@${record.version} → ${record.environment}`,
      status: record.status,
      metadata: {
        service: record.service,
        environment: record.environment,
        version: record.version,
        git_commit: record.gitCommit,
        deployed_by: record.deployed_by,
        provider: record.provider,
        rollback_available: record.rollback_available,
        health: record.health,
        provider_deployment_id: record.provider_deployment_id,
      },
    }),
  }).catch(() => null);
  return res?.ok ?? false;
}

/** Append a timeline event (audit trail / lineage). */
export async function emitTimelineEvent(
  env: Env,
  record: DeploymentRecord,
  eventType: string,
  detail: Record<string, unknown>
): Promise<boolean> {
  const res = await spineFetch(env, "/api/timeline", {
    method: "POST",
    body: JSON.stringify({
      entity_type: "deployment",
      entity_id: record.id,
      event_type: eventType,
      payload: {
        ...detail,
        service: record.service,
        environment: record.environment,
        version: record.version,
      },
    }),
  }).catch(() => null);
  return res?.ok ?? false;
}

export async function listDeploymentEntities(
  env: Env,
  filters: { service?: string; environment?: string; limit?: number }
): Promise<any[]> {
  const params = new URLSearchParams();
  if (filters.service) params.set("entity_type", "deployment");
  if (filters.service) params.set("q", filters.service);
  if (filters.limit) params.set("limit", String(filters.limit));
  const res = await spineFetch(env, `/api/entities?${params.toString()}`, { method: "GET" }).catch(
    () => null
  );
  if (!res?.ok) return [];
  const body: any = await res.json().catch(() => ({}));
  const list = Array.isArray(body) ? body : (body.entities ?? body.data ?? []);
  if (!filters.environment) return list;
  return list.filter((e: any) => e?.metadata?.environment === filters.environment);
}
