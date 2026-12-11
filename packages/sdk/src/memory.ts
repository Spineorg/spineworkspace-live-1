/**
 * @spineworkspace/sdk/memory — Memory & Context Management
 *
 * Store, retrieve, and manage context across conversations and sessions.
 */

import type { Memory, MemoryQuery } from "./contracts";

export interface MemoryClient {
  /** Store a memory */
  store(memory: Omit<Memory, "id" | "timestamp">): Promise<Memory>;

  /** Search memory */
  search(query: MemoryQuery): Promise<Memory[]>;

  /** Get memory by ID */
  get(id: string): Promise<Memory>;

  /** Update memory */
  update(id: string, data: Partial<Memory>): Promise<Memory>;

  /** Delete memory */
  delete(id: string): Promise<void>;

  /** Get session context */
  getSessionContext(sessionId: string): Promise<Memory[]>;

  /** Clear session context */
  clearSession(sessionId: string): Promise<void>;

  /** Search by type */
  searchByType(type: Memory["type"], limit?: number): Promise<Memory[]>;

  /** Get most relevant memories for a query */
  getMostRelevant(query: string, limit?: number): Promise<Memory[]>;
}

export class SpineWorkspaceMemory implements MemoryClient {
  private baseUrl: string;
  private token: string;
  private tenantId: string;

  constructor(baseUrl: string, token: string, tenantId: string) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.tenantId = tenantId;
  }

  async store(memory: Omit<Memory, "id" | "timestamp">): Promise<Memory> {
    const res = await fetch(`${this.baseUrl}/memory`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(memory),
    });
    if (!res.ok) throw new Error(`Failed to store memory: ${res.statusText}`);
    return res.json();
  }

  async search(query: MemoryQuery): Promise<Memory[]> {
    const res = await fetch(`${this.baseUrl}/memory/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(query),
    });
    if (!res.ok) throw new Error(`Failed to search memory: ${res.statusText}`);
    const data = await res.json();
    return data.memories;
  }

  async get(id: string): Promise<Memory> {
    const res = await fetch(`${this.baseUrl}/memory/${id}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to get memory: ${res.statusText}`);
    return res.json();
  }

  async update(id: string, data: Partial<Memory>): Promise<Memory> {
    const res = await fetch(`${this.baseUrl}/memory/${id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error(`Failed to update memory: ${res.statusText}`);
    return res.json();
  }

  async delete(id: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/memory/${id}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to delete memory: ${res.statusText}`);
  }

  async getSessionContext(sessionId: string): Promise<Memory[]> {
    const res = await fetch(`${this.baseUrl}/memory/sessions/${sessionId}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to get session context: ${res.statusText}`);
    const data = await res.json();
    return data.memories;
  }

  async clearSession(sessionId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/memory/sessions/${sessionId}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to clear session: ${res.statusText}`);
  }

  async searchByType(type: Memory["type"], limit = 10): Promise<Memory[]> {
    const res = await fetch(`${this.baseUrl}/memory/types/${type}?limit=${limit}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
      },
    });
    if (!res.ok) throw new Error(`Failed to search by type: ${res.statusText}`);
    const data = await res.json();
    return data.memories;
  }

  async getMostRelevant(query: string, limit = 5): Promise<Memory[]> {
    const res = await fetch(`${this.baseUrl}/memory/relevant`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Tenant-ID": this.tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, limit }),
    });
    if (!res.ok) throw new Error(`Failed to get relevant memories: ${res.statusText}`);
    const data = await res.json();
    return data.memories;
  }
}
