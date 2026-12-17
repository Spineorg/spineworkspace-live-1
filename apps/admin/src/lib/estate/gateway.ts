/**
 * Gateway adapter.
 *
 * The gateway is the single entry point to the estate. The console reads its
 * readiness and compiled-configuration health, and forwards operator-credentialed
 * calls through it. The origin resolves from environment bindings only — there
 * is no built-in default host, so an unbound deployment reports `not-configured`
 * instead of silently probing a developer machine.
 */

import "server-only";

export interface ServiceProbe {
  name: string;
  healthy: boolean;
  latencyMs?: number;
  httpStatus?: number;
  error?: string;
}

export interface ReadinessSnapshot {
  configured: boolean;
  reachable: boolean;
  httpStatus?: number;
  status?: string;
  observedAt: string;
  services: ServiceProbe[];
  error?: string;
}

export interface EffectiveConfigHealth {
  configured: boolean;
  reachable: boolean;
  httpStatus?: number;
  status?: string;
  authority?: string;
  environment?: string;
  envConfigSha?: string;
  mismatch?: unknown;
  error?: string;
}

export function gatewayOrigin(): string | null {
  const raw =
    process.env.IW_GATEWAY_URL?.trim() ||
    process.env.GATEWAY_URL?.trim() ||
    process.env.NEXT_PUBLIC_GATEWAY_URL?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseProbes(body: Record<string, unknown>): ServiceProbe[] {
  const raw = body.services;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const row = asRecord(entry);
    const name = asString(row?.name);
    if (!row || !name) return [];
    return [
      {
        name,
        healthy: row.healthy === true,
        latencyMs: asNumber(row.latency_ms),
        httpStatus: asNumber(row.status),
        error: asString(row.error),
      },
    ];
  });
}

export async function getReadiness(): Promise<ReadinessSnapshot> {
  const origin = gatewayOrigin();
  const observedAt = new Date().toISOString();
  if (!origin) {
    return {
      configured: false,
      reachable: false,
      observedAt,
      services: [],
      error: "No gateway origin is bound for this deployment.",
    };
  }

  try {
    const res = await fetch(`${origin}/health/ready`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    // 503 is a valid readiness answer (degraded), not a transport failure.
    if (res.status !== 200 && res.status !== 503) {
      return {
        configured: true,
        reachable: false,
        httpStatus: res.status,
        observedAt,
        services: [],
        error: `Readiness probe returned HTTP ${res.status}.`,
      };
    }
    const body = asRecord(await res.json().catch(() => null));
    if (!body) {
      return {
        configured: true,
        reachable: false,
        httpStatus: res.status,
        observedAt,
        services: [],
        error: "Readiness probe returned an unreadable body.",
      };
    }
    return {
      configured: true,
      reachable: true,
      httpStatus: res.status,
      status: asString(body.status),
      observedAt,
      services: parseProbes(body),
    };
  } catch (error) {
    return {
      configured: true,
      reachable: false,
      observedAt,
      services: [],
      error: error instanceof Error ? error.message : "Readiness probe failed.",
    };
  }
}

export async function getEffectiveConfigHealth(): Promise<EffectiveConfigHealth> {
  const origin = gatewayOrigin();
  if (!origin) {
    return {
      configured: false,
      reachable: false,
      error: "No gateway origin is bound for this deployment.",
    };
  }
  try {
    const res = await fetch(`${origin}/api/v1/platform/effective-config/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const body = asRecord(await res.json().catch(() => null));
    if (!res.ok) {
      return {
        configured: true,
        reachable: false,
        httpStatus: res.status,
        error: asString(body?.error) ?? `Compiled config probe returned HTTP ${res.status}.`,
      };
    }
    return {
      configured: true,
      reachable: true,
      httpStatus: res.status,
      status: asString(body?.status),
      authority: asString(body?.authority),
      environment: asString(body?.environment),
      envConfigSha: asString(body?.envConfigSha),
      mismatch: body?.mismatch ?? null,
    };
  } catch (error) {
    return {
      configured: true,
      reachable: false,
      error: error instanceof Error ? error.message : "Compiled config probe failed.",
    };
  }
}

export interface GatewayCallResult {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
  notConfigured?: boolean;
}

/**
 * Forward an operator-credentialed call through the gateway. The caller's own
 * verified credential is forwarded; the console never mints a service token to
 * widen an operator's reach.
 */
export async function gatewayCall(
  path: string,
  init: { method?: string; authorization?: string; body?: unknown } = {}
): Promise<GatewayCallResult> {
  const origin = gatewayOrigin();
  if (!origin) {
    return { ok: false, status: 503, notConfigured: true, error: "No gateway origin is bound." };
  }
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.authorization) headers.authorization = init.authorization;
  if (init.body !== undefined) headers["content-type"] = "application/json";

  try {
    const res = await fetch(`${origin}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data,
        error: asString(asRecord(data)?.error) ?? `Gateway returned HTTP ${res.status}.`,
      };
    }
    return { ok: true, status: res.status, data };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error: error instanceof Error ? error.message : "Gateway call failed.",
    };
  }
}
