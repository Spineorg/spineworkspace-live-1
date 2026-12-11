import { GatewayClient, type GatewayClientOptions } from "../client";

export interface Plan {
  id: string;
  name: string;
  seats: number;
  priceMonthly: number;
  features: string[];
  status: "active" | "trialing" | "past_due" | "canceled";
}

export interface UsageSummary {
  seats: { used: number; total: number };
  apiCalls: { used: number; limit: number };
  storage: { usedGb: number; limitGb: number };
  periodEnd: string;
}

export class BillingClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getPlan(): Promise<Plan> {
    return this.get<Plan>("/api/v1/billing/plan");
  }

  async getUsage(): Promise<UsageSummary> {
    return this.get<UsageSummary>("/api/v1/billing/usage");
  }

  async createCheckoutSession(planId: string): Promise<{ url: string }> {
    return this.post("/api/v1/billing/checkout", { planId });
  }

  async createPortalSession(): Promise<{ url: string }> {
    return this.post("/api/v1/billing/portal", {});
  }
}
