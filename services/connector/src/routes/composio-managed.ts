/**
 * Private Composio broker for per-user platform-managed connections.
 *
 * Same boundary as the Nango broker (`/internal/nango/managed/:action`): only the
 * Gateway, holding GATEWAY_CONNECTOR_AUTH_SECRET, may call it, and only sanitised
 * readiness, a Connect Link and a connection state cross back. Spine's
 * `managed_connection_intents` row stays the connection record (ADR-2026-11-15-01).
 */

import { Hono } from "hono";
import { z } from "zod";
import {
  composioToolkit,
  composioUser,
  configurationVersion,
  connectionState,
  createConnectLink,
  revokeConnections,
  toolkitConfigs,
} from "../lib/composio";
import type { Env } from "../types";

const environment = z.enum(["development", "preview", "production"]);
const revision = z.string().regex(/^composio-personal-v1:[a-f0-9]{64}$/);
const catalogInput = z
  .object({ providers: z.array(composioToolkit).max(200), environment })
  .strict();
const ownerInput = z
  .object({
    providerId: composioToolkit,
    environment,
    user: composioUser,
    version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    configurationVersion: revision,
  })
  .strict();

async function current(env: Env, slug: string, runtime: string) {
  const config = (await toolkitConfigs(env, [slug])).get(slug);
  return config ? { config, version: await configurationVersion(runtime, slug, config) } : null;
}

const app = new Hono<{ Bindings: Env }>();
app.post("/internal/composio/managed/:action", async (c) => {
  c.header("cache-control", "private, no-store");
  const secret = c.env.GATEWAY_CONNECTOR_AUTH_SECRET?.trim();
  if (!secret || !c.env.COMPOSIO_API_KEY?.trim() || !c.env.MANAGED_CONNECTION_ENVIRONMENT) {
    return c.json({ error: "personal_provider_unconfigured" }, 503);
  }
  if (c.req.header("x-iw-gateway-auth") !== secret) return c.json({ error: "forbidden" }, 403);
  const action = c.req.param("action");
  if (!["catalog", "authorize", "status", "revoke"].includes(action))
    return c.json({ error: "not_found" }, 404);
  if (Number(c.req.header("content-length") || 0) > 16384)
    return c.json({ error: "invalid_request" }, 400);
  try {
    const raw = await c.req.text();
    if (raw.length > 16384) return c.json({ error: "invalid_request" }, 400);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: "invalid_request" }, 400);
    }
    const input = (action === "catalog" ? catalogInput : ownerInput).safeParse(body);
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    if (input.data.environment !== c.env.MANAGED_CONNECTION_ENVIRONMENT)
      return c.json({ error: "environment_changed" }, 409);

    if ("providers" in input.data) {
      const ids = [...new Set(input.data.providers)];
      const configs = await toolkitConfigs(c.env, ids);
      const providers = await Promise.all(
        input.data.providers.map(async (id) => {
          const config = configs.get(id);
          return config
            ? { id, configurationVersion: await configurationVersion(input.data.environment, id, config) }
            : { id };
        })
      );
      return c.json({ providers });
    }

    const owner = input.data;
    if (action === "revoke") {
      // Revocation does not depend on the current auth config: a grant made under a replaced
      // configuration must still be removable. The person and toolkit bound the deletion.
      // The report is returned even when the readback leaves the removal unconfirmed, so the
      // Gateway can record partial completion; it carries counts only, never account ids.
      const report = await revokeConnections(c.env, {
        user: owner.user,
        toolkit: owner.providerId,
      });
      return c.json({ ...report, configurationVersion: owner.configurationVersion });
    }
    const before = await current(c.env, owner.providerId, owner.environment);
    if (!before || before.version !== owner.configurationVersion)
      return c.json({ error: "configuration_changed" }, 409);
    let result: { redirectUrl: string; expiresAt: string } | { state: string };
    if (action === "authorize") {
      const callbackUrl = c.env.COMPOSIO_CALLBACK_URL?.trim();
      if (!callbackUrl || new URL(callbackUrl).protocol !== "https:")
        return c.json({ error: "personal_provider_unconfigured" }, 503);
      result = await createConnectLink(c.env, {
        user: owner.user,
        authConfigId: before.config.authConfigId,
        callbackUrl,
      });
    } else {
      result = {
        state: await connectionState(c.env, {
          user: owner.user,
          toolkit: owner.providerId,
          authConfigId: before.config.authConfigId,
        }),
      };
    }
    // A replaced or disabled auth config invalidates even an in-flight link.
    const after = await current(c.env, owner.providerId, owner.environment);
    if (after?.version !== before.version) return c.json({ error: "configuration_changed" }, 409);
    return c.json({ ...result, configurationVersion: before.version });
  } catch (error) {
    const reason =
      error instanceof z.ZodError
        ? "metadata_shape"
        : error instanceof Error && /^metadata_http_\d{3}$/.test(error.message)
          ? error.message
          : "broker_request_failed";
    console.error(
      JSON.stringify({
        code: "personal_provider_unavailable",
        broker: "composio",
        reason,
        errorType: error instanceof Error ? error.name : "unknown",
      })
    );
    // Neither broker errors nor credentials/account identifiers cross this boundary.
    return c.json({ error: "personal_provider_unavailable" }, 502);
  }
});

export default app;
