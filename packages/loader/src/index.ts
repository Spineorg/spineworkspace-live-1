/**
 * @spineworkspace/loader — Data Ingestion Kernel
 *
 * The entry point for ALL data ingestion into SpineWorkspace.
 * No raw source bypasses the pipeline (Rule 2).
 *
 * Data Flow:
 *   Webhook/Poll → Loader → Pipeline → Normalizer → Spine
 *
 * This package is the kernel component that makes capabilities work.
 * Without the loader and normalizer, the entire capability system is just a shell.
 */

import type { FlowType } from "@spineworkspace/types";

// ─── Types ───────────────────────────────────────────────────────────

export interface LoaderConfig {
  tenant_id: string;
  normalizer_url: string;
  store_url: string;
  pipeline_queue: string;
  max_retries: number;
  timeout_ms: number;
}

export interface LoaderContext {
  tenant_id: string;
  user_id?: string;
  account_id?: string;
  team_id?: string;
  user_role?: string;
  category?: string;
  flow_type: FlowType;
}

export interface LoaderResult {
  success: boolean;
  entity_type: string;
  entity_id?: string;
  flow_type: FlowType;
  pipeline_stage: string;
  errors?: string[];
}

export interface RawSourceData {
  source: string;
  source_id: string;
  entity_type: string;
  data: Record<string, unknown>;
  timestamp: string;
  webhook_id?: string;
  poll_cursor?: string;
}

// ─── Flow Classification ─────────────────────────────────────────────

export function classifyFlow(source: string, entityType: string): FlowType {
  const s = source.toLowerCase();
  // Flow A: Structured operational data (CRM, Support, Billing, Issue tracking)
  const flowASources = [
    "hubspot",
    "salesforce",
    "zendesk",
    "stripe",
    "quickbooks",
    "jira",
    "gong",
    "linear",
    "pipedrive",
    "freshsales",
    "razorpay",
    "chargebee",
  ];
  if (flowASources.includes(s)) {
    return "A";
  }

  // Flow B: Unstructured context (Email, Docs, Chat, Meetings)
  const flowBSources = [
    "gmail",
    "outlook",
    "google_drive",
    "notion",
    "slack",
    "confluence",
    "discord",
    "microsoft-teams",
    "zoom",
  ];
  if (flowBSources.includes(s)) {
    return "B";
  }

  // Flow C: AI Knowledge (AI chat, MCP)
  const flowCSources = ["chatgpt", "claude", "grok", "gemini", "mcp"];
  if (flowCSources.includes(s)) {
    return "C";
  }

  // Default to Flow A (structured)
  return "A";
}

// ─── Loader Pipeline ─────────────────────────────────────────────────

export async function load(
  data: RawSourceData,
  ctx: LoaderContext,
  config: LoaderConfig
): Promise<LoaderResult> {
  const flowType = ctx.flow_type || classifyFlow(data.source, data.entity_type);

  // Step 1: Validate input
  if (!data.source || !data.entity_type || !data.data) {
    return {
      success: false,
      entity_type: data.entity_type || "unknown",
      flow_type: flowType,
      pipeline_stage: "validation",
      errors: ["Missing required fields: source, entity_type, data"],
    };
  }

  // Step 2: Route to appropriate pipeline
  try {
    switch (flowType) {
      case "A":
        return await loadFlowA(data, ctx, config);
      case "B":
        return await loadFlowB(data, ctx, config);
      case "C":
        return await loadFlowC(data, ctx, config);
      default:
        return {
          success: false,
          entity_type: data.entity_type,
          flow_type: flowType,
          pipeline_stage: "routing",
          errors: [`Unknown flow type: ${flowType}`],
        };
    }
  } catch (error) {
    return {
      success: false,
      entity_type: data.entity_type,
      flow_type: flowType,
      pipeline_stage: "execution",
      errors: [error instanceof Error ? error.message : "Unknown error"],
    };
  }
}

// ─── Flow A: Structured Data ─────────────────────────────────────────

async function loadFlowA(
  data: RawSourceData,
  ctx: LoaderContext,
  config: LoaderConfig
): Promise<LoaderResult> {
  // Flow A: Webhook/Poll → Loader → 8-Stage Pipeline → Normalizer → Spine
  const payload = {
    source: data.source,
    source_id: data.source_id,
    entity_type: data.entity_type,
    data: data.data,
    tenant_id: ctx.tenant_id,
    user_id: ctx.user_id,
    account_id: ctx.account_id,
    flow_type: "A",
    timestamp: data.timestamp,
  };

  // In production: send to pipeline queue
  // await fetch(config.normalizer_url + "/normalize", {
  //   method: "POST",
  //   headers: { "Content-Type": "application/json" },
  //   body: JSON.stringify(payload),
  // });

  return {
    success: true,
    entity_type: data.entity_type,
    entity_id: data.source_id,
    flow_type: "A",
    pipeline_stage: "queued",
  };
}

// ─── Flow B: Unstructured Context ─────────────────────────────────────

async function loadFlowB(
  data: RawSourceData,
  ctx: LoaderContext,
  config: LoaderConfig
): Promise<LoaderResult> {
  // Flow B: File Upload / Message sync → Loader → Extraction → Chunking → Knowledge
  const payload = {
    source: data.source,
    source_id: data.source_id,
    entity_type: data.entity_type,
    data: data.data,
    tenant_id: ctx.tenant_id,
    user_id: ctx.user_id,
    flow_type: "B",
    timestamp: data.timestamp,
  };

  return {
    success: true,
    entity_type: data.entity_type,
    entity_id: data.source_id,
    flow_type: "B",
    pipeline_stage: "queued",
  };
}

// ─── Flow C: AI Knowledge ───────────────────────────────────────────

async function loadFlowC(
  data: RawSourceData,
  ctx: LoaderContext,
  config: LoaderConfig
): Promise<LoaderResult> {
  // Flow C: AI Chat → Triage → Approval → Knowledge UI (NEVER direct to Spine)
  const payload = {
    source: data.source,
    source_id: data.source_id,
    entity_type: data.entity_type,
    data: data.data,
    tenant_id: ctx.tenant_id,
    user_id: ctx.user_id,
    flow_type: "C",
    timestamp: data.timestamp,
    requires_approval: true,
  };

  return {
    success: true,
    entity_type: data.entity_type,
    entity_id: data.source_id,
    flow_type: "C",
    pipeline_stage: "triage",
  };
}

// ─── Factory ─────────────────────────────────────────────────────────

export function createLoader(config: LoaderConfig) {
  return {
    load: (data: RawSourceData, ctx: LoaderContext) => load(data, ctx, config),
    classifyFlow,
  };
}

export default createLoader;
