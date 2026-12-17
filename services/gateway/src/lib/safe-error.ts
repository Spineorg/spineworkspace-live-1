/**
 * Safe internal-error responses.
 *
 * Client-facing 5xx bodies must never carry stack traces, raw exception
 * messages, or source file paths. They carry a generic error plus a
 * correlation id; the full error is logged server-side with that same id so
 * operators can join the client report to the Worker log line.
 */

import { parseTraceparent } from "@spineworkspace/context-contracts";

const SAFE_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Reuse a well-formed inbound correlation id / traceparent / cf-ray, else mint a UUID. */
export function resolveCorrelationId(request?: Request | null): string {
  try {
    const headers = request?.headers;
    const tp = headers?.get("traceparent");
    const parsed = parseTraceparent(tp);
    if (parsed?.traceId) return parsed.traceId;

    for (const name of ["x-correlation-id", "x-request-id", "cf-ray"]) {
      const value = headers?.get(name)?.trim();
      if (value && SAFE_CORRELATION_ID.test(value)) return value;
    }
  } catch {
    // A broken request object must not prevent us from answering safely.
  }
  return crypto.randomUUID();
}

export interface InternalErrorOptions {
  /** Client-facing generic error label (no exception detail). */
  error?: string;
  /** Extra response headers (e.g. CORS). */
  headers?: Record<string, string>;
  /** Pre-resolved correlation id. */
  correlationId?: string;
}

/**
 * Log the full error (with stack) server-side and return a sanitized 500.
 */
export function internalErrorResponse(
  scope: string,
  err: unknown,
  request?: Request | null,
  options: InternalErrorOptions = {}
): Response {
  const correlationId = options.correlationId ?? resolveCorrelationId(request);
  console.error(`[${scope}] internal error correlation_id=${correlationId}`, err);
  return new Response(
    JSON.stringify({
      error: options.error ?? "Internal Server Error",
      correlation_id: correlationId,
      request_id: correlationId,
    }),
    {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "x-correlation-id": correlationId,
        ...(options.headers ?? {}),
      },
    }
  );
}
