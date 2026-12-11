/**
 * Shared MCP Configuration Registry
 *
 * Per-project MCP configs that resolve dependencies with:
 * - Cloudflare (D1, KV, R2, Queues, Durable Objects)
 * - Neon (Postgres)
 * - Agent Memory
 * - Gateway
 * - Spine
 *
 * Each project gets its own MCP pool configuration.
 * Development tenant (us) uses dev pool.
 * Customer Zero tenant uses production pool.
 */

// ─── Cloudflare Bindings ───────────────────────────────────────────────────

export interface CloudflareBindings {
  // D1 Databases
  D1?: {
    DATABASE_URL?: string;
    DATABASE_AUTH_TOKEN?: string;
    CACHE_DB?: string;
    CANONICAL_SPINE_DB?: string;
    CONNECTOR_CATALOG_DB?: string;
    MARKETPLACE_INSTALLATIONS_DB?: string;
    AGENT_MEMORY_DB?: string;
  };

  // KV Namespaces
  KV?: {
    CACHE?: string;
    SIGNAL_CACHE?: string;
    METRICS?: string;
    AGENT_CTX?: string;
  };

  // R2 Buckets
  R2?: {
    SPINE_STORAGE?: string;
    KNOWLEDGE_STORAGE?: string;
    ASSETS_STORAGE?: string;
  };

  // Queues
  QUEUES?: {
    PIPELINE_QUEUE?: string;
    KNOWLEDGE_QUEUE?: string;
    ACCELERATOR_QUEUE?: string;
    INTELLIGENCE_QUEUE?: string;
    DLQ_QUEUE?: string;
    SIGNAL_QUEUE?: string;
    MEMORY_PROMOTE?: string;
  };

  // Durable Objects
  DO?: {
    AGENT_RUNTIME?: string;
    TWILIGHT_CACHE?: string;
  };

  // Workers (Service Bindings)
  WORKERS?: {
    GATEWAY?: string;
    SPINE?: string;
    PIPELINE?: string;
    MCP_CONNECTOR?: string;
    MARKETPLACE_INSTALLATION?: string;
  };
}

// ─── Neon Configuration ────────────────────────────────────────────────────

export interface NeonConfig {
  DATABASE_URL: string;
  DATABASE_AUTH_TOKEN?: string;
  SSL_MODE?: "require" | "prefer" | "disable";
  POOL_SIZE?: number;
  STATEMENT_CACHE?: boolean;
}

// ─── Agent Memory Configuration ────────────────────────────────────────────

export interface AgentMemoryConfig {
  // D1 backing
  AGENT_MEMORY_DB: string;

  // KV caching
  AGENT_CTX_KV: string;

  // Scopes
  SCOPES: ("user" | "team" | "organization" | "tenant")[];

  // TTL
  DEFAULT_TTL_SECONDS: number;
  MAX_TTL_SECONDS: number;
}

// ─── Gateway Configuration ─────────────────────────────────────────────────

export interface GatewayConfig {
  GATEWAY_URL: string;
  GATEWAY_SECRET?: string;
  SYNC_SECRET?: string;
  SERVICE_SECRET?: string;
}

// ─── Spine Configuration ───────────────────────────────────────────────────

export interface SpineConfig {
  // Canonical Spine (Neon)
  CANONICAL_DB: string;

  // Cache (D1)
  CACHE_DB: string;

  // Storage (R2)
  STORAGE: string;

  // Encryption
  ENCRYPTION_KEY: string;
}

// ─── Tenant MCP Pool Configuration ─────────────────────────────────────────

export interface TenantMCPConfig {
  tenant_id: string;
  project_id: string;

  // Cloudflare
  cloudflare: CloudflareBindings;

  // Neon
  neon: NeonConfig;

  // Agent Memory
  agent_memory: AgentMemoryConfig;

  // Gateway
  gateway: GatewayConfig;

  // Spine
  spine: SpineConfig;

  // MCP Pool (tenant-scoped, not generic)
  mcp_pool: {
    max_connections: number;
    timeout_ms: number;
    retry_attempts: number;
    health_check_interval_ms: number;
  };

  // Profile
  profile: "development" | "customer-zero" | "production" | "staging";
}

/**
 * MCP Pool Configuration
 *
 * Each tenant gets their own MCP pool.
 * Development MCP = MCP Pool under dev tenant_id.
 * Customer Zero MCP = MCP Pool under CZ tenant_id.
 *
 * The MCP pool is tenant-scoped, not generic.
 */

// ─── Project Configurations ────────────────────────────────────────────────

export const PROJECT_CONFIGS: Record<string, TenantMCPConfig> = {
  // Development tenant (us)
  development: {
    tenant_id: "spineworkspace-dev",
    project_id: "iw-dev",

    cloudflare: {
      D1: {
        CACHE_DB: "spineworkspace-cache-dev",
        CANONICAL_SPINE_DB: "spineworkspace-spine-dev",
        CONNECTOR_CATALOG_DB: "spineworkspace-connector-catalog-dev",
        MARKETPLACE_INSTALLATIONS_DB: "spineworkspace-marketplace-dev",
        AGENT_MEMORY_DB: "spineworkspace-agent-memory-dev",
      },
      KV: {
        CACHE: "spineworkspace-cache-dev",
        SIGNAL_CACHE: "spineworkspace-signal-cache-dev",
        METRICS: "spineworkspace-metrics-dev",
        AGENT_CTX: "spineworkspace-agent-ctx-dev",
      },
      R2: {
        SPINE_STORAGE: "spineworkspace-spine-storage-dev",
        KNOWLEDGE_STORAGE: "spineworkspace-knowledge-dev",
        ASSETS_STORAGE: "spineworkspace-assets-dev",
      },
      QUEUES: {
        PIPELINE_QUEUE: "spineworkspace-pipeline-dev",
        KNOWLEDGE_QUEUE: "spineworkspace-knowledge-dev",
        ACCELERATOR_QUEUE: "spineworkspace-accelerator-dev",
        INTELLIGENCE_QUEUE: "spineworkspace-intelligence-dev",
        DLQ_QUEUE: "spineworkspace-dlq-dev",
        SIGNAL_QUEUE: "spineworkspace-signal-dev",
        MEMORY_PROMOTE: "spineworkspace-memory-promote-dev",
      },
      DO: {
        AGENT_RUNTIME: "spineworkspace-agent-runtime-dev",
        TWILIGHT_CACHE: "spineworkspace-twilight-cache-dev",
      },
      WORKERS: {
        GATEWAY: "spineworkspace-gateway-dev",
        SPINE: "spineworkspace-spine-dev",
        PIPELINE: "spineworkspace-pipeline-dev",
        MCP_CONNECTOR: "spineworkspace-mcp-connector-dev",
        MARKETPLACE_INSTALLATION: "spineworkspace-marketplace-dev",
      },
    },

    neon: {
      DATABASE_URL: "${NEON_DATABASE_URL_DEV}",
      DATABASE_AUTH_TOKEN: "${NEON_AUTH_TOKEN_DEV}",
      SSL_MODE: "require",
      POOL_SIZE: 5,
    },

    agent_memory: {
      AGENT_MEMORY_DB: "spineworkspace-agent-memory-dev",
      AGENT_CTX_KV: "spineworkspace-agent-ctx-dev",
      SCOPES: ["user", "team", "organization"],
      DEFAULT_TTL_SECONDS: 300,
      MAX_TTL_SECONDS: 3600,
    },

    gateway: {
      GATEWAY_URL: "https://gateway-dev.spineworkspace.com",
      GATEWAY_SECRET: "${GATEWAY_SECRET_DEV}",
      SYNC_SECRET: "${SYNC_SECRET_DEV}",
      SERVICE_SECRET: "${SERVICE_SECRET_DEV}",
    },

    spine: {
      CANONICAL_DB: "${NEON_DATABASE_URL_DEV}",
      CACHE_DB: "spineworkspace-cache-dev",
      STORAGE: "spineworkspace-spine-storage-dev",
      ENCRYPTION_KEY: "${SPINE_ENCRYPTION_KEY_DEV}",
    },

    mcp_pool: {
      max_connections: 10,
      timeout_ms: 30000,
      retry_attempts: 3,
      health_check_interval_ms: 10000,
    },

    profile: "development",
  },

  // Customer Zero tenant (production customer)
  "customer-zero": {
    tenant_id: "iw-customer-zero",
    project_id: "iw-cz",

    cloudflare: {
      D1: {
        CACHE_DB: "spineworkspace-cache-cz",
        CANONICAL_SPINE_DB: "spineworkspace-spine-cz",
        CONNECTOR_CATALOG_DB: "spineworkspace-connector-catalog-cz",
        MARKETPLACE_INSTALLATIONS_DB: "spineworkspace-marketplace-cz",
        AGENT_MEMORY_DB: "spineworkspace-agent-memory-cz",
      },
      KV: {
        CACHE: "spineworkspace-cache-cz",
        SIGNAL_CACHE: "spineworkspace-signal-cache-cz",
        METRICS: "spineworkspace-metrics-cz",
        AGENT_CTX: "spineworkspace-agent-ctx-cz",
      },
      R2: {
        SPINE_STORAGE: "spineworkspace-spine-storage-cz",
        KNOWLEDGE_STORAGE: "spineworkspace-knowledge-cz",
        ASSETS_STORAGE: "spineworkspace-assets-cz",
      },
      QUEUES: {
        PIPELINE_QUEUE: "spineworkspace-pipeline-cz",
        KNOWLEDGE_QUEUE: "spineworkspace-knowledge-cz",
        ACCELERATOR_QUEUE: "spineworkspace-accelerator-cz",
        INTELLIGENCE_QUEUE: "spineworkspace-intelligence-cz",
        DLQ_QUEUE: "spineworkspace-dlq-cz",
        SIGNAL_QUEUE: "spineworkspace-signal-cz",
        MEMORY_PROMOTE: "spineworkspace-memory-promote-cz",
      },
      DO: {
        AGENT_RUNTIME: "spineworkspace-agent-runtime-cz",
        TWILIGHT_CACHE: "spineworkspace-twilight-cache-cz",
      },
      WORKERS: {
        GATEWAY: "spineworkspace-gateway-cz",
        SPINE: "spineworkspace-spine-cz",
        PIPELINE: "spineworkspace-pipeline-cz",
        MCP_CONNECTOR: "spineworkspace-mcp-connector-cz",
        MARKETPLACE_INSTALLATION: "spineworkspace-marketplace-cz",
      },
    },

    neon: {
      DATABASE_URL: "${NEON_DATABASE_URL_CZ}",
      DATABASE_AUTH_TOKEN: "${NEON_AUTH_TOKEN_CZ}",
      SSL_MODE: "require",
      POOL_SIZE: 20,
    },

    agent_memory: {
      AGENT_MEMORY_DB: "spineworkspace-agent-memory-cz",
      AGENT_CTX_KV: "spineworkspace-agent-ctx-cz",
      SCOPES: ["user", "team", "organization", "tenant"],
      DEFAULT_TTL_SECONDS: 600,
      MAX_TTL_SECONDS: 86400,
    },

    gateway: {
      GATEWAY_URL: "https://gateway.spineworkspace.com",
      GATEWAY_SECRET: "${GATEWAY_SECRET_CZ}",
      SYNC_SECRET: "${SYNC_SECRET_CZ}",
      SERVICE_SECRET: "${SERVICE_SECRET_CZ}",
    },

    spine: {
      CANONICAL_DB: "${NEON_DATABASE_URL_CZ}",
      CACHE_DB: "spineworkspace-cache-cz",
      STORAGE: "spineworkspace-spine-storage-cz",
      ENCRYPTION_KEY: "${SPINE_ENCRYPTION_KEY_CZ}",
    },

    mcp_pool: {
      max_connections: 50,
      timeout_ms: 30000,
      retry_attempts: 3,
      health_check_interval_ms: 5000,
    },

    profile: "customer-zero",
  },
};

// ─── Helper Functions ──────────────────────────────────────────────────────

/**
 * Get project configuration by tenant ID
 */
export function getProjectConfig(tenantId: string): TenantMCPConfig | undefined {
  return Object.values(PROJECT_CONFIGS).find((config) => config.tenant_id === tenantId);
}

/**
 * Get project configuration by project ID
 */
export function getProjectConfigByProjectId(projectId: string): TenantMCPConfig | undefined {
  return PROJECT_CONFIGS[projectId];
}

/**
 * List all project configurations
 */
export function listProjectConfigs(): TenantMCPConfig[] {
  return Object.values(PROJECT_CONFIGS);
}

/**
 * Get Cloudflare bindings for a tenant
 */
export function getCloudflareBindings(tenantId: string): CloudflareBindings | undefined {
  return getProjectConfig(tenantId)?.cloudflare;
}

/**
 * Get Neon config for a tenant
 */
export function getNeonConfig(tenantId: string): NeonConfig | undefined {
  return getProjectConfig(tenantId)?.neon;
}

/**
 * Get Agent Memory config for a tenant
 */
export function getAgentMemoryConfig(tenantId: string): AgentMemoryConfig | undefined {
  return getProjectConfig(tenantId)?.agent_memory;
}

/**
 * Get Gateway config for a tenant
 */
export function getGatewayConfig(tenantId: string): GatewayConfig | undefined {
  return getProjectConfig(tenantId)?.gateway;
}

/**
 * Get Spine config for a tenant
 */
export function getSpineConfig(tenantId: string): SpineConfig | undefined {
  return getProjectConfig(tenantId)?.spine;
}
