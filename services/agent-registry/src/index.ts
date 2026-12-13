/**
 * Agent Registry Worker
 *
 * Manages all agents in the SpineWorkspace ecosystem.
 * Provides API for agent registration, status, and operations.
 *
 * Zero-Trust Database Architecture:
 * - NO direct Supabase access or credentials.
 * - Reads are served from local edge D1 DB (`env.DB`).
 * - Writes are routed via fetch service binding to the consolidated `env.PIPELINE`.
 */

import {
  mergeStoredAgentConfig,
  parseSpineAgentContract,
  type SpineAgentContract,
} from "../../../packages/types/src/agent-contract";

interface Env {
  DB: D1Database;
  PIPELINE: Fetcher;
  REPO_ROOT?: string;
}

interface Agent {
  id: string;
  tenant_id: string;
  agent_id: string;
  agent_type: "governance" | "cognition" | "external" | "system" | "triage" | "twin" | "hermes";
  name: string;
  description: string;
  status: "active" | "inactive" | "maintenance";
  capabilities: string[];
  config: Record<string, any>;
  last_heartbeat: string;
  created_at: string;
  updated_at: string;
}

function seedContract(
  agent: {
    agent_id: string;
    description: string;
    capabilities: string[];
  },
  tenantId: string
): SpineAgentContract {
  return {
    agent_id: agent.agent_id,
    tenant_id: tenantId,
    owner_id: "platform",
    purpose: agent.description,
    allowed_scopes: ["work", "context", "personal", "role", "team", "org"],
    capability_grants: agent.capabilities,
    memory_namespace:
      tenantId === "default" ? `agent:${agent.agent_id}` : `agent:${tenantId}:${agent.agent_id}`,
    risk_policy: "governed-execution",
    lifecycle_status: "active",
    policy_version: "2026-11-13",
  };
}

function authorizedTenant(request: Request): string | null {
  const tenant = request.headers.get("x-tenant-id")?.trim();
  return tenant ? tenant : null;
}

function tenantRequired(headers: Record<string, string>): Response {
  return new Response(
    JSON.stringify({ error: "tenant_required", message: "x-tenant-id is required" }),
    { status: 400, headers }
  );
}

function tenantMismatch(headers: Record<string, string>): Response {
  return new Response(
    JSON.stringify({
      error: "tenant_mismatch",
      message: "Spine Agent contract tenant does not match x-tenant-id",
    }),
    { status: 403, headers }
  );
}

function mapAgentType(type: string): string {
  // Supabase check constraint accepts: 'governance', 'cognition', 'external', 'system'
  if (type === "triage") return "governance";
  if (type === "twin" || type === "hermes") return "cognition";
  return type; // e.g. system, external
}

// ─── Default Agents ────────────────────────────────────────────────────────

const DEFAULT_AGENTS: Omit<Agent, "id" | "tenant_id" | "created_at" | "updated_at">[] = [
  {
    agent_id: "triage-bot",
    agent_type: "triage",
    name: "Triage Bot",
    description: "External AI gateway. Sole writer to org_memory. Manages API keys.",
    status: "active",
    capabilities: [
      "read_org_memory",
      "write_org_memory",
      "classify_content",
      "manage_api_keys",
      "enforce_governance",
    ],
    config: {
      auto_approve_threshold: 0.85,
      classification_model: "gemini-pro",
      max_requests_per_minute: 100,
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "twin",
    agent_type: "twin",
    name: "Twin",
    description: "AI reasoning engine. Generates proposals, insights, and recommendations.",
    status: "active",
    capabilities: [
      "read_org_memory",
      "read_personal_memory",
      "read_conversational_memory",
      "generate_proposals",
      "generate_insights",
      "assemble_context",
    ],
    config: {
      model: "mimo-v2.5-pro",
      max_tokens: 4096,
      temperature: 0.7,
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "hermes",
    agent_type: "hermes",
    name: "Hermes",
    description: "Skill-based reasoning engine. Orchestrates skills and model routing.",
    status: "active",
    capabilities: ["read_org_memory", "skill_reasoning", "model_orchestration", "context_assembly"],
    config: {
      skill_registry_size: 148,
      loaded_skills: 116,
      model_routing: "adaptive",
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "system",
    agent_type: "system",
    name: "System Agent",
    description: "Internal system agent for automated tasks and maintenance.",
    status: "active",
    capabilities: ["read_org_memory", "write_org_memory", "system_maintenance", "health_checks"],
    config: {
      heartbeat_interval_ms: 30000,
      health_check_interval_ms: 60000,
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "context-assembly-agent",
    agent_type: "cognition",
    name: "Context Assembly Agent",
    description:
      "Compiles cross-tool context from Spine Fabric via local OmniRoute (http://localhost:20128/api/mcp/stream).",
    status: "active",
    capabilities: ["read_org_memory", "assemble_context", "omniroute_stream", "entity_signals"],
    config: {
      omniroute_mcp_stream: "http://localhost:20128/api/mcp/stream",
      omniroute_mcp_sse: "http://localhost:20128/api/mcp/sse",
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "code-refactor-agent",
    agent_type: "system",
    name: "Code Refactoring Agent",
    description:
      "Monorepo code auditing, TypeScript typing, and architectural alignment specialist.",
    status: "active",
    capabilities: ["code_audit", "typescript_verification", "architecture_alignment"],
    config: {
      target_workspace: ".",
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "governance-audit-agent",
    agent_type: "governance",
    name: "Governance Audit Agent",
    description:
      "Enforces 25 STOP-SHIP rules, Fortress DB logging, and EU AI Act compliance checks.",
    status: "active",
    capabilities: ["enforce_governance", "fortress_audit", "stop_ship_eval"],
    config: {
      fail_closed: true,
      strict_mode: true,
    },
    last_heartbeat: new Date().toISOString(),
  },
  {
    agent_id: "pipeline-reconciliation-agent",
    agent_type: "system",
    name: "Pipeline Reconciliation Agent",
    description:
      "Verifies source system write-backs, provider receipts, and async outbox reconciliation.",
    status: "active",
    capabilities: ["outbox_reconciliation", "provider_receipt_verify", "spine_sync"],
    config: {
      reconciliation_interval_ms: 10000,
    },
    last_heartbeat: new Date().toISOString(),
  },
];

// ─── Worker ────────────────────────────────────────────────────────────────

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS headers
    const headers = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers });
    }

    try {
      // Route to appropriate handler
      if (path === "/api/agents" && request.method === "GET") {
        return await handleListAgents(request, env, headers);
      }

      if (path === "/api/agents" && request.method === "POST") {
        return await handleRegisterAgent(request, env, headers);
      }

      if (path.match(/^\/api\/agents\/[^/]+$/) && request.method === "GET") {
        const agentId = path.split("/").pop()!;
        return await handleGetAgent(agentId, request, env, headers);
      }

      if (path.match(/^\/api\/agents\/[^/]+$/) && request.method === "PUT") {
        const agentId = path.split("/").pop()!;
        return await handleUpdateAgent(agentId, request, env, headers);
      }

      if (path.match(/^\/api\/agents\/[^/]+\/heartbeat$/) && request.method === "POST") {
        const agentId = path.split("/")[3];
        return await handleHeartbeat(agentId, request, env, headers);
      }

      if (path === "/api/agents/initialize" && request.method === "POST") {
        return await handleInitializeAgents(request, env, headers);
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), { status: 500, headers });
    }
  },
};

// ─── Handlers ──────────────────────────────────────────────────────────────

async function handleListAgents(
  request: Request,
  env: Env,
  headers: Record<string, string>
): Promise<Response> {
  const tenant = authorizedTenant(request);
  if (!tenant) return tenantRequired(headers);
  const { results } = await env.DB.prepare(
    "SELECT * FROM agent_registry WHERE tenant_id = ? ORDER BY created_at DESC"
  )
    .bind(tenant)
    .all();
  return new Response(JSON.stringify({ agents: results }), { headers });
}

async function handleRegisterAgent(
  request: Request,
  env: Env,
  headers: Record<string, string>
): Promise<Response> {
  const body = (await request.json()) as Partial<Agent> & { contract?: unknown };

  if (!body.agent_id || !body.agent_type || !body.name) {
    return new Response(JSON.stringify({ error: "agent_id, agent_type, and name are required" }), {
      status: 400,
      headers,
    });
  }

  const contract = parseSpineAgentContract(body.contract);
  if (!contract || contract.agent_id !== body.agent_id) {
    return new Response(
      JSON.stringify({ error: "agent_contract_required", message: "A Spine Agent contract is required" }),
      { status: 400, headers }
    );
  }

  const tenant = authorizedTenant(request);
  if (!tenant) return tenantRequired(headers);
  if (contract.tenant_id !== tenant) return tenantMismatch(headers);

  const duplicate = await env.DB.prepare(
    "SELECT id FROM agent_registry WHERE tenant_id = ? AND agent_id = ?"
  )
    .bind(tenant, body.agent_id)
    .first<{ id: string }>();
  if (duplicate) {
    return new Response(JSON.stringify({ error: "agent_exists", agent_id: body.agent_id }), {
      status: 409,
      headers,
    });
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const tid = tenant;
  const status = contract.lifecycle_status === "active" ? body.status || "active" : "inactive";
  const config = { ...(body.config || {}), spine_agent_contract: contract };

  const agentData = {
    id,
    tenant_id: tid,
    agent_id: body.agent_id,
    agent_type: mapAgentType(body.agent_type),
    name: body.name,
    description: body.description || "",
    status,
    capabilities: body.capabilities?.length ? body.capabilities : contract.capability_grants,
    config,
    last_heartbeat: now,
    created_at: now,
    updated_at: now,
  };

  // 1. Write to Supabase Spine via Pipeline service binding
  const pipelineRes = await env.PIPELINE.fetch("http://pipeline/v1/spine/agent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-tenant-id": tid,
    },
    body: JSON.stringify({
      tenant_id: tid,
      entities: [
        {
          entity_type: "agent",
          name: body.name,
          source: "system",
          source_id: id,
          data: agentData,
        },
      ],
    }),
  });

  if (!pipelineRes.ok) {
    const errText = await pipelineRes.text();
    throw new Error(`Pipeline registration write failed: ${errText}`);
  }

  // 2. Mirror/sync to D1 edge cache
  await env.DB.prepare(
    `INSERT INTO agent_registry (id, tenant_id, agent_id, agent_type, name, description, status, capabilities, config, last_heartbeat, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      tid,
      body.agent_id,
      body.agent_type,
      body.name,
      body.description || "",
      status,
      JSON.stringify(body.capabilities?.length ? body.capabilities : contract.capability_grants),
      JSON.stringify(config),
      now,
      now,
      now
    )
    .run();

  return new Response(
    JSON.stringify({
      id,
      agent_id: body.agent_id,
      status: "registered",
      lifecycle_status: contract.lifecycle_status,
      assignable: contract.lifecycle_status === "active" && status === "active",
    }),
    { status: 201, headers }
  );
}

async function handleGetAgent(
  agentId: string,
  request: Request,
  env: Env,
  headers: Record<string, string>
): Promise<Response> {
  const tenant = authorizedTenant(request);
  if (!tenant) return tenantRequired(headers);
  const { results } = await env.DB.prepare(
    "SELECT * FROM agent_registry WHERE tenant_id = ? AND agent_id = ? LIMIT 1"
  )
    .bind(tenant, agentId)
    .all();

  if (results.length === 0) {
    return new Response(JSON.stringify({ error: "Agent not found" }), { status: 404, headers });
  }
  return new Response(JSON.stringify({ agent: results[0] }), { headers });
}

async function handleUpdateAgent(
  agentId: string,
  request: Request,
  env: Env,
  headers: Record<string, string>
): Promise<Response> {
  const body = (await request.json()) as Partial<Agent> & { contract?: unknown };
  const now = new Date().toISOString();
  const nextContract = body.contract === undefined ? null : parseSpineAgentContract(body.contract);
  if (body.contract !== undefined && (!nextContract || nextContract.agent_id !== agentId)) {
    return new Response(
      JSON.stringify({ error: "agent_contract_invalid", message: "Spine Agent contract does not match this agent" }),
      { status: 400, headers }
    );
  }
  if (nextContract && nextContract.lifecycle_status !== "active") {
    body.status = "inactive";
  }

  const tenant = authorizedTenant(request);
  if (!tenant) return tenantRequired(headers);
  if (nextContract && nextContract.tenant_id !== tenant) return tenantMismatch(headers);

  const existing = await env.DB.prepare(
    "SELECT id, tenant_id, name, agent_type, config FROM agent_registry WHERE tenant_id = ? AND agent_id = ?"
  )
    .bind(tenant, agentId)
    .first<{ id: string; tenant_id: string; name: string; agent_type: string; config?: string | null }>();

  if (!existing) {
    return new Response(JSON.stringify({ error: "Agent not found" }), { status: 404, headers });
  }
  if (nextContract) {
    body.config = mergeStoredAgentConfig(existing.config, body.config, nextContract);
  }

  const id = existing.id;
  const tid = tenant;

  // 1. Update Supabase via Pipeline
  const updateData: Record<string, any> = {
    id,
    tenant_id: tid,
    agent_id: agentId,
    updated_at: now,
  };
  if (body.name) updateData.name = body.name;
  if (body.description !== undefined) updateData.description = body.description;
  if (body.status) updateData.status = body.status;
  if (body.capabilities) updateData.capabilities = body.capabilities;
  if (body.config) updateData.config = body.config;

  const pipelineRes = await env.PIPELINE.fetch("http://pipeline/v1/spine/agent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-tenant-id": tid,
    },
    body: JSON.stringify({
      tenant_id: tid,
      entities: [
        {
          entity_type: "agent",
          name: body.name || existing.name,
          source: "system",
          source_id: id,
          data: updateData,
        },
      ],
    }),
  });

  if (!pipelineRes.ok) {
    console.error(`[AgentRegistry] Pipeline update write failed: ${await pipelineRes.text()}`);
  }

  // 2. Update D1
  const updates: string[] = [];
  const values: any[] = [];

  if (body.name) {
    updates.push("name = ?");
    values.push(body.name);
  }
  if (body.description !== undefined) {
    updates.push("description = ?");
    values.push(body.description);
  }
  if (body.status) {
    updates.push("status = ?");
    values.push(body.status);
  }
  if (body.capabilities) {
    updates.push("capabilities = ?");
    values.push(JSON.stringify(body.capabilities));
  }
  if (body.config) {
    updates.push("config = ?");
    values.push(JSON.stringify(body.config));
  }

  updates.push("updated_at = ?");
  values.push(now);
  values.push(id);
  values.push(tid);

  await env.DB.prepare(
    `UPDATE agent_registry SET ${updates.join(", ")} WHERE id = ? AND tenant_id = ?`
  )
    .bind(...values)
    .run();

  return new Response(JSON.stringify({ agent_id: agentId, status: "updated" }), { headers });
}

async function handleHeartbeat(
  agentId: string,
  request: Request,
  env: Env,
  headers: Record<string, string>
): Promise<Response> {
  const tenant = authorizedTenant(request);
  if (!tenant) return tenantRequired(headers);
  const now = new Date().toISOString();

  const existing = await env.DB.prepare(
    "SELECT id, tenant_id, name, agent_type FROM agent_registry WHERE tenant_id = ? AND agent_id = ?"
  )
    .bind(tenant, agentId)
    .first<{ id: string; tenant_id: string; name: string; agent_type: string }>();

  if (!existing) {
    return new Response(JSON.stringify({ error: "Agent not found" }), { status: 404, headers });
  }

  const id = existing.id;
  const tid = tenant;

  // 1. Heartbeat to Supabase via Pipeline
  const pipelineRes = await env.PIPELINE.fetch("http://pipeline/v1/spine/agent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-tenant-id": tid,
    },
    body: JSON.stringify({
      tenant_id: tid,
      entities: [
        {
          entity_type: "agent",
          name: existing.name,
          source: "system",
          source_id: id,
          data: {
            id,
            tenant_id: tid,
            agent_id: agentId,
            agent_type: existing.agent_type,
            last_heartbeat: now,
            updated_at: now,
          },
        },
      ],
    }),
  });

  if (!pipelineRes.ok) {
    console.error(`[AgentRegistry] Pipeline heartbeat failed: ${await pipelineRes.text()}`);
  }

  // 2. Update D1
  await env.DB.prepare(
    "UPDATE agent_registry SET last_heartbeat = ?, updated_at = ? WHERE id = ? AND tenant_id = ?"
  )
    .bind(now, now, id, tid)
    .run();

  return new Response(JSON.stringify({ agent_id: agentId, last_heartbeat: now }), { headers });
}

async function handleInitializeAgents(
  request: Request,
  env: Env,
  headers: Record<string, string>
): Promise<Response> {
  const tenant = authorizedTenant(request);
  if (!tenant) return tenantRequired(headers);
  const now = new Date().toISOString();
  const results: string[] = [];

  for (const agent of DEFAULT_AGENTS) {
    const config = {
      ...(agent.agent_id === "code-refactor-agent"
        ? { ...agent.config, target_workspace: env.REPO_ROOT || "." }
        : agent.config),
      spine_agent_contract: seedContract(agent, tenant),
    };
    const existing = await env.DB.prepare(
      "SELECT id FROM agent_registry WHERE tenant_id = ? AND agent_id = ?"
    )
      .bind(tenant, agent.agent_id)
      .first<{ id: string }>();

    if (!existing) {
      const id = crypto.randomUUID();
      const tid = tenant;
      const agentData = {
        id,
        tenant_id: tid,
        agent_id: agent.agent_id,
        agent_type: mapAgentType(agent.agent_type),
        name: agent.name,
        description: agent.description,
        status: agent.status,
        capabilities: agent.capabilities,
        config,
        last_heartbeat: now,
        created_at: now,
        updated_at: now,
      };

      // 2. Write to Supabase via Pipeline
      try {
        const pipelineRes = await env.PIPELINE.fetch("http://pipeline/v1/spine/agent", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-tenant-id": tid,
          },
          body: JSON.stringify({
            tenant_id: tid,
            entities: [
              {
                entity_type: "agent",
                name: agent.name,
                source: "system",
                source_id: id,
                data: agentData,
              },
            ],
          }),
        });

        if (!pipelineRes.ok) {
          console.error(
            `[AgentRegistry] Pipeline init write failed for ${agent.name}: ${await pipelineRes.text()}`
          );
        }
      } catch (err: any) {
        console.error(
          `[AgentRegistry] Pipeline init request failed for ${agent.name}: ${err.message}`
        );
      }

      // 3. Seed in D1
      await env.DB.prepare(
        `INSERT INTO agent_registry (id, tenant_id, agent_id, agent_type, name, description, status, capabilities, config, last_heartbeat, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          id,
          tid,
          agent.agent_id,
          agent.agent_type,
          agent.name,
          agent.description,
          agent.status,
          JSON.stringify(agent.capabilities),
          JSON.stringify(config),
          now,
          now,
          now
        )
        .run();
      results.push(`Registered: ${agent.name}`);
    } else {
      results.push(`Exists: ${agent.name}`);
    }
  }

  return new Response(JSON.stringify({ message: "Agents initialized", results }), { headers });
}
