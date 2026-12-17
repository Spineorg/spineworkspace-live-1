/**
 * Capability Registry and Service Discovery
 *
 * Central registry of:
 * - Available capabilities (tools, skills, services)
 * - Service endpoints and bindings
 * - Capability requirements and dependencies
 * - Dynamic service discovery
 */

export interface Capability {
  id: string;
  name: string;
  description: string;
  category: "tool" | "skill" | "service" | "integration";
  version: string;
  status: "available" | "unavailable" | "deprecated";
  endpoints: {
    method: "POST" | "GET" | "PUT" | "DELETE";
    path: string;
    description: string;
  }[];
  parameters: {
    name: string;
    type: string;
    required: boolean;
    description: string;
  }[];
  returns: {
    type: string;
    description: string;
  };
  dependencies: string[];
  required_permissions: string[];
  rate_limit?: {
    requests_per_minute: number;
    burst_size: number;
  };
  metadata: Record<string, any>;
}

export interface Service {
  id: string;
  name: string;
  binding: string;
  type: "worker" | "durable_object" | "database" | "kv" | "external";
  endpoint?: string;
  status: "connected" | "disconnected" | "degraded";
  health_check_interval_ms: number;
  last_health_check: string;
  capabilities: string[];
  metadata: Record<string, any>;
}

export interface CapabilityRegistry {
  // Capability operations
  registerCapability(capability: Capability, env: any): Promise<void>;
  getCapability(capability_id: string, env: any): Promise<Capability | null>;
  listCapabilities(filters?: Record<string, any>, env?: any): Promise<Capability[]>;
  searchCapabilities(query: string, env: any): Promise<Capability[]>;
  updateCapabilityStatus(
    capability_id: string,
    status: Capability["status"],
    env: any
  ): Promise<void>;

  // Service discovery
  registerService(service: Service, env: any): Promise<void>;
  getService(service_id: string, env: any): Promise<Service | null>;
  listServices(tenant_id: string, env: any): Promise<Service[]>;
  updateServiceHealth(service_id: string, status: Service["status"], env: any): Promise<void>;

  // Capability resolution
  findCapabilityFor(requirement: string, tenant_id: string, env: any): Promise<Capability[]>;
  resolveCapabilities(required: string[], tenant_id: string, env: any): Promise<Capability[]>;
  checkCapabilityChain(capability_id: string, env: any): Promise<string[]>;

  // Registry stats
  getRegistryStats(env: any): Promise<any>;
}

/**
 * Initialize capability registry schema in D1
 */
export async function initializeCapabilitySchema(env: any): Promise<void> {
  const db = env.D1;

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS capabilities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      category TEXT CHECK(category IN ('tool', 'skill', 'service', 'integration')),
      version TEXT NOT NULL,
      status TEXT CHECK(status IN ('available', 'unavailable', 'deprecated')) DEFAULT 'available',
      endpoints TEXT NOT NULL DEFAULT '[]',
      parameters TEXT NOT NULL DEFAULT '[]',
      returns TEXT NOT NULL DEFAULT '{}',
      dependencies TEXT NOT NULL DEFAULT '[]',
      required_permissions TEXT NOT NULL DEFAULT '[]',
      rate_limit TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      INDEX idx_category (category),
      INDEX idx_status (status),
      INDEX idx_name (name)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      binding TEXT NOT NULL UNIQUE,
      type TEXT CHECK(type IN ('worker', 'durable_object', 'database', 'kv', 'external')),
      endpoint TEXT,
      status TEXT CHECK(status IN ('connected', 'disconnected', 'degraded')) DEFAULT 'connected',
      health_check_interval_ms INTEGER DEFAULT 30000,
      last_health_check TEXT,
      capabilities TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      INDEX idx_binding (binding),
      INDEX idx_status (status),
      INDEX idx_type (type)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS capability_usage (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      capability_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      last_used TEXT NOT NULL,
      usage_count INTEGER DEFAULT 1,
      avg_response_time_ms REAL,
      error_count INTEGER DEFAULT 0,
      FOREIGN KEY (capability_id) REFERENCES capabilities(id),
      FOREIGN KEY (service_id) REFERENCES services(id),
      INDEX idx_tenant_capability (tenant_id, capability_id)
    )
  `
    )
    .run();
}

/**
 * Create capability registry implementation
 */
export function createCapabilityRegistry(): CapabilityRegistry {
  return {
    async registerCapability(capability: Capability, env: any): Promise<void> {
      await env.D1.prepare(
        `
        INSERT OR REPLACE INTO capabilities
        (id, name, description, category, version, status, endpoints, parameters, returns, dependencies, required_permissions, rate_limit, metadata, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          capability.id,
          capability.name,
          capability.description,
          capability.category,
          capability.version,
          capability.status,
          JSON.stringify(capability.endpoints),
          JSON.stringify(capability.parameters),
          JSON.stringify(capability.returns),
          JSON.stringify(capability.dependencies),
          JSON.stringify(capability.required_permissions),
          capability.rate_limit ? JSON.stringify(capability.rate_limit) : null,
          JSON.stringify(capability.metadata),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
    },

    async getCapability(capability_id: string, env: any): Promise<Capability | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM capabilities WHERE id = ?
      `
      )
        .bind(capability_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        name: result.name,
        description: result.description,
        category: result.category,
        version: result.version,
        status: result.status,
        endpoints: JSON.parse(result.endpoints),
        parameters: JSON.parse(result.parameters),
        returns: JSON.parse(result.returns),
        dependencies: JSON.parse(result.dependencies),
        required_permissions: JSON.parse(result.required_permissions),
        rate_limit: result.rate_limit ? JSON.parse(result.rate_limit) : undefined,
        metadata: JSON.parse(result.metadata),
      };
    },

    async listCapabilities(filters?: Record<string, any>, env?: any): Promise<Capability[]> {
      let sql = 'SELECT * FROM capabilities WHERE status = "available"';
      const params: any[] = [];

      if (filters?.category) {
        sql += " AND category = ?";
        params.push(filters.category);
      }

      if (filters?.name) {
        sql += " AND name LIKE ?";
        params.push(`%${filters.name}%`);
      }

      sql += " ORDER BY name ASC";

      const results = await env.D1.prepare(sql)
        .bind(...params)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        category: row.category,
        version: row.version,
        status: row.status,
        endpoints: JSON.parse(row.endpoints),
        parameters: JSON.parse(row.parameters),
        returns: JSON.parse(row.returns),
        dependencies: JSON.parse(row.dependencies),
        required_permissions: JSON.parse(row.required_permissions),
        rate_limit: row.rate_limit ? JSON.parse(row.rate_limit) : undefined,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async searchCapabilities(query: string, env: any): Promise<Capability[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM capabilities
        WHERE (name LIKE ? OR description LIKE ?) AND status = 'available'
        ORDER BY name ASC
        LIMIT 50
      `
      )
        .bind(`%${query}%`, `%${query}%`)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        category: row.category,
        version: row.version,
        status: row.status,
        endpoints: JSON.parse(row.endpoints),
        parameters: JSON.parse(row.parameters),
        returns: JSON.parse(row.returns),
        dependencies: JSON.parse(row.dependencies),
        required_permissions: JSON.parse(row.required_permissions),
        rate_limit: row.rate_limit ? JSON.parse(row.rate_limit) : undefined,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async updateCapabilityStatus(
      capability_id: string,
      status: Capability["status"],
      env: any
    ): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE capabilities SET status = ?, updated_at = ? WHERE id = ?
      `
      )
        .bind(status, new Date().toISOString(), capability_id)
        .run();
    },

    async registerService(service: Service, env: any): Promise<void> {
      await env.D1.prepare(
        `
        INSERT OR REPLACE INTO services
        (id, name, binding, type, endpoint, status, health_check_interval_ms, last_health_check, capabilities, metadata, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          service.id,
          service.name,
          service.binding,
          service.type,
          service.endpoint || null,
          service.status,
          service.health_check_interval_ms,
          service.last_health_check,
          JSON.stringify(service.capabilities),
          JSON.stringify(service.metadata),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
    },

    async getService(service_id: string, env: any): Promise<Service | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM services WHERE id = ?
      `
      )
        .bind(service_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        name: result.name,
        binding: result.binding,
        type: result.type,
        endpoint: result.endpoint,
        status: result.status,
        health_check_interval_ms: result.health_check_interval_ms,
        last_health_check: result.last_health_check,
        capabilities: JSON.parse(result.capabilities),
        metadata: JSON.parse(result.metadata),
      };
    },

    async listServices(tenant_id: string, env: any): Promise<Service[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM services WHERE status IN ('connected', 'degraded')
        ORDER BY name ASC
      `
      ).all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        name: row.name,
        binding: row.binding,
        type: row.type,
        endpoint: row.endpoint,
        status: row.status,
        health_check_interval_ms: row.health_check_interval_ms,
        last_health_check: row.last_health_check,
        capabilities: JSON.parse(row.capabilities),
        metadata: JSON.parse(row.metadata),
      }));
    },

    async updateServiceHealth(
      service_id: string,
      status: Service["status"],
      env: any
    ): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE services SET status = ?, last_health_check = ?, updated_at = ?
        WHERE id = ?
      `
      )
        .bind(status, new Date().toISOString(), new Date().toISOString(), service_id)
        .run();
    },

    async findCapabilityFor(
      requirement: string,
      tenant_id: string,
      env: any
    ): Promise<Capability[]> {
      const results = await env.D1.prepare(
        `
        SELECT DISTINCT c.* FROM capabilities c
        WHERE (c.name LIKE ? OR c.description LIKE ? OR c.metadata LIKE ?)
        AND c.status = 'available'
        LIMIT 20
      `
      )
        .bind(`%${requirement}%`, `%${requirement}%`, `%${requirement}%`)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        category: row.category,
        version: row.version,
        status: row.status,
        endpoints: JSON.parse(row.endpoints),
        parameters: JSON.parse(row.parameters),
        returns: JSON.parse(row.returns),
        dependencies: JSON.parse(row.dependencies),
        required_permissions: JSON.parse(row.required_permissions),
        rate_limit: row.rate_limit ? JSON.parse(row.rate_limit) : undefined,
        metadata: JSON.parse(row.metadata),
      }));
    },

    async resolveCapabilities(
      required: string[],
      tenant_id: string,
      env: any
    ): Promise<Capability[]> {
      const capabilities: Capability[] = [];
      const processed = new Set<string>();

      const toProcess = [...required];
      while (toProcess.length > 0) {
        const req = toProcess.shift()!;
        if (processed.has(req)) continue;
        processed.add(req);

        const found = await this.findCapabilityFor(req, tenant_id, env);
        if (found.length > 0) {
          capabilities.push(found[0]);
          toProcess.push(...found[0].dependencies);
        }
      }

      return capabilities;
    },

    async checkCapabilityChain(capability_id: string, env: any): Promise<string[]> {
      const chain: string[] = [capability_id];
      const cap = await this.getCapability(capability_id, env);

      if (cap && cap.dependencies.length > 0) {
        for (const dep of cap.dependencies) {
          const depCap = await this.getCapability(dep, env);
          if (depCap) {
            chain.push(...(await this.checkCapabilityChain(dep, env)));
          }
        }
      }

      return [...new Set(chain)];
    },

    async getRegistryStats(env: any): Promise<any> {
      const capCount = await env.D1.prepare(
        `
        SELECT COUNT(*) as count, category, status
        FROM capabilities
        GROUP BY category, status
      `
      ).all();

      const serviceCount = await env.D1.prepare(
        `
        SELECT COUNT(*) as count, type, status
        FROM services
        GROUP BY type, status
      `
      ).all();

      return {
        total_capabilities: (capCount.results || []).reduce((sum: number) => sum + 1, 0),
        capabilities_by_type: capCount.results || [],
        total_services: (serviceCount.results || []).reduce((sum: number) => sum + 1, 0),
        services_by_type: serviceCount.results || [],
      };
    },
  };
}
