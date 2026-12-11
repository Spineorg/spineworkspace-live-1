/**
 * Connector Registration Helper
 *
 * Pre-built connector registrations for common providers.
 * Use these to quickly register connectors with the Omni Router.
 */

import type { ConnectorRegistration, ConnectorExecutor } from "./types";

interface ConnectorRegistrable {
  registerConnector(connector: ConnectorRegistration, executor: ConnectorExecutor): void;
}
import { SalesforceExecutor } from "./executors/salesforce";
import { GitHubExecutor } from "./executors/github";
import { SlackExecutor } from "./executors/slack";

/** Create Salesforce connector registration */
export function createSalesforceConnector(instanceUrl?: string): ConnectorRegistration {
  return {
    id: "salesforce",
    provider: "salesforce",
    name: "Salesforce",
    version: "1.0.0",
    tools: [
      "salesforce.query",
      "salesforce.create_record",
      "salesforce.update_record",
      "salesforce.delete_record",
      "salesforce.describe_object",
      "salesforce.list_objects",
    ],
    healthy: true,
    maxConcurrency: 10,
    rateLimit: { requests: 100, windowMs: 60000 },
    authConfig: {
      type: "oauth",
      scopes: ["api", "refresh_token", "full"],
      tokenRefresh: {
        endpoint: "https://login.salesforce.com/services/oauth2/token",
      },
    },
    metadata: {
      instanceUrl,
      domain: instanceUrl ? new URL(instanceUrl).hostname : undefined,
    },
  };
}

/** Create GitHub connector registration */
export function createGitHubConnector(): ConnectorRegistration {
  return {
    id: "github",
    provider: "github",
    name: "GitHub",
    version: "1.0.0",
    tools: [
      "github.list_repos",
      "github.get_repo",
      "github.create_repo",
      "github.list_issues",
      "github.create_issue",
      "github.get_issue",
      "github.update_issue",
      "github.list_pull_requests",
      "github.create_pull_request",
      "github.get_workflow_runs",
      "github.trigger_workflow",
    ],
    healthy: true,
    maxConcurrency: 20,
    rateLimit: { requests: 5000, windowMs: 3600000 }, // 5000/hour
    authConfig: {
      type: "personal_access_token",
    },
    metadata: {
      apiBase: "https://api.github.com",
    },
  };
}

/** Create Slack connector registration */
export function createSlackConnector(): ConnectorRegistration {
  return {
    id: "slack",
    provider: "slack",
    name: "Slack",
    version: "1.0.0",
    tools: [
      "slack.post_message",
      "slack.get_channels",
      "slack.get_channel",
      "slack.create_channel",
      "slack.get_users",
      "slack.get_user",
      "slack.add_reaction",
      "slack.get_thread_replies",
    ],
    healthy: true,
    maxConcurrency: 20,
    rateLimit: { requests: 100, windowMs: 60000 }, // Tier 2 rate limits
    authConfig: {
      type: "oauth",
      scopes: [
        "chat:write",
        "channels:read",
        "channels:write",
        "users:read",
        "reactions:write",
        "groups:read",
        "im:read",
        "mpim:read",
      ],
    },
    metadata: {
      apiBase: "https://slack.com/api",
    },
  };
}

/** Register all built-in connectors with the Omni Router */
export function registerBuiltinConnectors(router: ConnectorRegistrable): void {
  const salesforceReg = createSalesforceConnector();
  const githubReg = createGitHubConnector();
  const slackReg = createSlackConnector();

  router.registerConnector(salesforceReg, new SalesforceExecutor());
  router.registerConnector(githubReg, new GitHubExecutor());
  router.registerConnector(slackReg, new SlackExecutor());
}
