import { GatewayClient, type GatewayClientOptions } from "../client";

export interface Connector {
  id: string;
  name: string;
  type: string;
  status: "connected" | "disconnected" | "error" | "syncing";
  lastSyncAt?: string;
  errorMessage?: string;
  config: Record<string, unknown>;
}

export interface SyncStatus {
  connectorId: string;
  status: "idle" | "running" | "failed";
  lastRunAt: string;
  nextRunAt: string;
  recordsSynced: number;
  errors: number;
}

export class ConnectorsClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getConnectors(): Promise<Connector[]> {
    return this.get<Connector[]>("/api/v1/connectors");
  }

  async getConnector(id: string): Promise<Connector> {
    return this.get<Connector>(`/api/v1/connectors/${id}`);
  }

  async createConnector(data: Omit<Connector, "id" | "status" | "lastSyncAt">): Promise<Connector> {
    return this.post<Connector>("/api/v1/connectors", data);
  }

  async triggerSync(id: string): Promise<SyncStatus> {
    return this.post<SyncStatus>(`/api/v1/connectors/${id}/sync`, {});
  }

  async deleteConnector(id: string): Promise<void> {
    await this.del(`/api/v1/connectors/${id}`);
  }

  async getSyncStatus(id: string): Promise<SyncStatus> {
    return this.get<SyncStatus>(`/api/v1/connectors/${id}/sync-status`);
  }
}
