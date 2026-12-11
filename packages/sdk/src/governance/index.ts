import { GatewayClient, type GatewayClientOptions } from "../client";

export interface Approval {
  id: string;
  type: "contract" | "discount" | "refund" | "plan-change";
  requestedBy: string;
  requestedAt: string;
  status: "pending" | "approved" | "rejected";
  approver?: string;
  approvedAt?: string;
  metadata: Record<string, unknown>;
}

export interface GovernancePolicy {
  id: string;
  name: string;
  rule: string;
  enforced: boolean;
  violationsCount: number;
}

export class GovernanceClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getApprovals(status?: Approval["status"]): Promise<Approval[]> {
    return this.get<Approval[]>("/api/v1/governance/approvals", status ? { status } : undefined);
  }

  async approveRequest(id: string, note?: string): Promise<Approval> {
    return this.post<Approval>(`/api/v1/governance/approvals/${id}/approve`, { note });
  }

  async rejectRequest(id: string, reason: string): Promise<Approval> {
    return this.post<Approval>(`/api/v1/governance/approvals/${id}/reject`, { reason });
  }

  async getPolicies(): Promise<GovernancePolicy[]> {
    return this.get<GovernancePolicy[]>("/api/v1/governance/policies");
  }
}
