import { GatewayClient, type GatewayClientOptions } from "../client";

export interface Account {
  id: string;
  name: string;
  healthScore: number;
  tier: "enterprise" | "growth" | "starter";
  mrr: number;
  arr: number;
  renewalDate: string;
  csm: string;
  status: "healthy" | "at-risk" | "churned";
}

export interface Meeting {
  id: string;
  accountId: string;
  title: string;
  scheduledAt: string;
  status: "scheduled" | "completed" | "cancelled";
  summary?: string;
}

export interface Contact {
  id: string;
  accountId: string;
  name: string;
  email: string;
  role: string;
  lastContactedAt: string;
}

export class CsClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getAccounts(params?: { status?: string; csm?: string }): Promise<Account[]> {
    return this.get<Account[]>("/api/v1/cs/accounts", params as Record<string, string>);
  }

  async getAccount(id: string): Promise<Account> {
    return this.get<Account>(`/api/v1/cs/accounts/${id}`);
  }

  async getHealthScore(
    accountId: string
  ): Promise<{ score: number; breakdown: Record<string, number> }> {
    return this.get(`/api/v1/cs/accounts/${accountId}/health`);
  }

  async getMeetings(accountId?: string): Promise<Meeting[]> {
    return this.get<Meeting[]>("/api/v1/cs/meetings", accountId ? { accountId } : undefined);
  }

  async getContacts(accountId: string): Promise<Contact[]> {
    return this.get<Contact[]>(`/api/v1/cs/accounts/${accountId}/contacts`);
  }

  async updateAccount(id: string, data: Partial<Account>): Promise<Account> {
    return this.patch<Account>(`/api/v1/cs/accounts/${id}`, data);
  }
}
