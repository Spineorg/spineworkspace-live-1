import { ApiError } from "./errors.js";
import type { ReadOptions, RequestContext, SpineWorkspaceClientConfig } from "./platform-types.js";

export type HttpMethod = "GET" | "POST" | "DELETE";
export type JsonBody = Record<string, unknown>;
export type QueryParams = Record<string, string | number | undefined>;

export interface RequestOptions extends ReadOptions {
  method?: HttpMethod;
  body?: JsonBody;
  query?: QueryParams;
  requireWorkspace?: boolean;
}

/**
 * The single network seam every governed module uses. It always talks to the
 * Gateway origin, always requires a session token, and never lets a caller
 * assert workspace, role, or principal identity. A requested tenant is only a
 * selection hint; the Gateway verifies membership before resolving authority.
 */
export interface GovernedTransport {
  request<T>(path: string, options?: RequestOptions): Promise<T>;
  requestPublic<T>(path: string): Promise<T>;
}

export function createTransport(config: SpineWorkspaceClientConfig): GovernedTransport {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (config.getAccessToken && config.getRequestContext) {
    throw new Error("Use either getAccessToken or getRequestContext, not both.");
  }
  const getRequestContext = config.getRequestContext ?? (async () => ({
    accessToken: await config.getAccessToken?.(),
  }));
  const fetchImplementation = config.fetch ?? globalThis.fetch;
  const credentials = config.credentials ?? "include";

  if (typeof fetchImplementation !== "function") {
    throw new Error("A fetch implementation is required to use @spineworkspace/sdk.");
  }

  return {
    async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
      const method = options.method ?? "GET";
      options.signal?.throwIfAborted();
      // Freeze request input before token refresh can yield to a changed UI selection.
      const url = withQuery(`${baseUrl}${path}`, options.query);
      const body = options.body ? JSON.stringify(options.body) : undefined;
      const supplied = getRequestContext();
      const snapshot = "then" in supplied
        ? Promise.resolve(supplied).then(copyRequestContext)
        : Promise.resolve(copyRequestContext(supplied));
      const { accessToken: token, requestedTenantId, expectedWorkspaceId } = await withAbort(snapshot, options.signal);
      options.signal?.throwIfAborted();
      if (!token) {
        throw new ApiError(
          "An authenticated SpineWorkspace session is required.",
          401,
          "unauthorized"
        );
      }

      const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${token}` });
      if (requestedTenantId != null) {
        const tenant = requireValue(requestedTenantId, "requestedTenantId");
        if (tenant.length > 200 || /[\r\n]/.test(tenant)) {
          throw new Error("requestedTenantId must be a nonempty header value of at most 200 characters.");
        }
        headers.set("x-tenant-id", tenant);
      }
      if (options.requireWorkspace && !expectedWorkspaceId) throw new Error("expectedWorkspaceId is required for this workspace operation.");
      if (expectedWorkspaceId != null) {
        const workspace = requireValue(expectedWorkspaceId, "expectedWorkspaceId");
        if (workspace.length > 200 || /[\r\n]/.test(workspace)) throw new Error("expectedWorkspaceId must be a nonempty header value of at most 200 characters.");
        headers.set("x-expected-workspace-id", workspace);
      }
      if (body !== undefined) headers.set("Content-Type", "application/json");

      // Infer this shape rather than requiring browser-only RequestCredentials
      // in Worker runtimes, which accept the extra browser option structurally.
      const init = {
        method,
        headers,
        credentials,
        ...(body !== undefined ? { body } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      };
      const response = await fetchImplementation(url, init);
      const payload = await readJson(response);
      options.signal?.throwIfAborted();
      if (!response.ok) throw toApiError(response.status, payload, "Gateway request failed");
      return payload as T;
    },

    async requestPublic<T>(path: string): Promise<T> {
      const init = {
        method: "GET",
        headers: { Accept: "application/json" },
        // These catalogue endpoints are intentionally public and cacheable, so
        // do not send browser credentials that would constrain their CORS use.
        credentials: "omit" as const,
      };
      const response = await fetchImplementation(`${baseUrl}${path}`, init);
      const payload = await readJson(response);
      if (!response.ok) throw toApiError(response.status, payload, "Platform catalogue request failed");
      return payload as T;
    },
  };
}

export function requireValue(value: string, label: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) throw new Error(`${label} is required.`);
  return trimmed;
}

export function pathSegment(value: string, label: string): string {
  return encodeURIComponent(requireValue(value, label));
}

function toApiError(status: number, payload: unknown, fallback: string): ApiError {
  // Canvas deliberately preserves its {status, body} envelope, including errors.
  const envelope = isRecord(payload) ? payload : {};
  const error = typeof envelope.status === "number" && isRecord(envelope.body)
    ? envelope.body : envelope;
  return new ApiError(
    typeof error.message === "string" ? error.message : `${fallback} (${status}).`,
    status,
    typeof error.error === "string" ? error.error : undefined,
    payload
  );
}

function copyRequestContext(context: RequestContext): RequestContext {
  return { accessToken: context.accessToken, requestedTenantId: context.requestedTenantId, expectedWorkspaceId: context.expectedWorkspaceId };
}

function withAbort<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("The request was aborted.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    pending.then(
      (value) => { signal.removeEventListener("abort", abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener("abort", abort); reject(error); }
    );
    if (signal.aborted) { signal.removeEventListener("abort", abort); abort(); }
  });
}

function withQuery(url: string, query?: QueryParams): string {
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `${url}?${serialized}` : url;
}

function normalizeBaseUrl(value: string): string {
  const url = new URL(value);
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("baseUrl must be the Gateway origin without an API path.");
  }
  return url.origin;
}

async function readJson(response: Response): Promise<unknown> {
  const mediaType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (!mediaType || (mediaType !== "application/json" && !/^application\/[^/+\s]+\+json$/.test(mediaType))) {
    return undefined;
  }
  return response.json().catch(() => undefined);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
