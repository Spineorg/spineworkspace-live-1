import {
  digestContextRequestBody,
  verifyContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { AuthorityResult } from "@spineworkspace/types";
import { GATEWAY_ASSERTION_HEADER, resolveAuthority, type AuthorityEnv } from "./authority";

type TenantRouteAuthority = AuthorityResult | {
  ok: false;
  code: "authority_unavailable";
  status: 503;
  message: string;
};

/** Shared bound for administrative JSON and request assertion verification. */
export async function readBoundedTenantBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 16_384) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } finally {
    reader.releaseLock();
  }
}

/**
 * Existing-tenant routes require current membership and a request-specific
 * service assertion when one is presented. A rejected assertion never falls
 * back to another credential. Headers remain confirmation, never authority.
 */
export async function resolveBoundTenantAuthority(
  request: Request,
  env: AuthorityEnv,
  tenantId: string | undefined,
  rawBody?: string,
): Promise<TenantRouteAuthority> {
  try {
    if (request.headers.has(GATEWAY_ASSERTION_HEADER)) {
      const secret = env.CONTEXT_GATEWAY_ASSERTION_SECRET?.trim();
      const assertion = request.headers.get(GATEWAY_ASSERTION_HEADER) ?? "";
      const claim = secret ? await verifyContextGatewayAssertion(secret, assertion) : null;
      if (
        !claim ||
        claim.method !== request.method ||
        claim.path !== new URL(request.url).pathname
      ) {
        return { ok: false, code: "credential_rejected", status: 401, message: "Request assertion rejected" };
      }
      if (tenantId && claim.tenantId !== tenantId) {
        return { ok: false, code: "tenant_mismatch", status: 403, message: "Request tenant does not match the signed authority" };
      }
      const body = rawBody ?? await readBoundedTenantBody(request.clone());
      if (body === null || claim.bodyDigest !== await digestContextRequestBody(body)) {
        return { ok: false, code: "credential_rejected", status: 401, message: "Request assertion rejected" };
      }
    }
    return await resolveAuthority(request, env, { requestedTenantId: tenantId });
  } catch {
    return { ok: false, code: "authority_unavailable", status: 503, message: "Membership authority is temporarily unavailable" };
  }
}
