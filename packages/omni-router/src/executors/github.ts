/**
 * GitHub Connector Executor
 */

import type { ConnectorExecutionContext, ToolResult, ConnectorCredentials } from "../types";
import { BaseConnectorExecutor } from "../base-executor";

const GITHUB_API_BASE = "https://api.github.com";

export class GitHubExecutor extends BaseConnectorExecutor {
  protected provider = "github";

  async execute(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;

    try {
      switch (call.tool) {
        case "github.list_repos":
          return await this.listRepos(ctx);
        case "github.get_repo":
          return await this.getRepo(ctx);
        case "github.create_repo":
          return await this.createRepo(ctx);
        case "github.list_issues":
          return await this.listIssues(ctx);
        case "github.create_issue":
          return await this.createIssue(ctx);
        case "github.get_issue":
          return await this.getIssue(ctx);
        case "github.update_issue":
          return await this.updateIssue(ctx);
        case "github.list_pull_requests":
          return await this.listPullRequests(ctx);
        case "github.create_pull_request":
          return await this.createPullRequest(ctx);
        case "github.get_workflow_runs":
          return await this.getWorkflowRuns(ctx);
        case "github.trigger_workflow":
          return await this.triggerWorkflow(ctx);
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

  private async listRepos(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { org, type, sort, per_page } = call.args as {
      org?: string;
      type?: "all" | "public" | "private" | "forks" | "sources" | "member";
      sort?: "created" | "updated" | "pushed" | "full_name";
      per_page?: number;
    };

    let url = `${GITHUB_API_BASE}/user/repos`;
    if (org) {
      url = `${GITHUB_API_BASE}/orgs/${org}/repos`;
    }

    const params = new URLSearchParams();
    if (type) params.set("type", type);
    if (sort) params.set("sort", sort);
    if (per_page) params.set("per_page", String(per_page));

    const response = await this.request(ctx, {
      method: "GET",
      url: `${url}?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "LIST_REPOS_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getRepo(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo } = call.args as { owner: string; repo: string };

    if (!owner || !repo) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner and repo are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "GET",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_REPO_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async createRepo(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const {
      name,
      description,
      private: isPrivate,
      org,
    } = call.args as {
      name: string;
      description?: string;
      private?: boolean;
      org?: string;
    };

    if (!name) {
      return this.errorResult("INVALID_ARGS", "name is required", connector.id, startTime);
    }

    let url = `${GITHUB_API_BASE}/user/repos`;
    if (org) {
      url = `${GITHUB_API_BASE}/orgs/${org}/repos`;
    }

    const response = await this.request(ctx, {
      method: "POST",
      url,
      body: { name, description, private: isPrivate },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "CREATE_REPO_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async listIssues(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, state, labels, per_page } = call.args as {
      owner: string;
      repo: string;
      state?: "open" | "closed" | "all";
      labels?: string;
      per_page?: number;
    };

    if (!owner || !repo) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner and repo are required",
        connector.id,
        startTime
      );
    }

    const params = new URLSearchParams();
    if (state) params.set("state", state);
    if (labels) params.set("labels", labels);
    if (per_page) params.set("per_page", String(per_page));

    const response = await this.request(ctx, {
      method: "GET",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "LIST_ISSUES_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async createIssue(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, title, body, labels, assignees } = call.args as {
      owner: string;
      repo: string;
      title: string;
      body?: string;
      labels?: string[];
      assignees?: string[];
    };

    if (!owner || !repo || !title) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner, repo, and title are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "POST",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues`,
      body: { title, body, labels, assignees },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "CREATE_ISSUE_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getIssue(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, issue_number } = call.args as {
      owner: string;
      repo: string;
      issue_number: number;
    };

    if (!owner || !repo || !issue_number) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner, repo, and issue_number are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "GET",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${issue_number}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_ISSUE_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async updateIssue(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, issue_number, title, body, state, labels, assignees } = call.args as {
      owner: string;
      repo: string;
      issue_number: number;
      title?: string;
      body?: string;
      state?: "open" | "closed";
      labels?: string[];
      assignees?: string[];
    };

    if (!owner || !repo || !issue_number) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner, repo, and issue_number are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "PATCH",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/issues/${issue_number}`,
      body: { title, body, state, labels, assignees },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "UPDATE_ISSUE_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async listPullRequests(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, state, head, base, per_page } = call.args as {
      owner: string;
      repo: string;
      state?: "open" | "closed" | "all";
      head?: string;
      base?: string;
      per_page?: number;
    };

    if (!owner || !repo) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner and repo are required",
        connector.id,
        startTime
      );
    }

    const params = new URLSearchParams();
    if (state) params.set("state", state);
    if (head) params.set("head", head);
    if (base) params.set("base", base);
    if (per_page) params.set("per_page", String(per_page));

    const response = await this.request(ctx, {
      method: "GET",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "LIST_PRS_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async createPullRequest(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, title, head, base, body, draft } = call.args as {
      owner: string;
      repo: string;
      title: string;
      head: string;
      base: string;
      body?: string;
      draft?: boolean;
    };

    if (!owner || !repo || !title || !head || !base) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner, repo, title, head, and base are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "POST",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls`,
      body: { title, head, base, body, draft },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "CREATE_PR_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async getWorkflowRuns(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, workflow_id, per_page } = call.args as {
      owner: string;
      repo: string;
      workflow_id?: number;
      per_page?: number;
    };

    if (!owner || !repo) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner and repo are required",
        connector.id,
        startTime
      );
    }

    let url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/actions/runs`;
    if (workflow_id) {
      url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/actions/workflows/${workflow_id}/runs`;
    }

    const params = new URLSearchParams();
    if (per_page) params.set("per_page", String(per_page));

    const response = await this.request(ctx, {
      method: "GET",
      url: `${url}?${params}`,
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "GET_WORKFLOWS_FAILED");
    }

    const data = (await response.json()) as unknown;
    return this.successResult(data, connector.id, startTime);
  }

  private async triggerWorkflow(ctx: ConnectorExecutionContext): Promise<ToolResult> {
    const startTime = Date.now();
    const { call, credentials: _credentials, connector } = ctx;
    const { owner, repo, workflow_id, ref, inputs } = call.args as {
      owner: string;
      repo: string;
      workflow_id: number | string;
      ref: string;
      inputs?: Record<string, string>;
    };

    if (!owner || !repo || !workflow_id || !ref) {
      return this.errorResult(
        "INVALID_ARGS",
        "owner, repo, workflow_id, and ref are required",
        connector.id,
        startTime
      );
    }

    const response = await this.request(ctx, {
      method: "POST",
      url: `${GITHUB_API_BASE}/repos/${owner}/${repo}/actions/workflows/${workflow_id}/dispatches`,
      body: { ref, inputs },
    });

    if (!response.ok) {
      return this.handleError(response, connector.id, startTime, "TRIGGER_WORKFLOW_FAILED");
    }

    return this.successResult({ success: true, workflow_id, ref }, connector.id, startTime);
  }

  private handleError(
    response: Response,
    connectorId: string,
    startTime: number,
    code: string
  ): ToolResult {
    return this.errorResult(
      code,
      `GitHub API error: ${response.status}`,
      connectorId,
      startTime,
      { status: response.status },
      response.status >= 500
    );
  }

  async validateCredentials(credentials: ConnectorCredentials): Promise<boolean> {
    if (!credentials.accessToken && !credentials.personalAccessToken) return false;

    try {
      const response = await fetch(`${GITHUB_API_BASE}/user`, {
        headers: {
          Authorization: `Bearer ${credentials.accessToken || credentials.personalAccessToken}`,
          "Content-Type": "application/json",
        },
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
