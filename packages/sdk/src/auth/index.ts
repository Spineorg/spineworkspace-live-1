import { GatewayClient, type GatewayClientOptions } from "../client";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  tenantId: string;
  role: string;
  avatar?: string;
}

export interface AuthSession {
  user: SessionUser;
  token: string;
  expiresAt: string;
}

export class AuthClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getSession(): Promise<AuthSession> {
    return this.get<AuthSession>("/api/v1/auth/session");
  }

  async getUser(userId: string): Promise<SessionUser> {
    return this.get<SessionUser>(`/api/v1/auth/users/${userId}`);
  }

  async refreshToken(): Promise<{ token: string; expiresAt: string }> {
    return this.post("/api/v1/auth/refresh", {});
  }

  async signOut(): Promise<void> {
    await this.post("/api/v1/auth/signout", {});
  }
}
