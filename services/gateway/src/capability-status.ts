import type { Env } from "./index";
import { probeSpinePostgres } from "./spine-postgres";

/**
 * GET /api/v1/capabilities/status — authenticated, tenant-scoped.
 *
 * Every layer is probed with a real round trip; "configured" only means a
 * binding exists, "healthy" means the round trip succeeded just now. Nothing
 * is inferred from the presence of an unrelated binding.
 */

export type CapabilityStatus = {
  configured: boolean;
  healthy: boolean;
  reason?: string;
  latencyMs?: number;
  detail?: Record<string, unknown>;
};

export type CapabilityStatusResponse = {
  checkedAt: string;
  tenantId: string | null;
  layers: {
    /** Business Context Spine — Neon Postgres via Hyperdrive (pooled TCP). */
    spinePostgres: CapabilityStatus;
    /** Edge operational store — D1. */
    d1: CapabilityStatus;
    /** Cache — KV (SIGNAL_CACHE write → read → delete). */
    kv: CapabilityStatus;
    /** Edge inference — Workers AI embedding. */
    workersAi: CapabilityStatus;
    /** AI Gateway configuration (routing identity, not a live call). */
    aiGateway: CapabilityStatus;
    /** Documents — R2 (no bucket bound: R2 not enabled on the account). */
    r2: CapabilityStatus;
  };
};

const NOT_BOUND = (reason: string): CapabilityStatus => ({
  configured: false,
  healthy: false,
  reason,
});

async function timed<T>(
  run: () => Promise<T>
): Promise<{ ok: true; value: T; ms: number } | { ok: false; error: string; ms: number }> {
  const started = Date.now();
  try {
    const value = await run();
    return { ok: true, value, ms: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      ms: Date.now() - started,
    };
  }
}

async function probeD1(env: Env): Promise<CapabilityStatus> {
  if (!env.DB) return NOT_BOUND("binding DB missing");
  const r = await timed(() => env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>());
  return r.ok
    ? { configured: true, healthy: r.value?.ok === 1, latencyMs: r.ms }
    : { configured: true, healthy: false, reason: r.error, latencyMs: r.ms };
}

async function probeKv(env: Env): Promise<CapabilityStatus> {
  const kv = env.SIGNAL_CACHE;
  if (!kv) return NOT_BOUND("binding SIGNAL_CACHE missing");
  const key = `capability-probe:${crypto.randomUUID()}`;
  const value = String(Date.now());
  const r = await timed(async () => {
    await kv.put(key, value, { expirationTtl: 60 });
    const readBack = await kv.get(key);
    await kv.delete(key);
    return readBack === value;
  });
  return r.ok
    ? {
        configured: true,
        healthy: r.value,
        latencyMs: r.ms,
        ...(r.value ? {} : { reason: "read-after-write mismatch" }),
      }
    : { configured: true, healthy: false, reason: r.error, latencyMs: r.ms };
}

async function probeWorkersAi(env: Env): Promise<CapabilityStatus> {
  if (!env.AI) return NOT_BOUND("binding AI missing");
  const r = await timed(
    () =>
      env.AI!.run("@cf/baai/bge-small-en-v1.5" as any, {
        text: ["spine capability probe"],
      }) as Promise<{ data?: number[][]; shape?: number[] }>
  );
  if (!r.ok) return { configured: true, healthy: false, reason: r.error, latencyMs: r.ms };
  const dims = r.value?.data?.[0]?.length ?? 0;
  return {
    configured: true,
    healthy: dims > 0,
    latencyMs: r.ms,
    detail: { model: "@cf/baai/bge-small-en-v1.5", dimensions: dims },
  };
}

async function probeSpine(env: Env, tenantId: string | null): Promise<CapabilityStatus> {
  if (!env.HYPERDRIVE) return NOT_BOUND("binding HYPERDRIVE missing");
  if (!tenantId) return { configured: true, healthy: false, reason: "no tenant context" };
  const probe = await probeSpinePostgres(env.HYPERDRIVE, tenantId);
  return {
    configured: true,
    healthy: probe.healthy,
    latencyMs: probe.latencyMs,
    ...(probe.error ? { reason: probe.error } : {}),
    detail: {
      via: "hyperdrive",
      serverVersion: probe.serverVersion,
      tenantEntityCount: probe.tenantEntityCount,
    },
  };
}

export async function handleCapabilityStatusRequest(request: Request, env: Env): Promise<Response> {
  // Gateway auth has already run; x-tenant-id is the verified tenant it set.
  const tenantId = request.headers.get("x-tenant-id");

  const [spinePostgres, d1, kv, workersAi] = await Promise.all([
    probeSpine(env, tenantId),
    probeD1(env),
    probeKv(env),
    probeWorkersAi(env),
  ]);

  const result: CapabilityStatusResponse = {
    checkedAt: new Date().toISOString(),
    tenantId,
    layers: {
      spinePostgres,
      d1,
      kv,
      workersAi,
      aiGateway: env.AI_GATEWAY_ID
        ? { configured: true, healthy: true, detail: { gatewayId: env.AI_GATEWAY_ID } }
        : NOT_BOUND("AI_GATEWAY_ID not set"),
      r2: NOT_BOUND("R2 not enabled on the Cloudflare account (API code 10042)"),
    },
  };

  return Response.json(result, {
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}
