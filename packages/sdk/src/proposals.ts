/**
 * @spineworkspace/sdk/proposals — Proposal & Approval Management
 *
 * Create, approve, and execute proposals for AI-driven actions.
 */

import type { Proposal, ProposalRequest } from "./contracts";

export interface ProposalsClient {
  /** Create a new proposal */
  create(request: ProposalRequest): Promise<Proposal>;

  /** Get proposal by ID */
  get(id: string): Promise<Proposal>;

  /** List proposals (with filters) */
  list(options?: {
    status?: Proposal["status"][];
    proposedBy?: string;
    limit?: number;
  }): Promise<Proposal[]>;

  /** Approve a proposal */
  approve(id: string, comment?: string): Promise<Proposal>;

  /** Reject a proposal */
  reject(id: string, comment?: string): Promise<Proposal>;

  /** Execute approved proposal */
  execute(id: string): Promise<Proposal>;

  /** List proposals awaiting approval */
  listPending(): Promise<Proposal[]>;

  /** List proposals assigned to current user */
  listAssignedToMe(): Promise<Proposal[]>;

  /** Get approval status */
  getApprovalStatus(id: string): Promise<{
    required: number;
    received: number;
    approved: number;
    rejected: number;
    approvals: Proposal["approvals"];
  }>;

  /** Batch approve proposals */
  batchApprove(ids: string[]): Promise<Proposal[]>;

  /** Get proposal history */
  getHistory(id: string): Promise<
    Array<{
      timestamp: number;
      action: string;
      userId: string;
      details: Record<string, any>;
    }>
  >;

  /** Watch proposal for changes (streaming) */
  watch(id: string): AsyncIterable<Proposal>;
}

export class SpineWorkspaceProposals implements ProposalsClient {
  private baseUrl: string;
  private token: string;
  private tenantId: string;

  constructor(baseUrl: string, token: string, tenantId: string) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.tenantId = tenantId;
  }

  async create(request: ProposalRequest): Promise<Proposal> {
    const res = await fetch(`${this.baseUrl}/proposals`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });
    if (!res.ok) throw new Error(`Failed to create proposal: ${res.statusText}`);
    return res.json();
  }

  async get(id: string): Promise<Proposal> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to get proposal: ${res.statusText}`);
    return res.json();
  }

  async list(options?: {
    status?: Proposal["status"][];
    proposedBy?: string;
    limit?: number;
  }): Promise<Proposal[]> {
    const params = new URLSearchParams();
    if (options?.status) {
      params.append("status", options.status.join(","));
    }
    if (options?.proposedBy) {
      params.append("proposedBy", options.proposedBy);
    }
    if (options?.limit) {
      params.append("limit", options.limit.toString());
    }

    const res = await fetch(`${this.baseUrl}/proposals?${params}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to list proposals: ${res.statusText}`);
    const data = await res.json();
    return data.proposals;
  }

  async approve(id: string, comment?: string): Promise<Proposal> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}/approve`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ comment }),
    });
    if (!res.ok) throw new Error(`Failed to approve proposal: ${res.statusText}`);
    return res.json();
  }

  async reject(id: string, comment?: string): Promise<Proposal> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}/reject`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ comment }),
    });
    if (!res.ok) throw new Error(`Failed to reject proposal: ${res.statusText}`);
    return res.json();
  }

  async execute(id: string): Promise<Proposal> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}/execute`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to execute proposal: ${res.statusText}`);
    return res.json();
  }

  async listPending(): Promise<Proposal[]> {
    return this.list({ status: ["pending"] });
  }

  async listAssignedToMe(): Promise<Proposal[]> {
    const res = await fetch(`${this.baseUrl}/proposals/assigned-to-me`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to list assigned proposals: ${res.statusText}`);
    const data = await res.json();
    return data.proposals;
  }

  async getApprovalStatus(id: string): Promise<any> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}/approvals`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to get approval status: ${res.statusText}`);
    return res.json();
  }

  async batchApprove(ids: string[]): Promise<Proposal[]> {
    const res = await fetch(`${this.baseUrl}/proposals/batch/approve`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) throw new Error(`Failed to batch approve: ${res.statusText}`);
    const data = await res.json();
    return data.proposals;
  }

  async getHistory(id: string): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}/history`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to get history: ${res.statusText}`);
    const data = await res.json();
    return data.history;
  }

  async *watch(id: string): AsyncIterable<Proposal> {
    const res = await fetch(`${this.baseUrl}/proposals/${id}/watch`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to watch proposal: ${res.statusText}`);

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
              const proposal = JSON.parse(line);
              yield proposal;
            } catch (e) {
              console.error("[v0] Failed to parse proposal stream:", line);
            }
          }
        }
      }

      if (buffer.trim()) {
        const proposal = JSON.parse(buffer);
        yield proposal;
      }
    } finally {
      reader.releaseLock();
    }
  }
}
