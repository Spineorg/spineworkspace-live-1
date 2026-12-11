/**
 * Runtime result semantics.
 *
 * Failure Law: runtime state must explicitly distinguish healthy, partial,
 * stale, degraded and failed. Synthetic success (`catch(() => ({ success: true }))`)
 * is prohibited outside explicit fixture/demo/test environments, so there is no
 * constructor here that fabricates a healthy result from an error.
 */

export interface StructuredError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly detail?: Record<string, unknown>;
}

export type RuntimeResult<T> =
  | { readonly state: "healthy"; readonly data: T }
  | { readonly state: "partial"; readonly data?: T; readonly reason: string }
  | { readonly state: "stale"; readonly data?: T; readonly freshness: string }
  | { readonly state: "degraded"; readonly data?: T; readonly reason: string }
  | { readonly state: "failed"; readonly error: StructuredError };

export type RuntimeState = RuntimeResult<unknown>["state"];

export function healthy<T>(data: T): RuntimeResult<T> {
  return { state: "healthy", data };
}

export function partial<T>(reason: string, data?: T): RuntimeResult<T> {
  return { state: "partial", reason, data };
}

export function stale<T>(freshness: string, data?: T): RuntimeResult<T> {
  return { state: "stale", freshness, data };
}

export function degraded<T>(reason: string, data?: T): RuntimeResult<T> {
  return { state: "degraded", reason, data };
}

export function failed<T>(error: StructuredError): RuntimeResult<T> {
  return { state: "failed", error };
}

export function structuredError(
  code: string,
  message: string,
  options: { retryable?: boolean; detail?: Record<string, unknown> } = {}
): StructuredError {
  return {
    code,
    message,
    retryable: options.retryable ?? false,
    detail: options.detail,
  };
}

/** True only for a fully healthy result. `partial`/`stale`/`degraded` are not success. */
export function isHealthy<T>(result: RuntimeResult<T>): result is { state: "healthy"; data: T } {
  return result.state === "healthy";
}

/**
 * Cache/fallback provenance. A cached read must always disclose where it came
 * from and whether canonical truth was reachable — D1/KV never silently become
 * canonical truth when Neon or the canonical Spine path is unavailable.
 */
export interface SourceProvenance {
  readonly source: "canonical" | "edge_cache" | "hot_cache" | "fixture";
  readonly store: "neon" | "d1" | "kv" | "r2" | "vector" | "memory";
  readonly freshness: string;
  readonly cachedAt?: string;
  readonly stale: boolean;
  readonly canonicalAvailable: boolean;
}
