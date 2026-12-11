/**
 * Slack Connector Executor
 */

import type { ConnectorExecutionContext, ToolResult, ConnectorCredentials } from "../types";
import { BaseConnectorExecutor } from "../base-executor";

const SLACK_API_BASE = "https://slack.com/api";

export class SlackExecutor extends BaseConnectorExecutor {
  protected provider = "slack";

  async execute(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;

    try {
      switch (call.tool) {
        case "slack.post_message":
          return await this.postMessage(ctx);
        case "slack.get_channels":
          return await this.getChannels(ctx);
        case "slack.get_channel":
          return await this.getChannel(ctx);
        case "slack.create_channel":
          return await this.createChannel(ctx);
        case "slack.get_users":
          return await this.getUsers(ctx);
        case "slack.get_user":
          return await this.getUser(ctx);
        case "slack.add_reaction":
          return await this.addReaction(ctx);
        case "slack.get_thread_replies":
          return await this.getThreadReplies(ctx);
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

  private async postMessage(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { channel, text, blocks, thread_ts, reply_broadcast } = call.args as {
      channel: string;
      text: string;
      blocks?: unknown[];
      thread_ts?: string;
      reply_broadcast?: boolean;
    };

    if (!channel || !text) {
      return this.errorResult(
        "INVALID_ARGS",
        "channel and text are required",
        connector.id,
        startTime
      );
    }

    const body: Record<string, unknown> = { channel, text };
    if (blocks) body.blocks = JSON.stringify(blocks);
    if (thread_ts) body.thread_ts = thread_ts;
    if (reply_broadcast) body.reply_broadcast = reply_broadcast;

    const response = await this.request(ctx, {
      method: "POST",
      url: `${SLACK_API_BASE}/chat.postMessage`,
      body,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "POST_MESSAGE_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getChannels(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { exclude_archived, types, limit } = call.args as {
      exclude_archived?: boolean;
      types?: string;
      limit?: number;
    };

    const params = new URLSearchParams();
    if (exclude_archived !== undefined) params.set("exclude_archived", String(exclude_archived));
    if (types) params.set("types", types);
    if (limit) params.set("limit", String(limit));

    const response = await this.request(ctx, {
      method: "GET",
      url: `${SLACK_API_BASE}/conversations.list?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_CHANNELS_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getChannel(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { channel } = call.args as { channel: string };

    if (!channel) {
      return this.errorResult("INVALID_ARGS", "channel is required", connector.id, startTime);
    }

    const response = await this.request(ctx, {
      method: "GET",
      url: `${SLACK_API_BASE}/conversations.info?channel=${channel}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_CHANNEL_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async createChannel(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { name, is_private } = call.args as {
      name: string;
      is_private?: boolean;
    };

    if (!name) {
      return this.errorResult("INVALID_ARGS", "name is required", connector.id, startTime);
    }

    const response = await this.request(ctx, {
      method: "POST",
      url: `${SLACK_API_BASE}/conversations.create`,
      body: { name, is_private },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "CREATE_CHANNEL_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getUsers(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { limit, cursor } = call.args as {
      limit?: number;
      cursor?: string;
    };

    const params = new URLSearchParams();
    if (limit) params.set("limit", String(limit));
    if (cursor) params.set("cursor", cursor);

    const response = await this.request(ctx, {
      method: "GET",
      url: `${SLACK_API_BASE}/users.list?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_USERS_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getUser(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { user } = call.args as { user: string };

    if (!user) {
      return this.errorResult("INVALID_ARGS", "user is required", connector.id, startTime);
    }

    const response = await this.request(ctx, {
      method: "GET",
      url: `${SLACK_API_BASE}/users.info?user=${user}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_USER_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async addReaction(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { channel, timestamp, name } = call.args as {
      channel: string;
      timestamp: string;
      name: string;
    };

    if (!channel || !timestamp || !name) {
      return this.errorResult(
        "INVALID_ARGS",
        "channel, timestamp, and name are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "POST",
      url: `${SLACK_API_BASE}/reactions.add`,
      body: { channel, timestamp, name },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "ADD_REACTION_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getThreadReplies(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { channel, ts, limit } = call.args as {
      channel: string;
      ts: string;
      limit?: number;
    };

    if (!channel || !ts) {
      return this.errorResult(
        "INVALID_ARGS",
        "channel and ts are required",
        connector.id,
        startTime
      );
    }

    const params = new URLSearchParams({ channel, ts });
    if (limit) params.set("limit", String(limit));

    const response = await this.request(ctx, {
      method: "GET",
      url: `${SLACK_API_BASE}/conversations.replies?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_THREAD_REPLIES_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private handleError(
    response: Response,
    connectorId: string,
    startTime: number,
    code: string
  ): ToolResult {
    return this.errorResult(
      code,
      `Slack API error: ${response.status}`,
      connectorId,
      startTime,
      { status: response.status },
      response.status >= 500
    );
  }

  async validateCredentials(credentials: ConnectorCredentials): Promise<boolean> {
    if (!credentials.accessToken) return false;

    try {
      const response = await fetch(`${SLACK_API_BASE}/auth.test`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken}`,
          "Content-Type": "application/json",
        },
      });
      const data = (await response.json()) as Record<string, unknown>;
      return response.ok && data.ok === true;
    } catch {
      return false;
    }
  }
}
