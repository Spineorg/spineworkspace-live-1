/**
 * spinetools-mcp — tool dispatch.
 *
 * Single dispatch table shared by the MCP surface (/mcp tools/call) and the
 * REST compatibility surface (/api/*) consumed by the existing agent-facing
 * iw-mcppool bridge.
 *
 * Every handler resolves against REAL backing services via service bindings,
 * scoped by the caller's tenant. spine_context is the primary tool — it
 * assembles the canonical ActiveContextBundle via context-fetch.
 */

import type { SpineRequestContext } from "../gateway/request-context";
import { assembleSpineContext, type ServiceBinding } from "../fabric/context";

export interface ToolBindings {
  SPINE?: ServiceBinding;
  GATEWAY?: ServiceBinding;
  KNOWLEDGE?: ServiceBinding;
  CONTINUITY?: ServiceBinding;
  TWIN?: ServiceBinding;
  SIGNALS?: ServiceBinding;
  WORKFLOW?: ServiceBinding;
  GOVERN?: ServiceBinding;
  INTELLIGENCE?: ServiceBinding;
  CONNECTOR?: ServiceBinding;
  HERMES?: ServiceBinding;
  AGENT_REGISTRY?: ServiceBinding;
  CONTEXT_FETCH?: ServiceBinding;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
  CONTEXT_FETCH_ASSERTION_SECRET?: string;
  AI?: Ai;
  VECTORIZE_INDEX?: VectorizeIndex;
  AI_SEARCH?: AutoRAG;
  AI_GATEWAY_ID?: string;
}

type Args = Record<string, unknown>;
type ToolResult = Record<string, unknown>;

// ─── Internal fetch helper ───────────────────────────────────────────────────

function internalHeaders(
  principal: SpineRequestContext,
  env: ToolBindings
): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    "x-tenant-id": principal.tenantId,
    "x-user-id": principal.userId,
    "x-request-id": principal.requestId,
    "x-workspace-id": principal.orgId || principal.tenantId,
    "x-actor-id": principal.userId,
    "x-actor-type": principal.authMethod === "service_token" ? "service" : "human",
    "x-actor-roles": principal.roles?.join(",") || "user",
    "x-actor-permissions": principal.permissions?.join(",") || "",
  };
  if (principal.workId) h["x-work-id"] = principal.workId;
  if (principal.accountId) h["x-account-id"] = principal.accountId;
  if (env.GATEWAY_CONNECTOR_AUTH_SECRET) {
    h["cf-worker"] = "spine-mcp-gateway";
    h["x-iw-gateway-auth"] = env.GATEWAY_CONNECTOR_AUTH_SECRET;
    h["x-service-secret"] = env.GATEWAY_CONNECTOR_AUTH_SECRET;
  }
  return h;
}

async function svc(
  binding: ServiceBinding | undefined,
  name: string,
  method: string,
  path: string,
  principal: SpineRequestContext,
  env: ToolBindings,
  body?: unknown
): Promise<ToolResult> {
  if (!binding) return { error: `${name} binding unavailable` };
  const res = await binding.fetch(
    new Request(`https://${name.toLowerCase()}.internal${path}`, {
      method,
      headers: internalHeaders(principal, env),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  );
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 4000) };
  }
  if (!res.ok) {
    return { error: `${name} ${res.status} :: ${JSON.stringify(data).slice(0, 500)}` };
  }
  return data as ToolResult;
}

/** Deterministic UUID from a tenant slug — knowledge ingest requires uuid ids. */
async function uuidFromString(input: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input))
  );
  digest[6] = (digest[6] & 0x0f) | 0x50; // version 5-style
  digest[8] = (digest[8] & 0x3f) | 0x80; // variant
  const hex = [...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
const str = (v: unknown) => (typeof v === "string" && v.length ? v : undefined);

// ─── Tool dispatch ───────────────────────────────────────────────────────────

const MUTATING_TOOLS = new Set([
  "spine_kb_write",
  "iw_kb_write",
  "spine_memory_write",
  "iw_memory_write",
  "store_in_spine",
  "iw_store_in_spine",
  "govern_decide",
  "iw_govern_decide",
  "work_step_execute",
  "task_execute",
]);

export async function dispatchTool(
  name: string,
  args: Args,
  principal: SpineRequestContext,
  env: ToolBindings
): Promise<ToolResult> {
  if (principal.profile === "external" && MUTATING_TOOLS.has(name)) {
    return {
      error: `Forbidden: profile 'external' is read-only. Mutation tool '${name}' is disallowed.`,
      status: "forbidden",
    };
  }

  switch (name) {
    // ── Context (primary — canonical ActiveContextBundle) ──
    case "spine_context": {
      return assembleSpineContext(principal, args as any, env);
    }

    // ── Knowledge Bank ──
    case "spine_kb_search":
    case "iw_kb_search": {
      const r = await svc(env.KNOWLEDGE, "KNOWLEDGE", "POST", "/knowledge/search", principal, env, {
        query: args.query,
        top_k: num(args.limit, 10),
        type: "semantic",
        source_types: args.topics,
        include_metadata: true,
      });
      const results = (r as any)?.data?.results ?? (r as any)?.results;
      if (r.error) return r;
      return {
        results: (results ?? []).map((x: any) => ({
          id: x.chunk_id ?? x.id,
          title: x.metadata?.title ?? x.title ?? x.document_id,
          topics: x.metadata?.topics ?? [],
          excerpt: x.content?.slice(0, 500) ?? x.excerpt,
          score: x.score,
        })),
      };
    }
    case "spine_kb_list_recent":
    case "iw_kb_list_recent": {
      const r = await svc(
        env.SPINE,
        "SPINE",
        "GET",
        `/api/v1/spine/knowledge?limit=${num(args.limit, 10)}`,
        principal,
        env
      );
      if (r.error) return r;
      const rows = (r as any).data ?? [];
      return {
        items: rows.map((d: any) => ({
          id: d.id ?? d.canonical_id,
          title: d.name ?? d.title,
          topics: d.metadata?.topics ?? [],
          updated_at: d.updated_at ?? d.created_at,
        })),
      };
    }
    case "spine_kb_get":
    case "iw_kb_get": {
      const r = await svc(
        env.KNOWLEDGE,
        "KNOWLEDGE",
        "GET",
        "/v1/knowledge/documents",
        principal,
        env
      );
      if (r.error) return r;
      const doc = ((r as any).data ?? []).find((d: any) => d.id === args.article_id);
      if (!doc) return { error: `article not found: ${args.article_id}` };
      return {
        title: doc.title,
        content_md:
          doc.metadata?.content_md ??
          doc.metadata?.content ??
          "(metadata only — full body not exposed by document list)",
        topics: doc.metadata?.topics ?? [],
        tags: doc.metadata?.tags ?? [],
        updated_at: doc.created_at,
      };
    }
    case "spine_kb_write":
    case "iw_kb_write": {
      return svc(env.KNOWLEDGE, "KNOWLEDGE", "POST", "/v1/knowledge/ingest", principal, env, {
        tenant_id: await uuidFromString(principal.tenantId),
        file_id: crypto.randomUUID(),
        doc_type: "technical_manual",
        name: args.title,
        content: args.content_md,
      });
    }

    // ── Memory ──
    case "spine_memory_read":
    case "iw_memory_read": {
      if (str(args.session_id)) {
        const r = await svc(
          env.CONTINUITY,
          "CONTINUITY",
          "GET",
          `/v1/continuity/sessions/${encodeURIComponent(String(args.session_id))}`,
          principal,
          env
        );
        if (r.error) return r;
        const events = (r as any).data?.events ?? (r as any).events ?? [];
        return {
          items: events.map((e: any) => ({
            id: e.id,
            role: e.metadata?.role ?? "assistant",
            content: typeof e.content === "string" ? e.content : JSON.stringify(e.content),
            session_id: e.session_id,
            created_at: e.created_at,
            metadata: e.metadata,
          })),
        };
      }
      const r = await svc(
        env.CONTINUITY,
        "CONTINUITY",
        "GET",
        `/v1/continuity/sessions?limit=${num(args.limit, 20)}`,
        principal,
        env
      );
      if (r.error) return r;
      const sessions = (r as any).data?.sessions ?? (r as any).sessions ?? (r as any).data ?? [];
      return {
        items: (Array.isArray(sessions) ? sessions : []).map((s: any) => ({
          id: s.id,
          role: "system",
          content: `Session ${s.id} — ${s.event_count ?? 0} events, status ${s.status ?? "?"}`,
          session_id: s.id,
          created_at: s.started_at ?? s.created_at,
          metadata: s.metadata,
        })),
      };
    }
    case "spine_memory_write":
    case "iw_memory_write": {
      const r = await svc(
        env.CONTINUITY,
        "CONTINUITY",
        "POST",
        "/v1/continuity/events",
        principal,
        env,
        {
          session_id: args.session_id,
          type: "cognition.event",
          user_id: str(args.user_id) ?? principal.userId,
          account_id: principal.accountId,
          content: { role: args.role ?? "assistant", text: args.content },
          source: "spinetools-mcp",
          metadata: { role: args.role ?? "assistant", ...(args.metadata as object) },
        }
      );
      if (r.error) return r;
      const ev = (r as any).data?.event ?? (r as any).data ?? r;
      return { id: ev.id ?? ev.event_id, created_at: ev.created_at };
    }
    case "spine_org_memory_search":
    case "iw_org_memory_search": {
      const r = await svc(
        env.KNOWLEDGE,
        "KNOWLEDGE",
        "GET",
        `/v1/memories?limit=${num(args.limit, 10)}`,
        principal,
        env
      );
      if (r.error) return r;
      const q = String(args.query ?? "").toLowerCase();
      let items = ((r as any).memories ?? []).map((m: any) => ({
        id: m.id,
        content: m.content,
        category: m.memory_type,
        confidence: m.confidence,
        created_at: m.created_at,
      }));
      if (q) items = items.filter((m: any) => m.content?.toLowerCase().includes(q));
      if (str(args.category)) items = items.filter((m: any) => m.category === args.category);
      return { items };
    }
    case "spine_proposal_list":
    case "iw_proposal_list": {
      // Canonical proposals surface: INTELLIGENCE /v1/proposals (governApp)
      // — the governed_proposals D1 store, NOT the Slack triage bot.
      const statusArg = str(args.status);
      const statusParam =
        !statusArg || statusArg === "all"
          ? ""
          : `&status=${encodeURIComponent(statusArg === "pending" ? "pending_review" : statusArg)}`;
      const r = await svc(
        env.INTELLIGENCE,
        "INTELLIGENCE",
        "GET",
        `/v1/proposals?limit=${num(args.limit, 20)}${statusParam}`,
        principal,
        env
      );
      if (r.error) return r;
      const rows = Array.isArray((r as any).data) ? (r as any).data : [];
      return {
        proposals: rows.map((t: any) => ({
          id: t.id,
          content_type: t.originating_entity_type ?? t.action_type,
          title: t.action_description?.slice?.(0, 120) ?? t.id,
          confidence: t.confidence,
          governance_state: t.status ?? "pending_review",
          created_at: t.created_at,
        })),
      };
    }
    case "spine_signal_list":
    case "iw_signal_list": {
      const r = await svc(
        env.SIGNALS,
        "SIGNALS",
        "GET",
        `/signals/list?tenant_id=${encodeURIComponent(principal.tenantId)}&limit=${num(args.limit, 20)}`,
        principal,
        env
      );
      if (r.error) return r;
      const rows = Array.isArray(r) ? r : ((r as any).signals ?? (r as any).data ?? []);
      return {
        signals: (Array.isArray(rows) ? rows : []).map((s: any) => ({
          id: s.id,
          type: s.signal_type ?? s.type,
          title: s.title ?? s.name,
          severity: s.severity,
          confidence: s.confidence,
          body: s.body ?? s.description,
          status: s.status ?? "pending_review",
        })),
      };
    }

    // ── Spine entities ──
    case "spine_entity_get":
    case "iw_spine_entity_get": {
      // entity360 first (richest projection), then fall back to entity scan.
      const e360 = await svc(
        env.SPINE,
        "SPINE",
        "GET",
        `/api/v1/spine/operational/entity360/${encodeURIComponent(String(args.entity_id))}`,
        principal,
        env
      );
      if (!e360.error) return e360;
      const r = await svc(
        env.SPINE,
        "SPINE",
        "GET",
        `/api/v1/spine/entities?limit=100${str(args.entity_type) ? `&type=${encodeURIComponent(String(args.entity_type))}` : ""}`,
        principal,
        env
      );
      if (r.error) return r;
      const entity = ((r as any).data ?? []).find(
        (e: any) => e.canonical_id === args.entity_id || e.id === args.entity_id
      );
      if (!entity) return { error: `entity not found: ${args.entity_id}` };
      return {
        id: entity.canonical_id,
        entity_type: entity.entity_type,
        metadata: entity.metadata,
        payload: entity.data,
        created_at: entity.valid_from,
        updated_at: entity.valid_from,
      };
    }
    case "spine_entity_list":
    case "iw_spine_entity_list": {
      const limit = num(args.limit, 20);
      const offset = num(args.offset, 0);
      const r = await svc(
        env.SPINE,
        "SPINE",
        "GET",
        `/api/v1/spine/entities?type=${encodeURIComponent(String(args.entity_type))}&limit=${limit + offset}`,
        principal,
        env
      );
      if (r.error) return r;
      const all = (r as any).data ?? [];
      return {
        entities: all.slice(offset, offset + limit).map((e: any) => ({
          id: e.canonical_id,
          entity_type: e.entity_type,
          metadata: e.metadata,
          payload: args.include_payload === false ? undefined : e.data,
          created_at: e.valid_from,
          updated_at: e.valid_from,
        })),
        count: all.length,
      };
    }
    case "spine_entity_search":
    case "iw_spine_entity_search": {
      const r = await svc(
        env.SPINE,
        "SPINE",
        "GET",
        `/api/v1/spine/entities?limit=100${str(args.entity_type) ? `&type=${encodeURIComponent(String(args.entity_type))}` : ""}`,
        principal,
        env
      );
      if (r.error) return r;
      const q = String(args.query ?? "").toLowerCase();
      const scored = ((r as any).data ?? [])
        .map((e: any) => {
          const hay = `${e.name ?? ""} ${JSON.stringify(e.data ?? {})}`.toLowerCase();
          let score = 0;
          for (const term of q.split(/\s+/)) if (term && hay.includes(term)) score++;
          return { e, score };
        })
        .filter((x: any) => x.score > 0)
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, num(args.limit, 10));
      return {
        entities: scored.map(({ e, score }: any) => ({
          id: e.canonical_id,
          entity_type: e.entity_type,
          metadata: e.metadata,
          payload: args.include_payload === false ? undefined : e.data,
          score,
          updated_at: e.valid_from,
        })),
      };
    }
    case "spine_semantic_search":
    case "iw_semantic_search": {
      const r = await svc(env.KNOWLEDGE, "KNOWLEDGE", "POST", "/knowledge/search", principal, env, {
        query: args.query,
        top_k: num(args.limit, 10),
        type: "semantic",
        entity_type: str(args.entity_type),
        include_metadata: true,
      });
      if (r.error) return r;
      const results = (r as any)?.data?.results ?? (r as any)?.results ?? [];
      return {
        results: results.map((x: any) => ({
          source: x.source_type ?? "knowledge",
          id: x.chunk_id ?? x.id,
          title: x.metadata?.title ?? x.title,
          excerpt: x.content?.slice(0, 300),
          payload: x.metadata,
          score: x.score,
        })),
      };
    }

    // ── Twin ──
    case "spine_twin_chat":
    case "iw_twin_chat": {
      const r = await svc(env.TWIN, "TWIN", "POST", "/v1/chat/completions", principal, env, {
        messages: [{ role: "user", content: args.message }],
        stream: false,
      });
      if (r.error) return r;
      return {
        reply: (r as any).choices?.[0]?.message?.content ?? "",
        session_id: str(args.session_id) ?? `sess_${crypto.randomUUID().slice(0, 8)}`,
        model: (r as any).model,
        proposals: [],
      };
    }
    case "spine_twin_brief":
    case "iw_twin_brief": {
      const r = await svc(env.SPINE, "SPINE", "GET", "/api/v1/spine/workbench", principal, env);
      if (r.error) return r;
      const wb = r as any;
      const brief = [
        `# Morning Brief — ${new Date().toISOString().slice(0, 10)}`,
        "",
        `**Tenant:** ${principal.tenantId}`,
        "",
        "## Overview",
        "```json",
        JSON.stringify(wb.data?.overview ?? wb.overview ?? {}, null, 2).slice(0, 1500),
        "```",
        "",
        "## Signals",
        "```json",
        JSON.stringify(wb.data?.signals ?? wb.signals ?? [], null, 2).slice(0, 1500),
        "```",
        "",
        "## Recent Knowledge",
        "```json",
        JSON.stringify(wb.data?.knowledge ?? wb.knowledge ?? [], null, 2).slice(0, 1000),
        "```",
      ].join("\n");
      return { brief_md: brief, generated_at: new Date().toISOString() };
    }

    // ── Workflows / AI ──
    case "spine_workflow_trigger":
    case "iw_workflow_trigger": {
      const workflow = str(args.workflow) ?? "twin-session";
      return svc(
        env.WORKFLOW,
        "WORKFLOW",
        "POST",
        `/trigger/${encodeURIComponent(workflow)}`,
        principal,
        env,
        {
          ...(args.params as object),
          tenant_id: principal.tenantId,
          user_id: principal.userId,
        }
      );
    }
    case "ai_chat": {
      const r = await svc(env.TWIN, "TWIN", "POST", "/v1/chat/completions", principal, env, {
        model: args.model,
        messages: [
          ...(args.system_prompt ? [{ role: "system", content: args.system_prompt }] : []),
          { role: "user", content: args.message },
        ],
        max_tokens: num(args.max_tokens, 1024),
        temperature: num(args.temperature, 0.7),
        stream: false,
      });
      if (r.error) return r;
      return {
        reply: (r as any).choices?.[0]?.message?.content ?? "",
        model: (r as any).model,
        usage: (r as any).usage,
      };
    }
    case "ai_list_models": {
      return svc(env.TWIN, "TWIN", "GET", "/v1/models", principal, env);
    }

    // ── Fabric plane (Cloudflare primitives) ──
    case "fabric_chat": {
      if (!env.AI) return { error: "Workers AI binding unavailable" };
      const model = str(args.model) ?? "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
      const messages: Array<{ role: string; content: string }> = [];
      if (args.system_prompt)
        messages.push({ role: "system", content: String(args.system_prompt) });
      messages.push({ role: "user", content: String(args.message) });
      const res = (await env.AI.run(model as any, {
        messages,
        max_tokens: num(args.max_tokens, 1024),
        temperature: num(args.temperature, 0.7),
      })) as { response?: string };
      return { model, reply: res.response ?? res };
    }
    case "fabric_embed": {
      if (!env.AI) return { error: "Workers AI binding unavailable" };
      const emb = (await env.AI.run("@cf/baai/bge-base-en-v1.5" as any, {
        text: [String(args.text)],
      })) as { data?: number[][] };
      const vector = emb.data?.[0] ?? [];
      const out: ToolResult = { dimensions: vector.length };
      if (str(args.vector_id) && env.VECTORIZE_INDEX) {
        const vectorId = String(args.vector_id);
        // The index is shared and keyed by id alone, so an upsert would replace a vector
        // that another tenant stored under the same id. Only the owning tenant may update it.
        const [existing] = await env.VECTORIZE_INDEX.getByIds([vectorId]);
        if (existing && existing.metadata?.["tenant_id"] !== principal.tenantId) {
          return { error: "vector_id is not available to this tenant", status: "forbidden" };
        }
        await env.VECTORIZE_INDEX.upsert([
          {
            id: vectorId,
            values: vector,
            // Caller metadata goes first so it can never replace the tenant key.
            metadata: { ...((args.metadata as object) ?? {}), tenant_id: principal.tenantId },
          },
        ]);
        out.upserted = args.vector_id;
      }
      return out;
    }
    case "fabric_vector_query": {
      if (!env.AI || !env.VECTORIZE_INDEX) {
        return { error: "AI/Vectorize bindings unavailable" };
      }
      const emb = (await env.AI.run("@cf/baai/bge-base-en-v1.5" as any, {
        text: [String(args.text)],
      })) as { data?: number[][] };
      const vector = emb.data?.[0] ?? [];
      const matches = await env.VECTORIZE_INDEX.query(vector, {
        topK: Math.min(num(args.top_k, 10), 50),
        returnMetadata: "all",
      });
      // Enforce tenant isolation on the shared index.
      const filtered = (matches.matches ?? []).filter(
        (m) => (m.metadata as any)?.tenant_id === principal.tenantId
      );
      return { matches: filtered };
    }
    case "fabric_health": {
      const probes: Record<string, unknown> = {
        workersAI: env.AI ? "bound" : "unbound",
        vectorize: env.VECTORIZE_INDEX ? "bound" : "unbound",
        aiSearch: env.AI_SEARCH ? "bound" : "unbound",
        aiGateway: env.AI_GATEWAY_ID ?? null,
      };
      const probe = async (key: string, f: ServiceBinding | undefined, path: string) => {
        if (!f) {
          probes[key] = "unbound";
          return;
        }
        try {
          const r = await f.fetch(
            new Request(`https://internal${path}`, {
              headers: internalHeaders(principal, env),
            })
          );
          probes[key] = r.ok ? `ok (${r.status})` : `error (${r.status})`;
        } catch (e) {
          probes[key] = `error: ${e instanceof Error ? e.message : String(e)}`;
        }
      };
      await Promise.all([
        probe("contextFetch", env.CONTEXT_FETCH, "/health"),
        probe("spine", env.SPINE, "/health"),
        probe("continuity", env.CONTINUITY, "/health"),
        probe("signals", env.SIGNALS, "/health"),
        probe("knowledge", env.KNOWLEDGE, "/health"),
        probe("twin", env.TWIN, "/health"),
        probe("connector", env.CONNECTOR, "/health"),
        probe("govern", env.GOVERN, "/health"),
        probe("hermes", env.HERMES, "/health"),
      ]);
      return probes;
    }

    // ── Connectors / governance / A2A ──
    case "spine_connector_list": {
      return svc(
        env.CONNECTOR,
        "CONNECTOR",
        "GET",
        `/internal/capability/connections?tenant_id=${encodeURIComponent(principal.tenantId)}`,
        principal,
        env
      );
    }
    case "spine_connector_call": {
      const capability = str(args.capability) ? String(args.capability) : "";
      const provider = str(args.provider) ? String(args.provider) : "";
      const connectionId = str(args.connection_id) ? String(args.connection_id) : undefined;
      const approvalToken = str(args.approval_token) ? String(args.approval_token) : undefined;
      const executionPlanId = str(args.execution_plan_id) ? String(args.execution_plan_id) : undefined;
      const governanceDecisionId = str(args.governance_decision_id) ? String(args.governance_decision_id) : undefined;
      const params = (args.params as Record<string, unknown>) ?? {};

      if (!capability) {
        return { error: "capability required for spine_connector_call" };
      }

      // If an approved execution plan and single-use token are provided, dispatch directly to Hermes
      if (approvalToken && executionPlanId && governanceDecisionId && env.HERMES) {
        const command = {
          execution_plan_id: executionPlanId,
          tenant_id: principal.tenantId,
          workspace_id: principal.orgId || principal.tenantId,
          actor_id: principal.userId,
          governance_decision_id: governanceDecisionId,
          approval_token: approvalToken,
          capability_id: capability,
          tool_capability_id: str(args.tool_capability_id) ? String(args.tool_capability_id) : capability,
          connection_id: connectionId ?? "",
          idempotency_key: str(args.idempotency_key) ? String(args.idempotency_key) : crypto.randomUUID(),
          normalized_input: params,
        };
        return svc(env.HERMES, "HERMES", "POST", "/execute", principal, env, command);
      }

      // Consequential execution invariant: Prepare through GOVERN
      if (!env.GOVERN) {
        return {
          error: "Governance service unavailable. Consequential capability execution cannot be prepared.",
        };
      }

      const preparePayload = {
        capability_id: capability,
        input: params,
        connection_id: connectionId,
        preferred_provider: provider || undefined,
        expected_effects: [
          {
            description: `Execute capability ${capability}${provider ? ` via provider ${provider}` : ""}`,
            assertions: params,
          },
        ],
        evidence: [],
        correlation_id: principal.requestId,
        origin: "mcp" as const,
        work_id: principal.workId,
        entity_id: principal.accountId,
        entity_type: principal.accountId ? "account" : undefined,
        idempotency_key: str(args.idempotency_key) ? String(args.idempotency_key) : crypto.randomUUID(),
      };

      const prepRes = await svc(
        env.GOVERN,
        "GOVERN",
        "POST",
        "/v1/capability/prepare",
        principal,
        env,
        preparePayload
      );

      if (prepRes.error) {
        return prepRes;
      }

      const plan = prepRes.execution_plan as Record<string, unknown> | undefined;
      const decision = prepRes.governance_decision as Record<string, unknown> | undefined;
      const verdict = decision?.decision ?? decision?.verdict ?? "approval_required";

      if (verdict === "blocked" || verdict === "deny") {
        return {
          status: "denied",
          verdict: "deny",
          message: "Capability execution denied by governance policy",
          governance_decision_id: decision?.id,
          reasons: decision?.reasonCodes ?? decision?.reasons,
        };
      }

      if (verdict === "approval_required" || verdict === "require_approval") {
        const planId = plan?.id ?? "";
        return {
          status: "pending_approval",
          verdict: "require_approval",
          execution_plan_id: planId,
          governance_decision_id: decision?.id,
          approval_url: `https://app.spineworkspace.com/workspace/approvals?planId=${encodeURIComponent(String(planId))}`,
          message:
            "This action is consequential and requires human approval before execution. " +
            "Review and approve the plan at the approval URL, then invoke spine_connector_call with the issued approval_token.",
          plan,
          decision,
        };
      }

      // If verdict === "allowed" / "allow", dispatch through Hermes if available
      if ((verdict === "allowed" || verdict === "allow") && env.HERMES && plan && decision) {
        const command = {
          execution_plan_id: String(plan.id),
          tenant_id: principal.tenantId,
          workspace_id: principal.orgId || principal.tenantId,
          actor_id: principal.userId,
          governance_decision_id: String(decision.id),
          capability_id: capability,
          tool_capability_id: String(plan.toolCapabilityId ?? capability),
          connection_id: String(plan.connectionId ?? connectionId ?? ""),
          idempotency_key: String(plan.idempotencyKey ?? crypto.randomUUID()),
          normalized_input: (plan.normalizedInput as Record<string, unknown>) ?? params,
        };
        return svc(env.HERMES, "HERMES", "POST", "/execute", principal, env, command);
      }

      return prepRes;
    }
    case "govern_list_approvals": {
      return svc(
        env.GOVERN,
        "GOVERN",
        "GET",
        `/v1/approvals${str(args.status) ? `?status=${encodeURIComponent(String(args.status))}` : ""}`,
        principal,
        env
      );
    }
    case "govern_decide": {
      return svc(
        env.GOVERN,
        "GOVERN",
        "POST",
        `/v1/approvals/${encodeURIComponent(String(args.approval_id ?? args.decision_id ?? args.plan_id))}/decide`,
        principal,
        env,
        {
          decision: args.decision,
          reason: args.reason,
          decided_by: principal.userId,
          governance_decision_id: args.governance_decision_id,
          execution_plan_id: args.execution_plan_id,
        }
      );
    }
    case "a2a_delegate": {
      return svc(env.HERMES, "HERMES", "POST", "/orchestrate", principal, env, {
        task: args.task,
        agent: args.agent,
        tenant_id: principal.tenantId,
        context: args.context,
      });
    }
    case "agents_list": {
      return svc(env.AGENT_REGISTRY, "AGENT_REGISTRY", "GET", "/api/agents", principal, env);
    }
    case "spine_host_estate_list": {
      const targetPath = `/api/v1/integrations/host-estate${str(args.host) ? `?host=${encodeURIComponent(String(args.host))}` : ""}`;
      let r: any;
      if (env.GATEWAY) {
        r = await svc(env.GATEWAY, "GATEWAY", "GET", targetPath, principal, env);
      } else if (env.SPINE) {
        r = await svc(env.SPINE, "SPINE", "GET", targetPath, principal, env);
      } else if (env.CONNECTOR) {
        r = await svc(env.CONNECTOR, "CONNECTOR", "GET", targetPath, principal, env);
      } else {
        return {
          tenant_id: principal.tenantId,
          profile: principal.profile,
          state: "unavailable",
          reason: "Host estate service is not bound in this environment",
          hosts: [],
        };
      }
      if (r && !r.error && Array.isArray(r.hosts)) {
        let filtered = r.hosts;
        if (args.host) {
          const hostQuery = String(args.host).toLowerCase();
          filtered = filtered.filter(
            (h: any) =>
              String(h.id || "").toLowerCase() === hostQuery ||
              String(h.host || "").toLowerCase() === hostQuery ||
              String(h.kind || "").toLowerCase() === hostQuery
          );
        }
        if (args.asset_kind) {
          const kindQuery = String(args.asset_kind).toLowerCase();
          filtered = filtered.filter(
            (h: any) =>
              String(h.kind || "").toLowerCase() === kindQuery ||
              String(h.asset_kind || "").toLowerCase() === kindQuery
          );
        }
        return { ...r, hosts: filtered };
      }
      return r;
    }
    case "store_in_spine":
    case "iw_store_in_spine": {
      const contentType = str(args.content_type) ?? "decision";
      const title = str(args.title) ?? "Untitled Note";
      const content = str(args.content) ?? "";
      if (env.CONTINUITY) {
        const eventType = contentType === "decision" ? "decision.event" : "continuity.event";
        const rawEntityId = str(args.entity_id);
        const rawAccountId = str(args.account_id);
        const resolvedAccountId =
          rawAccountId ??
          (rawEntityId && (rawEntityId.startsWith("acc_") || rawEntityId.startsWith("account_"))
            ? rawEntityId
            : principal.accountId);
        const workId = str(args.work_id) ?? principal.workId;

        const r = await svc(
          env.CONTINUITY,
          "CONTINUITY",
          "POST",
          "/v1/continuity/events",
          principal,
          env,
          {
            type: eventType,
            user_id: principal.userId,
            account_id: resolvedAccountId,
            content: {
              title,
              text: content,
              content_type: contentType,
              work_id: workId,
              entity_id: rawEntityId,
            },
            source: "spine-network-mcp",
            metadata: {
              title,
              content_type: contentType,
              work_id: workId,
              entity_id: rawEntityId,
              target_entity_type: str(args.entity_type) ?? (rawEntityId ? "entity" : undefined),
              target_entity_id: rawEntityId,
              ...(typeof args.metadata === "object" && args.metadata !== null
                ? (args.metadata as object)
                : {}),
            },
          }
        );
        if (r.error) return r;
        const ev = (r as any).data?.event ?? (r as any).data ?? r;
        return {
          status: "stored",
          id: ev.id ?? ev.event_id ?? crypto.randomUUID(),
          content_type: contentType,
          title,
          created_at: new Date().toISOString(),
        };
      }
      return {
        status: "failed",
        error: "Continuity service is not bound in this environment",
      };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

// ─── Tool catalog (context first — it is the primary tool) ───────────────────
// Shared by tools/list discovery and tools/call dispatch.

export const TOOL_CATALOG = [
  {
    name: "spine_context",
    description:
      "PRIMARY TOOL. Assemble the authorized Spine context bundle (identity, tenant, entity, " +
      "knowledge, memory, evidence, capabilities, policy) — an ActiveContextBundle from " +
      "context-fetch, or a clearly-marked degraded fan-out when unavailable. Ground every " +
      "other tool call or agent step in this bundle.",
    inputSchema: {
      type: "object",
      properties: {
        entity_id: { type: "string", description: "Spine entity/account ID to anchor context" },
        entity_type: { type: "string" },
        scopes: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "entity",
              "relationships",
              "knowledge",
              "memory",
              "evidence",
              "capabilities",
              "entity360",
            ],
          },
        },
        relationship_depth: { type: "number", description: "0–32, default 1" },
        projection_id: { type: "string", description: "Default spine.workbench" },
        view_id: { type: "string" },
      },
    },
    annotations: { category: "context", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_kb_search",
    description: "Semantic search over the Knowledge Bank. Returns titles, excerpts, article IDs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", default: 10 },
        topics: { type: "array", items: { type: "string" } },
        response_format: { type: "string", enum: ["markdown", "json"], default: "markdown" },
      },
      required: ["query"],
    },
    annotations: { category: "knowledge", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_kb_get",
    description: "Retrieve a KB article by ID.",
    inputSchema: {
      type: "object",
      properties: { article_id: { type: "string" } },
      required: ["article_id"],
    },
    annotations: { category: "knowledge", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_kb_list_recent",
    description: "List recently updated KB articles, optionally filtered by topic.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", default: 10 }, topic: { type: "string" } },
    },
    annotations: { category: "knowledge", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_kb_write",
    description:
      "Create or update a KB article (Markdown). WRITE — capture decisions and learnings.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        content_md: { type: "string" },
        topics: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        visibility: { type: "string", enum: ["private", "team", "org"], default: "team" },
      },
      required: ["title", "content_md"],
    },
    annotations: { category: "knowledge", readOnlyHint: false, riskLevel: "medium" },
  },
  {
    name: "spine_memory_read",
    description: "Read conversational memory entries; filter by session_id or role.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        limit: { type: "number", default: 20 },
        role: { type: "string", enum: ["user", "assistant", "system", "all"], default: "all" },
      },
    },
    annotations: { category: "memory", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_memory_write",
    description: "Write a conversational memory entry (session capture, handoffs, system events).",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        role: { type: "string", enum: ["user", "assistant", "system"] },
        content: { type: "string" },
        metadata: { type: "object" },
      },
      required: ["session_id", "role", "content"],
    },
    annotations: { category: "memory", readOnlyHint: false, riskLevel: "medium" },
  },
  {
    name: "spine_org_memory_search",
    description: "Search approved org memory (decisions, patterns, learnings, commitments).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", default: 10 },
        category: { type: "string" },
      },
      required: ["query"],
    },
    annotations: { category: "memory", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_proposal_list",
    description:
      "List memory proposals in the governance queue (candidate → staging → approved/rejected).",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending", "approved", "rejected", "all"],
          default: "pending",
        },
        limit: { type: "number", default: 20 },
      },
    },
    annotations: { category: "governance", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_signal_list",
    description: "List intelligence signals (risks, opportunities, trends, anomalies).",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["pending_review", "reviewed", "all"],
          default: "pending_review",
        },
        limit: { type: "number", default: 20 },
      },
    },
    annotations: { category: "signals", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_entity_get",
    description: "Retrieve a single Spine entity by ID with full payload (entity360 preferred).",
    inputSchema: {
      type: "object",
      properties: {
        entity_id: { type: "string" },
        entity_type: { type: "string" },
        include_payload: { type: "boolean", default: true },
      },
      required: ["entity_id"],
    },
    annotations: { category: "spine", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_entity_list",
    description: "List Spine entities of a given type with full payload.",
    inputSchema: {
      type: "object",
      properties: {
        entity_type: { type: "string" },
        limit: { type: "number", default: 20 },
        offset: { type: "number", default: 0 },
        include_payload: { type: "boolean", default: true },
      },
      required: ["entity_type"],
    },
    annotations: { category: "spine", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_entity_search",
    description: "Search Spine entities — returns full payload + metadata.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        entity_type: { type: "string" },
        limit: { type: "number", default: 10 },
        include_payload: { type: "boolean", default: true },
      },
      required: ["query"],
    },
    annotations: { category: "spine", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_semantic_search",
    description: "Cross-content semantic search across KB, Spine entities, org memory, signals.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        entity_types: { type: "array", items: { type: "string" } },
        limit: { type: "number", default: 10 },
        response_format: { type: "string", enum: ["markdown", "json"], default: "markdown" },
      },
      required: ["query"],
    },
    annotations: { category: "search", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_twin_chat",
    description: "Send a message to the SpineWorkspace Twin (context-grounded reasoning).",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string" },
        session_id: { type: "string" },
        user_id: { type: "string" },
        use_knowledge: { type: "boolean", default: true },
      },
      required: ["message"],
    },
    annotations: { category: "twin", readOnlyHint: false, riskLevel: "medium" },
  },
  {
    name: "spine_twin_brief",
    description: "Generate a morning brief — signals, pending proposals, tasks, context.",
    inputSchema: {
      type: "object",
      properties: {
        user_id: { type: "string" },
        include_signals: { type: "boolean", default: true },
        include_proposals: { type: "boolean", default: true },
        include_tasks: { type: "boolean", default: true },
      },
    },
    annotations: { category: "twin", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_workflow_trigger",
    description: "Trigger a durable workflow (twin-session, memory-consolidation).",
    inputSchema: {
      type: "object",
      properties: {
        workflow: { type: "string", enum: ["twin-session", "memory-consolidation"] },
        params: { type: "object" },
      },
      required: ["workflow"],
    },
    annotations: { category: "workflow", readOnlyHint: false, riskLevel: "medium" },
  },
  {
    name: "ai_chat",
    description: "Chat completion via the twin orchestrator / model fabric.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string" },
        model: { type: "string" },
        system_prompt: { type: "string" },
        max_tokens: { type: "number", default: 1024 },
        temperature: { type: "number", default: 0.7 },
      },
      required: ["message"],
    },
    annotations: { category: "fabric", readOnlyHint: false, riskLevel: "low" },
  },
  {
    name: "ai_list_models",
    description: "List available models on the twin orchestrator.",
    inputSchema: { type: "object", properties: {} },
    annotations: { category: "fabric", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "fabric_chat",
    description: "Chat completion on Cloudflare Workers AI (free-first executor order).",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string" },
        model: {
          type: "string",
          description: "Workers AI model (default @cf/meta/llama-3.3-70b-instruct-fp8-fast)",
        },
        system_prompt: { type: "string" },
        max_tokens: { type: "number", default: 1024 },
        temperature: { type: "number", default: 0.7 },
      },
      required: ["message"],
    },
    annotations: { category: "fabric", readOnlyHint: false, riskLevel: "low" },
  },
  {
    name: "fabric_embed",
    description: "Embed text via Workers AI; optionally upsert into the shared Vectorize index.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        vector_id: { type: "string" },
        metadata: { type: "object" },
      },
      required: ["text"],
    },
    annotations: { category: "fabric", readOnlyHint: false, riskLevel: "medium" },
  },
  {
    name: "fabric_vector_query",
    description: "Similarity query against the shared Vectorize index (tenant-isolated).",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        top_k: { type: "number", default: 10 },
      },
      required: ["text"],
    },
    annotations: { category: "fabric", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "fabric_health",
    description:
      "Probe fabric bindings (Workers AI, Vectorize, AI Search, context-fetch, spine, continuity, signals).",
    inputSchema: { type: "object", properties: {} },
    annotations: { category: "fabric", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_connector_list",
    description: "List connected provider connections for this tenant.",
    inputSchema: { type: "object", properties: {} },
    annotations: { category: "connector", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_connector_call",
    description:
      "Dispatch a capability to a connected provider through the governed capability pipeline. Consequential mutations require human approval.",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", description: "Target provider (e.g. salesforce, github, hubspot)" },
        capability: { type: "string", description: "Canonical semantic capability ID (e.g. crm.account.update)" },
        params: { type: "object", description: "Input parameters for the capability" },
        connection_id: { type: "string", description: "Optional specific connection ID" },
        approval_token: { type: "string", description: "Single-use approval token issued by Governance" },
        execution_plan_id: { type: "string", description: "Execution plan ID for pre-approved dispatch" },
        governance_decision_id: { type: "string", description: "Governance decision ID for pre-approved dispatch" },
        idempotency_key: { type: "string", description: "Optional client idempotency key" },
      },
      required: ["capability"],
    },
    annotations: { category: "connector", readOnlyHint: false, riskLevel: "high" },
  },
  {
    name: "govern_list_approvals",
    description: "List pending governance approvals.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string" } },
    },
    annotations: { category: "governance", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "govern_decide",
    description: "Approve or reject a governance proposal. WRITE — audited decision.",
    inputSchema: {
      type: "object",
      properties: {
        approval_id: { type: "string" },
        decision: { type: "string", enum: ["approve", "reject"] },
        reason: { type: "string" },
      },
      required: ["approval_id", "decision"],
    },
    annotations: { category: "governance", readOnlyHint: false, riskLevel: "high" },
  },
  {
    name: "a2a_delegate",
    description: "Delegate a task to another agent via Hermes (agent-to-agent).",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string" },
        task: { type: "string" },
        context: { type: "object" },
      },
      required: ["agent", "task"],
    },
    annotations: { category: "a2a", readOnlyHint: false, riskLevel: "medium" },
  },
  {
    name: "agents_list",
    description: "List registered agents in the agent registry.",
    inputSchema: { type: "object", properties: {} },
    annotations: { category: "a2a", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "spine_host_estate_list",
    description:
      "List all discovered and bound host estate assets (MCP servers, tools, plugins, and connections) " +
      "across the organization's connected hosts (e.g. Claude Desktop, Cursor, ChatGPT).",
    inputSchema: {
      type: "object",
      properties: {
        host: {
          type: "string",
          description: "Optional host filter (e.g. 'claude-desktop', 'chatgpt', 'cursor')",
        },
        asset_kind: {
          type: "string",
          description: "Optional asset kind filter (e.g. 'mcp_server', 'plugin', 'model')",
        },
      },
    },
    annotations: { category: "spine-network", readOnlyHint: true, riskLevel: "low" },
  },
  {
    name: "store_in_spine",
    description:
      "Submit a verified business decision, commitment, insight, or risk directly into governed Spine continuity memory.",
    inputSchema: {
      type: "object",
      properties: {
        content_type: {
          type: "string",
          enum: ["decision", "commitment", "insight", "risk", "learning"],
          description: "Category of fact or decision to store",
        },
        title: { type: "string", description: "Short title or summary" },
        content: { type: "string", description: "Detailed description, rationale, or commitment statement" },
        entity_id: { type: "string", description: "Optional Spine Entity or Account ID to anchor" },
        work_id: { type: "string", description: "Optional Work ID" },
        metadata: { type: "object", description: "Optional additional metadata" },
      },
      required: ["content_type", "title", "content"],
    },
    annotations: { category: "spine-context", readOnlyHint: false, riskLevel: "low" },
  },
] as const;

/** Tool names handled by the dispatch table (spinetools + fabric surface). */
export const DISPATCHED_TOOLS: ReadonlySet<string> = new Set<string>([
  ...TOOL_CATALOG.map((t) => t.name),
  "iw_kb_search",
  "iw_kb_get",
  "iw_kb_list_recent",
  "iw_kb_write",
  "iw_memory_read",
  "iw_memory_write",
  "iw_org_memory_search",
  "iw_proposal_list",
  "iw_signal_list",
  "iw_spine_entity_get",
  "iw_spine_entity_list",
  "iw_spine_entity_search",
  "iw_semantic_search",
  "iw_twin_chat",
  "iw_twin_brief",
  "iw_workflow_trigger",
  "iw_store_in_spine",
]);

// ─── REST compatibility map (iw-mcppool /api/* contract) ─────────────────────

export const API_ROUTES: Record<string, string> = {
  "POST /api/kb/search": "iw_kb_search",
  "GET /api/kb/article/": "iw_kb_get", // prefix match — id from path
  "POST /api/kb/list": "iw_kb_list_recent",
  "POST /api/kb/write": "iw_kb_write",
  "POST /api/memory/conversational/read": "iw_memory_read",
  "POST /api/memory/conversational/write": "iw_memory_write",
  "POST /api/memory/org/search": "iw_org_memory_search",
  "POST /api/memory/proposals/list": "iw_proposal_list",
  "POST /api/search/semantic": "iw_semantic_search",
  "POST /api/signals/list": "iw_signal_list",
  "POST /api/spine/entity/get": "iw_spine_entity_get",
  "POST /api/spine/entity/list": "iw_spine_entity_list",
  "POST /api/spine/entity/search": "iw_spine_entity_search",
  "POST /api/twin/chat": "iw_twin_chat",
  "POST /api/twin/brief": "iw_twin_brief",
  "POST /api/workflows/trigger": "iw_workflow_trigger",
};

export function apiRouteToTool(
  method: string,
  pathname: string
): { tool: string; pathId?: string } | null {
  const exact = API_ROUTES[`${method} ${pathname}`];
  if (exact) return { tool: exact };
  if (method === "GET" && pathname.startsWith("/api/kb/article/")) {
    return { tool: "iw_kb_get", pathId: pathname.split("/").pop() };
  }
  return null;
}
