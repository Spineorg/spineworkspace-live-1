/**
 * Salesforce Connector Executor
 *
 * Example implementation showing how to build a connector executor.
 */

import type { ConnectorExecutionContext, ToolResult, ConnectorCredentials } from "../types";
import { BaseConnectorExecutor } from "../base-executor";

const SALESFORCE_API_VERSION = "v58.0";

export class SalesforceExecutor extends BaseConnectorExecutor {
  protected provider = "salesforce";

  async execute(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;

    try {
      switch (call.tool) {
        case "salesforce.query":
          return await this.query(ctx);
        case "salesforce.create_record":
          return await this.createRecord(ctx);
        case "salesforce.update_record":
          return await this.updateRecord(ctx);
        case "salesforce.delete_record":
          return await this.deleteRecord(ctx);
        case "salesforce.describe_object":
          return await this.describeObject(ctx);
        case "salesforce.list_objects":
          return await this.listObjects(ctx);
        default:
          return this.errorResult(
            "TOOL_NOT_IMPLEMENTED",
            `Tool ${call.tool} not implemented`,
            connector.id,
            startTime
          );
      }
    } catch (error) {
      return this.errorResult(
        "EXECUTION_FAILED",
        error instanceof Error ? error.message : "Unknown error",
        connector.id,
        startTime,
        { error: String(error) },
        true
      );
    }
  }

  /** Execute a SOQL query */
  private async query(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials, connector } = ctx;
    const { soql, objectType, fields } = call.args as {
      soql?: string;
      objectType?: string;
      fields?: string[];
    };

    // Build SOQL if not provided
    let query = soql;
    if (!query && objectType) {
      const fieldList = fields?.join(", ") || "Id, Name";
      query = `SELECT ${fieldList} FROM ${objectType} LIMIT 200`;
    }

    if (!query) {
      return this.errorResult(
        "INVALID_ARGS",
        "Either 'soql' or 'objectType' must be provided",
        connector.id,
        startTime
      );
    }

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    const response = await this.request(ctx, {
      method: "GET",
      url: `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/query?q=${encodeURIComponent(query)}`,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      const errorMessage =
        ((error as Record<string, unknown>)?.message as string) || `HTTP ${response.status}`;
      return this.errorResult(
        "QUERY_FAILED",
        errorMessage,
        connector.id,
        startTime,
        { status: response.status, error },
        response.status >= 500
      );
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  /** Create a new record */
  private async createRecord(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials, connector } = ctx;
    const { objectType, fields } = call.args as {
      objectType: string;
      fields: Record<string, unknown>;
    };

    if (!objectType || !fields) {
      return this.errorResult(
        "INVALID_ARGS",
        "objectType and fields are required",
        connector.id,
        startTime
      );
    }

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    const response = await this.request(ctx, {
      method: "POST",
      url: `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/sobjects/${objectType}`,
      body: fields,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      const errorMessage =
        ((error as Record<string, unknown>)?.message as string) || `HTTP ${response.status}`;
      return this.errorResult(
        "CREATE_FAILED",
        errorMessage,
        connector.id,
        startTime,
        { status: response.status, error },
        response.status >= 500
      );
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  /** Update an existing record */
  private async updateRecord(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials, connector } = ctx;
    const { objectType, recordId, fields } = call.args as {
      objectType: string;
      recordId: string;
      fields: Record<string, unknown>;
    };

    if (!objectType || !recordId || !fields) {
      return this.errorResult(
        "INVALID_ARGS",
        "objectType, recordId, and fields are required",
        connector.id,
        startTime
      );
    }

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    const response = await this.request(ctx, {
      method: "PATCH",
      url: `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/sobjects/${objectType}/${recordId}`,
      body: fields,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      const errorMessage =
        ((error as Record<string, unknown>)?.message as string) || `HTTP ${response.status}`;
      return this.errorResult(
        "UPDATE_FAILED",
        errorMessage,
        connector.id,
        startTime,
        { status: response.status, error },
        response.status >= 500
      );
    }

    return this.successResult({ success: true, recordId }, connector.id, startTime);
  }

  /** Delete a record */
  private async deleteRecord(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials, connector } = ctx;
    const { objectType, recordId } = call.args as {
      objectType: string;
      recordId: string;
    };

    if (!objectType || !recordId) {
      return this.errorResult(
        "INVALID_ARGS",
        "objectType and recordId are required",
        connector.id,
        startTime
      );
    }

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    const response = await this.request(ctx, {
      method: "DELETE",
      url: `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/sobjects/${objectType}/${recordId}`,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      const errorMessage =
        ((error as Record<string, unknown>)?.message as string) || `HTTP ${response.status}`;
      return this.errorResult(
        "DELETE_FAILED",
        errorMessage,
        connector.id,
        startTime,
        { status: response.status, error },
        response.status >= 500
      );
    }

    return this.successResult({ success: true, recordId }, connector.id, startTime);
  }

  /** Describe an object (get metadata) */
  private async describeObject(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials, connector } = ctx;
    const { objectType } = call.args as { objectType: string };

    if (!objectType) {
      return this.errorResult("INVALID_ARGS", "objectType is required", connector.id, startTime);
    }

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    const response = await this.request(ctx, {
      method: "GET",
      url: `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/sobjects/${objectType}/describe`,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      const errorMessage =
        ((error as Record<string, unknown>)?.message as string) || `HTTP ${response.status}`;
      return this.errorResult(
        "DESCRIBE_FAILED",
        errorMessage,
        connector.id,
        startTime,
        { status: response.status, error },
        response.status >= 500
      );
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  /** List all available objects */
  private async listObjects(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { credentials, connector } = ctx;

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    const response = await this.request(ctx, {
      method: "GET",
      url: `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/sobjects`,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      const errorMessage =
        ((error as Record<string, unknown>)?.message as string) || `HTTP ${response.status}`;
      return this.errorResult(
        "LIST_FAILED",
        errorMessage,
        connector.id,
        startTime,
        { status: response.status, error },
        response.status >= 500
      );
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  /** Validate credentials by making a simple API call */
  async validateCredentials(credentials: ConnectorCredentials): Promise<boolean> {
    if (!credentials.accessToken) return false;

    const instanceUrl =
      (credentials.extra?.instanceUrl as string) ||
      `https://${credentials.extra?.domain}.my.salesforce.com`;

    try {
      const response = await fetch(
        `${instanceUrl}/services/data/${SALESFORCE_API_VERSION}/limits`,
        {
          headers: {
            Authorization: `Bearer ${credentials.accessToken}`,
            "Content-Type": "application/json",
          },
        }
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Refresh OAuth token */
  async refreshCredentials(credentials: ConnectorCredentials): Promise<ConnectorCredentials> {
    if (
      !credentials.refreshToken ||
      !credentials.extra?.clientId ||
      !credentials.extra?.clientSecret
    ) {
      return credentials;
    }

    try {
      const response = await fetch("https://login.salesforce.com/services/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: credentials.extra.clientId as string,
          client_secret: credentials.extra.clientSecret as string,
          refresh_token: credentials.refreshToken,
        }),
      });

      if (!response.ok) return credentials;

      const data = (await response.json()) as Record<string, unknown>;
      return {
        ...credentials,
        accessToken: data.access_token as string,
        expiresAt: Date.now() + ((data.expires_in as number) || 7200) * 1000,
      };
    } catch {
      return credentials;
    }
  }
}
