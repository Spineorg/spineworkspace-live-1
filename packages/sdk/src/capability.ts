/**
 * @spineworkspace/sdk/capability — Capability Discovery & Execution
 *
 * Discover available capabilities and execute them through the platform.
 */

import type {
  Capability,
  CapabilityExecution,
  CapabilityResult,
  DiscoveryQuery,
  DiscoveryResult,
  PlatformContext,
} from "./contracts";

export interface CapabilityClient {
  /** Discover available capabilities */
  discover(query: DiscoveryQuery): Promise<DiscoveryResult>;

  /** Get capability details */
  getCapability(id: string): Promise<Capability>;

  /** Execute a capability */
  execute(execution: CapabilityExecution): Promise<CapabilityResult>;

  /** Stream capability execution */
  executeStream(execution: CapabilityExecution): AsyncIterable<CapabilityResult>;

  /** Check capability status */
  getStatus(executionId: string): Promise<CapabilityResult>;

  /** List recently used capabilities */
  listRecent(limit?: number): Promise<Capability[]>;

  /** List capabilities by tag */
  listByTag(tag: string): Promise<Capability[]>;

  /** Check if capability requires approval */
  requiresApproval(capabilityId: string): Promise<boolean>;
}

export class SpineWorkspaceCapability implements CapabilityClient {
  private baseUrl: string;
  private token: string;
  private context: PlatformContext;

  constructor(baseUrl: string, token: string, context: PlatformContext) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.context = context;
  }

  async discover(query: DiscoveryQuery): Promise<DiscoveryResult> {
    const res = await fetch(`${this.baseUrl}/capabilities/discover`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(query),
    });
    if (!res.ok) throw new Error(`Failed to discover capabilities: ${res.statusText}`);
    return res.json();
  }

  async getCapability(id: string): Promise<Capability> {
    const res = await fetch(`${this.baseUrl}/capabilities/${id}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to get capability: ${res.statusText}`);
    return res.json();
  }

  async execute(execution: CapabilityExecution): Promise<CapabilityResult> {
    const res = await fetch(`${this.baseUrl}/capabilities/execute`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...execution,
        context: this.context,
      }),
    });
    if (!res.ok) throw new Error(`Failed to execute capability: ${res.statusText}`);
    return res.json();
  }

  async *executeStream(execution: CapabilityExecution): AsyncIterable<CapabilityResult> {
    const res = await fetch(`${this.baseUrl}/capabilities/execute/stream`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...execution,
        context: this.context,
      }),
    });
    if (!res.ok) throw new Error(`Failed to execute capability: ${res.statusText}`);

    if (!res.body) throw new Error("Response body is null");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line.trim()) {
            try {
              const data = JSON.parse(line);
              yield data;
            } catch (e) {
              console.error("[v0] Failed to parse streaming response:", line);
            }
          }
        }
      }

      if (buffer.trim()) {
        const data = JSON.parse(buffer);
        yield data;
      }
    } finally {
      reader.releaseLock();
    }
  }

  async getStatus(executionId: string): Promise<CapabilityResult> {
    const res = await fetch(`${this.baseUrl}/capabilities/executions/${executionId}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to get execution status: ${res.statusText}`);
    return res.json();
  }

  async listRecent(limit = 10): Promise<Capability[]> {
    const res = await fetch(`${this.baseUrl}/capabilities/recent?limit=${limit}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to list recent capabilities: ${res.statusText}`);
    const data = await res.json();
    return data.capabilities;
  }

  async listByTag(tag: string): Promise<Capability[]> {
    const res = await fetch(`${this.baseUrl}/capabilities/tags/${tag}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to list capabilities by tag: ${res.statusText}`);
    const data = await res.json();
    return data.capabilities;
  }

  async requiresApproval(capabilityId: string): Promise<boolean> {
    const capability = await this.getCapability(capabilityId);
    return capability.requiresApproval;
  }
}
