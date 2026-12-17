/**
 * Admin service adapter.
 *
 * `services/admin` is the existing operator API for tenant CRUD, worker health,
 * deploy/rollback, system statistics and the audit log. The console does not
 * reimplement any of it: it calls the service through the gateway's `/admin`
 * binding, or directly when `ADMIN_SERVICE_URL` is bound.
 *
 * The service credential is held server-side only. It is never sent to the
 * browser, never embedded in a page payload, and never derived from the
 * operator's own session.
 */

import "server-only";
import { gatewayOrigin } from "./gateway";

export interface AdminResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  /** True when no admin service credential is bound for this deployment. */
  notConfigured?: boolean;
}

export function adminServiceOrigin(): string | null {
  const direct = process.env.ADMIN_SERVICE_URL?.trim();
  if (direct) return direct.replace(/\/+$/, "");
  const gateway = gatewayOrigin();
  return gateway ? `${gateway}/admin` : null;
}

export function isAdminConfigured(): boolean {
  return Boolean(process.env.ADMIN_API_KEY?.trim()) && adminServiceOrigin() !== null;
}

export function adminConfigurationDetail(): string {
  if (!adminServiceOrigin()) {
    return "No admin service origin is bound (ADMIN_SERVICE_URL or a gateway origin).";
  }
  if (!process.env.ADMIN_API_KEY?.trim()) {
    return "ADMIN_API_KEY is not bound, so the console cannot call the admin service.";
  }
  return "Admin service is configured.";
}

export async function adminCall<T>(
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<AdminResult<T>> {
  const origin = adminServiceOrigin();
  const apiKey = process.env.ADMIN_API_KEY?.trim();
  if (!origin || !apiKey) {
    return {
      ok: false,
      status: 503,
      notConfigured: true,
      error: adminConfigurationDetail(),
    };
  }

  const headers: Record<string, string> = {
    accept: "application/json",
    "x-admin-api-key": apiKey,
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";

  try {
    const res = await fetch(`${origin}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => null)) as T | null;
    if (!res.ok) {
      const record = data as Record<string, unknown> | null;
      return {
        ok: false,
        status: res.status,
        data: data ?? undefined,
        error:
          typeof record?.error === "string" ? record.error : `Admin service returned HTTP ${res.status}.`,
      };
    }
    return { ok: true, status: res.status, data: data ?? undefined };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      error: error instanceof Error ? error.message : "Admin service call failed.",
    };
  }
}
