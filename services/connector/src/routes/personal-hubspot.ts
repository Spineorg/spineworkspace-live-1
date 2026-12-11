import { Hono } from "hono";
import { z } from "zod";

import { createConnectSession, createReconnectSession, getNangoBaseUrl } from "../lib/nango";
import type { Env } from "../types";

const app = new Hono<{ Bindings: Env }>();
const owner = z.object({
  subject: z.string().uuid(),
  version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict();
const empty = z.object({}).strict();
const connections = z.object({
  connections: z.array(z.object({
    connection_id: z.string().min(1),
    provider_config_key: z.string(),
    provider: z.string(),
    tags: z.record(z.string(), z.string()),
    errors: z.array(z.unknown()),
  })),
});

app.post("/internal/nango/personal/:action", async (c) => {
  c.header("cache-control", "private, no-store");
  const secret = c.env.GATEWAY_CONNECTOR_AUTH_SECRET;
  if (typeof secret !== "string" || !secret.trim()) return c.json({ error: "personal_hubspot_unconfigured" }, 503);
  if (c.req.header("x-iw-gateway-auth") !== secret.trim()) return c.json({ error: "forbidden" }, 403);

  const action = c.req.param("action");
  if (action !== "authorize" && action !== "status") return c.json({ error: "not_found" }, 404);
  const body: unknown = await c.req.json().catch(() => null);
  const checkingConfiguration = action === "status" && empty.safeParse(body).success;
  const input = owner.safeParse(body);
  if (!checkingConfiguration && !input.success) return c.json({ error: "invalid_request" }, 400);

  const integrationId = c.env.HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID?.trim();
  const nangoSecret = c.env.NANGO_SECRET_KEY;
  if (!integrationId || /^hubspot(?:-marketing)?$/i.test(integrationId) ||
      typeof nangoSecret !== "string" || !nangoSecret.trim()) {
    return c.json({ error: "personal_hubspot_unconfigured" }, 503);
  }
  if (!input.success) return c.json({ state: "not_connected" });

  // The UUID names a versioned, owner-scoped Spine intent. No identity or
  // account identifiers supplied by the browser reach Nango.
  const tags = {
    end_user_id: input.data.subject,
    spine_connection_mode: "personal",
    spine_intent_version: String(input.data.version),
  };
  const nango = { NANGO_SECRET_KEY: nangoSecret, NANGO_BASE_URL: c.env.NANGO_BASE_URL };
  try {
    // Both lookup and session creation share the Gateway's bounded I/O budget.
    const signal = AbortSignal.timeout(6_000);
    const url = new URL("connections", getNangoBaseUrl(nango).replace(/\/+$/, "") + "/");
    url.searchParams.set("limit", "2");
    for (const [key, value] of Object.entries(tags)) url.searchParams.set(`tags[${key}]`, value);
    const response = await fetch(url.toString(), {
      headers: { authorization: `Bearer ${nangoSecret}`, accept: "application/json" },
      redirect: "manual",
      signal,
    });
    if (!response.ok) return c.json({ error: "personal_hubspot_unavailable" }, 502);
    const result = connections.safeParse(await response.json());
    if (!result.success) return action === "authorize"
      ? c.json({ error: "personal_hubspot_unavailable" }, 502)
      : c.json({ state: "unavailable" });

    const records = result.data.connections;
    const [record] = records;
    if (records.length > 0 && (records.length !== 1 || !record || record.provider !== "hubspot" ||
        record.provider_config_key !== integrationId ||
        Object.entries(tags).some(([key, value]) => record.tags[key] !== value))) {
      return action === "authorize"
        ? c.json({ error: "personal_hubspot_connection_unavailable" }, 409)
        : c.json({ state: "unavailable" });
    }

    if (action === "authorize") {
      // A new Connect session would create a second record with identical tags.
      // Reconnect only the single owner/version-matching record selected here;
      // no connection identifier supplied by a browser can reach this request.
      const session = record
        ? await createReconnectSession(nango, { integrationId, connectionId: record.connection_id, tags }, { signal })
        : await createConnectSession(nango, { integrationId, tags }, { signal });
      if (typeof session?.token !== "string" || !session.token ||
          typeof session.expires_at !== "string" || !(Date.parse(session.expires_at) > Date.now())) {
        return c.json({ error: "personal_hubspot_unavailable" }, 502);
      }
      return c.json({ token: session.token, expiresAt: session.expires_at });
    }
    if (!record) return c.json({ state: "not_connected" });
    return c.json({ state: record.errors.length === 0 ? "authorized" : "reauthorization_required" });
  } catch {
    // Broker errors can contain account details and must stay at this boundary.
    return c.json({ error: "personal_hubspot_unavailable" }, 502);
  }
});

export default app;
