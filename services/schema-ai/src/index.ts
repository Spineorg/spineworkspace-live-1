/**
 * Schema AI — Worker Entry Point
 *
 * v2.0: Added tenant-aware schema generation, multi-agent support,
 *       and dynamic lifecycle event generation.
 *
 * Endpoints:
 *   POST /schema/infer        — Infer canonical schema from raw connector data
 *   POST /schema/register     — Register normalized schema into D1
 *   GET  /schema/:tenant      — Get registered schemas for a tenant
 *   POST /schema/drift        — Detect drift between current and new schema
 *   GET  /schema/:tenant/capabilities — Get registered capabilities for a tenant
 *   POST /schema/adapt        — Adapt schema based on tenant context (NEW)
 *   POST /schema/generate     — Generate tenant-specific schema with AI (NEW)
 *   GET  /schema/:tenant/lifecycle — Get lifecycle events for a tenant (NEW)
 *   POST /schema/discover     — Discover and normalize host platform tools (NEW)
 */

import { normalizeSchema } from "./normalizer.js";
import {
  registerSchema,
  getRegisteredSchemas,
  getRegisteredCapabilities,
  getLastSnapshot,
  SCHEMA_REGISTRY_DDL,
} from "./registry.js";
import { detectDrift, isDriftSignificant } from "./drift.js";
import {
  applySchemaVersion,
  ensureInitialBaseSchemaVersion,
  getCurrentSchemaVersion,
  internalTokenMatches,
  propagateAndPersistSchemaVersion,
} from "./schema-versions.js";
import type { DataPropagationInput } from "@spineworkspace/spine-schema";
import { adaptSchemaForTenant } from "./tenant-adapter.js";
import type {
  Env,
  SchemaGenerationRequest,
  NormalizedSchemaResult,
  NormalizedEntityType,
  NormalizedCapability,
  TenantContext,
  LifecycleEvent,
} from "./types.js";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Content-Type": "application/json",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname: path, searchParams } = url;

    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: CORS_HEADERS });

    try {
      // ─── Versioned schema application (Gateway-only, ADR-2026-11-02-01) ───
      if (
        path === "/schema/versions/apply" ||
        path === "/schema/versions/current" ||
        path === "/schema/versions/bootstrap" ||
        path === "/schema/versions/propagate"
      ) {
        if (!internalTokenMatches(env.SCHEMA_AI_INTERNAL_TOKEN, request.headers.get("x-iw-internal-token"))) {
          return json({ error: "forbidden" }, 403);
        }
        const tenantId = request.headers.get("x-iw-tenant-id")?.trim();
        const workspaceId = request.headers.get("x-iw-workspace-id")?.trim();
        const actorId = request.headers.get("x-iw-actor-id")?.trim();
        if (!tenantId || !workspaceId || !actorId) {
          return json({ error: "scope_required" }, 400);
        }
        if (path === "/schema/versions/current" && request.method === "GET") {
          const current = await getCurrentSchemaVersion(env.SCHEMA_DB, tenantId, workspaceId);
          if (current) return json({ record: current });
          if (searchParams.get("provision") === "base") {
            const bootstrapped = await ensureInitialBaseSchemaVersion(env.SCHEMA_DB, {
              tenantId,
              workspaceId,
              actorId,
            });
            if (!bootstrapped.ok) {
              return json({ error: "schema_invalid", validation: bootstrapped.validation }, 422);
            }
            return json({ bootstrapped: true, record: bootstrapped.record });
          }
          return json({ error: "schema_not_applied" }, 404);
        }
        if (path === "/schema/versions/bootstrap" && request.method === "POST") {
          const result = await ensureInitialBaseSchemaVersion(env.SCHEMA_DB, {
            tenantId,
            workspaceId,
            actorId,
          });
          if (!result.ok) return json({ error: "schema_invalid", validation: result.validation }, 422);
          return json({ idempotent: result.idempotent, record: result.record }, result.idempotent ? 200 : 201);
        }
        if (path === "/schema/versions/propagate" && request.method === "POST") {
          const body = (await request.json().catch(() => null)) as {
            propagation?: DataPropagationInput;
          } | null;
          if (!body?.propagation || typeof body.propagation.connectorId !== "string") {
            return json({ error: "propagation_connector_required" }, 400);
          }
          const result = await propagateAndPersistSchemaVersion(env.SCHEMA_DB, {
            tenantId,
            workspaceId,
            actorId,
            propagation: body.propagation,
          });
          if (!result.ok) return json({ error: "schema_invalid", validation: result.validation }, 422);
          return json(
            {
              idempotent: result.idempotent,
              record: result.record,
              adaptiveState: result.adaptiveState,
            },
            result.idempotent ? 200 : 201
          );
        }
        if (path === "/schema/versions/apply" && request.method === "POST") {
          const body = (await request.json().catch(() => null)) as { schema?: unknown } | null;
          const result = await applySchemaVersion(env.SCHEMA_DB, {
            tenantId,
            workspaceId,
            actorId,
            schema: body?.schema,
          });
          if (!result.ok) return json({ error: "schema_invalid", validation: result.validation }, 422);
          return json({ idempotent: result.idempotent, record: result.record }, result.idempotent ? 200 : 201);
        }
        return json({ error: "method_not_allowed" }, 405);
      }

      // ─── Original Endpoints ───────────────────────────────

      if (path === "/schema/infer" && request.method === "POST") {
        const body = (await request.json()) as SchemaGenerationRequest;
        const result = normalizeSchema(body.connectorId, body.rawSchema);
        return json({
          connectorId: body.connectorId,
          tenantId: body.tenantId,
          entityTypes: result.entities,
          capabilities: result.capabilities,
          confidence: result.entities.length
            ? result.entities.reduce((s, e) => s + e.confidence, 0) / result.entities.length
            : 0,
        });
      }

      if (path === "/schema/register" && request.method === "POST") {
        const body = (await request.json()) as SchemaGenerationRequest;
        const inferred = normalizeSchema(body.connectorId, body.rawSchema);
        const normalized: NormalizedSchemaResult = {
          connectorId: body.connectorId,
          tenantId: body.tenantId,
          entityTypes: inferred.entities,
          capabilities: inferred.capabilities,
          confidence: inferred.entities.length
            ? inferred.entities.reduce((s, e) => s + e.confidence, 0) / inferred.entities.length
            : 0,
        };
        const result = await registerSchema(env.SCHEMA_DB, normalized);
        return json({ ...result, connectorId: body.connectorId });
      }

      const tenantMatch = path.match(/^\/schema\/([^/]+)$/);
      if (tenantMatch && request.method === "GET") {
        const schemas = await getRegisteredSchemas(
          env.SCHEMA_DB,
          tenantMatch[1],
          searchParams.get("connector") ?? undefined
        );
        return json({ tenantId: tenantMatch[1], schemas, count: schemas.length });
      }

      const capsMatch = path.match(/^\/schema\/([^/]+)\/capabilities$/);
      if (capsMatch && request.method === "GET") {
        const capabilities = await getRegisteredCapabilities(
          env.SCHEMA_DB,
          capsMatch[1],
          searchParams.get("connector") ?? undefined
        );
        return json({ tenantId: capsMatch[1], capabilities, count: capabilities.length });
      }

      if (path === "/schema/drift" && request.method === "POST") {
        const body = (await request.json()) as SchemaGenerationRequest;
        const previousEntities = await getLastSnapshot(
          env.SCHEMA_DB,
          body.tenantId,
          body.connectorId
        );
        if (!previousEntities) return json({ drift: null, message: "No previous schema found" });

        const newInferred = normalizeSchema(body.connectorId, body.rawSchema);
        const previous = {
          connectorId: body.connectorId,
          tenantId: body.tenantId,
          entityTypes: previousEntities,
          timestamp: new Date().toISOString(),
        };
        const current = {
          connectorId: body.connectorId,
          tenantId: body.tenantId,
          entityTypes: newInferred.entities,
          timestamp: new Date().toISOString(),
        };
        const driftReport = detectDrift(previous, current);
        return json({
          drift: driftReport,
          significant: isDriftSignificant(driftReport),
          summary: {
            addedEntities: driftReport.addedEntities.length,
            removedEntities: driftReport.removedEntities.length,
            addedFields: driftReport.addedFields.length,
            removedFields: driftReport.removedFields.length,
            modifiedFields: driftReport.modifiedFields.length,
          },
        });
      }

      // ─── NEW: Tenant-Aware Endpoints ─────────────────────

      if (path === "/schema/adapt" && request.method === "POST") {
        const body = (await request.json()) as SchemaGenerationRequest;
        const inferred = normalizeSchema(body.connectorId, body.rawSchema);

        if (!body.tenantContext) {
          return json({ error: "tenantContext required for adapt mode" }, 400);
        }

        const adapted = adaptSchemaForTenant(
          inferred.entities,
          inferred.capabilities,
          body.tenantContext
        );

        return json({
          connectorId: body.connectorId,
          tenantId: body.tenantId,
          entities: adapted.entities,
          capabilities: adapted.capabilities,
          lifecycleEvents: adapted.lifecycleEvents,
          adaptedFor: body.tenantContext,
          confidence: adapted.entities.length
            ? adapted.entities.reduce((s, e) => s + e.confidence, 0) / adapted.entities.length
            : 0,
        });
      }

      if (path === "/schema/generate" && request.method === "POST") {
        const body = (await request.json()) as SchemaGenerationRequest;
        const inferred = normalizeSchema(body.connectorId, body.rawSchema);

        // Use AI to generate tenant-specific schema
        const aiPrompt = buildSchemaGenerationPrompt(inferred, body.tenantContext);
        const aiResponse = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
          messages: [{ role: "user", content: aiPrompt }],
          max_tokens: 2048,
        });

        const generatedSchema = parseAIResponse(aiResponse);

        // Merge AI-generated schema with normalized schema
        const merged = mergeSchemas(inferred, {
          additionalEntities: (generatedSchema.additionalEntities || []) as NormalizedEntityType[],
          capabilitySuggestions: (generatedSchema.capabilitySuggestions ||
            []) as NormalizedCapability[],
        });

        // Adapt based on tenant context
        let adaptedEntities = merged.entities;
        let adaptedCapabilities = merged.capabilities;
        let lifecycleEvents: LifecycleEvent[] = [];

        if (body.tenantContext) {
          const adapted = adaptSchemaForTenant(
            merged.entities,
            merged.capabilities,
            body.tenantContext
          );
          adaptedEntities = adapted.entities;
          adaptedCapabilities = adapted.capabilities;
          lifecycleEvents = adapted.lifecycleEvents;
        }

        return json({
          connectorId: body.connectorId,
          tenantId: body.tenantId,
          entities: adaptedEntities,
          capabilities: adaptedCapabilities,
          lifecycleEvents,
          aiGenerated: true,
          confidence: adaptedEntities.length
            ? adaptedEntities.reduce((s, e) => s + e.confidence, 0) / adaptedEntities.length
            : 0,
        });
      }

      const lifecycleMatch = path.match(/^\/schema\/([^/]+)\/lifecycle$/);
      if (lifecycleMatch && request.method === "GET") {
        const tenantId = lifecycleMatch[1];
        const industry = searchParams.get("industry") || "other";
        const goalsParam = searchParams.get("goals") || "";
        const goals = goalsParam ? goalsParam.split(",") : [];

        const context: TenantContext = {
          tenantId,
          industry: industry as TenantContext["industry"],
          needs: [],
          goals,
          milestones: [],
        };

        // Get registered schemas and generate lifecycle events
        const schemas = await getRegisteredSchemas(env.SCHEMA_DB, tenantId);
        const capabilities = await getRegisteredCapabilities(env.SCHEMA_DB, tenantId);

        const adapted = adaptSchemaForTenant(schemas, capabilities, context);

        return json({
          tenantId,
          lifecycleEvents: adapted.lifecycleEvents,
          count: adapted.lifecycleEvents.length,
        });
      }

      // ─── NEW: Host Platform Discovery ─────────────────────

      if (path === "/schema/discover" && request.method === "POST") {
        const body = (await request.json()) as {
          tenantId: string;
          hostPlatform: string;
          hostTools: Array<{ id: string; name: string; type: string; config: unknown }>;
        };

        const discoveries: Array<{
          toolId: string;
          name: string;
          type: string;
          normalized: NormalizedSchemaResult;
        }> = [];

        for (const tool of body.hostTools) {
          // Infer schema from tool configuration
          const rawSchema = {
            connectorId: tool.id,
            schemaType: "raw-objects" as const,
            schema: tool.config,
          };

          const result = normalizeSchema(tool.id, rawSchema);

          discoveries.push({
            toolId: tool.id,
            name: tool.name,
            type: tool.type,
            normalized: {
              connectorId: tool.id,
              tenantId: body.tenantId,
              entityTypes: result.entities,
              capabilities: result.capabilities,
              confidence: result.entities.length
                ? result.entities.reduce((s, e) => s + e.confidence, 0) / result.entities.length
                : 0,
            },
          });
        }

        return json({
          tenantId: body.tenantId,
          hostPlatform: body.hostPlatform,
          discovered: discoveries.length,
          tools: discoveries,
        });
      }

      // ─── Health & Index ───────────────────────────────────

      if (path === "/health") return json({ status: "ok", service: "schema-ai", version: "2.0.0" });

      if (path === "/")
        return json({
          service: "spineworkspace-schema-ai",
          version: "2.0.0",
          endpoints: [
            "POST /schema/infer",
            "POST /schema/register",
            "GET  /schema/:tenant",
            "GET  /schema/:tenant/capabilities",
            "POST /schema/drift",
            "POST /schema/adapt",
            "POST /schema/generate",
            "GET  /schema/:tenant/lifecycle",
            "POST /schema/discover",
            "GET  /health",
          ],
        });

      return json({ error: "Not found", path }, 404);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Internal error" }, 500);
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    try {
      await env.SCHEMA_DB.exec(SCHEMA_REGISTRY_DDL);
      console.log("[schema-ai] D1 schema initialized");
    } catch (error) {
      console.error("[schema-ai] D1 schema init failed:", error);
    }
  },
};

// ─── AI Helpers ────────────────────────────────────────────────

function buildSchemaGenerationPrompt(
  inferred: {
    entities: Array<{ name: string; fields: Array<{ canonical: string; role: string }> }>;
  },
  tenantContext?: TenantContext
): string {
  const entityList = inferred.entities
    .map((e) => `- ${e.name}: ${e.fields.map((f) => `${f.canonical}(${f.role})`).join(", ")}`)
    .join("\n");

  const contextBlock = tenantContext
    ? `\nTenant Context:\n- Industry: ${tenantContext.industry}\n- Goals: ${tenantContext.goals.join(", ")}\n- Needs: ${tenantContext.needs.join(", ")}`
    : "";

  return `You are a schema generation agent for SpineWorkspace SpineWorkspace.

Given the following normalized entities from a connector:
${entityList}
${contextBlock}

Generate a tenant-specific schema that:
1. Adds industry-relevant lifecycle events
2. Prioritizes entities based on goals
3. Suggests additional fields for tracking milestones
4. Recommends capabilities for automation

Return a JSON object with:
{
  "additionalEntities": [...],
  "additionalFields": { "entityName": [...] },
  "lifecycleEvents": [...],
  "capabilitySuggestions": [...]
}`;
}

function parseAIResponse(response: unknown): {
  additionalEntities: unknown[];
  additionalFields: Record<string, unknown[]>;
  lifecycleEvents: unknown[];
  capabilitySuggestions: unknown[];
} {
  try {
    const text = (response as { response?: string })?.response || JSON.stringify(response);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
  } catch {
    // Fall back to empty
  }
  return {
    additionalEntities: [],
    additionalFields: {},
    lifecycleEvents: [],
    capabilitySuggestions: [],
  };
}

function mergeSchemas(
  inferred: { entities: NormalizedEntityType[]; capabilities: NormalizedCapability[] },
  generated: {
    additionalEntities: NormalizedEntityType[];
    capabilitySuggestions: NormalizedCapability[];
  }
): { entities: NormalizedEntityType[]; capabilities: NormalizedCapability[] } {
  return {
    entities: [...inferred.entities, ...(generated.additionalEntities || [])],
    capabilities: [...inferred.capabilities, ...(generated.capabilitySuggestions || [])],
  };
}
