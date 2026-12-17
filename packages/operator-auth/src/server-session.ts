/**
 * Resolve operator authority inside a Server Component.
 *
 * Server Components have no `Request`, so the incoming headers are lifted into
 * one. The resolution path is identical to the API route's, which is the point:
 * a page and its API cannot disagree about who the caller is.
 */

import "server-only";
import { headers } from "next/headers";
import { resolveOperator, type OperatorResolution } from "./authority";

export async function resolveOperatorForPage(): Promise<OperatorResolution> {
  const incoming = await headers();
  const request = new Request("http://console.internal/", {
    headers: new Headers(incoming as unknown as HeadersInit),
  });
  return resolveOperator(request);
}

/** The caller's own credential, forwarded to the gateway on their behalf. */
export async function callerAuthorization(): Promise<string | undefined> {
  const incoming = await headers();
  const value = incoming.get("authorization");
  return value && value.trim() ? value : undefined;
}
