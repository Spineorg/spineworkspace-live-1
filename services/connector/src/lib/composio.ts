/**
 * Composio managed-provider client (REST v3.1, https://docs.composio.dev/reference.md).
 *
 * Composio is the per-user platform-managed broker (ADR-2026-11-15-01). It holds
 * the provider credential; Spine holds the connection intent. This module never
 * reads, returns or logs a provider credential, and the project key stays in the
 * `x-api-key` header of server-side requests only.
 */

import { z } from "zod";

export const COMPOSIO_API_BASE = "https://backend.composio.dev/api/v3.1";

export interface ComposioEnv {
  COMPOSIO_API_KEY?: string;
  COMPOSIO_BASE_URL?: string;
}

/** Composio toolkit slugs are lower-case with underscores (e.g. google_calendar). */
export const composioToolkit = z.string().regex(/^[a-z0-9_]{1,64}$/);
/** Pseudonymous per tenant + workspace + person; derived by the Gateway. */
export const composioUser = z.string().regex(/^sw1_[a-f0-9]{40}$/);

const authConfigs = z.object({
  items: z
    .array(
      z.object({
        id: z.string().regex(/^ac_[A-Za-z0-9_-]{4,64}$/),
        status: z.string(),
        auth_scheme: z.string().optional().nullable(),
        toolkit: z.object({ slug: z.string() }),
      })
    )
    .max(1000),
});
const accountItem = z.object({
  id: z.string(),
  status: z.string(),
  is_disabled: z.boolean().optional(),
  toolkit: z.object({ slug: z.string() }).optional(),
  auth_config: z.object({ id: z.string() }).optional(),
});
const accounts = z.object({ items: z.array(accountItem).max(100) });
type AccountItem = z.infer<typeof accountItem>;

/** `GET /connected_accounts` is cursor-paginated: `cursor` in, `next_cursor` out (Composio v3.1). */
const ACCOUNT_PAGE_SIZE = 100;
/** A bound on one traversal: more pages than this is reported as an incomplete listing. */
export const MAX_ACCOUNT_PAGES = 20;
const accountPage = z.object({
  items: z.array(accountItem).max(ACCOUNT_PAGE_SIZE),
  next_cursor: z.string().nullable().optional(),
});
/**
 * Composio's cursor is opaque. It travels only as an encoded query parameter, so validation
 * rejects what cannot be a cursor (empty, whitespace, control characters, oversized) without
 * guessing its alphabet: a too-strict pattern would make a real removal unconfirmable forever.
 */
const pageCursor = z.string().regex(/^[\x21-\x7E]{1,512}$/);

/**
 * Every connected account this person holds for one toolkit, page by page. `complete` is true
 * only when the last page said there was no next page. A failed, malformed or timed-out page, a
 * malformed or repeated cursor, or more than MAX_ACCOUNT_PAGES pages ends the traversal with
 * `complete: false` and the accounts read so far.
 */
export async function listEveryAccount(
  env: ComposioEnv,
  input: { user: string; toolkit: string }
): Promise<{ items: AccountItem[]; complete: boolean }> {
  const items: AccountItem[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_ACCOUNT_PAGES; page += 1) {
    const query = new URLSearchParams({
      user_ids: input.user,
      toolkit_slugs: input.toolkit,
      limit: String(ACCOUNT_PAGE_SIZE),
      ...(cursor ? { cursor } : {}),
    });
    let body: unknown;
    try {
      body = await composio(env, "GET", `/connected_accounts?${query}`);
    } catch {
      return { items, complete: false };
    }
    const parsed = accountPage.safeParse(body);
    if (!parsed.success) return { items, complete: false };
    items.push(...parsed.data.items.filter((item: AccountItem) => !item.toolkit || item.toolkit.slug === input.toolkit));
    const next = parsed.data.next_cursor ?? null;
    if (next === null || next === "") return { items, complete: true };
    if (!pageCursor.safeParse(next).success || cursors.has(next)) return { items, complete: false };
    cursors.add(next);
    cursor = next;
  }
  return { items, complete: false };
}
const link = z.object({
  redirect_url: z.string().url(),
  expires_at: z.string(),
  connected_account_id: z.string(),
});

export interface ToolkitConfig {
  authConfigId: string;
  scheme: string;
}

export type ConnectionState = "authorized" | "not_connected" | "reauthorization_required";

export async function composio(
  env: ComposioEnv,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  timeoutMs = 8_000
) {
  const base = (env.COMPOSIO_BASE_URL || COMPOSIO_API_BASE).replace(/\/+$/, "");
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      "x-api-key": env.COMPOSIO_API_KEY!,
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`metadata_http_${response.status}`);
  return response.json();
}

/**
 * The single enabled auth config per toolkit. A toolkit with none, or with more
 * than one enabled config, has no configuration: never guess between them.
 */
export async function toolkitConfigs(
  env: ComposioEnv,
  slugs: readonly string[]
): Promise<Map<string, ToolkitConfig>> {
  const result = new Map<string, ToolkitConfig>();
  if (slugs.length === 0) return result;
  const query = new URLSearchParams({ toolkit_slug: slugs.join(","), limit: "200" });
  const items = authConfigs.parse(await composio(env, "GET", `/auth_configs?${query}`)).items;
  const wanted = new Set(slugs);
  const enabled = new Map<string, (typeof items)[number][]>();
  for (const item of items) {
    if (item.status !== "ENABLED" || !wanted.has(item.toolkit.slug)) continue;
    enabled.set(item.toolkit.slug, [...(enabled.get(item.toolkit.slug) ?? []), item]);
  }
  for (const [slug, configs] of enabled) {
    if (configs.length === 1)
      result.set(slug, { authConfigId: configs[0].id, scheme: configs[0].auth_scheme || "UNKNOWN" });
  }
  return result;
}

/** Revision that changes whenever the toolkit's auth config is replaced or re-scoped. */
export async function configurationVersion(
  environment: string,
  slug: string,
  config: ToolkitConfig
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify(["composio-personal-v1", environment, slug, config.authConfigId, config.scheme])
    )
  );
  return `composio-personal-v1:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function connectionState(
  env: ComposioEnv,
  input: { user: string; toolkit: string; authConfigId: string }
): Promise<ConnectionState> {
  const read = async (statuses?: string) => {
    const query = new URLSearchParams({
      user_ids: input.user,
      toolkit_slugs: input.toolkit,
      auth_config_ids: input.authConfigId,
      limit: "20",
      ...(statuses ? { statuses } : {}),
    });
    return accounts
      .parse(await composio(env, "GET", `/connected_accounts?${query}`))
      .items.filter(
        (item) =>
          (!item.toolkit || item.toolkit.slug === input.toolkit) &&
          (!item.auth_config || item.auth_config.id === input.authConfigId)
      );
  };
  // Ask for active accounts first: repeated Connect attempts create newer
  // INITIATED/EXPIRED records that would otherwise push an older active
  // account off the first newest-first page.
  if ((await read("ACTIVE")).some((item) => item.status === "ACTIVE" && item.is_disabled !== true))
    return "authorized";
  const mine = await read();
  if (mine.length === 0 || mine.every((item) => ["INITIALIZING", "INITIATED"].includes(item.status)))
    return "not_connected";
  return "reauthorization_required";
}

/** A Composio Connect Link: the user authorizes at the provider, then returns to callbackUrl. */
export async function createConnectLink(
  env: ComposioEnv,
  input: { user: string; authConfigId: string; callbackUrl: string }
): Promise<{ redirectUrl: string; expiresAt: string }> {
  const result = link.parse(
    await composio(env, "POST", "/connected_accounts/link", {
      auth_config_id: input.authConfigId,
      user_id: input.user,
      callback_url: input.callbackUrl,
    })
  );
  if (new URL(result.redirect_url).protocol !== "https:") throw new Error("invalid_broker_session");
  if (!(Date.parse(result.expires_at) > Date.now())) throw new Error("invalid_broker_session");
  return { redirectUrl: result.redirect_url, expiresAt: new Date(Date.parse(result.expires_at)).toISOString() };
}

/** Composio connected-account ids are opaque nanoids; anything else never reaches a URL path. */
const accountId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** `POST /connected_accounts/{id}/revoke` 200 body (Composio v3.1, best-effort upstream revocation). */
const nativeRevocation = z.object({
  revoked_tokens: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(10),
  connected_account: z.object({ id: z.string(), status: z.string() }).passthrough(),
});
const deletion = z.object({
  success: z.literal(true),
  revoke_job_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
});

/** Statuses whose account may hold provider credentials, so revocation at the provider applies. */
const CREDENTIALED = new Set(["ACTIVE", "INACTIVE", "EXPIRED"]);
/**
 * Statuses that mean the account is still at Composio: it grants use, can still become a grant
 * (an open Connect Link completes), or was revoked but not deleted. Only FAILED, which never
 * held a grant, may remain after a removal.
 */
const REMAINING = new Set(["ACTIVE", "INACTIVE", "EXPIRED", "INITIATED", "INITIALIZING", "REVOKED"]);

/**
 * One account's outcome at the provider, as Composio reported it:
 * - revoked: native revoke answered REVOKED for this account and named the revoked tokens;
 * - already_revoked: the account was REVOKED before this run;
 * - incomplete: native revoke answered 200 but without REVOKED, this account or any token;
 * - unsupported: the toolkit has no programmatic revocation (HTTP 400);
 * - not_revokable: the account is not in a revokable state (HTTP 409);
 * - failed: every upstream dispatch failed, or the call itself failed;
 * - not_applicable: the account held no credentials (an unfinished Connect Link).
 * None of these is independent provider verification: Composio reports it.
 */
export type NativeRevocation =
  | "revoked"
  | "already_revoked"
  | "incomplete"
  | "unsupported"
  | "not_revokable"
  | "failed"
  | "not_applicable";

/** Non-secret result of one revocation run: counts and token type names only, no account ids. */
export interface RevocationReport {
  /** "not_connected" only when the final readback found no account left for the person and app. */
  state: "not_connected" | "unconfirmed";
  broker: {
    accountsFound: number;
    accountsDeleted: number;
    /** Accounts the final readback still found at Composio; null when the readback failed. */
    remaining: number | null;
    verifiedAt: string | null;
  };
  provider: {
    accountsWithCredentials: number;
    outcomes: Record<NativeRevocation, number>;
    /**
     * Of `outcomes`, the accounts this run deleted. They are gone from Composio, so a retry can
     * never see them again: the Gateway carries these forward so an unrevoked, deleted account
     * keeps the removal's provider outcome unconfirmed across retries.
     */
    deletedByOutcome: Record<NativeRevocation, number>;
    /** Accounts deleted with `revoke_on_delete=true` whose deletion returned a revoke job. */
    jobsRequested: number;
    /** Token types Composio reported revoked, e.g. access_token, refresh_token. */
    tokensRevoked: string[];
    /** When Composio last answered a native revoke with REVOKED. */
    reportedAt: string | null;
  };
}

const httpStatus = (error: unknown) => {
  const match = error instanceof Error ? /^metadata_http_(\d{3})$/.exec(error.message) : null;
  return match ? Number(match[1]) : null;
};

async function revokeAtProvider(
  env: ComposioEnv,
  id: string
): Promise<{ outcome: NativeRevocation; tokens: string[] }> {
  try {
    const reply = nativeRevocation.safeParse(
      await composio(env, "POST", `/connected_accounts/${id}/revoke`)
    );
    // Evidence must name this account, the REVOKED status and at least one revoked token.
    if (
      !reply.success ||
      reply.data.connected_account.id !== id ||
      reply.data.connected_account.status !== "REVOKED" ||
      reply.data.revoked_tokens.length === 0
    )
      // Token names from an answer that is not evidence are not reported either.
      return { outcome: "incomplete", tokens: [] };
    return { outcome: "revoked", tokens: reply.data.revoked_tokens };
  } catch (error) {
    const status = httpStatus(error);
    if (status === 400) return { outcome: "unsupported", tokens: [] };
    if (status === 409) return { outcome: "not_revokable", tokens: [] };
    return { outcome: "failed", tokens: [] };
  }
}

/**
 * Revoke and remove every connected account this pseudonymous person holds for one toolkit,
 * then read back what is left. Accounts of a replaced auth config are included: a configuration
 * change must never strand a live grant. Unfinished Connect Links (INITIATED accounts) are
 * deleted too, so a link issued before removal cannot complete into a new grant.
 *
 * For each account that may hold credentials, Composio's native revoke
 * (`POST /connected_accounts/{id}/revoke`) runs first; its answer is Composio-reported
 * evidence, not independent provider verification. The account is then deleted with
 * `revoke_on_delete=true`, Composio's best-effort background fallback; a revoke job id proves
 * only that a job was started. Nothing here throws once work has started: the report records
 * partial completion so the Gateway can keep Spine closed and a retry can finish the job.
 */
export async function revokeConnections(
  env: ComposioEnv,
  input: { user: string; toolkit: string },
  now: () => Date = () => new Date()
): Promise<RevocationReport> {
  const empty = (): Record<NativeRevocation, number> => ({
    revoked: 0,
    already_revoked: 0,
    incomplete: 0,
    unsupported: 0,
    not_revokable: 0,
    failed: 0,
    not_applicable: 0,
  });
  const outcomes = empty();
  const deletedByOutcome = empty();
  const seen = new Set<string>();
  const tokens = new Set<string>();
  let accountsDeleted = 0,
    accountsWithCredentials = 0,
    jobsRequested = 0,
    reportedAt: string | null = null;
  // Each round first lists every page, then mutates: deleting while paging would shift the
  // pages under the cursor. Later rounds catch accounts that appeared during earlier ones. A
  // partial listing still has its accounts revoked (that only reduces exposure), but only the
  // final, complete readback below can report the person disconnected.
  for (let round = 0; round < 3; round += 1) {
    const snapshot = await listEveryAccount(env, input);
    const pending = snapshot.items.filter((item) => !seen.has(item.id));
    if (pending.length === 0 && snapshot.complete) break;
    for (const item of pending) {
      seen.add(item.id);
      const id = accountId.safeParse(item.id);
      // An unexpected id never reaches a URL path; the readback then reports it as remaining.
      if (!id.success) continue;
      let outcome: NativeRevocation;
      if (item.status === "REVOKED") {
        accountsWithCredentials += 1;
        outcome = "already_revoked";
      } else if (CREDENTIALED.has(item.status)) {
        accountsWithCredentials += 1;
        const native = await revokeAtProvider(env, id.data);
        outcome = native.outcome;
        native.tokens.forEach((token) => tokens.add(token));
        if (native.outcome === "revoked") reportedAt = now().toISOString();
      } else {
        outcome = "not_applicable";
      }
      outcomes[outcome] += 1;
      let deleted = false;
      try {
        const removed = deletion.safeParse(
          await composio(env, "DELETE", `/connected_accounts/${id.data}?revoke_on_delete=true`)
        );
        if (removed.success) {
          deleted = true;
          if (removed.data.revoke_job_id) jobsRequested += 1;
        }
      } catch (error) {
        // Already gone is removed; any other failure is left for the readback to report.
        if (httpStatus(error) === 404) deleted = true;
      }
      if (deleted) {
        accountsDeleted += 1;
        deletedByOutcome[outcome] += 1;
      }
    }
  }
  // A fresh readback of every page decides the result; an incomplete one is never "removed".
  let remaining: number | null = null,
    verifiedAt: string | null = null;
  const readback = await listEveryAccount(env, input);
  if (readback.complete) {
    // A disabled account still holds its credentials and can be re-enabled: it remains too.
    remaining = readback.items.filter((item) => REMAINING.has(item.status)).length;
    verifiedAt = now().toISOString();
  }
  return {
    state: remaining === 0 ? "not_connected" : "unconfirmed",
    broker: { accountsFound: seen.size, accountsDeleted, remaining, verifiedAt },
    provider: {
      accountsWithCredentials,
      outcomes,
      deletedByOutcome,
      jobsRequested,
      tokensRevoked: [...tokens].sort(),
      reportedAt,
    },
  };
}
