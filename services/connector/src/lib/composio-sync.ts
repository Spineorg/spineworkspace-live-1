/**
 * Composio sync plane — how a Composio-connected account's records reach Spine.
 *
 * Two credential modes (founder direction 2026-11-17):
 * - proxy: Composio executes each provider request (Proxy Execute,
 *   POST /tools/execute/proxy). Spine never sees the provider credential.
 * - token: Composio returns the account's OAuth access token, used once in
 *   memory by the loader for one sync page. This is the only module that reads a
 *   provider credential from Composio; it never stores or logs one.
 *
 * Both modes run only after the Connector has matched the request to Spine's
 * `managed_connection_intents` record (see routes/composio-sync.ts).
 */
import { z } from "zod";
import { composio, type ComposioEnv } from "./composio";

const PROXY_TIMEOUT_MS = 30_000;

const accountList = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        status: z.string(),
        is_disabled: z.boolean().optional(),
        toolkit: z.object({ slug: z.string() }).optional(),
        auth_config: z.object({ id: z.string() }).optional(),
      })
    )
    .max(100),
});

const account = z.object({
  id: z.string(),
  status: z.string(),
  is_disabled: z.boolean().optional(),
  toolkit: z.object({ slug: z.string() }).optional(),
  auth_config: z.object({ id: z.string() }).optional(),
  state: z
    .object({ val: z.record(z.string(), z.unknown()).optional() })
    .passthrough()
    .optional()
    .nullable(),
  params: z.record(z.string(), z.unknown()).optional().nullable(),
});

const proxyReply = z.object({
  status: z.number().int().min(100).max(599),
  data: z.unknown().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});

/** The newest active, enabled account for this pseudonymous user, toolkit and auth config. */
export async function activeAccountId(
  env: ComposioEnv,
  input: { user: string; toolkit: string; authConfigId: string }
): Promise<string | null> {
  const query = new URLSearchParams({
    user_ids: input.user,
    toolkit_slugs: input.toolkit,
    auth_config_ids: input.authConfigId,
    statuses: "ACTIVE",
    limit: "20",
  });
  const items = accountList.parse(await composio(env, "GET", `/connected_accounts?${query}`)).items;
  const match = items.find(
    (item) =>
      item.status === "ACTIVE" &&
      item.is_disabled !== true &&
      (!item.toolkit || item.toolkit.slug === input.toolkit) &&
      (!item.auth_config || item.auth_config.id === input.authConfigId)
  );
  return match?.id ?? null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= 512
    ? value.trim()
    : undefined;
}

/**
 * Non-secret connection settings that adapters need to build provider URLs.
 * Only these keys leave the Connector; credentials never do in proxy mode.
 */
function settings(val: Record<string, unknown>, params: Record<string, unknown>) {
  const pick = (...keys: string[]) =>
    keys.map((key) => text(val[key]) ?? text(params[key])).find(Boolean);
  const out: Record<string, string> = {};
  const entries: [string, string | undefined][] = [
    ["instance_url", pick("instance_url", "instanceEndpoint", "base_url")],
    ["subdomain", pick("subdomain")],
    ["domain", pick("domain", "your-domain")],
    ["api_domain", pick("api_domain")],
    ["region", pick("region")],
  ];
  for (const [key, value] of entries) if (value) out[key] = value;
  return out;
}

export interface AccountMaterial {
  metadata: Record<string, string>;
  /** Present only when `includeToken` was requested and Composio returned one. */
  accessToken?: string;
}

/** Read one connected account's settings, and its access token only when asked. */
export async function accountMaterial(
  env: ComposioEnv,
  accountId: string,
  includeToken: boolean
): Promise<AccountMaterial> {
  const parsed = account.parse(
    await composio(env, "GET", `/connected_accounts/${encodeURIComponent(accountId)}`)
  );
  if (parsed.id !== accountId || parsed.status !== "ACTIVE" || parsed.is_disabled === true)
    throw new Error("account_not_active");
  const val = (parsed.state?.val ?? {}) as Record<string, unknown>;
  const material: AccountMaterial = { metadata: settings(val, parsed.params ?? {}) };
  if (includeToken) {
    const token = text(val.access_token);
    // A masked secret (for example "abcd...") is not a usable credential.
    if (token && !/\.\.\.|\*{3}/.test(token)) material.accessToken = token;
  }
  return material;
}

export interface ProxyCall {
  accountId: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Execute one provider request through Composio with the account's credential. */
export async function proxyExecute(env: ComposioEnv, call: ProxyCall) {
  const parameters = Object.entries(call.headers).map(([name, value]) => ({
    name,
    value,
    type: "header" as const,
  }));
  return proxyReply.parse(
    await composio(
      env,
      "POST",
      "/tools/execute/proxy",
      {
        connected_account_id: call.accountId,
        endpoint: call.url,
        method: call.method,
        ...(call.body === null || call.body === undefined ? {} : { body: call.body }),
        ...(parameters.length ? { parameters } : {}),
      },
      PROXY_TIMEOUT_MS
    )
  );
}
