import { GatewayClient, type GatewayClientOptions } from "../client";

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  tenantId: string;
  members: WorkspaceMember[];
  settings: WorkspaceSettings;
  createdAt: string;
}

export interface WorkspaceMember {
  userId: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member" | "viewer";
  joinedAt: string;
}

export interface WorkspaceSettings {
  timezone: string;
  dateFormat: string;
  currency: string;
  notifications: boolean;
  aiEnabled: boolean;
}

export class WorkspaceClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getWorkspace(): Promise<Workspace> {
    return this.get<Workspace>("/api/v1/workspace");
  }

  async updateSettings(settings: Partial<WorkspaceSettings>): Promise<WorkspaceSettings> {
    return this.patch<WorkspaceSettings>("/api/v1/workspace/settings", settings);
  }

  async getMembers(): Promise<WorkspaceMember[]> {
    return this.get<WorkspaceMember[]>("/api/v1/workspace/members");
  }

  async inviteMember(email: string, role: WorkspaceMember["role"]): Promise<void> {
    await this.post("/api/v1/workspace/members/invite", { email, role });
  }

  async removeMember(userId: string): Promise<void> {
    await this.del(`/api/v1/workspace/members/${userId}`);
  }
}
