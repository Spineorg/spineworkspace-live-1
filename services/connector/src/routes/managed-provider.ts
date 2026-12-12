import { Hono } from "hono";
import { z } from "zod";
import {
  createConnectSession,
  createReconnectSession,
  getNangoBaseUrl,
  toNangoIntegrationId,
} from "../lib/nango";
import type { Env } from "../types";

const providerId = z.string().regex(/^[a-z0-9_-]{1,64}$/);
const environment = z.enum(["development", "preview", "production"]);
const catalogInput = z.object({ providers: z.array(providerId).max(200), environment }).strict();
const ownerInput = z
  .object({
    providerId,
    environment,
    subject: z.string().uuid(),
    version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    configurationVersion: z.string().regex(/^nango-personal-v1:[a-f0-9]{64}$/),
  })
  .strict();
const integrationsSchema = z.object({
  data: z
    .array(
      z.object({
        unique_key: z.string().min(1).max(128),
        provider: z.string().min(1).max(128),
        updated_at: z.string().min(1),
        missing_fields: z.array(z.string()),
      })
    )
    .max(2000),
});
const providersSchema = z.object({
  data: z
    .array(
      z.object({
        name: z.string(),
        auth_mode: z.string(),
      })
    )
    .max(5000),
});
const connectionsSchema = z.object({
  connections: z
    .array(
      z.object({
        connection_id: z.string().min(1),
        provider_config_key: z.string(),
        provider: z.string(),
        tags: z.record(z.string(), z.string()),
        errors: z.array(z.unknown()),
      })
    )
    .max(2),
});
type Registry = {
  integrations: z.infer<typeof integrationsSchema>["data"];
  providers: z.infer<typeof providersSchema>["data"];
};
type Configuration = { integrationId: string; provider: string; configurationVersion: string };

async function brokerJson(env: Env, path: string): Promise<unknown> {
  const response = await fetch(
    `${getNangoBaseUrl({ NANGO_SECRET_KEY: env.NANGO_SECRET_KEY!, NANGO_BASE_URL: env.NANGO_BASE_URL }).replace(/\/+$/, "")}${path}`,
    {
      headers: { authorization: `Bearer ${env.NANGO_SECRET_KEY}`, accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(6_000),
    }
  );
  if (!response.ok) throw new Error(`metadata_http_${response.status}`);
  return response.json();
}

async function registry(env: Env): Promise<Registry> {
  const [integrations, providers] = await Promise.all([
    brokerJson(env, "/integrations"),
    brokerJson(env, "/providers"),
  ]);
  return {
    integrations: integrationsSchema.parse(integrations).data,
    providers: providersSchema.parse(providers).data,
  };
}

async function configuration(
  registry: Registry,
  id: string,
  runtime: string
): Promise<Configuration | null> {
  // HubSpot retains its separate company-scoped authorization/adoption path.
  if (/^hubspot(?:-marketing)?$/.test(id)) return null;
  const provider = toNangoIntegrationId(id);
  const candidates = registry.integrations.filter(
    (item) =>
      item.provider === provider &&
      item.missing_fields.length === 0 &&
      Number.isFinite(Date.parse(item.updated_at)) &&
      registry.providers.some(
        (definition) =>
          definition.name === item.provider && ["OAUTH1", "OAUTH2"].includes(definition.auth_mode)
      )
  );
  // Do not guess between configured OAuth apps for the same provider.
  const exact = candidates.filter((item) => item.unique_key === id);
  const selected = exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : null;
  if (!selected) return null;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify([
        "nango-personal-v1",
        runtime,
        id,
        selected.unique_key,
        selected.provider,
        selected.updated_at,
        registry.providers.find((definition) => definition.name === selected.provider)?.auth_mode,
      ])
    )
  );
  return {
    integrationId: selected.unique_key,
    provider: selected.provider,
    configurationVersion: `nango-personal-v1:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
  };
}

const app = new Hono<{ Bindings: Env }>();
app.post("/internal/nango/managed/:action", async (c) => {
  c.header("cache-control", "private, no-store");
  const secret = c.env.GATEWAY_CONNECTOR_AUTH_SECRET?.trim();
  if (!secret || !c.env.NANGO_SECRET_KEY?.trim() || !c.env.MANAGED_CONNECTION_ENVIRONMENT) {
    return c.json({ error: "personal_provider_unconfigured" }, 503);
  }
  if (c.req.header("x-iw-gateway-auth") !== secret) return c.json({ error: "forbidden" }, 403);
  const action = c.req.param("action");
  if (!["catalog", "authorize", "status"].includes(action))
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
    const currentRegistry = await registry(c.env);
    if ("providers" in input.data) {
      const providers = await Promise.all(
        input.data.providers.map(async (id) => ({
          id,
          ...((await configuration(currentRegistry, id, input.data.environment)) ?? {}),
        }))
      );
      return c.json({ providers });
    }
    const owner = input.data;
    const config = await configuration(currentRegistry, owner.providerId, owner.environment);
    if (!config || config.configurationVersion !== owner.configurationVersion)
      return c.json({ error: "configuration_changed" }, 409);
    const tags = {
      end_user_id: owner.subject,
      spine_connection_mode: "personal",
      spine_intent_version: String(owner.version),
      spine_configuration: owner.configurationVersion,
      spine_environment: owner.environment,
    };
    const query = new URLSearchParams({ limit: "2" });
    for (const [key, value] of Object.entries(tags)) query.set(`tags[${key}]`, value);
    const records = connectionsSchema.parse(
      await brokerJson(c.env, `/connections?${query}`)
    ).connections;
    const record = records[0];
    const matches =
      records.length === 1 &&
      record.provider_config_key === config.integrationId &&
      record.provider === config.provider &&
      Object.entries(tags).every(([key, value]) => record.tags[key] === value);
    if (records.length > 0 && !matches)
      return action === "authorize"
        ? c.json({ error: "personal_provider_connection_unavailable" }, 409)
        : c.json({ state: "unavailable", configurationVersion: config.configurationVersion });
    let result: { token: string; expiresAt: string } | { state: string };
    if (action === "authorize") {
      const nango = {
        NANGO_SECRET_KEY: c.env.NANGO_SECRET_KEY!,
        NANGO_BASE_URL: c.env.NANGO_BASE_URL,
      };
      const session = record
        ? await createReconnectSession(nango, {
            integrationId: config.integrationId,
            connectionId: record.connection_id,
            tags,
          })
        : await createConnectSession(nango, { integrationId: config.integrationId, tags });
      if (
        typeof session?.token !== "string" ||
        !session.token ||
        typeof session.expires_at !== "string" ||
        !(Date.parse(session.expires_at) > Date.now())
      )
        throw new Error("invalid_broker_session");
      result = { token: session.token, expiresAt: session.expires_at };
    } else {
      result = {
        state: !record
          ? "not_connected"
          : record.errors.length
            ? "reauthorization_required"
            : "authorized",
      };
    }
    // A removed/reconfigured OAuth app invalidates even an in-flight token.
    const after = await configuration(await registry(c.env), owner.providerId, owner.environment);
    if (after?.configurationVersion !== config.configurationVersion)
      return c.json({ error: "configuration_changed" }, 409);
    return c.json({ ...result, configurationVersion: config.configurationVersion });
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
        reason,
        errorType: error instanceof Error ? error.name : "unknown",
        ...(error instanceof z.ZodError
          ? { fields: error.issues.map((issue) => issue.path.join(".")).slice(0, 10) }
          : {}),
      })
    );
    // Neither broker errors nor credentials/account identifiers cross this boundary.
    return c.json({ error: "personal_provider_unavailable" }, 502);
  }
});

export default app;
