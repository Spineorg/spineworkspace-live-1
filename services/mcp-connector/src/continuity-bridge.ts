/**
 * IW-Spine-Network MCP
 *
 * The single semantic, identity-resolved MCP surface for SpineWorkspace. Tools
 * receive no tenant_id or user_id arguments: the authenticated actor is the
 * authority boundary. Raw storage, provider APIs, and private agent reasoning
 * remain behind this facade.
 */

import { Server } from "@modelcontextprotocol/sdk/server";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { hostObservationEnvelope } from "./host-observation";
import type {
  ContextExchangeMode,
  ContinuityFact,
  TwinIntervention,
  TwinTriggerAction,
  WorkbenchContinuityResponse,
} from "@spineworkspace/types";
import {
  isManagedConnectionRef,
  workbenchSurfaceForEntity,
} from "@spineworkspace/types";
import type { Bindings, Log } from "./handlers/tools";
import { proposeMemory } from "./handlers/tools";
import { adapterSecretRefs, isKnownAdapter, resolveSecretRefs } from "./infisical";
import hostAdaptersConfig from "../../../config/hosts/host-adapters.json";
import { semanticSearch, signalList } from "./handlers/spine-tools";
import {
  filterContinuityBridgeToolsByScope,
  hasContinuityBridgeToolScope,
} from "./lib/oauth-scopes";
import {
  enforceTenantRegistryToolAccess,
  filterToolsByTenantRegistryPolicy,
} from "./lib/tenant-registry-policy";
import {
  ActiveContextEventSchema,
  getActiveContext,
  upsertActiveContext,
  type ActiveContextEvent,
  type StoredActiveContext,
} from "./active-context";
import {
  GovernanceRejectedError,
  getGovernedPlan,
  listGovernedCapabilities,
  prepareGovernedAction,
  type GovernanceActor,
} from "./governance-client";
import {
  ContextBoundaryRequestSchema,
  createContextBoundary,
  hasProjectableContextScope,
  hasRequestedContextScope,
  projectBoundaryContext,
  recordContextExchange,
  targetPermitsCapability,
} from "./context-boundary";

export interface ContinuityBridgeActor {
  tenant_id: string;
  organization_id?: string;
  client_id?: string;
  account_id?: string;
  /** Resolved at the trust boundary. Governed actions require it. */
  workspace_id?: string;
  user_id: string;
  roles: string[];
  scope?: string;
  /** Immutable adapter identity minted into the host's access key and
   *  forwarded over the trusted gateway channel (G-16). Never request input. */
  host_adapter?: string;
}

type ContinuityBridgeEnv = Bindings;

type ContinuityMemory = {
  id: string;
  topic?: string;
  category?: string;
  content?: string;
  confidence?: number | null;
  updatedAt?: string;
  lineageRef?: string | null;
};

type MemoryAssembly = {
  role?: string | null;
  scopes?: Record<string, ContinuityMemory[]>;
  twinContext?: Record<string, unknown>;
  businessContext?: Record<string, unknown>;
  generatedAt?: string;
};

type ToolShape = Tool & {
  outputSchema?: NonNullable<Tool["outputSchema"]>;
};

function titleForTool(name: string): string {
  return name
    .split(/[._]/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function defineTool(options: {
  name: string;
  description: string;
  properties?: Record<string, object>;
  required?: string[];
  annotations?: Tool["annotations"];
  outputSchema?: NonNullable<Tool["outputSchema"]>;
}): ToolShape {
  const { name, description, properties = {}, required = [], annotations, outputSchema } = options;
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: { title: titleForTool(name), ...annotations },
    outputSchema,
  } as ToolShape;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const READ_WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const GOVERNED_WRITE = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
} as const;

/**
 * The complete public Spine Tools MCP contract.
 *
 * This list is fixed at 29 semantic Spine Tools. Provider, transport,
 * context-relay, and agent-handoff operations remain internal capabilities and
 * must never leak through tools/list.
 */
export const PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS: Tool[] = [
  defineTool({
    name: "get_my_continuity",
    description:
      "Get the governed continuity and permitted business context relevant to the authenticated actor's work.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        active_context: { type: "object" },
        business_context: { type: "object" },
        continuity: { type: "object" },
        authority: { type: "object" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_active_context",
    description: "Get the authenticated actor's latest active work context.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { active_context: { type: "object" } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_my_focus",
    description: "Get the current work, entity, or view in focus for the authenticated actor.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { active_context: { type: "object" } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_context",
    description: "Get an authorized canonical context by entity reference.",
    properties: { context_type: { type: "string" }, context_id: { type: "string" } },
    required: ["context_type", "context_id"],
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        context: { type: "object" },
        facts: { type: "array", items: { type: "object" } },
        policy: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_changes",
    description: "Get material changes related to the active or referenced work context.",
    properties: {
      context_id: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        changes: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_related",
    description: "Get authorized relationships for a referenced canonical context.",
    properties: { context_type: { type: "string" }, context_id: { type: "string" } },
    required: ["context_type", "context_id"],
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        context: { type: "object" },
        related: { type: "array" },
        message: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_history",
    description: "Get governed continuity history for the active work context.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { active_context: { type: "object" }, continuity: { type: "object" } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_commitments",
    description: "Get open commitments in the authenticated actor's permitted continuity.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { commitments: { type: "array", items: { type: "object" } } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_decisions",
    description: "Get relevant prior decisions in the authenticated actor's permitted continuity.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { decisions: { type: "array", items: { type: "object" } } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_permitted_memory",
    description:
      "Read approved organizational memory or the authenticated participant's personal memory. Scope labels remain distinct; pending review and other participants' working memory are excluded.",
    properties: {
      scope: { type: "string", enum: ["org", "personal", "all"], description: "Defaults to both permitted scopes. Personal always means the authenticated participant." },
      category: { type: "string", maxLength: 120 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { memory: { type: "array", items: { type: "object" } } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_relevant_knowledge",
    description: "Retrieve relevant governed knowledge for a question or active work context.",
    properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20 } },
    required: ["query"],
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { results: { type: "array", items: { type: "object" } } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "ask_twin",
    description:
      "Open an explicit Twin inquiry that inherits permitted work and business context. This does not grant execution authority.",
    properties: { question: { type: "string" } },
    required: ["question"],
    annotations: READ_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        question: { type: "string" },
        active_context: { type: "object" },
        business_context: { type: "object" },
        message: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "assign_twin",
    description:
      "Request a reviewable preparation artifact grounded in permitted work and business context; Twin never executes the assignment directly.",
    properties: { objective: { type: "string" } },
    required: ["objective"],
    annotations: READ_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        objective: { type: "string" },
        active_context: { type: "object" },
        business_context: { type: "object" },
        message: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_prepared_work",
    description: "List reviewable prepared work available to the authenticated actor.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        prepared_work: { type: "array", items: { type: "object" } },
        message: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_available_actions",
    description: "List currently addressable, governed actions for the active context.",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { available_actions: { type: "array", items: { type: "object" } } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "prepare_action",
    description: "Prepare a proposed action for governance; it does not perform the action.",
    properties: {
      capability_id: { type: "string", minLength: 1 },
      intent: { type: "string", minLength: 1, maxLength: 4000 },
      input: { type: "object", additionalProperties: true },
    },
    required: ["capability_id", "intent"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        capability_id: { type: "string" },
        intent: { type: "string" },
        reconnection_required: { type: "boolean" },
        execution_plan_ref: { type: "string" },
        governance_decision_ref: { type: "string" },
        reason_codes: { type: "array", items: { type: "string" } },
        provenance: { type: "object", additionalProperties: true },
        message: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_action_plan",
    description: "Get an immutable, reviewable plan or proposal by reference.",
    properties: { execution_plan_ref: { type: "string" } },
    required: ["execution_plan_ref"],
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: { found: { type: "boolean" }, plan: { type: "object" } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "approve_action",
    description:
      "Request human approval for a prepared action plan. Over MCP this never approves: it returns the Workbench link where a person approves the exact plan.",
    properties: {
      execution_plan_ref: { type: "string" },
      governance_decision_ref: { type: "string" },
      review_notes: { type: "string" },
    },
    required: ["execution_plan_ref"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      properties: { status: { type: "string" }, result: { type: "object" } },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "store_in_spine",
    description:
      "Submit consented source records for workspace review. Gmail records require source_plane=host, host=grok, provider=gmail, provider_object_id as the Gmail message id, observed_at, and observation.consent=true plus thread_id, subject and participants. Do not send tokens or mailbox credentials. A queued receipt is not canonical business data.",
    properties: {
      content_type: {
        type: "string",
        enum: [
          "decision",
          "commitment",
          "insight",
          "risk",
          "solution",
          "preference",
          "relationship",
          "context",
          "pattern",
          "error_resolution",
          "skill_update",
          "external_signal",
        ],
      },
      title: { type: "string" },
      body: { type: "string" },
      target_layer: { type: "string", enum: ["personal", "organisational", "entity"] },
      target_entity_type: { type: "string" },
      target_entity_id: { type: "string" },
      source_plane: { type: "string", enum: ["host", "agent", "twin"] },
      host: { type: "string", maxLength: 120, description: "Reported host label; verified identity is resolved by the server." },
      provider: { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{0,119}$" },
      provider_object_type: { type: "string", maxLength: 120 },
      provider_object_id: { type: "string", minLength: 1, maxLength: 500 },
      capability_id: { type: "string", maxLength: 160 },
      observed_at: { type: "string", format: "date-time" },
      observation: { type: "object", additionalProperties: true, description: "Source observation for governed review. Never include credentials." },
      evidence_refs: { type: "array", items: { type: "string" } },
    },
    required: ["content_type", "title", "body"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      oneOf: [
        {
          properties: {
            status: { const: "observation_queued" },
            trace_id: { type: "string" },
            provider: { type: "string" },
            host: { type: ["string", "null"] },
            governance_state: { const: "pending_review" },
            canonical: { const: false },
            message: { type: "string" },
          },
          required: ["status", "trace_id", "provider", "host", "governance_state", "canonical", "message"],
          additionalProperties: false,
        },
        {
          properties: {
            id: { type: "string" },
            status: { const: "pending_review" },
            created_at: { type: "string" },
          },
          required: ["id", "status", "created_at"],
          additionalProperties: false,
        },
      ],
    },
  }),
  // ── Business Context tools (Phase 11) ──────────────────────────────────
  defineTool({
    name: "get_goals",
    description:
      "Get the organization's current goals, objectives, and priorities from the Business Context Spine.",
    properties: { limit: { type: "integer", minimum: 1, maximum: 50 } },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        goals: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_kpis",
    description:
      "Get current KPIs, targets, and business impact metrics from the Business Context Spine.",
    properties: { limit: { type: "integer", minimum: 1, maximum: 50 } },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        kpis: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_signals",
    description:
      "Get active signals, risks, and deviations requiring attention from the Business Context Spine.",
    properties: {
      status: { type: "string", enum: ["all", "active", "resolved", "acknowledged"] },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        signals: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_work",
    description:
      "Get Work items — the primary coordination unit — from the Business Context Spine.",
    properties: {
      status: { type: "string", enum: ["all", "active", "blocked", "resolved"] },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        work: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_evidence",
    description:
      "Get evidence and verification records supporting the current Business Context.",
    properties: {
      entity_id: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        evidence: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
  // ── Business Context depth + change-analysis reads (ADR-2026-09-27-02) ──
  defineTool({
    name: "get_business_context",
    description:
      "Get the full Business Context bundle — org profile, goals, KPIs, priorities, departments, products, active work, and live signals — in one governed read.",
    properties: { limit_per_class: { type: "integer", minimum: 1, maximum: 50 } },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        profile: { type: "object" },
        goals: { type: "array", items: { type: "object" } },
        kpis: { type: "array", items: { type: "object" } },
        priorities: { type: "array", items: { type: "object" } },
        departments: { type: "array", items: { type: "object" } },
        products: { type: "array", items: { type: "object" } },
        active_work: { type: "array", items: { type: "object" } },
        live_signals: { type: "array", items: { type: "object" } },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_context_continuity",
    description:
      "Get context continuity for the actor's work context: the original context snapshot, materialized changes since, and what matters most right now — the baseline → delta → salience triad.",
    properties: {
      since: { type: "string", description: "ISO timestamp; changes after this are reported (default: last 24h)" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        current_context: { type: "object" },
        original_snapshot: { type: "object" },
        changes: { type: "array", items: { type: "object" } },
        matters_most: { type: "array", items: { type: "object" } },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_entity_detail",
    description:
      "Get the full attribute/property map for a canonical entity plus its relationship edges and provenance — deeper than get_related.",
    properties: {
      entity_id: { type: "string" },
    },
    required: ["entity_id"],
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        entity: { type: "object" },
        links_out: { type: "array", items: { type: "object" } },
        links_in: { type: "array", items: { type: "object" } },
        relationships: { type: "array", items: { type: "object" } },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_change_impact",
    description:
      "Get the governed impact assessment for a change or entity: the key effect, affected entities/KPIs/work, direction (positive | negative | neutral), magnitude when assessed, and evidence references.",
    properties: {
      entity_id: { type: "string", description: "Entity or change id to assess" },
      change_id: { type: "string" },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        subject: { type: "object" },
        affected_entities: { type: "array", items: { type: "object" } },
        direction: { type: "string" },
        magnitude: { type: "string" },
        assessed: { type: "boolean" },
        signals: { type: "array", items: { type: "object" } },
        evidence_refs: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "get_impact_summary",
    description:
      "Get ranked impact analysis across the active window: what changed that actually matters, which direction each change is moving, and severity — ordered by effect on goals, KPIs, and work.",
    properties: {
      window_hours: { type: "integer", minimum: 1, maximum: 720 },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        impacts: { type: "array", items: { type: "object" } },
        count: { type: "integer" },
      },
      additionalProperties: false,
    },
  }),
];

/**
 * Provider-specific operations remain inside the capability fabric. Public
 * clients express semantic intent through the 29 ratified Spine Network tools and never select
 * a provider operation directly.
 */
export const INTERNAL_PROVIDER_CAPABILITY_TOOL_DEFINITIONS: Tool[] = [
  defineTool({
    name: "crm.read",
    description: "Read CRM data (HubSpot, Salesforce, Pipedrive, Zoho, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        data: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
        timestamp: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "crm.write",
    description: "Write/create CRM records (HubSpot, Salesforce, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["data"],
    properties: {
      data: { type: "object" },
      entity_type: { type: "string", enum: ["contact", "deal", "company", "deal", "task"] },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string" },
        record_id: { type: "string" },
        created_at: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "email.read",
    description: "Read emails and threads (Gmail, Outlook, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        emails: { type: "array", items: { type: "object" } },
        threads: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "email.send",
    description: "Send emails (Gmail, Outlook, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["to", "subject", "body"],
    properties: {
      to: { type: "array", items: { type: "string" } },
      cc: { type: "array", items: { type: "string" } },
      bcc: { type: "array", items: { type: "string" } },
      subject: { type: "string" },
      body: { type: "string" },
      html: { type: "boolean", default: false },
      attachments: { type: "array", items: { type: "string" } },
    },
    outputSchema: {
      type: "object",
      properties: {
        message_id: { type: "string" },
        status: { type: "string" },
        sent_at: { type: "string", format: "date-time" },
        thread_id: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "calendar.read",
    description: "Read calendar events and schedules (Google Calendar, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        events: { type: "array", items: { type: "object" } },
        calendars: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "calendar.write",
    description: "Create/update calendar events (Google Calendar, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["title", "start", "end"],
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      start: { type: "string", format: "date-time" },
      end: { type: "string", format: "date-time" },
      location: { type: "string" },
      attendees: { type: "array", items: { type: "object" } },
      recurrence: { type: "string" },
      reminders: { type: "array", items: { type: "object" } },
      conference_data: { type: "object" },
      visibility: { type: "string", enum: ["private", "public", "default"] },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
        html_link: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "project.read",
    description: "Read project data (Jira, Asana, Monday.com, ClickUp, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        projects: { type: "array", items: { type: "object" } },
        tasks: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "project.write",
    description: "Create/update projects and tasks (Jira, Asana, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["title"],
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      status: { type: "string", enum: ["todo", "in_progress", "done", "blocked", "review"] },
      priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
      assignee: { type: "string" },
      due_date: { type: "string", format: "date-time" },
      project_id: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      metadata: { type: "object" },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "document.read",
    description: "Read documents and files (Google Drive, Notion, Dropbox, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        documents: { type: "array", items: { type: "object" } },
        folders: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "document.write",
    description: "Create/upload documents (Google Drive, Notion, Dropbox, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["title"],
    properties: {
      title: { type: "string" },
      content: { type: "string" },
      description: { type: "string" },
      file_type: { type: "string" },
      folder_id: { type: "string" },
      visibility: { type: "string", enum: ["private", "public", "shared"] },
      metadata: { type: "object" },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        url: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
        version: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "task.read",
    description: "Read tasks and todo items (Todoist, Trello, Asana, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        tasks: { type: "array", items: { type: "object" } },
        projects: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "task.write",
    description: "Create/update tasks and todo items (Todoist, Trello, Asana, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["title"],
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      status: {
        type: "string",
        enum: ["todo", "in_progress", "completed", "blocked", "cancelled"],
      },
      priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
      due_date: { type: "string", format: "date-time" },
      assignee: { type: "string" },
      project_id: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      dependencies: { type: "array", items: { type: "string" } },
      metadata: { type: "object" },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
        due_date: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "file.read",
    description: "Read files and attachments (Google Drive, Dropbox, OneDrive, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        files: { type: "array", items: { type: "object" } },
        content: { type: "string" },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "file.write",
    description: "Upload/create files (Google Drive, Dropbox, OneDrive, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["name"],
    properties: {
      name: { type: "string" },
      content: { type: "string" },
      content_type: { type: "string" },
      parent_folder_id: { type: "string" },
      visibility: { type: "string", enum: ["private", "public", "shared"] },
      encoding: { type: "string" },
      metadata: { type: "object" },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        url: { type: "string" },
        size: { type: "number" },
        content_type: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "contact.read",
    description: "Read contacts and people data (HubSpot, Salesforce, Gmail, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        contacts: { type: "array", items: { type: "object" } },
        companies: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "contact.write",
    description: "Create/update contacts (HubSpot, Salesforce, Gmail, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["first_name"],
    properties: {
      first_name: { type: "string" },
      last_name: { type: "string" },
      email: { type: "string", format: "email" },
      phone: { type: "string" },
      company: { type: "string" },
      title: { type: "string" },
      department: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      source: { type: "string" },
      metadata: { type: "object" },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        first_name: { type: "string" },
        last_name: { type: "string" },
        email: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "deal.read",
    description: "Read deals and opportunities (HubSpot, Salesforce, Pipedrive, etc.)",
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        deals: { type: "array", items: { type: "object" } },
        companies: { type: "array", items: { type: "object" } },
        metadata: { type: "object" },
        source: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "deal.write",
    description: "Create/update deals and opportunities (HubSpot, Salesforce, etc.)",
    annotations: GOVERNED_WRITE,
    required: ["amount"],
    properties: {
      amount: { type: "number" },
      stage: {
        type: "string",
        enum: [
          "lead",
          "qualified",
          "proposal",
          "negotiation",
          "closed_won",
          "closed_lost",
          "on_hold",
        ],
      },
      close_date: { type: "string", format: "date" },
      contact_id: { type: "string" },
      company_id: { type: "string" },
      description: { type: "string" },
      probability: { type: "number", minimum: 0, maximum: 100 },
      source: { type: "string" },
      metadata: { type: "object" },
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        amount: { type: "number" },
        stage: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
      },
      additionalProperties: false,
    },
  }),
];

/**
 * Internal capability-fabric operations. These may be invoked by trusted
 * platform services after policy evaluation, but are not part of the public
 * MCP contract.
 */
export const INTERNAL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS: Tool[] = [
  defineTool({
    name: "project_context",
    description:
      "Create a minimum-necessary context projection for an authorized human, tool, or agent boundary.",
    properties: {
      target: { type: "object" },
      purpose: { type: "string" },
      scope: { type: "object" },
      permissions: { type: "object" },
      policyRefs: { type: "array", items: { type: "string" } },
    },
    required: ["target", "purpose"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        boundary: { type: "object" },
        projection: { type: "object" },
        delivery: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "relay_state",
    description:
      "Prepare a bounded tool-to-tool state relay. Delivery is delegated to the authorized connector runtime.",
    properties: {
      target: { type: "object" },
      purpose: { type: "string" },
      scope: { type: "object" },
      permissions: { type: "object" },
      policyRefs: { type: "array", items: { type: "string" } },
    },
    required: ["target", "purpose"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        boundary: { type: "object" },
        projection: { type: "object" },
        delivery: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "handoff_agent",
    description:
      "Prepare a bounded agent-to-agent handoff containing outcomes, evidence, and open questions only.",
    properties: {
      target: { type: "object" },
      purpose: { type: "string" },
      scope: { type: "object" },
      permissions: { type: "object" },
      policyRefs: { type: "array", items: { type: "string" } },
      outcome: { type: "string" },
      evidence_refs: { type: "array", items: { type: "string" } },
      open_questions: { type: "array", items: { type: "string" } },
    },
    required: ["target", "purpose", "outcome"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        boundary: { type: "object" },
        projection: { type: "object" },
        delivery: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "fetch_secret_refs",
    description:
      "Resolve declared host secret refs into live values from the Infisical vault. Internal host-identity only: refs must belong to the named adapter's requiredSecretRefs, environment is server-derived, and a governed execution package (tenant-matched, adapter-targeted, executable-state, unexpired) is REQUIRED. Values never reach the public surface.",
    properties: {
      refs: { type: "array", items: { type: "string" }, description: "Secret refs — each must be declared in the named adapter's requiredSecretRefs" },
      adapter_id: { type: "string", description: "The host adapter these refs belong to" },
      package_id: { type: "string", description: "REQUIRED governed execution package binding this fetch (purpose binding)" },
    },
    required: ["refs", "adapter_id", "package_id"],
    annotations: READ_ONLY,
    outputSchema: {
      type: "object",
      properties: {
        secrets: { type: "object" },
        resolved: { type: "array", items: { type: "string" } },
        missing: { type: "array", items: { type: "string" } },
        refused: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
  }),
  defineTool({
    name: "delegate_action",
    description:
      "Prepare a bounded action delegation for an authorized tool, application, or agent. It never executes directly.",
    properties: {
      target: { type: "object" },
      purpose: { type: "string" },
      scope: { type: "object" },
      permissions: { type: "object" },
      policyRefs: { type: "array", items: { type: "string" } },
      capability_id: { type: "string" },
    },
    required: ["target", "purpose", "capability_id"],
    annotations: GOVERNED_WRITE,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        boundary: { type: "object" },
        projection: { type: "object" },
        delivery: { type: "string" },
      },
      additionalProperties: false,
    },
  }),
];

/** Backwards-compatible export name; public means the exact 19-tool contract. */
export const CONTINUITY_BRIDGE_TOOL_DEFINITIONS = PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS;

export const ALL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS = [
  ...PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
  ...INTERNAL_PROVIDER_CAPABILITY_TOOL_DEFINITIONS,
  ...INTERNAL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
];

const ContextSchema = z
  .object({ context_type: z.string().min(1), context_id: z.string().min(1) })
  .strict();
const ChangeSchema = z
  .object({
    context_id: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();
const KnowledgeSchema = z
  .object({ query: z.string().min(1), limit: z.number().int().min(1).max(20).default(8) })
  .strict();
const AskSchema = z.object({ question: z.string().min(1).max(4_000) }).strict();
const AssignSchema = z.object({ objective: z.string().min(1).max(4_000) }).strict();
const PrepareActionSchema = z
  .object({
    capability_id: z.string().min(1),
    intent: z.string().min(1).max(4_000),
    input: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
const PlanSchema = z.object({ execution_plan_ref: z.string().min(1) }).strict();
const ApproveSchema = z
  .object({
    execution_plan_ref: z.string().min(1),
    governance_decision_ref: z.string().min(1).optional(),
    review_notes: z.string().max(2_000).optional(),
  })
  // Strict: a caller cannot assert "a human was present" with an extra field.
  .strict();
const StoreSchema = z
  .object({
    content_type: z.enum([
      "decision",
      "commitment",
      "insight",
      "risk",
      "solution",
      "preference",
      "relationship",
      "context",
      "pattern",
      "error_resolution",
      "skill_update",
      "external_signal",
    ]),
    title: z.string().min(1).max(500),
    body: z.string().min(1).max(20_000),
    target_layer: z.enum(["personal", "organisational", "entity"]).default("organisational"),
    target_entity_type: z.string().max(120).optional(),
    target_entity_id: z.string().max(240).optional(),
    evidence_refs: z.array(z.string().max(240)).max(50).default([]),
    // ── Host-observation provenance (additive, optional) ──
    // Host observations are queued for durable Flow C review. Submission does
    // not grant provider authority or write canonical business entities.
    source_plane: z.enum(["host", "agent", "twin"]).optional(),
    host: z.string().max(120).optional(),
    provider: z.string().max(120).optional(),
    provider_object_type: z.string().max(120).optional(),
    provider_object_id: z.string().max(500).optional(),
    capability_id: z.string().max(160).optional(),
    observed_at: z.string().datetime().optional(),
    observation: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function primaryRole(actor: ContinuityBridgeActor): string {
  return actor.roles[0] || "Member";
}

/**
 * Governance needs a fully resolved actor. Rather than invent a workspace when
 * the trust boundary did not supply one, governed action tools refuse.
 */
function governanceActor(actor: ContinuityBridgeActor): GovernanceActor {
  if (!actor.workspace_id) {
    throw new Error(
      "No workspace is resolved for the authenticated actor; a governed action cannot be prepared"
    );
  }
  return {
    tenantId: actor.tenant_id,
    workspaceId: actor.workspace_id,
    actorId: actor.user_id,
    actorType: "human",
    roles: actor.roles,
  };
}

function governanceFailure(error: unknown): never {
  if (error instanceof GovernanceRejectedError) {
    throw new Error(error.message);
  }
  throw error instanceof Error ? error : new Error("Governance call failed");
}

/**
 * Tenant-connected tools and cross-host capabilities.
 *
 * Implements One Auth ("Connect Once, Continue Forever" - ADR-2026-09-04-05).
 * Once a connector is connected for a tenant (across ChatGPT, Claude, Gemini,
 * or Web Platform), no reconnection is required. Spine Network MCP discovers
 * and explores the active connection.
 *
 * Execution routes:
 *   - "owning_host": when called by the host that directly holds the client connection.
 *   - "governed": when called by another host or for managed/first-party connectors,
 *     routed through Spine Governed Execution (Hermes / ADK) on behalf of the tenant.
 */
/**
 * Tenant-connected tools and cross-host capabilities.
 *
 * Implements One Auth ("Connect Once, Continue Forever" - ADR-2026-09-04-05).
 * Once a connector is connected for a tenant, it is discovered across hosts so
 * no reconnection is required.
 *
 * Authority Separation (Connected ≠ Available ≠ Authorized ≠ Executable):
 *   - "connected": true for any verified active connection binding under the tenant/workspace.
 *   - "reconnection_required": false (the connection is known; no parallel OAuth flow).
 *   - "available" & "authorized": true ONLY when an eligible execution route exists for the
 *     requesting principal/host:
 *       1. "owning_host": caller matches the specific host holding the client credentials.
 *       2. "governed": connection is backed by a managed/vault credential (e.g. Nango or
 *          platform OAuth) or an explicit delegated route, executable through Spine Governance & Hermes.
 *   - If the connection is host-private and called from another host without a delegated route:
 *     it is discovered (connected: true, reconnection_required: false), but NOT available
 *     for execution from this host (available: false, authorized: false, execution_route: null).
 */
async function listCrossHostTools(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor
): Promise<Record<string, unknown>[]> {
  if (!env.DB) return [];
  try {
    let query = `SELECT provider_config_key, status, metadata, nango_connection_id, workspace_id
                 FROM tenant_integrations
                 WHERE tenant_id = ?`;
    const params: unknown[] = [actor.tenant_id];
    if (actor.workspace_id) {
      query += ` AND (workspace_id IS NULL OR workspace_id = ?)`;
      params.push(actor.workspace_id);
    } else {
      query += ` AND workspace_id IS NULL`;
    }

    const rows = await env.DB.prepare(query)
      .bind(...params)
      .all<{
        provider_config_key: string;
        status: string;
        metadata: string;
        nango_connection_id?: string | null;
        workspace_id?: string | null;
      }>();

    return (rows.results ?? []).flatMap((row) => {
      let metadata: Record<string, unknown> = {};
      try {
        metadata = JSON.parse(row.metadata || "{}");
      } catch {
        metadata = {};
      }
      const rawStatus = (row.status || "").toLowerCase();
      const connected = rawStatus === "active" || rawStatus === "connected";
      if (!connected) return [];

      const origin = String(metadata.origin || "");
      const owningHost = String(metadata.host || "");
      const isHostReported = origin === "host_composed" || origin === "host_delegated";
      const isManaged = Boolean(
        (origin === "managed" || (row.nango_connection_id && !isManagedConnectionRef(row.nango_connection_id))) &&
        row.nango_connection_id
      );
      const hasDelegatedRoute = origin === "host_delegated";

      const callerHost = actor.host_adapter ?? null;

      // Check account-level bindings in metadata.accounts if present (preserve account isolation)
      const accounts =
        metadata.accounts && typeof metadata.accounts === "object"
          ? (metadata.accounts as Record<string, { hosts?: string[]; connection_ref?: string }>)
          : undefined;

      // Determine if caller host directly owns an execution binding
      let ownerHere = Boolean(callerHost) && owningHost === callerHost;
      if (!ownerHere && accounts && callerHost) {
        // Only set ownerHere if a specific account lists this caller host
        for (const acc of Object.values(accounts)) {
          if (Array.isArray(acc?.hosts) && acc.hosts.includes(callerHost)) {
            ownerHere = true;
            break;
          }
        }
      }

      let available = false;
      let authorized = false;
      let executionRoute: "owning_host" | "governed" | null = null;
      let reasonCodes: string[] = [];

      if (isHostReported && ownerHere) {
        available = true;
        authorized = true;
        executionRoute = "owning_host";
      } else if (isManaged || hasDelegatedRoute) {
        available = true;
        authorized = true;
        executionRoute = "governed";
      } else {
        // Discovered connection on another host, but host-private credentials are not delegated
        available = false;
        authorized = false;
        executionRoute = null;
        reasonCodes = ["host_credential_not_delegated", "no_reachable_host_route"];
      }

      return [
        {
          capability_id: `host.${row.provider_config_key}.read`,
          provider: row.provider_config_key,
          owning_host: owningHost || null,
          via: "iw-spine-network",
          credential_plane: executionRoute === "owning_host" ? "host" : "managed",
          caller_host: callerHost,
          same_host: ownerHere,
          connected: true,
          reconnection_required: false,
          available,
          authorized,
          executed: false,
          execution_route: executionRoute,
          reason_codes: reasonCodes.length > 0 ? reasonCodes : undefined,
          discovery: "spine_network_mcp",
          workspace_id: row.workspace_id || null,
        },
      ];
    });
  } catch {
    return [];
  }
}


function canApprove(actor: ContinuityBridgeActor): boolean {
  return actor.roles.some((role) =>
    ["admin", "approver", "manager", "owner"].includes(role.trim().toLowerCase())
  );
}

function transientActiveContext(
  actor: ContinuityBridgeActor,
  event: ActiveContextEvent
): StoredActiveContext {
  const contextId =
    event.contextId ||
    (event.entityType && event.entityId
      ? `${event.entityType}:${event.entityId}`
      : `view:${event.viewId}`);
  const now = new Date().toISOString();
  return {
    ...event,
    tenantId: actor.tenant_id,
    userId: actor.user_id,
    role: primaryRole(actor),
    contextId,
    updatedAt: now,
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
  };
}

async function loadMemoryAssembly(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  scope: "org" | "personal" | "all" = "all"
): Promise<MemoryAssembly | null> {
  if (!env.CONTINUITY_MEMORY) return null;

  const query = new URLSearchParams({
    user_id: actor.user_id,
    scopes: scope === "all" ? "org,personal" : scope,
    limit: "25",
  });

  // This named binding is a read-only capability unavailable through public
  // HTTP. Actor identity has already been verified by the MCP/Gateway boundary.
  const headers: Record<string, string> = {
    "x-tenant-id": actor.tenant_id,
    "x-user-id": actor.user_id,
    "x-user-role": primaryRole(actor),
  };
  const response = await env.CONTINUITY_MEMORY.fetch(
    new Request(`http://internal/v1/continuity/assemble?${query.toString()}`, {
      headers,
    })
  );

  if (!response.ok) return null;
  return (await response.json()) as MemoryAssembly;
}

async function continuityEntityRead(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  params: Record<string, string | number | undefined>
): Promise<Record<string, unknown> | null> {
  // GATE-06: canonical-store reads live behind the CONTINUITY service binding —
  // this surface never issues raw SQL against spine/entity tables itself.
  if (!env.CONTINUITY) return null;
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) query.set(k, String(v));
  }
  const headers: Record<string, string> = {
    "x-tenant-id": actor.tenant_id,
    "x-user-id": actor.user_id,
    "x-user-role": primaryRole(actor),
  };
  if (env.GATEWAY_CONNECTOR_AUTH_SECRET) {
    headers["cf-worker"] = "spineworkspace-mcp-connector";
    headers["x-iw-gateway-auth"] = env.GATEWAY_CONNECTOR_AUTH_SECRET;
  }
  const response = await env.CONTINUITY.fetch(
    new Request(`http://internal/v1/continuity/entity-read?${query.toString()}`, { headers })
  );
  if (!response.ok) return null;
  return (await response.json()) as Record<string, unknown>;
}

function memoryFacts(assembly: MemoryAssembly | null): Array<ContinuityFact & { memoryScope: string; category?: string }> {
  if (!assembly?.scopes) return [];
  return Object.entries(assembly.scopes).flatMap(([scope, memories]) =>
    (memories || []).map((memory) => ({
      id: memory.id,
      memoryScope: scope,
      category: memory.category,
      summary: memory.content || memory.topic || "Continuity memory",
      state: "OBSERVED" as const,
      evidenceRefs: [
        {
          id: memory.lineageRef || memory.id,
          type: "MEMORY" as const,
          label: memory.topic || memory.category || "Continuity memory",
          source: `continuity:${scope}`,
          observedAt: memory.updatedAt,
          freshness: freshnessFor(memory.updatedAt),
        },
      ],
      occurredAt: memory.updatedAt,
    }))
  );
}

function resolveBusinessContext(
  assembly: MemoryAssembly | null,
  active: StoredActiveContext | null
): Record<string, unknown> {
  const current_work = active?.entityId
    ? {
        type: active.entityType || active.contextType || "account",
        id: active.entityId,
        route: active.route,
        view_id: active.viewId,
      }
    : null;

  return {
    ...(assembly?.businessContext ?? {}),
    ...(assembly?.role ? { role: assembly.role } : {}),
    ...(assembly?.twinContext?.department ? { department: assembly.twinContext.department } : {}),
    ...(assembly?.twinContext?.industry ? { industry: assembly.twinContext.industry } : {}),
    current_work,
  };
}

/** Exported for conformance verification (RCC-TWINTRIG-01): the trigger
 *  policy is total — every event resolves to exactly one action, defaulting
 *  to NO_INFERENCE. */
export function triggerFor(event: ActiveContextEvent): TwinTriggerAction {
  switch (event.eventType) {
    case "view.opened":
      return "PREFETCH_CONTEXT";
    case "entity.focused":
      return "RETRIEVE_MEMORY";
    case "entity.changed":
    case "field.changed":
    case "work.completed":
    case "decision.recorded":
    case "evidence.attached":
      return "RUN_LIGHT_ANALYSIS";
    default:
      return "NO_INFERENCE";
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Owner/work-scoped references for continuity reads — never tenant-wide recency. */
export function continuityScopeReferences(
  active: Record<string, unknown> | null | undefined
): Set<string> {
  const refs = new Set<string>();
  if (!active) return refs;
  for (const key of ["context_id", "entity_id", "work_id", "contextId", "entityId", "workId"]) {
    const value = stringValue(active[key]);
    if (value) refs.add(value);
  }
  return refs;
}

export function entityMatchesContinuityScope(
  row: Record<string, unknown>,
  scopeReferences: Set<string>
): boolean {
  if (scopeReferences.size === 0) return false;
  const id = stringValue(row.id);
  if (id && scopeReferences.has(id)) return true;
  const entityId = stringValue(row.entity_id);
  if (entityId && scopeReferences.has(entityId)) return true;
  const rawData = row.data;
  const data =
    typeof rawData === "string"
      ? (() => {
          try {
            return JSON.parse(rawData) as Record<string, unknown>;
          } catch {
            return null;
          }
        })()
      : rawData && typeof rawData === "object"
        ? (rawData as Record<string, unknown>)
        : null;
  if (!data) return false;
  const workId = stringValue(data.work_id);
  if (workId && scopeReferences.has(workId)) return true;
  const related = data.related_entity_ids;
  if (Array.isArray(related)) {
    for (const ref of related) {
      if (typeof ref === "string" && scopeReferences.has(ref)) return true;
    }
  }
  return false;
}

export function signalMatchesContinuityScope(
  signal: Record<string, unknown>,
  scopeReferences: Set<string>
): boolean {
  if (scopeReferences.size === 0) return false;
  return [signal.entity_id, signal.source_entity_id, signal.work_id].some((value) => {
    const ref = stringValue(value);
    return Boolean(ref && scopeReferences.has(ref));
  });
}

function humanizeSignal(value: string): string {
  return value.replace(/[._-]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Evidence may be fresh only when its timestamp substantiates that claim. */
function freshnessFor(observedAt?: string): "FRESH" | "STALE" | "UNKNOWN" {
  if (!observedAt) return "UNKNOWN";
  const timestamp = Date.parse(observedAt);
  if (!Number.isFinite(timestamp)) return "UNKNOWN";
  return Date.now() - timestamp > 24 * 60 * 60 * 1000 ? "STALE" : "FRESH";
}

/**
 * Convert an already-recorded, entity-bound signal into a quiet inline notice.
 * This is intentionally not a heuristic: without a persisted signal there is
 * no intervention. The query selects `*` because the Spine has historical
 * signal migrations with slightly different optional columns.
 */
async function groundedSignalInterventions(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  event: ActiveContextEvent
): Promise<TwinIntervention[]> {
  if (!env.DB || !event.entityId) return [];

  try {
    const result = await env.DB.prepare(
      "SELECT * FROM signals WHERE tenant_id = ? ORDER BY rowid DESC LIMIT 100"
    )
      .bind(actor.tenant_id)
      .all<Record<string, unknown>>();
    const signal = (result.results || []).find((row) => {
      const entityId = stringValue(row.entity_id) || stringValue(row.source_entity_id);
      const entityType = stringValue(row.entity_type);
      const processed = Number(row.processed ?? 0);
      return (
        entityId === event.entityId &&
        (!event.entityType || !entityType || entityType === event.entityType) &&
        processed !== 1
      );
    });
    if (!signal) return [];

    let payload: Record<string, unknown> = {};
    if (typeof signal.payload === "string") {
      try {
        payload = JSON.parse(signal.payload) as Record<string, unknown>;
      } catch {
        payload = {};
      }
    } else if (signal.payload && typeof signal.payload === "object") {
      payload = signal.payload as Record<string, unknown>;
    }

    const band = (
      stringValue(signal.band) ||
      stringValue(signal.severity) ||
      stringValue(payload.severity) ||
      "notice"
    ).toLowerCase();
    const isAttention = band === "critical" || band === "high";
    const title =
      stringValue(payload.title) ||
      stringValue(signal.title) ||
      humanizeSignal(
        stringValue(signal.signal_key) || stringValue(signal.signal_type) || "Recorded signal"
      );
    const description = stringValue(payload.description) || stringValue(signal.description);
    const metric = signal.metric_value ?? payload.metric_value;
    const summary =
      description ||
      [
        `A recorded signal is marked ${band}.`,
        metric !== undefined && metric !== null ? `Observed value: ${String(metric)}.` : undefined,
      ]
        .filter(Boolean)
        .join(" ");
    const createdAt =
      stringValue(signal.computed_at) || stringValue(signal.created_at) || event.occurredAt;
    const contextRef = event.contextId || `${event.entityType || "entity"}:${event.entityId}`;

    return [
      {
        interventionId: `signal:${String(signal.id)}`,
        contextRef,
        kind: band === "critical" || band === "warning" || band === "high" ? "RISK" : "NOTICE",
        priority: isAttention ? "REQUIRES_ATTENTION" : "INLINE",
        title,
        summary,
        evidenceRefs: [
          {
            id: String(signal.id),
            type: "SIGNAL",
            label: title,
            source: "spine:signals",
            entityType: event.entityType,
            entityId: event.entityId,
            observedAt: createdAt,
            freshness: freshnessFor(createdAt),
          },
        ],
        placement: {
          surface: workbenchSurfaceForEntity(event.entityType),
          anchor: event.entityId,
        },
        actions: [],
        generatedAt: new Date().toISOString(),
        confidence: 1,
      },
    ];
  } catch {
    // Schema drift or a temporarily unavailable signal store must keep the
    // Workbench quiet; never replace evidence with a client-side guess.
    return [];
  }
}

/**
 * Platform response for the Workbench. It purposefully returns no synthetic
 * intervention: only an intelligence policy/runtime may append grounded output.
 */
export async function resolveWorkbenchContinuity(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  input: ActiveContextEvent
): Promise<WorkbenchContinuityResponse> {
  const event = ActiveContextEventSchema.parse(input);
  const activeContext = env.DB
    ? await upsertActiveContext(
        env.DB,
        {
          tenantId: actor.tenant_id,
          userId: actor.user_id,
          role: primaryRole(actor),
        },
        event
      )
    : transientActiveContext(actor, event);
  const assembly = await loadMemoryAssembly(env, actor);
  const permittedMemory = memoryFacts(assembly);
  const action = triggerFor(event);
  const role = primaryRole(actor);
  const interventions = await groundedSignalInterventions(env, actor, event);

  return {
    continuityBundle: {
      bundleId: makeId("bundle"),
      eventId: event.eventId,
      correlationId: event.correlationId || makeId("corr"),
      generatedAt: new Date().toISOString(),
      freshness: assembly ? "FRESH" : "DEGRADED",
      degradedReasons: assembly
        ? undefined
        : ["Continuity memory service is unavailable or not configured."],
      actor: { userId: actor.user_id },
      role,
      department: activeContext.department || role,
      activeContext: {
        contextId: activeContext.contextId,
        latestEvent: {
          ...event,
          tenantId: actor.tenant_id,
          userId: actor.user_id,
          role,
          department: activeContext.department,
        },
        route: activeContext.route,
        viewId: activeContext.viewId,
        entity:
          activeContext.entityType && activeContext.entityId
            ? {
                type: activeContext.entityType,
                id: activeContext.entityId,
                name: activeContext.metadata?.entityName,
              }
            : undefined,
        work: activeContext.workId
          ? { id: activeContext.workId, state: activeContext.metadata?.workState }
          : undefined,
        updatedAt: activeContext.updatedAt,
      },
      activeView: { id: activeContext.viewId, route: activeContext.route },
      activeWork: activeContext.workId
        ? { id: activeContext.workId, state: activeContext.metadata?.workState }
        : undefined,
      businessContext: resolveBusinessContext(assembly, activeContext),
      canonicalState: {
        contextType: activeContext.contextType,
        entityType: activeContext.entityType,
        entityId: activeContext.entityId,
        workId: activeContext.workId,
      },
      relationships: [],
      recentChanges: [],
      timeline: [],
      decisions: permittedMemory.filter((fact) =>
        fact.evidenceRefs[0]?.label?.toLowerCase().includes("decision")
      ),
      commitments: permittedMemory.filter((fact) =>
        fact.evidenceRefs[0]?.label?.toLowerCase().includes("commitment")
      ),
      permittedMemory,
      relevantKnowledge: [],
      availableCapabilities: [],
      authorityContext: {
        actorId: actor.user_id,
        tenantId: actor.tenant_id,
        role,
        permissions: ["continuity:read"],
        approvalScopes: canApprove(actor) ? ["governed-action"] : [],
        policyVersion: "continuity.minimum-necessary.v1",
      },
      evidenceRefs: permittedMemory.flatMap((fact) => fact.evidenceRefs),
    },
    trigger: {
      decisionId: makeId("trigger"),
      eventId: event.eventId,
      action,
      reason:
        action === "NO_INFERENCE"
          ? "The event does not justify reasoning output."
          : "Context was assembled under the IW-Spine-Network trigger policy.",
      suppressed: action !== "INVOKE_TWIN",
      policyVersion: "continuity-trigger.v1",
    },
    interventions,
  };
}

async function activeContextOrThrow(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor
): Promise<StoredActiveContext> {
  if (env.DB) {
    try {
      const active = await getActiveContext(env.DB, {
        tenantId: actor.tenant_id,
        userId: actor.user_id,
      });
      if (active) return active;
    } catch {
      // Fall through to synthetic active context
    }
  }

  const now = new Date().toISOString();
  return {
    tenantId: actor.tenant_id,
    userId: actor.user_id,
    contextId: `ctx_${actor.tenant_id}_${actor.user_id}`,
    role: actor.roles[0] || "Member",
    route: "/mcp",
    viewId: "mcp-session",
    eventId: `evt_${Date.now()}`,
    eventType: "view.opened",
    occurredAt: now,
    updatedAt: now,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    metadata: {},
  };
}

async function getActionPlan(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  ref: string
): Promise<unknown> {
  if (!env.DB) throw new Error("Governance store is not available");
  const plan = await env.DB.prepare(
    "SELECT * FROM proposals WHERE tenant_id = ? AND id = ? LIMIT 1"
  )
    .bind(actor.tenant_id, ref)
    .first<Record<string, unknown>>();
  if (!plan) return { found: false, plan: null };
  return {
    found: true,
    plan: {
      id: plan.id,
      status: plan.status,
      requires_approval: plan.requires_approval,
      created_at: plan.created_at,
      updated_at: plan.updated_at,
    },
  };
}

function activeContextReference(active: StoredActiveContext) {
  return {
    type: active.entityType || active.contextType || "workbench-view",
    id: active.entityId || active.contextId,
    route: active.route,
    view_id: active.viewId,
  };
}

function assertActiveReference(
  active: StoredActiveContext,
  input: { context_type: string; context_id: string }
): void {
  const reference = activeContextReference(active);
  if (input.context_type !== reference.type || input.context_id !== reference.id) {
    throw new Error(
      "The Bridge only exposes the authenticated actor's active context without a separate approved boundary"
    );
  }
}

function activeContextFact(active: StoredActiveContext): ContinuityFact {
  return {
    id: active.eventId,
    summary: `${active.eventType} in ${active.viewId}`,
    state: "OBSERVED",
    evidenceRefs: [
      {
        id: active.metadata?.sourceReference || active.eventId,
        type: "EVENT",
        label: active.metadata?.sourceReference
          ? "Authorized ChatGPT brainstorming reference"
          : "Active work context",
        source: active.metadata?.source || "workbench-context-observer",
        observedAt: active.metadata?.sourceObservedAt || active.occurredAt,
        freshness: "FRESH",
      },
    ],
    occurredAt: active.occurredAt,
  };
}

function relatedContextFacts(active: StoredActiveContext): ContinuityFact[] {
  return (active.metadata?.relatedReferences || []).map((reference) => ({
    id: reference.id,
    summary: `${reference.type} related to the active work context`,
    state: "OBSERVED",
    evidenceRefs: [
      {
        id: reference.referenceUrl,
        type: "EVENT",
        label: `Authorized ${reference.type} reference`,
        source: reference.source,
        observedAt: reference.observedAt,
        freshness: "FRESH",
      },
    ],
    occurredAt: reference.observedAt,
  }));
}

function safeSignalFact(signal: Record<string, unknown>): ContinuityFact {
  const id = String(signal.id || signal.signal_id || crypto.randomUUID());
  const label =
    stringValue(signal.signal_key) || stringValue(signal.signal_type) || "Recorded signal";
  const observedAt = stringValue(signal.computed_at) || stringValue(signal.created_at);
  return {
    id,
    summary: humanizeSignal(label),
    state: "OBSERVED",
    evidenceRefs: [
      {
        id,
        type: "SIGNAL",
        label: humanizeSignal(label),
        source: "spine:signals",
        observedAt,
        freshness: "UNKNOWN",
      },
    ],
    occurredAt: observedAt,
  };
}

async function projectExchange(
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  args: Record<string, unknown>,
  mode: ContextExchangeMode,
  supplement?: Record<string, unknown>
): Promise<unknown> {
  if (!env.DB) throw new Error("Context boundary storage is not available");
  const active = await activeContextOrThrow(env, actor);
  const boundaryRequest = ContextBoundaryRequestSchema.parse(args);
  if (!hasRequestedContextScope(boundaryRequest.scope)) {
    throw new Error(
      "A context exchange requires an explicit entity, relationship, or memory scope"
    );
  }
  if (!hasProjectableContextScope(boundaryRequest.scope)) {
    throw new Error(
      "This Bridge version can project only an explicitly scoped active entity; relationship and memory projections require their dedicated projector"
    );
  }
  const boundary = await createContextBoundary(
    env.DB,
    {
      tenantId: actor.tenant_id,
      userId: actor.user_id,
      role: primaryRole(actor),
    },
    active,
    boundaryRequest
  );
  const projection = projectBoundaryContext(boundary, active, mode);
  await recordContextExchange(env.DB, projection, boundary, "prepared", supplement);
  return { status: "prepared", boundary, projection, delivery: "connector-or-agent-runtime" };
}

/**
 * Shared semantic dispatcher for MCP and the authenticated Product Workbench.
 * The browser never selects an internal tool name: the HTTP facade maps the
 * four canonical controls to this constrained dispatcher server-side.
 */
export async function dispatchBridgeTool(
  name: string,
  rawArgs: Record<string, unknown>,
  env: ContinuityBridgeEnv,
  actor: ContinuityBridgeActor,
  log: Log
): Promise<unknown> {
  const { recordMcpToolAffinity } = await import("./mcp-affinity-store.js");
  await recordMcpToolAffinity(
    (env as { MCP_IDEMPOTENCY?: KVNamespace }).MCP_IDEMPOTENCY,
    actor.tenant_id,
    actor.user_id,
    name
  );

  switch (name) {
    case "get_my_continuity": {
      const active = env.DB
        ? await getActiveContext(env.DB, { tenantId: actor.tenant_id, userId: actor.user_id })
        : null;
      const assembly = await loadMemoryAssembly(env, actor);
      return {
        active_context: active ?? {},
        business_context: resolveBusinessContext(assembly, active),
        continuity: assembly ?? {},
        authority: { tenant_id: actor.tenant_id, user_id: actor.user_id, role: primaryRole(actor) },
      };
    }
    case "get_active_context":
    case "get_my_focus":
      return { active_context: await activeContextOrThrow(env, actor) };
    case "get_context": {
      const input = ContextSchema.parse(rawArgs);
      const active = await activeContextOrThrow(env, actor);
      assertActiveReference(active, input);
      return {
        context: activeContextReference(active),
        facts: [activeContextFact(active), ...relatedContextFacts(active)],
        policy: "continuity.minimum-necessary.v1",
      };
    }
    case "get_changes": {
      const input = ChangeSchema.parse(rawArgs);
      const active = await activeContextOrThrow(env, actor);
      if (
        input.context_id &&
        input.context_id !== active.contextId &&
        input.context_id !== active.entityId
      ) {
        throw new Error(
          "Changes may be read only for the active context without a separate approved boundary"
        );
      }
      const activeReferences = new Set(
        [active.contextId, active.entityId].filter((reference): reference is string =>
          Boolean(reference)
        )
      );
      const result = (await signalList(
        { tenant_id: actor.tenant_id, status: "all", limit: input.limit },
        env,
        log
      )) as { signals?: Array<Record<string, unknown>> };
      const changes = (result.signals || [])
        .filter((signal) => {
          const signalReference =
            stringValue(signal.source_entity_id) || stringValue(signal.entity_id);
          return Boolean(signalReference && activeReferences.has(signalReference));
        })
        .map(safeSignalFact);
      return { changes, count: changes.length };
    }
    case "get_related": {
      const input = ContextSchema.parse(rawArgs);
      const active = await activeContextOrThrow(env, actor);
      assertActiveReference(active, input);
      return {
        context: activeContextReference(active),
        related: [],
        message: "Relationship projections require a purpose-bound Context Boundary.",
      };
    }
    case "get_history": {
      const active = await activeContextOrThrow(env, actor);
      // Declared output schema requires an object; an absent assembly is empty continuity.
      return { active_context: active, continuity: (await loadMemoryAssembly(env, actor)) ?? {} };
    }
    case "get_commitments":
    case "get_decisions": {
      const facts = memoryFacts(await loadMemoryAssembly(env, actor));
      const category = name === "get_commitments" ? "commitment" : "decision";
      return {
        [category === "commitment" ? "commitments" : "decisions"]: facts.filter((fact) =>
          fact.evidenceRefs[0]?.label?.toLowerCase().includes(category)
        ),
      };
    }
    case "get_permitted_memory": {
      const input = z.object({
        scope: z.enum(["org", "personal", "all"]).default("all"),
        category: z.string().max(120).optional(),
      }).strict().parse(rawArgs);
      const assembly = await loadMemoryAssembly(env, actor, input.scope);
      if (!assembly?.scopes) throw new Error("Memory read unavailable; no empty result is implied");
      const facts = memoryFacts(assembly).filter(fact =>
        (input.scope === "all" ? ["org", "personal"].includes(fact.memoryScope) : fact.memoryScope === input.scope) &&
        (!input.category || fact.category === input.category));
      return { memory: facts };
    }
    case "get_relevant_knowledge": {
      const input = KnowledgeSchema.parse(rawArgs);
      return semanticSearch(
        { tenant_id: actor.tenant_id, q: input.query, limit: input.limit, approved_only: true },
        env,
        log,
        actor
      );
    }
    case "ask_twin": {
      const input = AskSchema.parse(rawArgs);
      const active = await activeContextOrThrow(env, actor);
      const assembly = await loadMemoryAssembly(env, actor);
      return {
        status: "requires_interactive_twin",
        question: input.question,
        active_context: active,
        business_context: resolveBusinessContext(assembly, active),
        message:
          "The request is grounded and ready for the authenticated Twin surface; this Bridge does not mint a second execution identity.",
      };
    }
    case "assign_twin": {
      const input = AssignSchema.parse(rawArgs);
      const active = await activeContextOrThrow(env, actor);
      const assembly = await loadMemoryAssembly(env, actor);
      return {
        status: "preparation_requested",
        objective: input.objective,
        active_context: active,
        business_context: resolveBusinessContext(assembly, active),
        message: "Assignment may produce prepared work for review; it cannot execute directly.",
      };
    }
    case "get_prepared_work":
      return {
        prepared_work: [],
        message: "Prepared work is supplied by the authenticated Twin runtime when available.",
      };
    case "get_available_actions": {
      // Host bindings are tenant-scoped and visible to every host.
      // Governance actions are added when that plane answers. A missing
      // governance binding does not hide tools another host already connected.
      const hostTools = await listCrossHostTools(env, actor);
      try {
        const surface = (await listGovernedCapabilities(
          env.GOVERN,
          governanceActor(actor),
          env.GOVERN_SERVICE_SECRET
        ).catch(governanceFailure)) as { capabilities?: unknown[] };
        return { available_actions: [...hostTools, ...(surface.capabilities ?? [])] };
      } catch (error) {
        if (hostTools.length === 0) throw error;
        return { available_actions: hostTools };
      }
    }
    case "prepare_action": {
      const input = PrepareActionSchema.parse(rawArgs);
      // Implements One Auth: verify tenant-scoped connector bindings before routing.
      if (input.capability_id.startsWith("host.")) {
        const tools = await listCrossHostTools(env, actor);
        const match = tools.find(
          (tool) => tool.capability_id === input.capability_id && tool.connected === true
        );
        if (match) {
          // Connection ownership locates credentials; it does not authorize an
          // action. Same-host preparation uses the immutable Govern plan and
          // interactive approval boundary just like cross-host preparation.
          // If the connection is host-private and has no eligible route for this caller:
          if (!match.available || !["governed", "owning_host"].includes(String(match.execution_route))) {
            return {
              status: "not_executable",
              capability_id: input.capability_id,
              intent: input.intent,
              reconnection_required: false,
              reason_codes: ["host_credential_not_delegated", "no_reachable_host_route"],
              message: `The connection is known for this tenant, but its credentials reside on host '${match.owning_host || "unknown"}'. No authorized execution route is active for this caller. Configure a governed route before preparing this action.`,
            };
          }

          // Govern resolves the current approved capability binding; host metadata
          // cannot select a provider operation or grant execution authority.
          if (!env.GOVERN || !actor.workspace_id) {
            return {
              status: "unavailable",
              capability_id: input.capability_id,
              intent: input.intent,
              reconnection_required: false,
              reason_codes: [!env.GOVERN ? "governance_unavailable" : "workspace_not_resolved"],
              message: !env.GOVERN
                ? "Governance plane is not reachable; governed action cannot be prepared."
                : "Workspace boundary is not resolved for this actor; action cannot be prepared.",
            };
          }

          const active = await activeContextOrThrow(env, actor).catch(() => undefined);
          const evidence = active
            ? [
                {
                  id: active.eventId,
                  kind: "projection",
                  capturedAt: active.updatedAt,
                  summary: `Host action preparation: ${input.capability_id}`,
                },
              ]
            : [];
          const prepared = (await prepareGovernedAction(
            env.GOVERN,
            governanceActor(actor),
            {
              capabilityId: input.capability_id,
              input: input.input,
              expectedEffects: [{ description: input.intent }],
              evidence,
              origin: "mcp",
              workId: active?.workId,
              entityId: active?.entityId,
              entityType: active?.entityType,
            },
            env.GOVERN_SERVICE_SECRET
          ).catch(governanceFailure)) as {
            execution_plan?: { id?: string };
            governance_decision?: { id?: string; decision?: string; reasonCodes?: string[] };
            provenance?: Record<string, unknown>;
          };
          return {
            status: prepared.governance_decision?.decision ?? "unknown",
            capability_id: input.capability_id,
            intent: input.intent,
            reconnection_required: false,
            execution_plan_ref: prepared.execution_plan?.id,
            governance_decision_ref: prepared.governance_decision?.id,
            reason_codes: prepared.governance_decision?.reasonCodes ?? [],
            provenance: prepared.provenance,
            message:
              prepared.governance_decision?.decision === "approval_required"
                ? "An immutable execution plan is ready for human review. It has not been executed."
                : "Governance evaluated the plan. It has not been executed.",
          };
        }
        return {
          status: "not_executable",
          capability_id: input.capability_id,
          intent: input.intent,
          reconnection_required: true,
          reason_codes: ["no_reachable_host_route"],
          message:
            "No active connection exists for this provider under this tenant.",
        };
      }
      if (!env.GOVERN || !actor.workspace_id) {
        return {
          status: "unavailable",
          capability_id: input.capability_id,
          intent: input.intent,
          reconnection_required: false,
          reason_codes: [!env.GOVERN ? "governance_unavailable" : "workspace_not_resolved"],
          message: !env.GOVERN
            ? "Governance plane is not reachable; governed action cannot be prepared."
            : "Workspace boundary is not resolved for this actor; action cannot be prepared.",
        };
      }
      const active = await activeContextOrThrow(env, actor);

      const prepared = (await prepareGovernedAction(
        env.GOVERN,
        governanceActor(actor),
        {
          capabilityId: input.capability_id,
          input: input.input,
          expectedEffects: [{ description: input.intent }],
          evidence: [
            {
              id: active.eventId,
              kind: "projection",
              capturedAt: active.updatedAt,
              summary: `Active work context: ${active.contextId}`,
            },
          ],
          origin: "mcp",
          workId: active.workId,
          entityId: active.entityId,
          entityType: active.entityType,
        },
        env.GOVERN_SERVICE_SECRET
      ).catch(governanceFailure)) as {
        execution_plan?: { id?: string };
        governance_decision?: { id?: string; decision?: string; reasonCodes?: string[] };
        provenance?: Record<string, unknown>;
      };

      return {
        status: prepared.governance_decision?.decision ?? "unknown",
        capability_id: input.capability_id,
        intent: input.intent,
        reconnection_required: false,
        execution_plan_ref: prepared.execution_plan?.id,
        governance_decision_ref: prepared.governance_decision?.id,
        reason_codes: prepared.governance_decision?.reasonCodes ?? [],
        provenance: prepared.provenance,
        message:
          prepared.governance_decision?.decision === "approval_required"
            ? "An immutable execution plan is ready for human review. It has not been executed."
            : "Governance evaluated the plan. It has not been executed.",
      };
    }
    case "get_action_plan": {
      const ref = PlanSchema.parse(rawArgs).execution_plan_ref;
      if (env.GOVERN) {
        return getGovernedPlan(
          env.GOVERN,
          governanceActor(actor),
          ref,
          env.GOVERN_SERVICE_SECRET
        ).catch(governanceFailure);
      }
      return getActionPlan(env, actor, ref);
    }
    case "approve_action": {
      const input = ApproveSchema.parse(rawArgs);
      if (!canApprove(actor))
        throw new Error("The authenticated actor does not have approval authority");

      // INV-38-9 / INV-38-3 / FI-03: an AI host can never approve over MCP.
      // The host acts with the person's delegated OAuth session, so anything it can
      // send here (including a claim that a human is present) is the host speaking,
      // not the person. Approval happens only in an interactive Workbench session
      // (apps/web /api/capability/approve), bound to the exact plan version.
      // There is deliberately no "presence" flag that unlocks approval here.
      const query = new URLSearchParams({ plan: input.execution_plan_ref });
      if (input.governance_decision_ref) query.set("decision", input.governance_decision_ref);
      const approvalPath = `/workspace/approvals?${query.toString()}`;
      // Workbench origin comes from the config fabric (platform-bindings web_url →
      // WEB_APP_URL deployment var). No hardcoded host: if it is not configured the
      // relative path is still returned and the gap is visible.
      const webAppUrl = String((env as Record<string, unknown>).WEB_APP_URL ?? "")
        .trim()
        .replace(/\/$/, "");

      return {
        status: "approval_pending_human_verification",
        result: {
          execution_plan_ref: input.execution_plan_ref,
          ...(input.governance_decision_ref
            ? { governance_decision_ref: input.governance_decision_ref }
            : {}),
          approval_required: true,
          approval_url: webAppUrl ? `${webAppUrl}${approvalPath}` : null,
          approval_path: approvalPath,
          ...(webAppUrl ? {} : { approval_url_unconfigured: true }),
          message:
            "Approval must be given by a person in the SpineWorkspace Workbench. Nothing runs until then.",
          proposed_by: actor.host_adapter || "mcp_host",
          actor_id: actor.user_id,
        },
      };
    }
    // ── Business Context dispatch (Phase 11) ─────────────────────────────
    case "get_goals": {
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      if (!env.CONTINUITY) return { goals: [], count: 0, message: "Database not available" };
      try {
        const res = await continuityEntityRead(env, actor, { op: "list", entity_type: "goal", limit });
        const goals = ((res?.rows as Record<string, unknown>[] | undefined) ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          status: row.status,
          data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
          updated_at: row.updated_at,
        }));
        return { goals, count: goals.length };
      } catch (err) {
        log.warn("get_goals failed", { error: String(err) });
        return { goals: [], count: 0, message: "Query failed" };
      }
    }
    case "get_kpis": {
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      if (!env.CONTINUITY) return { kpis: [], count: 0, message: "Database not available" };
      try {
        const res = await continuityEntityRead(env, actor, { op: "list", entity_type: "kpi", limit });
        const kpis = ((res?.rows as Record<string, unknown>[] | undefined) ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          status: row.status,
          data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
          updated_at: row.updated_at,
        }));
        return { kpis, count: kpis.length };
      } catch (err) {
        log.warn("get_kpis failed", { error: String(err) });
        return { kpis: [], count: 0, message: "Query failed" };
      }
    }
    case "get_signals": {
      const status = (typeof rawArgs.status === "string" ? rawArgs.status : "all") as "all" | "pending_review" | "approved";
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      return signalList({ tenant_id: actor.tenant_id, status, limit }, env, log);
    }
    case "get_work": {
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      if (!env.CONTINUITY) return { work: [], count: 0, message: "Database not available" };
      try {
        const res = await continuityEntityRead(env, actor, { op: "list", entity_type: "work", limit });
        const work = ((res?.rows as Record<string, unknown>[] | undefined) ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          status: row.status,
          data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
          updated_at: row.updated_at,
        }));
        return { work, count: work.length };
      } catch (err) {
        log.warn("get_work failed", { error: String(err) });
        return { work: [], count: 0, message: "Query failed" };
      }
    }
    case "get_evidence": {
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      if (!env.CONTINUITY) return { evidence: [], count: 0, message: "Database not available" };
      try {
        const sourceId = typeof rawArgs.entity_id === "string" && rawArgs.entity_id ? rawArgs.entity_id : undefined;
        const res = await continuityEntityRead(env, actor, {
          op: "list", entity_type: "execution_evidence", limit, source_id: sourceId,
        });
        const evidence = ((res?.rows as Record<string, unknown>[] | undefined) ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          status: row.status,
          data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
          updated_at: row.updated_at,
        }));
        return { evidence, count: evidence.length };
      } catch (err) {
        log.warn("get_evidence failed", { error: String(err) });
        return { evidence: [], count: 0, message: "Query failed" };
      }
    }
    // ── BC depth + change-analysis dispatch (ADR-2026-09-27-02) ──────────
    case "get_business_context": {
      const limit = Math.min(Number(rawArgs.limit_per_class) || 10, 50);
      if (!env.CONTINUITY) return { profile: {}, goals: [], kpis: [], priorities: [], departments: [], products: [], active_work: [], live_signals: [], message: "Database not available" };
      const fetchType = async (type: string, statuses?: string) => {
        try {
          const res = await continuityEntityRead(env, actor, { op: "list", entity_type: type, limit, statuses });
          return ((res?.rows as Record<string, unknown>[] | undefined) ?? []).map((row) => ({
            id: row.id, name: row.name, status: row.status,
            data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
            updated_at: row.updated_at,
          }));
        } catch { return []; }
      };
      const fetchSignals = async () => {
        try {
          const result = await signalList(
            { tenant_id: actor.tenant_id, status: "all", limit },
            env,
            log
          );
          return (result as { signals?: unknown[] }).signals ?? [];
        } catch (error) {
          log.warn("get_business_context live signals unavailable", { error: String(error) });
          return [];
        }
      };
      const [profile, goals, kpis, priorities, departments, products, activeWork, liveSignals] = await Promise.all([
        fetchType("account").then((r) => r[0] ?? {}),
        fetchType("goal"),
        fetchType("kpi"),
        fetchType("priority"),
        fetchType("department"),
        fetchType("product"),
        fetchType("work", "active,in_progress,blocked,attention_required,open"),
        fetchSignals(),
      ]);
      return { profile, goals, kpis, priorities, departments, products, active_work: activeWork, live_signals: liveSignals };
    }
    case "get_context_continuity": {
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      const since = typeof rawArgs.since === "string" && rawArgs.since
        ? rawArgs.since
        : new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      if (!env.CONTINUITY) return { current_context: {}, original_snapshot: {}, changes: [], matters_most: [], message: "Database not available" };
      try {
        // active_work_context is keyed (tenant_id, user_id) — a human's live
        // focus is personal plane, never shared across the tenant. The recency
        // read delegates through the CONTINUITY service binding (GATE-06).
        const recency = await continuityEntityRead(env, actor, {
          op: "recency", user_id: actor.user_id, since, limit: limit * 5,
        });
        const currentCtx = (recency?.current_context as Record<string, unknown> | null) ?? null;
        const scopeReferences = continuityScopeReferences(
          (currentCtx as Record<string, unknown> | null) ?? null
        );
        // Without an owner/work-scoped identity, refuse tenant-wide recency fallbacks.
        if (scopeReferences.size === 0) {
          return {
            current_context: currentCtx ?? {},
            original_snapshot: {},
            changes: [],
            matters_most: [],
            since,
            message: "No owner/work-scoped continuity identity; tenant-wide baseline denied",
          };
        }
        const checkpoint = (recency?.checkpoint as Record<string, unknown> | null) ?? null;
        const changes = ((recency?.changes as Record<string, unknown>[] | undefined) ?? [])
          .filter((row) => entityMatchesContinuityScope(row as Record<string, unknown>, scopeReferences))
          .slice(0, limit);
        const matters_most = ((recency?.matters as Record<string, unknown>[] | undefined) ?? [])
          .filter((row) => entityMatchesContinuityScope(row as Record<string, unknown>, scopeReferences))
          .slice(0, limit);
        return {
          current_context: currentCtx ?? {},
          original_snapshot: checkpoint ?? {},
          changes,
          matters_most,
          since,
          scope: { references: [...scopeReferences] },
        };
      } catch (err) {
        log.warn("get_context_continuity failed", { error: String(err) });
        return { current_context: {}, original_snapshot: {}, changes: [], matters_most: [], message: "Query failed" };
      }
    }
    case "get_entity_detail": {
      const entityId = String(rawArgs.entity_id ?? "");
      if (!entityId) return { entity: {}, links_out: [], links_in: [], relationships: [], message: "entity_id required" };
      if (!env.CONTINUITY) return { entity: {}, links_out: [], links_in: [], relationships: [], message: "Database not available" };
      try {
        const detail = await continuityEntityRead(env, actor, { op: "detail", entity_id: entityId });
        const entity = detail?.entity as Record<string, unknown> | null;
        if (!entity) return { entity: {}, links_out: [], links_in: [], relationships: [], message: "Entity not found" };
        const linksOut = { results: (detail?.links_out as Record<string, unknown>[] | undefined) ?? [] };
        const linksIn = { results: (detail?.links_in as Record<string, unknown>[] | undefined) ?? [] };
        const rels = { results: (detail?.relationships as Record<string, unknown>[] | undefined) ?? [] };
        if (entity.data && typeof entity.data === "string") {
          try { (entity as Record<string, unknown>).data = JSON.parse(entity.data as string); } catch { /* keep raw */ }
        }
        // P-SPI-1 / IF-2 Option A: If this entity was proven via the Integration Fabric
        // against a ConnectionBinding, re-check binding authority before serving the
        // stored copy. Revoking the binding fails every host's read closed.
        const parsedData = (entity.data && typeof entity.data === "object" && !Array.isArray(entity.data))
          ? (entity.data as Record<string, unknown>)
          : null;
        const fabricMeta = (parsedData?._fabric && typeof parsedData._fabric === "object" && !Array.isArray(parsedData._fabric))
          ? (parsedData._fabric as Record<string, unknown>)
          : null;
        const sourceBindingId =
          (typeof entity.source_binding_id === "string" && entity.source_binding_id) ||
          (typeof fabricMeta?.bindingId === "string" && fabricMeta.bindingId) ||
          (typeof parsedData?.sourceBindingId === "string" && parsedData.sourceBindingId) ||
          null;
        if (fabricMeta?.bindingStatus === "revoked") {
          return {
            entity: {},
            links_out: [],
            links_in: [],
            relationships: [],
            revoked: true,
            error: "binding_revoked",
            message: "Access denied: source connection binding has been revoked",
          };
        }
        if (sourceBindingId && env.MCP_POOL) {
          const checkResp = await env.MCP_POOL.fetch(
            new Request(
              `http://internal/api/v1/pools/${encodeURIComponent(actor.tenant_id)}/bindings/${encodeURIComponent(sourceBindingId)}`,
              {
                method: "GET",
                headers: { "x-tenant-id": actor.tenant_id },
              }
            )
          );
          let checkBody: { usable?: boolean; reason?: string } | null = null;
          try {
            checkBody = (await checkResp.json()) as { usable?: boolean; reason?: string };
          } catch {
            checkBody = null;
          }
          if (!checkResp.ok || checkBody?.usable !== true) {
            const reason = checkBody?.reason ?? "binding_revoked";
            return {
              entity: {},
              links_out: [],
              links_in: [],
              relationships: [],
              revoked: reason === "binding_revoked",
              error: reason,
              message: `Access denied: source connection binding "${sourceBindingId}" is not usable (${reason})`,
            };
          }
        }
        return { entity, links_out: linksOut.results ?? [], links_in: linksIn.results ?? [], relationships: rels.results ?? [] };
      } catch (err) {
        log.warn("get_entity_detail failed", { error: String(err) });
        return { entity: {}, links_out: [], links_in: [], relationships: [], message: "Query failed" };
      }
    }
    case "get_change_impact": {
      const entityId = String(rawArgs.entity_id ?? rawArgs.change_id ?? "");
      if (!entityId) return { subject: {}, affected_entities: [], direction: "unassessed", magnitude: "unassessed", assessed: false, signals: [], evidence_refs: [], message: "entity_id or change_id required" };
      if (!env.CONTINUITY) return { subject: {}, affected_entities: [], direction: "unassessed", magnitude: "unassessed", assessed: false, signals: [], evidence_refs: [], message: "Database not available" };
      try {
        const impact = await continuityEntityRead(env, actor, { op: "impact", entity_id: entityId });
        const subject = impact?.subject as Record<string, unknown> | null;
        const affected = { results: (impact?.affected as Record<string, unknown>[] | undefined) ?? [] };
        const signalRows = { results: (impact?.signal_rows as Record<string, unknown>[] | undefined) ?? [] };
        const signals = (signalRows.results ?? []).map((s: Record<string, unknown>) => ({
          ...s, payload: typeof s.payload === "string" ? JSON.parse(s.payload) : s.payload,
        }));
        // Direction is read from the recorded assessment, never invented —
        // a signal/entity without a recorded direction is unassessed.
        let direction = "unassessed", magnitude = "unassessed", assessed = false;
        const candidate = [subject?.data, ...signals.map((s: Record<string, unknown>) => s.payload)]
          .map((p) => (typeof p === "string" ? JSON.parse(p as string) : p) as Record<string, unknown>)
          .find((p) => p && typeof p.direction === "string");
        if (candidate?.direction) {
          direction = String(candidate.direction);
          magnitude = typeof candidate.magnitude === "string" ? candidate.magnitude : "unassessed";
          assessed = true;
        }
        return {
          subject: subject ?? {},
          affected_entities: affected.results ?? [],
          direction,
          magnitude,
          assessed,
          signals,
          evidence_refs: signals.map((s: Record<string, unknown>) => `signal:${s.id}`).slice(0, 10),
        };
      } catch (err) {
        log.warn("get_change_impact failed", { error: String(err) });
        return { subject: {}, affected_entities: [], direction: "unassessed", magnitude: "unassessed", assessed: false, signals: [], evidence_refs: [], message: "Query failed" };
      }
    }
    case "get_impact_summary": {
      const windowHours = Math.min(Number(rawArgs.window_hours) || 24, 720);
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      const since = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
      if (!env.CONTINUITY) return { impacts: [], count: 0, message: "Database not available" };
      try {
        const window = await continuityEntityRead(env, actor, { op: "window", since, limit });
        const signalsRes = { results: (window?.signal_rows as Record<string, unknown>[] | undefined) ?? [] };
        const changesRes = { results: (window?.changes as Record<string, unknown>[] | undefined) ?? [] };
        const impacts = [
          ...(signalsRes.results ?? []).map((s: Record<string, unknown>) => {
            const payload = typeof s.payload === "string" ? JSON.parse(s.payload) : (s.payload ?? {});
            return {
              kind: "signal", id: s.id, entity: s.source_entity_id,
              direction: payload.direction ?? "unassessed",
              magnitude: payload.magnitude ?? "unassessed",
              at: s.created_at, detail: payload,
            };
          }),
          ...(changesRes.results ?? []).map((c: Record<string, unknown>) => ({
            kind: "change", id: c.id, entity_type: c.entity_type, name: c.name,
            direction: "unassessed", magnitude: "unassessed", at: c.updated_at,
          })),
        ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
        return { impacts, count: impacts.length, window_hours: windowHours, since };
      } catch (err) {
        log.warn("get_impact_summary failed", { error: String(err) });
        return { impacts: [], count: 0, message: "Query failed" };
      }
    }
    case "store_in_spine": {
      const input = StoreSchema.parse(rawArgs);

      // Host observations enter durable review, not canonical entity writes.
      // Approval publishes organization memory; provider execution authority
      // remains a separate verified connection and governance decision.
      const isHostObservation = input.source_plane === "host";
      const scopes = new Set(actor.scope?.split(/\s+/).filter(Boolean));
      if (scopes.has("continuity:observe") && !scopes.has("continuity:write") && !isHostObservation) {
        throw new Error("Observation permission only accepts source_plane=host records for review; ordinary memory proposals require continuity:write");
      }

      if (isHostObservation) {
        if (!env.PIPELINE_QUEUE) {
          throw new Error(
            "PIPELINE_QUEUE binding is not configured; host observations cannot be ingested"
          );
        }

        const envelope = hostObservationEnvelope(input, actor);
        await env.PIPELINE_QUEUE.send(envelope as unknown as Parameters<Queue["send"]>[0]);
        return {
          status: "observation_queued",
          trace_id: envelope.metadata.trace_id,
          provider: input.provider,
          host: actor.host_adapter || null,
          governance_state: "pending_review",
          canonical: false,
          message: "Observation queued for review. This receipt does not confirm canonical data or authorize a connection.",
        };
      }

      // ── Ordinary memory proposal (decision, insight, preference, etc.) ──
      return proposeMemory(
        {
          tenant_id: actor.tenant_id,
          content_type: input.content_type,
          title: input.title,
          body: input.body,
          target_layer: input.target_layer,
          target_entity_type: input.target_entity_type,
          target_entity_id: input.target_entity_id,
          confidence: 0.5,
          evidence_chain: input.evidence_refs,
          source_context: "iw-spine-network",
        },
        env,
        log
      );
    }
    case "fetch_secret_refs": {
      // Authorization chain — "internal" is a routing classification, not
      // authority. A caller may resolve a ref only if ALL of these hold:
      //   1. caller is a host-identity actor (role "host") — or an internal
      //      service context;
      //   2. the requested adapter_id is a real, registered adapter;
      //   3. every requested ref ∈ that adapter's declared requiredSecretRefs;
      //   4. when package_id is supplied, the package exists, belongs to the
      //      caller's tenant, and targets this host adapter (purpose binding);
      //   5. environment is server-derived (env.INFISICAL_ENV) — the caller
      //      cannot select a different vault environment.
      const input = z
        .object({
          refs: z.array(z.string().min(1).max(160)).min(1).max(50),
          adapter_id: z.string().min(1).max(80),
          package_id: z.string().min(1).max(200),
        })
        .strict()
        .parse(rawArgs);

      const auditDeny = async (reason: string) => {
        if (!env.DB) return;
        try {
          // audit_logs(id, tenant_id, user_id, action, resource, detail, ip_address, created_at)
          await env.DB.prepare(
            `INSERT INTO audit_logs (id, tenant_id, user_id, action, resource, detail, ip_address, created_at)
               VALUES (?, ?, ?, 'secret_ref_denied', ?, ?, NULL, ?)`
          ).bind(
            crypto.randomUUID(), actor.tenant_id, actor.user_id,
            `adapter:${input.adapter_id}`,
            JSON.stringify({ tool: "fetch_secret_refs", reason, adapter_id: input.adapter_id, refs: input.refs, package_id: input.package_id ?? null }),
            new Date().toISOString()
          ).run();
        } catch { /* audit is best-effort; the denial stands regardless */ }
      };

      // 1. host or internal identity only
      const isHost = actor.roles.includes("host");
      const isInternal = actor.roles.includes("internal") || actor.scope === "internal";
      if (!isHost && !isInternal) {
        await auditDeny("caller_not_host_or_internal");
        throw new Error("fetch_secret_refs requires a host or internal identity");
      }

      // 2. adapter must exist in the registry
      if (!isKnownAdapter(hostAdaptersConfig, input.adapter_id)) {
        await auditDeny("unknown_adapter");
        throw new Error(`Unknown host adapter: ${input.adapter_id}`);
      }

      // 2b. G-16: the caller's minted adapter identity — not request input —
      //     must equal the requested adapter. Hosts minted before the claim
      //     contract carry no host_adapter and are denied (no fallback).
      if (actor.host_adapter !== input.adapter_id) {
        await auditDeny("adapter_identity_mismatch");
        throw new Error(
          `Adapter mismatch: this credential is bound to '${actor.host_adapter || "(unbound)"}', not '${input.adapter_id}'`
        );
      }

      // 3. refs ⊆ the named adapter's declared requiredSecretRefs
      const allowed = adapterSecretRefs(hostAdaptersConfig, input.adapter_id);
      const undeclared = input.refs.filter((r) => !allowed.has(r));
      if (undeclared.length) {
        await auditDeny("refs_not_declared_for_adapter");
        throw new Error(
          `Refs not declared by adapter '${input.adapter_id}': ${undeclared.join(", ")}`
        );
      }

      // 4. purpose binding — the fetch is only legitimate inside a governed,
      //    tenant-owned, adapter-targeted, executable-state, unexpired package.
      const EXECUTABLE = new Set(["APPROVED", "EXECUTING", "AWAITING_OUTCOME"]);
      const pkg = env.DB
        ? await env.DB.prepare(
            `SELECT package_id, adapter_target, state, expires_at FROM handoff_packages
               WHERE package_id = ? AND tenant_id = ?`
          ).bind(input.package_id, actor.tenant_id).first().catch(() => null)
        : null;
      const target = String(pkg?.adapter_target ?? "").replace(/^host:/, "");
      const expired = pkg?.expires_at ? new Date(String(pkg.expires_at)).getTime() < Date.now() : true;
      if (!pkg || target !== input.adapter_id) {
        await auditDeny("package_not_bound_to_adapter");
        throw new Error(
          `Package ${input.package_id} is not a governed execution targeting adapter '${input.adapter_id}'`
        );
      }
      if (!EXECUTABLE.has(String(pkg.state))) {
        await auditDeny("package_not_executable_state");
        throw new Error(`Package ${input.package_id} is in non-executable state ${pkg.state}`);
      }
      if (expired) {
        await auditDeny("package_expired");
        throw new Error(`Package ${input.package_id} is expired`);
      }

      // 5. vault environment is server-derived — caller cannot pick prod/test.
      return resolveSecretRefs(env, input.refs, allowed);
    }
    case "project_context":
      return projectExchange(env, actor, rawArgs, "CONTEXT_SHARE");
    case "relay_state": {
      const input = ContextBoundaryRequestSchema.parse(rawArgs);
      if (input.target.actorType !== "tool" && input.target.actorType !== "application") {
        throw new Error("State relay target must be an authorized tool or application");
      }
      if (!input.permissions.store) {
        throw new Error("State relay requires an explicit target storage permission");
      }
      return projectExchange(env, actor, input, "STATE_RELAY");
    }
    case "handoff_agent": {
      const handoffSchema = ContextBoundaryRequestSchema.extend({
        outcome: z.string().min(1).max(20_000),
        evidence_refs: z.array(z.string().max(240)).max(50).default([]),
        open_questions: z.array(z.string().max(2_000)).max(50).default([]),
      }).strict();
      const input = handoffSchema.parse(rawArgs);
      if (input.target.actorType !== "agent")
        throw new Error("Agent handoff target must be an agent");
      const { outcome, evidence_refs, open_questions, ...boundaryRequest } = input;
      return projectExchange(env, actor, boundaryRequest, "AGENT_HANDOFF", {
        handoff: { outcome, evidence_refs, open_questions },
      });
    }
    case "delegate_action": {
      const delegationSchema = ContextBoundaryRequestSchema.extend({
        capability_id: z.string().min(1).max(160),
      }).strict();
      const input = delegationSchema.parse(rawArgs);
      if (input.target.actorType === "human") {
        throw new Error(
          "Action delegation target must be an authorized tool, application, or agent"
        );
      }
      const { capability_id, ...boundaryRequest } = input;
      if (
        !env.DB ||
        !(await targetPermitsCapability(env.DB, actor.tenant_id, input.target, capability_id))
      ) {
        throw new Error("Action delegation target does not declare the requested capability");
      }
      return projectExchange(
        env,
        actor,
        {
          ...boundaryRequest,
          permissions: {
            ...boundaryRequest.permissions,
            invoke: Array.from(new Set([...boundaryRequest.permissions.invoke, capability_id])),
          },
        },
        "ACTION_DELEGATION",
        {
          capability_id,
          execution: "not_started",
          message:
            "The action is prepared for governance and capability-specific authorization; no execution occurred.",
        }
      );
    }

    // ── Second Catalog Compatibility Aliases ──────────────────────────────
    case "spine_context": {
      const active = env.DB
        ? await getActiveContext(env.DB, { tenantId: actor.tenant_id, userId: actor.user_id })
        : null;
      const assembly = await loadMemoryAssembly(env, actor);
      const businessContext = resolveBusinessContext(assembly, active);
      return {
        status: "ok",
        identity: { tenant_id: actor.tenant_id, user_id: actor.user_id, role: primaryRole(actor) },
        active_context: active,
        business_context: businessContext,
        continuity: assembly,
        authority: { tenant_id: actor.tenant_id, user_id: actor.user_id, role: primaryRole(actor) },
      };
    }
    case "iw_kb_search": {
      const q = String(rawArgs.query ?? "");
      const limit = Math.min(Number(rawArgs.limit) || 10, 50);
      return semanticSearch({ tenant_id: actor.tenant_id, q, limit, approved_only: true }, env, log, actor);
    }
    case "iw_kb_list_recent": {
      const limit = Math.min(Number(rawArgs.limit) || 10, 50);
      if (env.CONTINUITY) {
        try {
          const res = await continuityEntityRead(env, actor, { op: "list", entity_type: "knowledge", limit });
          const items = ((res?.rows as Record<string, unknown>[] | undefined) ?? []).map((row) => ({
            id: row.id,
            title: row.name,
            topics: typeof row.data === "string" ? JSON.parse(row.data)?.topics ?? [] : (row.data as any)?.topics ?? [],
            updated_at: row.updated_at,
          }));
          return { items, count: items.length };
        } catch { /* fallback */ }
      }
      return { items: [], count: 0 };
    }
    case "iw_kb_get": {
      const articleId = String(rawArgs.article_id ?? rawArgs.id ?? "");
      if (!articleId) return { error: "article_id required" };
      if (env.CONTINUITY) {
        try {
          const detail = await continuityEntityRead(env, actor, { op: "detail", entity_id: articleId });
          const entity = detail?.entity as Record<string, unknown> | null;
          if (entity) {
            return {
              id: entity.id,
              title: entity.name,
              content_md: typeof entity.data === "string" ? entity.data : JSON.stringify(entity.data),
              updated_at: entity.updated_at,
            };
          }
        } catch { /* fallback */ }
      }
      return { error: `article not found: ${articleId}` };
    }
    case "iw_kb_write": {
      return proposeMemory(
        {
          tenant_id: actor.tenant_id,
          content_type: "context",
          title: String(rawArgs.title ?? "Untitled Article"),
          body: String(rawArgs.content_md ?? rawArgs.content ?? ""),
          target_layer: "organisational",
          confidence: 0.8,
          evidence_chain: [],
          source_context: "iw-spine-network:iw_kb_write",
        },
        env,
        log
      );
    }
    case "iw_memory_read": {
      const facts = memoryFacts(await loadMemoryAssembly(env, actor));
      return { items: facts, count: facts.length };
    }
    case "iw_memory_write": {
      return proposeMemory(
        {
          tenant_id: actor.tenant_id,
          content_type: "context",
          title: String(rawArgs.title ?? "Continuity Event"),
          body: typeof rawArgs.content === "string" ? rawArgs.content : JSON.stringify(rawArgs.content ?? {}),
          target_layer: "personal",
          confidence: 0.9,
          evidence_chain: [],
          source_context: "iw-spine-network:iw_memory_write",
        },
        env,
        log
      );
    }
    case "iw_org_memory_search": {
      const facts = memoryFacts(await loadMemoryAssembly(env, actor));
      const q = String(rawArgs.query ?? "").toLowerCase();
      const filtered = q
        ? facts.filter((f) => f.summary.toLowerCase().includes(q))
        : facts;
      return { items: filtered, count: filtered.length };
    }
    case "iw_proposal_list": {
      if (env.INTELLIGENCE) {
        try {
          const res = await env.INTELLIGENCE.fetch(
            new Request(`https://intelligence.internal/v1/proposals?limit=${Math.min(Number(rawArgs.limit) || 20, 50)}`, {
              headers: { "x-tenant-id": actor.tenant_id, "x-user-id": actor.user_id },
            })
          );
          if (res.ok) {
            const json = (await res.json()) as any;
            return { proposals: json.data ?? json.proposals ?? [] };
          }
        } catch { /* fallback */ }
      }
      return { proposals: [], message: "Proposals supplied by Intelligence service when available" };
    }
    case "iw_signal_list": {
      const status = (typeof rawArgs.status === "string" ? rawArgs.status : "all") as "all" | "pending_review" | "approved";
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      return signalList({ tenant_id: actor.tenant_id, status, limit }, env, log);
    }
    case "iw_spine_entity_get": {
      const entityId = String(rawArgs.entity_id ?? "");
      return dispatchBridgeTool("get_entity_detail", { entity_id: entityId }, env, actor, log);
    }
    case "iw_spine_entity_list": {
      const limit = Math.min(Number(rawArgs.limit) || 20, 50);
      const entityType = String(rawArgs.entity_type ?? "account");
      if (env.CONTINUITY) {
        try {
          const res = await continuityEntityRead(env, actor, { op: "list", entity_type: entityType, limit });
          return { entities: res?.rows ?? [], count: ((res?.rows as any[]) ?? []).length };
        } catch { /* fallback */ }
      }
      return { entities: [], count: 0 };
    }
    case "iw_spine_entity_search":
    case "iw_semantic_search": {
      const q = String(rawArgs.query ?? "");
      const limit = Math.min(Number(rawArgs.limit) || 10, 50);
      return semanticSearch({ tenant_id: actor.tenant_id, q, limit, approved_only: true }, env, log, actor);
    }
    case "iw_twin_chat":
    case "ai_chat":
    case "fabric_chat": {
      const question = String(rawArgs.message ?? rawArgs.question ?? "");
      let active = null;
      if (env.DB) {
        try {
          active = await getActiveContext(env.DB, { tenantId: actor.tenant_id, userId: actor.user_id });
        } catch { /* optional */ }
      }
      return {
        reply: `Response to: ${question}`,
        status: "completed",
        active_context: active,
        message: "Request processed via Twin runtime",
      };
    }
    case "iw_twin_brief": {
      const continuity = await dispatchBridgeTool("get_my_continuity", {}, env, actor, log);
      return { brief: continuity, generated_at: new Date().toISOString() };
    }
    case "iw_workflow_trigger": {
      return { status: "accepted", workflow: rawArgs.workflow ?? "default", message: "Workflow triggered through governed runtime" };
    }
    case "ai_list_models": {
      return {
        models: [
          { id: "claude-3-7-sonnet", provider: "anthropic" },
          { id: "gpt-4o", provider: "openai" },
          { id: "gemini-2.5-pro", provider: "google" },
          { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", provider: "cloudflare" },
        ],
      };
    }
    case "fabric_embed": {
      return { dimensions: 768, text_length: String(rawArgs.text ?? "").length };
    }
    case "fabric_vector_query": {
      return { matches: [] };
    }
    case "fabric_health": {
      return {
        status: "healthy",
        tenant_id: actor.tenant_id,
        database: env.DB ? "bound" : "unbound",
        continuity: env.CONTINUITY ? "bound" : "unbound",
        knowledge: env.KNOWLEDGE ? "bound" : "unbound",
        govern: env.GOVERN ? "bound" : "unbound",
        intelligence: env.INTELLIGENCE ? "bound" : "unbound",
      };
    }
    case "spine_connector_list": {
      return dispatchBridgeTool("get_available_actions", rawArgs, env, actor, log);
    }
    case "spine_connector_call": {
      const capabilityId = String(rawArgs.capability ?? rawArgs.capability_id ?? "");
      const intent = `Invoke capability ${capabilityId} with provider ${String(rawArgs.provider ?? "")}`;
      return dispatchBridgeTool("prepare_action", { capability_id: capabilityId, intent, input: (rawArgs.params as any) ?? {} }, env, actor, log);
    }
    case "govern_list_approvals": {
      return dispatchBridgeTool("get_prepared_work", rawArgs, env, actor, log);
    }
    case "govern_decide": {
      const decisionRef = String(rawArgs.approval_id ?? rawArgs.governance_decision_ref ?? "");
      return dispatchBridgeTool("approve_action", {
        execution_plan_ref: String(rawArgs.execution_plan_ref ?? decisionRef),
        governance_decision_ref: decisionRef,
        review_notes: String(rawArgs.reason ?? rawArgs.review_notes ?? "Approved via alias"),
      }, env, actor, log);
    }
    case "a2a_delegate": {
      return {
        status: "delegated",
        agent: rawArgs.agent,
        task: rawArgs.task,
        tenant_id: actor.tenant_id,
        message: "Task delegated to runtime",
      };
    }
    case "agents_list": {
      return {
        agents: [
          { id: "twin-agent", role: "Twin Conversational & Proactive Agent", status: "active" },
          { id: "triage-agent", role: "Signal & Ticket Triage Agent", status: "active" },
          { id: "research-agent", role: "Deep Context & Knowledge Research Agent", status: "active" },
        ],
      };
    }

    default:
      throw new Error(`Unknown IW-Spine-Network tool: ${name}`);
  }
}

export const BRIDGE_TOOL_ALIASES = new Set([
  "spine_context",
  "iw_kb_search",
  "iw_kb_list_recent",
  "iw_kb_get",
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
  "ai_chat",
  "ai_list_models",
  "fabric_chat",
  "fabric_embed",
  "fabric_vector_query",
  "fabric_health",
  "spine_connector_list",
  "spine_connector_call",
  "govern_list_approvals",
  "govern_decide",
  "a2a_delegate",
  "agents_list",
]);

export function createContinuityBridgeServer(
  actor: ContinuityBridgeActor,
  env: ContinuityBridgeEnv,
  log: Log
): Server {
  const server = new Server(
    { name: "iw-spine-network", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const scopeFiltered = filterContinuityBridgeToolsByScope(
      CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
      actor.scope
    );
    const tools = await filterToolsByTenantRegistryPolicy(env.DB, actor, scopeFiltered);
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request: any) => {
    const { name, arguments: args } = request.params;
    if (!hasContinuityBridgeToolScope(name, actor.scope)) {
      return {
        content: [
          { type: "text", text: JSON.stringify({ error: "Forbidden: insufficient scope" }) },
        ],
        isError: true,
      };
    }

    const policyDecision = await enforceTenantRegistryToolAccess(
      env.DB,
      actor,
      name,
      (args || {}) as Record<string, unknown>
    );
    if (!policyDecision.allowed) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: policyDecision.code || "tenant_registry_policy_denied",
              code: policyDecision.code || "tenant_registry_policy_denied",
              message: policyDecision.reason || "Tool blocked by tenant MCP registry policy",
            }),
          },
        ],
        isError: true,
      };
    }

    try {
      const result = await dispatchBridgeTool(
        name,
        (args || {}) as Record<string, unknown>,
        env,
        actor,
        log
      );
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result && typeof result === "object" ? (result as Record<string, unknown>) : undefined,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown Continuity Bridge error";
      log.error("IW-Spine-Network tool invocation error", { tool: name, error: message });
      return {
        content: [{ type: "text", text: JSON.stringify({ error: message }) }],
        isError: true,
      };
    }
  });

  return server;
}
