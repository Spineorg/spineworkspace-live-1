/**
 * Base Connector Executor — Abstract base class for connector implementations
 */

import type {
  ConnectorExecutor,
  ConnectorExecutionContext,
  ToolResult,
  ConnectorCredentials,
} from "./types";

export abstract class BaseConnectorExecutor implements ConnectorExecutor {
  protected abstract provider: string;

  /** Execute a tool call - must be implemented by subclasses */
  abstract execute(ctx: ConnectorExecutionContext): Promise<ToolResult>;

  /** Validate credentials - can be overridden for custom validation */
  async validateCredentials(credentials: ConnectorCredentials): Promise<boolean> {
    if (credentials.type === "none") return true;
    return !!(credentials.accessToken || credentials.apiKey || credentials.personalAccessToken);
  }

  /** Refresh credentials - can be overridden for OAuth token refresh */
  async refreshCredentials?(credentials: ConnectorCredentials): Promise<ConnectorCredentials> {
    // Default: no refresh capability
    return credentials;
  }

  /** Health check - can be overridden */
  async healthCheck?(credentials: ConnectorCredentials): Promise<boolean> {
    return this.validateCredentials(credentials);
  }

  /** Helper to make HTTP requests with proper auth */
  protected async request(
    ctx: ConnectorExecutionContext,
    options: {
      method: string;
      url: string;
      headers?: Record<string, string>;
      body?: unknown;
      timeout?: number;
    }
  ): Promise<Response> {
    const { credentials, connector } = ctx;
    const authConfig = connector.authConfig;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...options.headers,
    };

    // Apply authentication based on config
    switch (authConfig.type) {
      case "oauth":
        if (credentials.accessToken) {
          headers["Authorization"] = `Bearer ${credentials.accessToken}`;
        }
        break;
      case "api_key":
        if (credentials.apiKey && authConfig.apiKey) {
          headers[authConfig.apiKey.headerName] =
            `${authConfig.apiKey.prefix || ""}${credentials.apiKey}`;
        }
        break;
      case "personal_access_token":
        if (credentials.personalAccessToken) {
          headers["Authorization"] = `Bearer ${credentials.personalAccessToken}`;
        }
        break;
    }

    const controller = new AbortController();
    const timeout = options.timeout || 30000;
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(options.url, {
        method: options.method,
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** Helper to create success result */
  protected successResult<T>(data: T, connectorId: string, startTime: number): ToolResult<T> {
    return {
      success: true,
      data,
      meta: {
        connectorId,
        provider: this.provider,
        durationMs: Date.now() - startTime,
        executedAt: new Date().toISOString(),
        retryCount: 0,
        cached: false,
      },
    };
  }

  /** Helper to create error result */
  protected errorResult(
    code: string,
    message: string,
    connectorId: string,
    startTime: number,
    details?: Record<string, unknown>,
    retryable = false
  ): ToolResult {
    return {
      success: false,
      error: { code, message, details, retryable },
      meta: {
        connectorId,
        provider: this.provider,
        durationMs: Date.now() - startTime,
        executedAt: new Date().toISOString(),
        retryCount: 0,
        cached: false,
      },
    };
  }
}
