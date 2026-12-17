/**
 * Descope OAuth Callback Handler
 *
 * Handles OAuth callbacks from Descope Outbound Apps (Salesforce, GitHub, etc.).
 * Exchanges authorization code for connection reference, stored in Descope backend.
 *
 * Canonical principle: No tokens stored in SpineWorkspace.
 * Only authorizationRef stored in Spine (e.g., "descope:salesforce:iw").
 * Descope manages all credentials, tokens, and refresh logic.
 *
 * @deprecated ADR-2026-11-03-01 names this file alongside `descope-auth.ts`
 * for retirement, scoping Descope to host-credential exchange only. This
 * file is actually outbound-connector OAuth brokering (Salesforce, GitHub),
 * not host-credential exchange or login — that scope doesn't literally cover
 * it. Flagged rather than silently assumed covered; see register G-28 for
 * the open reconciliation question before this is deleted.
 */

import { verifyJWT } from "./lib/jwt";
import type { Env } from "./index";
import { resolveIdentityProjectIdForRuntime } from "./effective-config-boot";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface DescopeCallbackRequest {
  provider: string;
  code: string;
  state: string;
}

/**
 * Normalized connection object returned to the frontend.
 * No Descope-specific fields leak through this interface.
 */
interface ConnectionResult {
  success: boolean;
  id: string;
  provider: string;
  credentialProvider: string;
  status: "connected" | "error";
  tenantId: string;
}

/**
 * Exchange OAuth code from Descope Outbound App callback.
 *
 * Flow:
 * 1. Frontend receives ?code=X&state=Y from Descope OAuth
 * 2. Frontend calls POST /api/v1/descope/callback with code, state, provider
 * 3. Gateway validates JWT + state (CSRF protection)
 * 4. Gateway calls Descope Management API to exchange code
 * 5. Descope returns authorizationRef and stores credentials backend
 * 6. Gateway returns normalized ConnectionResult to frontend
 * 7. Frontend stores ConnectionResult in Spine as IntegrationConnection
 */
export async function descopeCallback(req: Request, env: Env): Promise<Response> {
  try {
    // ── 1. Validate JWT ──────────────────────────────────────────────
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const jwt = await verifyJWT(token, undefined, undefined, undefined, undefined, {
      descopeProjectId: resolveIdentityProjectIdForRuntime(env),
    });
    if (!jwt.valid || !jwt.payload) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }

    // ── 2. Parse request body ────────────────────────────────────────
    const body = (await req.json()) as DescopeCallbackRequest;
    const { provider, code, state } = body;

    if (!provider || !code || !state) {
      return jsonResponse({ error: "Missing provider, code, or state" }, 400);
    }

    // ── 3. Validate CSRF state — single-use, idempotent check ────────
    if (env.OAUTH_STATE_KV) {
      const storedState = await env.OAUTH_STATE_KV.get(`oauth_state_${state}`);
      if (!storedState) {
        return jsonResponse({ error: "Invalid state — possible CSRF attack" }, 400);
      }
      // Consume state token — this is the idempotency guard:
      // a replayed code will have no matching state and be rejected.
      await env.OAUTH_STATE_KV.delete(`oauth_state_${state}`);
    }

    // ── 4. Resolve Descope credentials (never logged) ─────────────────
    const descopeProjectId = resolveIdentityProjectIdForRuntime(env);
    const descopeManagementKey =
      typeof env.DESCOPE_MANAGEMENT_KEY === "object" && env.DESCOPE_MANAGEMENT_KEY?.get
        ? await env.DESCOPE_MANAGEMENT_KEY.get()
        : typeof env.DESCOPE_MANAGEMENT_KEY === "string"
          ? env.DESCOPE_MANAGEMENT_KEY
          : undefined;

    if (!descopeProjectId || !descopeManagementKey) {
      return jsonResponse({ error: "Descope configuration missing" }, 500);
    }

    // ── 5. Resolve outbound app ID ────────────────────────────────────
    const outboundAppMap: Record<string, string> = {
      salesforce: "salesforce_outbound_app",
      github: "github_outbound_app",
      google: "google_outbound_app",
      hubspot: "hubspot_outbound_app",
      slack: "slack_outbound_app",
      stripe: "stripe_outbound_app",
      linear: "linear_outbound_app",
      airtable: "airtable_outbound_app",
      notion: "notion_outbound_app",
      zapier: "zapier_outbound_app",
    };

    const outboundAppId = outboundAppMap[provider];
    if (!outboundAppId) {
      return jsonResponse({ error: `Unknown provider: ${provider}` }, 400);
    }

    // ── 6. Exchange code with Descope Management API ──────────────────
    const url = new URL(req.url);
    const callbackUrl = `${url.protocol}//${url.host}/api/v1/descope/callback`;

    const exchangeResponse = await fetch("https://api.descope.com/v1/auth/outbound/authorize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${descopeManagementKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        projectId: descopeProjectId,
        outboundAppId,
        authorizationCode: code,
        state,
        redirectUri: callbackUrl,
      }),
    });

    if (!exchangeResponse.ok) {
      // Log only the status, never the body (may contain tokens)
      console.error("[descope-callback] Exchange failed:", exchangeResponse.status);
      return jsonResponse({ error: "Failed to exchange code with Descope" }, 500);
    }

    // ── 7. Extract authorizationRef ───────────────────────────────────
    const exchangeData: { authorizationRef?: string; expiresAt?: string } =
      await exchangeResponse.json();

    const authorizationRef =
      exchangeData.authorizationRef || `descope:${provider}:${jwt.payload.sub.substring(0, 8)}`;

    // ── 8. Return normalized ConnectionResult (no Descope fields) ─────
    const result: ConnectionResult = {
      success: true,
      id: authorizationRef,
      provider,
      credentialProvider: "descope",
      status: "connected",
      tenantId: jwt.payload.tenant_id,
    };

    return jsonResponse(result);
  } catch (error) {
    // Never log the raw error object — it may contain request bodies
    console.error(
      "[descope-callback] Error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}

/**
 * Health check endpoint to verify Descope outbound app connectivity.
 */
export async function descopeCallbackHealth(env: Env): Promise<Response> {
  try {
    const descopeManagementKey =
      typeof env.DESCOPE_MANAGEMENT_KEY === "object" && env.DESCOPE_MANAGEMENT_KEY?.get
        ? await env.DESCOPE_MANAGEMENT_KEY.get()
        : typeof env.DESCOPE_MANAGEMENT_KEY === "string"
          ? env.DESCOPE_MANAGEMENT_KEY
          : undefined;

    if (!env.DESCOPE_PROJECT_ID || !descopeManagementKey) {
      return jsonResponse({ error: "Descope not configured" }, 500);
    }

    const healthResponse = await fetch("https://api.descope.com/v1/mgmt/tenant/all", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.DESCOPE_PROJECT_ID}:${descopeManagementKey}`,
      },
    });

    if (!healthResponse.ok) {
      return jsonResponse({ error: "Descope management API unreachable" }, 500);
    }

    return jsonResponse({
      status: "ok",
      descope: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "[descope-callback-health] Error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return jsonResponse({ error: "Health check failed" }, 500);
  }
}
