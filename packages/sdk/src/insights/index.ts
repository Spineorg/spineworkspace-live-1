import { GatewayClient, type GatewayClientOptions } from "../client";

export interface InsightPattern {
  id: string;
  type: "churn-risk" | "expansion" | "engagement-drop" | "anomaly";
  severity: "low" | "medium" | "high" | "critical";
  affectedEntityId: string;
  affectedEntityType: "account" | "user" | "segment";
  detectedAt: string;
  description: string;
  recommendedAction?: string;
}

export interface InsightsSummary {
  totalPatterns: number;
  criticalCount: number;
  churnRiskCount: number;
  expansionCount: number;
  patterns: InsightPattern[];
}

export class InsightsClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getSummary(): Promise<InsightsSummary> {
    return this.get<InsightsSummary>("/api/v1/insights/summary");
  }

  async getPatterns(params?: { severity?: string; type?: string }): Promise<InsightPattern[]> {
    return this.get<InsightPattern[]>(
      "/api/v1/insights/patterns",
      params as Record<string, string>
    );
  }

  async getPattern(id: string): Promise<InsightPattern> {
    return this.get<InsightPattern>(`/api/v1/insights/patterns/${id}`);
  }

  async dismissPattern(id: string): Promise<void> {
    await this.post(`/api/v1/insights/patterns/${id}/dismiss`, {});
  }
}
