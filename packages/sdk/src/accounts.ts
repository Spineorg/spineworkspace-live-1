/**
 * @spineworkspace/sdk/accounts — Account & Organization Management
 *
 * Provides account/organization access, user management, and role administration.
 */

import type { Account, PlatformContext } from "./contracts";

export interface AccountsClient {
  /** Get current account */
  getCurrent(): Promise<Account>;

  /** List all accounts user has access to */
  listAccounts(): Promise<Account[]>;

  /** Get account by ID */
  getAccount(accountId: string): Promise<Account>;

  /** Update account */
  updateAccount(accountId: string, data: Partial<Account>): Promise<Account>;

  /** List users in account */
  listUsers(accountId: string): Promise<
    Array<{
      userId: string;
      email: string;
      roles: string[];
      status: "active" | "invited" | "disabled";
    }>
  >;

  /** Add user to account */
  addUser(accountId: string, email: string, roles: string[]): Promise<void>;

  /** Remove user from account */
  removeUser(accountId: string, userId: string): Promise<void>;

  /** Update user roles */
  updateUserRoles(accountId: string, userId: string, roles: string[]): Promise<void>;

  /** List roles available in account */
  listRoles(accountId: string): Promise<
    Array<{
      id: string;
      name: string;
      permissions: string[];
    }>
  >;

  /** Create custom role */
  createRole(
    accountId: string,
    name: string,
    permissions: string[]
  ): Promise<{
    id: string;
    name: string;
  }>;

  /** Check if user has permission */
  hasPermission(accountId: string, permission: string): Promise<boolean>;

  /** Get API keys for account */
  listApiKeys(accountId: string): Promise<
    Array<{
      id: string;
      name: string;
      lastUsedAt?: number;
      createdAt: number;
    }>
  >;

  /** Create new API key */
  createApiKey(
    accountId: string,
    name: string
  ): Promise<{
    id: string;
    secret: string;
  }>;

  /** Revoke API key */
  revokeApiKey(accountId: string, keyId: string): Promise<void>;
}

export class SpineWorkspaceAccounts implements AccountsClient {
  private baseUrl: string;
  private token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl;
    this.token = token;
  }

  async getCurrent(): Promise<Account> {
    const res = await fetch(`${this.baseUrl}/accounts/current`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to get current account: ${res.statusText}`);
    return res.json();
  }

  async listAccounts(): Promise<Account[]> {
    const res = await fetch(`${this.baseUrl}/accounts`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to list accounts: ${res.statusText}`);
    const data = await res.json();
    return data.accounts;
  }

  async getAccount(accountId: string): Promise<Account> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to get account: ${res.statusText}`);
    return res.json();
  }

  async updateAccount(accountId: string, data: Partial<Account>): Promise<Account> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error(`Failed to update account: ${res.statusText}`);
    return res.json();
  }

  async listUsers(accountId: string): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/users`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to list users: ${res.statusText}`);
    const data = await res.json();
    return data.users;
  }

  async addUser(accountId: string, email: string, roles: string[]): Promise<void> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/users`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, roles }),
    });
    if (!res.ok) throw new Error(`Failed to add user: ${res.statusText}`);
  }

  async removeUser(accountId: string, userId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/users/${userId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to remove user: ${res.statusText}`);
  }

  async updateUserRoles(accountId: string, userId: string, roles: string[]): Promise<void> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/users/${userId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ roles }),
    });
    if (!res.ok) throw new Error(`Failed to update user roles: ${res.statusText}`);
  }

  async listRoles(accountId: string): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/roles`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to list roles: ${res.statusText}`);
    const data = await res.json();
    return data.roles;
  }

  async createRole(accountId: string, name: string, permissions: string[]): Promise<any> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/roles`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name, permissions }),
    });
    if (!res.ok) throw new Error(`Failed to create role: ${res.statusText}`);
    return res.json();
  }

  async hasPermission(accountId: string, permission: string): Promise<boolean> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/permissions/${permission}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (res.status === 200) return true;
    if (res.status === 403) return false;
    throw new Error(`Failed to check permission: ${res.statusText}`);
  }

  async listApiKeys(accountId: string): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/api-keys`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to list API keys: ${res.statusText}`);
    const data = await res.json();
    return data.keys;
  }

  async createApiKey(accountId: string, name: string): Promise<any> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/api-keys`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error(`Failed to create API key: ${res.statusText}`);
    return res.json();
  }

  async revokeApiKey(accountId: string, keyId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/accounts/${accountId}/api-keys/${keyId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Failed to revoke API key: ${res.statusText}`);
  }
}
