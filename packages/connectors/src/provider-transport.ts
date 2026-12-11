/**
 * Provider transport — lets a registered adapter run without holding a
 * provider credential.
 *
 * A managed broker (Composio) keeps the credential and executes each provider
 * request itself. The adapter still builds the request (method, URL, query,
 * body); the transport carries it to the broker and returns the provider's
 * answer. Credential headers the adapter would have sent are removed before the
 * request leaves Spine, so the broker is the only place a credential is applied.
 */
import axios, {
  AxiosError,
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";

export interface ProviderRequest {
  method: string;
  /** Absolute provider URL, including the query string. */
  url: string;
  /** Non-credential headers only. */
  headers: Record<string, string>;
  /** Parsed JSON body, or null when there is none. */
  body: unknown;
}

export interface ProviderResponse {
  status: number;
  data: unknown;
  headers?: Record<string, string>;
}

export type ProviderTransport = (request: ProviderRequest) => Promise<ProviderResponse>;

/** Headers that carry a credential. The broker applies credentials; Spine never forwards them. */
const CREDENTIAL_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey|x-auth-token|x-access-token)$/i;

function plainHeaders(config: InternalAxiosRequestConfig): Record<string, string> {
  const raw =
    typeof config.headers?.toJSON === "function"
      ? (config.headers.toJSON() as Record<string, unknown>)
      : ((config.headers ?? {}) as Record<string, unknown>);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (CREDENTIAL_HEADER.test(name)) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      headers[name.toLowerCase()] = String(value);
  }
  return headers;
}

function parsedBody(data: unknown): unknown {
  if (data === undefined || data === null || data === "") return null;
  if (typeof data !== "string") return data;
  try {
    return JSON.parse(data);
  } catch {
    throw new AxiosError("Provider transport carries JSON bodies only", AxiosError.ERR_BAD_REQUEST);
  }
}

/** An axios adapter that sends every request through `transport`. */
export function transportAdapter(transport: ProviderTransport): AxiosAdapter {
  return async (config) => {
    const request: ProviderRequest = {
      method: (config.method || "get").toUpperCase(),
      url: axios.getUri(config),
      headers: plainHeaders(config),
      body: parsedBody(config.data),
    };
    const answer = await transport(request);
    const response: AxiosResponse = {
      data: answer.data,
      status: answer.status,
      statusText: String(answer.status),
      headers: answer.headers ?? {},
      config,
      request: { transport: "broker" },
    };
    const validate = config.validateStatus;
    if (!validate || validate(answer.status)) return response;
    throw new AxiosError(
      `Request failed with status code ${answer.status}`,
      answer.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
      config,
      response.request,
      response
    );
  };
}

/**
 * Route an adapter's HTTP client through a transport. Registered adapters keep
 * one axios client on `client`; an adapter without one cannot be proxied, so
 * this throws rather than letting it call the provider without a credential.
 */
export function routeThroughTransport(connector: object, transport: ProviderTransport): void {
  const client = (connector as { client?: AxiosInstance }).client;
  if (!client || typeof client !== "function" || !client.defaults)
    throw new Error("adapter_not_transport_capable");
  client.defaults.adapter = transportAdapter(transport);
}
