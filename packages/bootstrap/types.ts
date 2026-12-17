export interface User {
  id: string;
  email: string;
  name?: string;
  avatar?: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
}

export interface Team {
  id: string;
  name: string;
  orgId: string;
}

export interface WorkspaceContext {
  user: User;
  organization: Organization;
  team: Team;
  role: "owner" | "admin" | "member" | "guest";
  permissions: string[];
  connectedApps: ConnectedApp[];
  entity360Loaded: boolean;
  isInitializing: boolean;
  error?: string;
}

export interface ConnectedApp {
  id: string;
  name: string;
  provider: string;
  status: "connected" | "connecting" | "disconnected";
  lastSync?: Date;
}

export interface BootstrapFlow {
  stage:
    | "idle"
    | "authenticating"
    | "resolving-org"
    | "resolving-role"
    | "resolving-permissions"
    | "loading-apps"
    | "hydrating-entity"
    | "ready"
    | "error";
  progress: number;
  message?: string;
  error?: string;
}
