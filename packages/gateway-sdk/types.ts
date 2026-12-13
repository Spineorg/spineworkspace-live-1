export interface GatewayUser {
  id: string;
  email: string;
  name?: string;
  avatar?: string;
  createdAt: Date;
}

export interface GatewayOrganization {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
}

export interface GatewayUserRole {
  userId: string;
  orgId: string;
  role: "owner" | "admin" | "member" | "guest";
  permissions: string[];
  team: {
    id: string;
    name: string;
    orgId: string;
  };
}

export interface GatewayConnectedApp {
  id: string;
  orgId: string;
  name: string;
  provider: string;
  status: "connected" | "connecting" | "disconnected";
  lastSync?: Date;
  metadata?: Record<string, any>;
}

export interface GatewayEntity360 {
  userId: string;
  orgId: string;
  data: {
    customers: number;
    opportunities: number;
    tickets: number;
    documents: number;
  };
  lastHydrated: Date;
}

export interface GatewayMemoryEntry {
  id: string;
  userId: string;
  type: "conversation" | "decision" | "action";
  content: string;
  metadata?: Record<string, any>;
  createdAt: Date;
}
