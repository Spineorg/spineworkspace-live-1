import { GatewayClient, type GatewayClientOptions } from "../client";

export interface TriageItem {
  id: string;
  entityId: string;
  entityType: "account" | "lead" | "task" | "event";
  severity: "C1" | "C2" | "C3" | "C4";
  summary: string;
  suggestedAction: string;
  assignedTo?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface TriageQueue {
  items: TriageItem[];
  totalCount: number;
  c1Count: number;
  c2Count: number;
}

export class TriageClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getQueue(params?: { severity?: string; assignedTo?: string }): Promise<TriageQueue> {
    return this.get<TriageQueue>("/api/v1/triage/queue", params as Record<string, string>);
  }

  async resolveItem(id: string, resolution: string): Promise<TriageItem> {
    return this.patch<TriageItem>(`/api/v1/triage/${id}/resolve`, { resolution });
  }

  async assignItem(id: string, userId: string): Promise<TriageItem> {
    return this.patch<TriageItem>(`/api/v1/triage/${id}/assign`, { userId });
  }

  async submitItem(item: Omit<TriageItem, "id" | "createdAt">): Promise<TriageItem> {
    return this.post<TriageItem>("/api/v1/triage", item);
  }
}
