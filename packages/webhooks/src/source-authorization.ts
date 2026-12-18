/**
 * Source authorization — fail closed.
 *
 * The previous behaviour across the estate was "verify the signature if a secret
 * happens to be configured". That means an unset secret silently turns an
 * endpoint into an open write door. Here, a source that cannot prove itself is
 * rejected, and the rejection is recorded without persisting the payload.
 */

import type {
  HmacAuthDescriptor,
  HubSpotSignatureAuthDescriptor,
  IngressAuthDescriptor,
  IngressReasonCode,
  IngressSourceDescriptor,
  SourceAuthorizationDecision,
} from "./contracts";
import { sha256Hex } from "./delivery-key";

export interface AuthorizeSourceInput {
  descriptor?: IngressSourceDescriptor;
  raw_body: string;
  headers: Record<string, string>;
  method: string;
  url: string;
  environment: string;
  resolveSecret: (ref: string) => Promise<string | undefined>;
  /** Current time in Unix milliseconds for timestamped schemes. Defaults to Date.now. */
  clock_ms?: () => number;
}

function readHeader(headers: Record<string, string>, name: string): string | undefined {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

/**
 * Compare two strings without stopping at the first differing character. Only
 * a length difference returns early, so use it on values of a fixed length
 * (signatures, digests) or through `credentialMatches`.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Check a presented credential against the configured one in constant time.
 *
 * Both values are hashed first, so the comparison always runs over two digests
 * of the same length and never returns early. How long it takes does not
 * depend on how much of a guess matches the secret, or on whether the guess
 * has the secret's length. A missing or empty credential never matches.
 */
export async function credentialMatches(
  presented: string | null | undefined,
  expected: string
): Promise<boolean> {
  const [presentedDigest, expectedDigest] = await Promise.all([
    sha256Hex(presented ?? ""),
    sha256Hex(expected),
  ]);
  const matches = timingSafeEqual(presentedDigest, expectedDigest);
  return matches && Boolean(presented) && expected.length > 0;
}

async function hmac(
  secret: string,
  payload: string,
  encoding: "hex" | "base64"
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const bytes = new Uint8Array(digest);
  if (encoding === "base64") {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function withinTolerance(timestamp: string | undefined, toleranceSeconds: number): boolean {
  if (!timestamp) return false;
  const presentedAt = Number(timestamp);
  if (!Number.isFinite(presentedAt)) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  return Math.abs(nowSeconds - presentedAt) <= toleranceSeconds;
}

function buildSignedPayload(
  descriptor: HmacAuthDescriptor,
  input: AuthorizeSourceInput,
  timestamp: string | undefined
): string | null {
  switch (descriptor.signed_payload) {
    case "body":
      return input.raw_body;
    case "timestamp.body":
      return timestamp ? `${timestamp}.${input.raw_body}` : null;
    case "method.url.body.timestamp":
      return timestamp ? `${input.method}${input.url}${input.raw_body}${timestamp}` : null;
    default:
      return null;
  }
}

type SchemeResult = { ok: true } | { ok: false; reason: SourceAuthorizationDecision };

function schemeFailure(reasonCode: IngressReasonCode, reasonDetail: string): SchemeResult {
  return {
    ok: false,
    reason: { authorized: false, reason_code: reasonCode, reason_detail: reasonDetail },
  };
}

/** HubSpot documents rejecting a v3 request whose timestamp is more than five minutes old. */
const HUBSPOT_V3_TOLERANCE_SECONDS = 300;

/** Percent-escapes HubSpot decodes in the query string before computing a v3 signature. */
const HUBSPOT_V3_QUERY_DECODES: Record<string, string> = {
  "%3A": ":",
  "%2F": "/",
  "%3F": "?",
  "%40": "@",
  "%21": "!",
  "%24": "$",
  "%27": "'",
  "%28": "(",
  "%29": ")",
  "%2A": "*",
  "%2C": ",",
  "%3B": ";",
};

/**
 * The request URI as HubSpot signs it for v3: any fragment dropped and, in the
 * query string only, the documented escapes decoded.
 */
function hubSpotV3Uri(url: string): string {
  const [withoutFragment] = url.split("#");
  const queryStart = withoutFragment.indexOf("?");
  if (queryStart === -1) return withoutFragment;
  const query = withoutFragment
    .slice(queryStart + 1)
    .replace(/%3A|%2F|%3F|%40|%21|%24|%27|%28|%29|%2A|%2C|%3B/g, (escape) => HUBSPOT_V3_QUERY_DECODES[escape]);
  return `${withoutFragment.slice(0, queryStart + 1)}${query}`;
}

/**
 * Verify a HubSpot request by the signature version it carries. v3 is preferred:
 * when `X-HubSpot-Signature-v3` is present it alone decides, so an older
 * signature on the same request cannot stand in for a v3 that fails. Otherwise
 * `X-HubSpot-Signature-Version` must name v1 or v2. Every comparison is
 * constant-time and anything unrecognised is rejected.
 */
async function verifyHubSpotSignature(
  auth: HubSpotSignatureAuthDescriptor,
  input: AuthorizeSourceInput
): Promise<SchemeResult> {
  const v3Signature = readHeader(input.headers, "x-hubspot-signature-v3")?.trim();
  const legacySignature = readHeader(input.headers, "x-hubspot-signature")?.trim();
  if (!v3Signature && !legacySignature) {
    return schemeFailure(
      "signature_missing",
      "Missing X-HubSpot-Signature-v3 and X-HubSpot-Signature headers."
    );
  }

  const secret = await input.resolveSecret(auth.secret_ref);
  if (!secret) {
    return schemeFailure(
      "secret_unavailable",
      `Credential "${auth.secret_ref}" is not configured; the source cannot be verified.`
    );
  }

  if (v3Signature) {
    const timestamp = readHeader(input.headers, "x-hubspot-request-timestamp")?.trim();
    if (!timestamp) {
      return schemeFailure(
        "signature_missing",
        "Missing X-HubSpot-Request-Timestamp header for the v3 signature."
      );
    }
    if (!/^\d{1,16}$/.test(timestamp)) {
      return schemeFailure(
        "signature_invalid",
        "X-HubSpot-Request-Timestamp is not a Unix timestamp in milliseconds."
      );
    }
    const toleranceMs = (auth.tolerance_seconds ?? HUBSPOT_V3_TOLERANCE_SECONDS) * 1000;
    const nowMs = (input.clock_ms ?? Date.now)();
    if (Math.abs(nowMs - Number(timestamp)) > toleranceMs) {
      return schemeFailure(
        "signature_invalid",
        "HubSpot request timestamp is outside the accepted window."
      );
    }
    const expected = await hmac(
      secret,
      `${input.method}${hubSpotV3Uri(input.url)}${input.raw_body}${timestamp}`,
      "base64"
    );
    return timingSafeEqual(expected, v3Signature)
      ? { ok: true }
      : schemeFailure("signature_invalid", "X-HubSpot-Signature-v3 did not match the request.");
  }

  if (!legacySignature) {
    return schemeFailure("signature_missing", "Missing X-HubSpot-Signature header.");
  }
  const version = readHeader(input.headers, "x-hubspot-signature-version")?.trim().toLowerCase();
  if (!version) {
    return schemeFailure(
      "signature_missing",
      "Missing X-HubSpot-Signature-Version header; it must name v1 or v2."
    );
  }
  if (version !== "v1" && version !== "v2") {
    return schemeFailure("signature_invalid", "X-HubSpot-Signature-Version must be v1 or v2.");
  }
  const signed =
    version === "v1"
      ? `${secret}${input.raw_body}`
      : `${secret}${input.method}${input.url}${input.raw_body}`;
  const expected = await sha256Hex(signed);
  return timingSafeEqual(expected, legacySignature.toLowerCase())
    ? { ok: true }
    : schemeFailure("signature_invalid", `X-HubSpot-Signature (${version}) did not match the request.`);
}

async function verifyScheme(
  auth: IngressAuthDescriptor,
  input: AuthorizeSourceInput
): Promise<SchemeResult> {
  if (auth.mode === "none") {
    if (auth.allow_unauthenticated !== true) {
      return {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "unauthorized_source",
          reason_detail:
            "Source declares no credential and has not been explicitly allowed as unauthenticated.",
        },
      };
    }
    if (input.environment === "production") {
      return {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "unauthorized_source",
          reason_detail: "Unauthenticated sources are never accepted in production.",
        },
      };
    }
    return { ok: true };
  }

  if (auth.mode === "hubspot_signature") {
    return verifyHubSpotSignature(auth, input);
  }

  const presented = readHeader(input.headers, auth.header);
  if (!presented) {
    return {
      ok: false,
      reason: {
        authorized: false,
        reason_code: "signature_missing",
        reason_detail: `Missing credential header "${auth.header}".`,
      },
    };
  }

  const secret = await input.resolveSecret(auth.secret_ref);
  if (!secret) {
    return {
      ok: false,
      reason: {
        authorized: false,
        reason_code: "secret_unavailable",
        reason_detail: `Credential "${auth.secret_ref}" is not configured; the source cannot be verified.`,
      },
    };
  }

  if (auth.mode === "shared_secret") {
    const provided = presented.replace(/^Bearer\s+/i, "").trim();
    return timingSafeEqual(provided, secret)
      ? { ok: true }
      : {
          ok: false,
          reason: {
            authorized: false,
            reason_code: "signature_invalid",
            reason_detail: "Shared secret did not match.",
          },
        };
  }

  if (auth.mode === "stripe_signature") {
    const parts = presented.split(",");
    const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2);
    const signature = parts.find((part) => part.startsWith("v1="))?.slice(3);
    if (!timestamp || !signature) {
      return {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "signature_missing",
          reason_detail: "Stripe signature header is missing its timestamp or v1 component.",
        },
      };
    }
    if (!withinTolerance(timestamp, auth.tolerance_seconds ?? 300)) {
      return {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "signature_invalid",
          reason_detail: "Signature timestamp is outside the accepted window.",
        },
      };
    }
    const expected = await hmac(secret, `${timestamp}.${input.raw_body}`, "hex");
    return timingSafeEqual(expected, signature.trim().toLowerCase())
      ? { ok: true }
      : {
          ok: false,
          reason: {
            authorized: false,
            reason_code: "signature_invalid",
            reason_detail: "Signature did not match the request body.",
          },
        };
  }

  if (auth.mode === "slack_signature") {
    const timestamp = readHeader(input.headers, auth.timestamp_header);
    if (!timestamp) {
      return {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "signature_missing",
          reason_detail: `Missing timestamp header "${auth.timestamp_header}".`,
        },
      };
    }
    if (!withinTolerance(timestamp, auth.tolerance_seconds ?? 300)) {
      return {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "signature_invalid",
          reason_detail: "Signature timestamp is outside the accepted window.",
        },
      };
    }
    const expected = `v0=${await hmac(secret, `v0:${timestamp}:${input.raw_body}`, "hex")}`;
    return timingSafeEqual(expected, presented.trim())
      ? { ok: true }
      : {
          ok: false,
          reason: {
            authorized: false,
            reason_code: "signature_invalid",
            reason_detail: "Signature did not match the request body.",
          },
        };
  }

  const timestamp = auth.timestamp_header
    ? readHeader(input.headers, auth.timestamp_header)
    : undefined;

  if (auth.signed_payload !== "body" && !timestamp) {
    return {
      ok: false,
      reason: {
        authorized: false,
        reason_code: "signature_missing",
        reason_detail: `Missing timestamp header "${auth.timestamp_header ?? "unknown"}".`,
      },
    };
  }

  if (timestamp && !withinTolerance(timestamp, auth.tolerance_seconds ?? 300)) {
    return {
      ok: false,
      reason: {
        authorized: false,
        reason_code: "signature_invalid",
        reason_detail: "Signature timestamp is outside the accepted window.",
      },
    };
  }

  const signedPayload = buildSignedPayload(auth, input, timestamp);
  if (signedPayload === null) {
    return {
      ok: false,
      reason: {
        authorized: false,
        reason_code: "signature_missing",
        reason_detail: "Signature could not be reconstructed from the request.",
      },
    };
  }

  const expected = await hmac(secret, signedPayload, auth.encoding);
  const provided = auth.signature_prefix
    ? presented.startsWith(auth.signature_prefix)
      ? presented.slice(auth.signature_prefix.length)
      : presented
    : presented;

  const matches =
    auth.encoding === "hex"
      ? timingSafeEqual(expected.toLowerCase(), provided.trim().toLowerCase())
      : timingSafeEqual(expected, provided.trim());

  return matches
    ? { ok: true }
    : {
        ok: false,
        reason: {
          authorized: false,
          reason_code: "signature_invalid",
          reason_detail: "Signature did not match the request body.",
        },
      };
}

export async function authorizeSource(
  input: AuthorizeSourceInput
): Promise<SourceAuthorizationDecision> {
  const { descriptor } = input;

  if (!descriptor) {
    return {
      authorized: false,
      reason_code: "source_not_registered",
      reason_detail: "No ingress source descriptor is configured for this provider.",
    };
  }

  if (!descriptor.enabled) {
    return {
      authorized: false,
      reason_code: "source_disabled",
      reason_detail: `Ingress source "${descriptor.provider}" is disabled by configuration.`,
      descriptor,
    };
  }

  const schemes = Array.isArray(descriptor.auth) ? descriptor.auth : [descriptor.auth];
  if (schemes.length === 0) {
    return {
      authorized: false,
      reason_code: "unauthorized_source",
      reason_detail: "Source declares no credential scheme.",
      descriptor,
    };
  }

  // Report the most informative failure, not merely the first one. A scheme that
  // found its header and rejected the signature tells an operator far more than
  // a different scheme that never saw its header at all.
  const rank: Record<string, number> = {
    signature_invalid: 4,
    secret_unavailable: 3,
    signature_missing: 2,
    unauthorized_source: 1,
  };

  let best: SourceAuthorizationDecision | undefined;
  for (const scheme of schemes) {
    const result = await verifyScheme(scheme, input);
    if (result.ok) return { authorized: true, descriptor };
    const current = result.reason;
    if (!best || (rank[current.reason_code ?? ""] ?? 0) > (rank[best.reason_code ?? ""] ?? 0)) {
      best = current;
    }
  }

  return { ...(best as SourceAuthorizationDecision), descriptor };
}
