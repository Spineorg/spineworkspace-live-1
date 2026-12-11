/**
 * GatewayClient — base class for all @spineworkspace/sdk domain modules.
 * All writes route through gateway → govern → Triage Bot → store (Write Law).
 * No direct DB calls. No lib/ imports.
 */
export interface GatewayClientOptions {
  baseUrl: string;
  /** JWT session token — set by auth module */
  token?: string;
  /** Tenant / org context */
  tenantId?: string;
}

export class GatewayClient {
  protected baseUrl: string;
  protected token: string | undefined;
  protected tenantId: string | undefined;

  constructor(opts: GatewayClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.token = opts.token;
    this.tenantId = opts.tenantId;
  }

  protected headers(): HeadersInit {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.token) h["Authorization"] = `Bearer ${this.token}`;
    if (this.tenantId) h["x-tenant-id"] = this.tenantId;
    return h;
  }

  protected async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (params) Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url.toString(), { headers: this.headers() });
    if (!res.ok) throw new GatewayError(res.status, await res.text());
    return res.json() as Promise<T>;
  }

  protected async post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new GatewayError(res.status, await res.text());
    return res.json() as Promise<T>;
  }

  protected async patch<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "PATCH",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new GatewayError(res.status, await res.text());
    return res.json() as Promise<T>;
  }

  protected async del<T>(path: string): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "DELETE",
      headers: this.headers(),
    });
    if (!res.ok) throw new GatewayError(res.status, await res.text());
    return res.json() as Promise<T>;
  }
}

export class GatewayError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(`Gateway ${status}: ${message}`);
    this.name = "GatewayError";
  }
}
