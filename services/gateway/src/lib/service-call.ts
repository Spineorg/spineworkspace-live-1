/**
 * Service JWT — short-lived tokens for internal Worker-to-Worker calls.
 *
 * The gateway mints a 60-second RS256 JWT with scope "service" before
 * forwarding requests to downstream workers via service bindings.
 * Downstream workers verify with the same public JWK used for user tokens.
 */

import { signJWT, verifyJWT, type JWTPayload } from "./jwt";

const SERVICE_TOKEN_TTL_SECONDS = 60;

export async function mintServiceToken(
  privateKey: string | { get(): Promise<string> },
  tenantId: string
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return signJWT(
    {
      iss: "https://auth.spineworkspace.com",
      aud: "https://internal.spineworkspace.com",
      sub: "gateway",
      tenant_id: tenantId,
      role: "service",
      scope: "service",
      exp: now + SERVICE_TOKEN_TTL_SECONDS,
    },
    privateKey,
    undefined,
    { requireRs256: true, tokenClass: "service" }
  );
}

export async function verifyServiceToken(
  token: string
): Promise<{ valid: boolean; payload?: JWTPayload; error?: string }> {
  const result = await verifyJWT(
    token,
    "https://auth.spineworkspace.com",
    "https://internal.spineworkspace.com"
  );
  if (result.valid && result.payload?.scope !== "service") {
    return { valid: false, error: "Not a service token" };
  }
  return result;
}

export interface ServiceCallOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | ReadableStream | ArrayBuffer | null;
}

export async function serviceCall(
  binding: Fetcher,
  path: string,
  privateKey: string | { get(): Promise<string> },
  tenantId: string,
  opts: ServiceCallOptions = {}
): Promise<Response> {
  const token = await mintServiceToken(privateKey, tenantId);
  const headers = new Headers(opts.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("x-service-caller", "gateway");
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return binding.fetch(
    new Request(`https://internal${path}`, {
      method: opts.method || "GET",
      headers,
      body: opts.body,
    })
  );
}
