import { GatewayClient, type GatewayClientOptions } from "../client";

export interface KpiLens {
  id: string;
  name: string;
  value: number;
  previousValue: number;
  changePercent: number;
  trend: "up" | "down" | "flat";
  unit: string;
  period: string;
}

export interface SpendInsight {
  category: string;
  amount: number;
  budget: number;
  variance: number;
  trend: "up" | "down" | "flat";
}

export interface MetricsDashboard {
  mrr: KpiLens;
  arr: KpiLens;
  nrr: KpiLens;
  churnRate: KpiLens;
  nps: KpiLens;
  cac: KpiLens;
  ltv: KpiLens;
}

export class MetricsClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getDashboard(period?: string): Promise<MetricsDashboard> {
    return this.get<MetricsDashboard>("/api/v1/metrics/dashboard", period ? { period } : undefined);
  }

  async getKpis(lensIds: string[]): Promise<KpiLens[]> {
    return this.get<KpiLens[]>("/api/v1/metrics/kpis", { lensIds: lensIds.join(",") });
  }

  async getSpendInsights(): Promise<SpendInsight[]> {
    return this.get<SpendInsight[]>("/api/v1/metrics/spend");
  }
}
