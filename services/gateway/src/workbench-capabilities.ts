/**
 * Workbench Capability Fabric
 *
 * This is the product-facing execution seam for connected-tool work.  It is
 * deliberately separate from the generic ADK capability APIs: the browser
 * never chooses a provider, OAuth connection, action name, or remote endpoint.
 * It can only select a stable capability id from this server-owned manifest,
 * supply schema-validated business input, and approve the immutable plan that
 * the Gateway prepared in its active work context.
 */

import {
  restrictBootstrapRuntimeWiring,
  resolveRuntimeBindings,
  selectActivatedRuntimeRoute,
  activateRuntimeBindings,
  isActivatedRuntimeRoute,
  compileRuntimeWiring,
  BOOTSTRAP_WORKBENCH_RUNTIME_WIRING,
  type ActivatedRuntimeManifest,
  type ActivatedRuntimeRoute,
  type CompiledRuntimeWiring,
  type RuntimeProviderRegistryEntry,
} from "./runtime-wiring";
import {
  isReadCapabilityId,
  resolveGatewayCapability,
  type GatewayCapabilitySurface,
} from "./canonical-resolution";
import { createNangoClient, NangoClient } from "./lib/nango-client";
import {
  GOVERNED_WORKBENCH_CAPABILITY_IDS,
  verifyOutcome,
  type OutcomeVerification,
} from "@spineworkspace/capability";
import { createCanonicalSpineWriter, type HyperdriveLike } from "./spine-postgres";
import {
  canDispatchViaGovernedChain,
  deriveWorkspaceId,
  dispatchViaGovernedChain,
  GovernedDispatchError,
} from "./workbench-governed-dispatch";
import {
  buildHermesWorkbenchReference,
  invalidateWorkbenchProjectionCaches,
  parseHermesExecutePayload,
  projectionCacheKeysForWorkbenchClosure,
  verificationFromHermesPayload,
  type HermesExecutePayload,
} from "./workbench-hermes-closure";
import { approvalContextInvalidationEvent, hopContextInvalidation } from "./context-invalidate";
import { z } from "zod";
import { enforceDomainAccess } from "./domain-access-enforcement";

export interface WorkbenchCapabilityEnv {
  DB?: D1Database;
  NANGO_SECRET_KEY?: string | { get(): Promise<string> };
  HYPERDRIVE?: HyperdriveLike;
  CACHE?: KVNamespace;
  GOVERN?: Fetcher;
  HERMES?: Fetcher;
  SERVICE_SECRET?: string | { get(): Promise<string> };
  CONTEXT_FETCH?: Fetcher;
  CONTEXT_FETCH_ASSERTION_SECRET?: string | { get(): Promise<string> };
}

export interface WorkbenchCapabilityActor {
  tenantId: string;
  userId: string;
  role: string;
  workspaceId?: string;
}

interface ActiveWorkbenchContext {
  contextId: string;
  route: string;
  viewId: string;
  workId?: string;
  entityType?: string;
  entityId?: string;
  eventId: string;
  expiresAt: string;
  metadata: {
    entityName?: string;
  };
}

interface TenantIntegration extends RuntimeProviderRegistryEntry {
  metadata: Record<string, unknown>;
}

/** Safe internal reference for evidence surfaces; never includes a connection id. */
export interface RuntimeIntegrationStatusReference {
  providerConfigKey: string;
  status: string;
}

export interface ActivatedWorkbenchRuntimeEvidence {
  manifest: ActivatedRuntimeManifest;
  integrations: readonly RuntimeIntegrationStatusReference[];
}

interface ProviderRequest {
  method: "POST" | "PATCH";
  endpoint: string;
  data: Record<string, unknown>;
}

interface CapabilityPlanExecution {
  version: "workbench-capability-plan.v1";
  /** Signed scope. Legacy plans without it must be prepared again before review or approval. */
  tenantId?: string;
  workspaceId?: string;
  capabilityId: string;
  /** Immutable configuration + activated-route snapshot used to prepare this plan. */
  runtimeManifestVersion: string;
  adapter: "nango";
  provider: string;
  providerConfigKey: string;
  connectionId: string;
  activeContext: {
    contextId: string;
    route: string;
    viewId: string;
    workId?: string;
    entityType?: string;
    entityId?: string;
    eventId: string;
  };
  request: ProviderRequest;
  /** Human-readable, schema-validated data shown in the approval surface. */
  review: Record<string, unknown>;
  preparedBy: string;
  preparedAt: string;
  expiresAt: string;
}

interface StoredCapabilityPlan {
  execution: CapabilityPlanExecution;
  signature: string;
}

interface InputField {
  name: string;
  label: string;
  type: "text" | "email" | "textarea" | "datetime" | "select";
  required: boolean;
  multiple?: boolean;
  options?: string[];
}

interface WorkbenchCapabilityDefinition {
  id: string;
  title: string;
  description: string;
  provider: string;
  category: "crm" | "communication" | "productivity" | "project" | "internal";
  risk: "medium" | "high" | "low";
  inputFields: readonly InputField[];
  inputSchema: z.ZodType<Record<string, unknown>>;
  isContextCompatible?: (
    db: D1Database,
    actor: WorkbenchCapabilityActor,
    context: ActiveWorkbenchContext
  ) => Promise<boolean>;
  buildRequest: (
    db: D1Database,
    actor: WorkbenchCapabilityActor,
    context: ActiveWorkbenchContext,
    input: Record<string, unknown>
  ) => Promise<ProviderRequest>;
}

class CapabilityError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "CapabilityError";
  }
}

const EmailInput = z.string().trim().email().max(320);
const NoHeaderBreaks = (value: string) => !/[\r\n]/.test(value);

/** Work-region UI metadata — stripped before capability input schema validation. */
const WORKBENCH_INVOKE_META_KEYS = new Set(["source", "bindingId", "projectionId"]);

function stripWorkbenchInvokeMeta(input: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!WORKBENCH_INVOKE_META_KEYS.has(key)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

const SalesforceAccountUpdateInput = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    website: z.string().trim().url().max(2_000).optional(),
    phone: z.string().trim().min(1).max(64).optional(),
    industry: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(8_000).optional(),
  })
  .strict()
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: "At least one Salesforce field is required",
  });

const SlackMessageInput = z
  .object({
    channel: z.string().trim().min(1).max(100),
    text: z.string().trim().min(1).max(4_000),
    threadTs: z
      .string()
      .trim()
      .regex(/^\d+\.\d+$/)
      .optional(),
  })
  .strict();

const GmailMessageInput = z
  .object({
    to: z.array(EmailInput).min(1).max(50),
    cc: z.array(EmailInput).max(50).optional(),
    subject: z.string().trim().min(1).max(250).refine(NoHeaderBreaks),
    body: z.string().trim().min(1).max(20_000),
  })
  .strict();

const CalendarEventInput = z
  .object({
    summary: z.string().trim().min(1).max(250),
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }),
    description: z.string().trim().max(10_000).optional(),
    location: z.string().trim().max(500).optional(),
    attendees: z.array(EmailInput).max(50).optional(),
  })
  .strict()
  .refine((input) => Date.parse(input.end) > Date.parse(input.start), {
    message: "Event end must be after its start",
  });

const JiraIssueInput = z
  .object({
    projectKey: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9_]{1,19}$/),
    summary: z.string().trim().min(1).max(255),
    description: z.string().trim().min(1).max(12_000).optional(),
    issueType: z.enum(["Task", "Bug", "Story"]).default("Task"),
  })
  .strict();

const ProofEchoInput = z
  .object({
    message: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

async function salesforceRecordForActiveContext(
  db: D1Database,
  actor: WorkbenchCapabilityActor,
  context: ActiveWorkbenchContext
): Promise<string | null> {
  if (!context.entityId || context.entityType !== "account") return null;

  try {
    const row = await db
      .prepare(
        `SELECT source_id
           FROM spine_entities
          WHERE tenant_id = ? AND id = ? AND source = 'salesforce' AND status = 'active'
          LIMIT 1`
      )
      .bind(actor.tenantId, context.entityId)
      .first<{ source_id?: string | null }>();
    return row?.source_id || null;
  } catch {
    // A client-published active entity is not enough authority to target an
    // external record. If its canonical Spine projection cannot be verified,
    // we do not make the capability available.
    return null;
  }
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function gmailRawMessage(input: z.infer<typeof GmailMessageInput>): string {
  const headers = [
    `To: ${input.to.join(", ")}`,
    input.cc?.length ? `Cc: ${input.cc.join(", ")}` : "",
    `Subject: ${input.subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    input.body,
  ].filter(Boolean);
  return encodeBase64Url(headers.join("\r\n"));
}

const WORKBENCH_CAPABILITIES: readonly WorkbenchCapabilityDefinition[] = [
  {
    id: "salesforce.account.update",
    title: "Update Salesforce account",
    description: "Update the Salesforce account represented by the focused Spine entity.",
    provider: "salesforce",
    category: "crm",
    risk: "high",
    inputFields: [
      { name: "name", label: "Account name", type: "text", required: false },
      { name: "website", label: "Website", type: "text", required: false },
      { name: "phone", label: "Phone", type: "text", required: false },
      { name: "industry", label: "Industry", type: "text", required: false },
      { name: "description", label: "Description", type: "textarea", required: false },
    ],
    inputSchema: SalesforceAccountUpdateInput as z.ZodType<Record<string, unknown>>,
    isContextCompatible: async (db, actor, context) =>
      Boolean(await salesforceRecordForActiveContext(db, actor, context)),
    buildRequest: async (db, actor, context, input) => {
      const recordId = await salesforceRecordForActiveContext(db, actor, context);
      if (!recordId) {
        throw new CapabilityError(
          409,
          "focused_entity_not_backed_by_salesforce",
          "The focused account does not have a verified Salesforce record."
        );
      }
      const fields = input as z.infer<typeof SalesforceAccountUpdateInput>;
      const data: Record<string, unknown> = {};
      if (fields.name) data.Name = fields.name;
      if (fields.website) data.Website = fields.website;
      if (fields.phone) data.Phone = fields.phone;
      if (fields.industry) data.Industry = fields.industry;
      if (fields.description) data.Description = fields.description;
      return {
        method: "PATCH",
        endpoint: `/services/data/v60.0/sobjects/Account/${encodeURIComponent(recordId)}`,
        data,
      };
    },
  },
  {
    id: "spine.proof.echo",
    title: "Spine proof echo (canary)",
    description:
      "Non-destructive governed-path canary for live Workbench verification. No external provider mutation.",
    provider: "spine",
    category: "internal",
    risk: "low",
    inputFields: [
      {
        name: "message",
        label: "Proof message",
        type: "text",
        required: false,
      },
    ],
    inputSchema: ProofEchoInput as z.ZodType<Record<string, unknown>>,
    isContextCompatible: async () => true,
    buildRequest: async (_db, _actor, context, input) => {
      const proof = input as z.infer<typeof ProofEchoInput>;
      const anchor = context.entityId ?? context.contextId;
      return {
        method: "POST",
        endpoint: "/proof/echo",
        data: {
          proofAnchor: anchor,
          message: proof.message ?? anchor,
        },
      };
    },
  },
  {
    id: "slack.message.send",
    title: "Send Slack message",
    description: "Send a reviewed message through the connected Slack workspace.",
    provider: "slack",
    category: "communication",
    risk: "medium",
    inputFields: [
      { name: "channel", label: "Channel", type: "text", required: true },
      { name: "text", label: "Message", type: "textarea", required: true },
      { name: "threadTs", label: "Thread timestamp", type: "text", required: false },
    ],
    inputSchema: SlackMessageInput as z.ZodType<Record<string, unknown>>,
    buildRequest: async (_db, _actor, _context, input) => {
      const message = input as z.infer<typeof SlackMessageInput>;
      return {
        method: "POST",
        endpoint: "/api/chat.postMessage",
        data: {
          channel: message.channel,
          text: message.text,
          ...(message.threadTs ? { thread_ts: message.threadTs } : {}),
        },
      };
    },
  },
  {
    id: "gmail.message.send",
    title: "Send Gmail message",
    description: "Send a reviewed plain-text email through the connected Gmail account.",
    provider: "gmail",
    category: "communication",
    risk: "high",
    inputFields: [
      { name: "to", label: "Recipients", type: "email", required: true, multiple: true },
      { name: "cc", label: "CC", type: "email", required: false, multiple: true },
      { name: "subject", label: "Subject", type: "text", required: true },
      { name: "body", label: "Message", type: "textarea", required: true },
    ],
    inputSchema: GmailMessageInput as z.ZodType<Record<string, unknown>>,
    buildRequest: async (_db, _actor, _context, input) => ({
      method: "POST",
      endpoint: "/gmail/v1/users/me/messages/send",
      data: { raw: gmailRawMessage(input as z.infer<typeof GmailMessageInput>) },
    }),
  },
  {
    id: "google-calendar.event.create",
    title: "Create calendar event",
    description: "Create a reviewed event in the connected primary Google Calendar.",
    provider: "google-calendar",
    category: "productivity",
    risk: "high",
    inputFields: [
      { name: "summary", label: "Title", type: "text", required: true },
      { name: "start", label: "Start", type: "datetime", required: true },
      { name: "end", label: "End", type: "datetime", required: true },
      { name: "description", label: "Description", type: "textarea", required: false },
      { name: "location", label: "Location", type: "text", required: false },
      { name: "attendees", label: "Attendees", type: "email", required: false, multiple: true },
    ],
    inputSchema: CalendarEventInput as z.ZodType<Record<string, unknown>>,
    buildRequest: async (_db, _actor, _context, input) => {
      const event = input as z.infer<typeof CalendarEventInput>;
      return {
        method: "POST",
        endpoint: "/calendar/v3/calendars/primary/events?sendUpdates=all",
        data: {
          summary: event.summary,
          start: { dateTime: event.start },
          end: { dateTime: event.end },
          ...(event.description ? { description: event.description } : {}),
          ...(event.location ? { location: event.location } : {}),
          ...(event.attendees?.length
            ? { attendees: event.attendees.map((email) => ({ email })) }
            : {}),
        },
      };
    },
  },
  {
    id: "jira.issue.create",
    title: "Create Jira issue",
    description: "Create a reviewed issue in the connected Jira project.",
    provider: "jira",
    category: "project",
    risk: "medium",
    inputFields: [
      { name: "projectKey", label: "Project key", type: "text", required: true },
      { name: "summary", label: "Summary", type: "text", required: true },
      { name: "description", label: "Description", type: "textarea", required: false },
      {
        name: "issueType",
        label: "Issue type",
        type: "select",
        required: true,
        options: ["Task", "Bug", "Story"],
      },
    ],
    inputSchema: JiraIssueInput as z.ZodType<Record<string, unknown>>,
    buildRequest: async (_db, _actor, _context, input) => {
      const issue = input as z.infer<typeof JiraIssueInput>;
      return {
        method: "POST",
        endpoint: "/rest/api/3/issue",
        data: {
          fields: {
            project: { key: issue.projectKey },
            summary: issue.summary,
            issuetype: { name: issue.issueType },
            ...(issue.description
              ? {
                  description: {
                    type: "doc",
                    version: 1,
                    content: [
                      {
                        type: "paragraph",
                        content: [{ type: "text", text: issue.description }],
                      },
                    ],
                  },
                }
              : {}),
          },
        },
      };
    },
  },
];

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function publicContext(context: ActiveWorkbenchContext) {
  return {
    contextId: context.contextId,
    route: context.route,
    viewId: context.viewId,
    entityType: context.entityType,
    entityId: context.entityId,
    entityName: context.metadata.entityName,
  };
}

function publicCapability(definition: WorkbenchCapabilityDefinition) {
  return {
    id: definition.id,
    title: definition.title,
    description: definition.description,
    provider: definition.provider,
    category: definition.category,
    requiresApproval: true,
    risk: definition.risk,
    inputFields: definition.inputFields,
  };
}

function publicPlan(planId: string, execution: CapabilityPlanExecution) {
  const definition = getCapability(execution.capabilityId);
  return {
    id: planId,
    status: "pending_approval" as const,
    capabilityId: execution.capabilityId,
    title: definition?.title || execution.capabilityId,
    provider: execution.provider,
    risk: definition?.risk || "high",
    review: execution.review,
    context: {
      contextId: execution.activeContext.contextId,
      route: execution.activeContext.route,
      viewId: execution.activeContext.viewId,
      entityType: execution.activeContext.entityType,
      entityId: execution.activeContext.entityId,
    },
    expiresAt: execution.expiresAt,
  };
}

function getCapability(capabilityId: string): WorkbenchCapabilityDefinition | undefined {
  return WORKBENCH_CAPABILITIES.find((definition) => definition.id === capabilityId);
}

function safeJson(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function readSecret(value: WorkbenchCapabilityEnv["NANGO_SECRET_KEY"]): Promise<string> {
  if (!value) return "";
  if (typeof value === "string") return value;
  try {
    return (await value.get()) || "";
  } catch {
    return "";
  }
}

async function getActiveContext(
  db: D1Database,
  actor: WorkbenchCapabilityActor
): Promise<ActiveWorkbenchContext> {
  let row: Record<string, string | null> | null;
  try {
    row = await db
      .prepare(
        `SELECT context_id, route, view_id, entity_type, entity_id, work_id, event_id, expires_at, metadata
           FROM active_work_context
          WHERE tenant_id = ? AND user_id = ? AND expires_at > ?
          LIMIT 1`
      )
      .bind(actor.tenantId, actor.userId, new Date().toISOString())
      .first<Record<string, string | null>>();
  } catch {
    throw new CapabilityError(
      503,
      "active_context_unavailable",
      "The active work context store is unavailable."
    );
  }

  if (!row) {
    throw new CapabilityError(
      409,
      "active_context_required",
      "Open or focus work in the Workbench before using a connected capability."
    );
  }

  return {
    contextId: row.context_id || "",
    route: row.route || "/",
    viewId: row.view_id || "workspace",
    workId: row.work_id || undefined,
    entityType: row.entity_type || undefined,
    entityId: row.entity_id || undefined,
    eventId: row.event_id || "",
    expiresAt: row.expires_at || new Date().toISOString(),
    metadata: safeJson(row.metadata),
  };
}

async function getTenantIntegrations(
  db: D1Database,
  tenantId: string
): Promise<TenantIntegration[]> {
  try {
    const result = await db
      .prepare(
        `SELECT provider_config_key, nango_connection_id, status, metadata
           FROM tenant_integrations
          WHERE tenant_id = ?`
      )
      .bind(tenantId)
      .all<{
        provider_config_key?: string | null;
        nango_connection_id?: string | null;
        status?: string | null;
        metadata?: string | null;
      }>();
    return (result.results || [])
      .map((row) => ({
        providerConfigKey: row.provider_config_key || "",
        connectionId: row.nango_connection_id || "",
        status: row.status || "",
        metadata: safeJson(row.metadata),
      }))
      .filter((integration) => Boolean(integration.providerConfigKey && integration.connectionId));
  } catch {
    throw new CapabilityError(
      503,
      "integration_registry_unavailable",
      "The connected capability registry is unavailable."
    );
  }
}

function parseConfiguredProviderKeys(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    // A present but invalid tenant configuration must not quietly widen back to
    // the bootstrap profile. Activation will receive an empty allow-list.
    return [];
  }
}

function isMissingTenantConfigurationTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such table:\s*tenant_spine_config/i.test(message);
}

/**
 * Current Configuration Manager adapter.
 *
 * `tenant_spine_config.connected_connectors` is the only persisted tenant
 * configuration input available to this Gateway today. It can restrict the
 * server-owned deployment bootstrap profile but cannot invent a new provider
 * binding. Once a full CompiledTenantConfig service exists, this is the sole
 * loader that needs to change; compilation, activation, and routing stay the
 * same.
 */
async function getCompiledRuntimeWiring(
  db: D1Database,
  tenantId: string
): Promise<CompiledRuntimeWiring> {
  let row: {
    connected_connectors?: string | null;
    schema_version?: string | null;
    updated_at?: string | null;
  } | null;
  try {
    row = await db
      .prepare(
        `SELECT connected_connectors, schema_version, updated_at
           FROM tenant_spine_config
          WHERE tenant_id = ?
          LIMIT 1`
      )
      .bind(tenantId)
      .first<{
        connected_connectors?: string | null;
        schema_version?: string | null;
        updated_at?: string | null;
      }>();
  } catch (error) {
    // Older unified D1 deployments may not yet carry tenant_spine_config. In
    // that narrowly identified deployment state, use the explicit bootstrap
    // profile. Any other configuration-read failure fails closed.
    if (isMissingTenantConfigurationTable(error)) {
      return compileRuntimeWiring(BOOTSTRAP_WORKBENCH_RUNTIME_WIRING);
    }
    throw new CapabilityError(
      503,
      "runtime_configuration_unavailable",
      "The tenant runtime configuration could not be loaded."
    );
  }

  if (!row) {
    return compileRuntimeWiring(BOOTSTRAP_WORKBENCH_RUNTIME_WIRING);
  }

  const configVersion = [
    "tenant-spine-runtime-wiring",
    row.schema_version || "unversioned",
    row.updated_at || "unknown",
  ].join(":");
  return compileRuntimeWiring(
    restrictBootstrapRuntimeWiring(
      parseConfiguredProviderKeys(row.connected_connectors),
      configVersion
    )
  );
}

async function getActivatedRuntimeManifest(
  db: D1Database,
  tenantId: string
): Promise<ActivatedRuntimeManifest> {
  return (await getActivatedWorkbenchRuntimeEvidence(db, tenantId)).manifest;
}

/**
 * Shared Gateway evidence seam. Consumers receive activation state and
 * integration lifecycle labels only; connection IDs stay inside the adapter
 * execution path.
 */
export async function getActivatedWorkbenchRuntimeEvidence(
  db: D1Database,
  tenantId: string
): Promise<ActivatedWorkbenchRuntimeEvidence> {
  const [configuration, integrations] = await Promise.all([
    getCompiledRuntimeWiring(db, tenantId),
    getTenantIntegrations(db, tenantId),
  ]);
  const resolved = resolveRuntimeBindings(configuration, integrations);
  return Object.freeze({
    manifest: activateRuntimeBindings(resolved),
    integrations: Object.freeze(
      integrations.map((integration) =>
        Object.freeze({
          providerConfigKey: integration.providerConfigKey,
          status: integration.status,
        })
      )
    ),
  });
}

function routeForDefinition(
  manifest: ActivatedRuntimeManifest,
  definition: WorkbenchCapabilityDefinition
): ActivatedRuntimeRoute | null {
  const route = selectActivatedRuntimeRoute(manifest, definition.id);
  // A configuration mistake must not silently pair a capability contract with
  // a different provider label. The contract and configured route agree before
  // the action is made available.
  return route?.provider === definition.provider ? route : null;
}

/**
 * The deployment capability surface this Gateway serves, derived from the
 * tenant-restricted compiled wiring (never the activated manifest — a
 * capability with no active connection must still be a known semantic so the
 * resolver can answer `activation_required` rather than `unavailable`).
 */
export async function workbenchCapabilitySurface(
  db: D1Database,
  tenantId: string
): Promise<readonly GatewayCapabilitySurface[]> {
  const wiring = await getCompiledRuntimeWiring(db, tenantId);
  return wiring.bindings.map((binding) => {
    const definition = getCapability(binding.capabilityId);
    return {
      capabilityId: binding.capabilityId,
      provider: binding.provider,
      adapter: binding.adapter,
      risk:
        binding.adapter === "managed"
          ? isReadCapabilityId(binding.capabilityId)
            ? "read"
            : "medium"
          : definition?.risk === "low"
            ? "medium"
            : definition?.risk || "high",
      providerConfigKeys: binding.providerConfigKeys,
    };
  });
}

/**
 * Canonical authority gate. The activated manifest pins WHICH deployed route
 * this plan uses; the canonical capability fabric decides WHETHER the tenant
 * is authorized to reach it right now (confirmed connections, unrevoked
 * projections, host bindings that are actually active). A veto is final —
 * there is no fallback that resolves authority the fabric denied.
 */
async function requireCanonicalResolution(
  db: D1Database,
  actor: WorkbenchCapabilityActor,
  capabilityId: string,
  manifest: ActivatedRuntimeManifest,
  route?: ActivatedRuntimeRoute
): Promise<void> {
  const surface = await workbenchCapabilitySurface(db, actor.tenantId);
  const resolution = await resolveGatewayCapability({
    db,
    actor: {
      actorId: actor.userId,
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      roles: [actor.role],
    },
    capabilityId,
    surface,
    manifestBindings: manifest.bindings.map((b) => ({
      providerConfigKey: b.providerConfigKey,
      capabilityId: b.capabilityId,
      adapter: b.adapter,
    })),
  });
  if (!resolution.resolved) {
    if (resolution.reason === "authorization_denied") {
      throw new CapabilityError(
        403,
        "capability_not_authorized",
        "Capability resolution denied this route for the current tenant state."
      );
    }
    if (resolution.terminalState === "activation_required") {
      throw new CapabilityError(
        409,
        "capability_not_activated",
        "This capability requires an active connection before it can be used."
      );
    }
    throw new CapabilityError(
      409,
      "capability_unavailable",
      `This capability is unavailable (${resolution.reason}).`
    );
  }
  if (resolution.terminalState !== "resolved_managed") {
    // A host- or spine-plane resolution is connectivity evidence through the
    // owning plane, not a Nango-executable connection. Plans fail closed
    // rather than signing a proposal this runtime can never honor.
    throw new CapabilityError(
      409,
      "capability_not_executable",
      "This capability is served through a host or Spine plane and is not executable through the governed Nango runtime."
    );
  }
  // Two planes must agree on WHICH connection executes: the canonical
  // resolution's confirmed connection and the activated manifest's pinned
  // route. A disagreement is wiring drift — fail closed.
  if (route && resolution.resolved.connectionId !== route.connectionId) {
    throw new CapabilityError(
      409,
      "activated_route_changed",
      "Capability resolution and the activated route disagree on the connection. Prepare the action again in the current Workbench context."
    );
  }
}

async function requireReadyCapability(
  db: D1Database,
  actor: WorkbenchCapabilityActor,
  capabilityId: string
): Promise<{
  definition: WorkbenchCapabilityDefinition;
  activeContext: ActiveWorkbenchContext;
  route: ActivatedRuntimeRoute;
  manifest: ActivatedRuntimeManifest;
}> {
  const definition = getCapability(capabilityId);
  if (!definition) {
    throw new CapabilityError(
      404,
      "capability_not_found",
      "That Workbench capability is not available."
    );
  }

  const [activeContext, manifest] = await Promise.all([
    getActiveContext(db, actor),
    getActivatedRuntimeManifest(db, actor.tenantId),
  ]);
  const route = routeForDefinition(manifest, definition);
  if (!route) {
    throw new CapabilityError(
      409,
      "capability_not_activated",
      "This capability is not configured and active for the tenant."
    );
  }
  // Canonical authority gate — the manifest pinned a route; the capability
  // fabric confirms the tenant is actually authorized to reach it now
  // (confirmed connection, unrevoked projection, plane agreement).
  await requireCanonicalResolution(db, actor, capabilityId, manifest, route);
  if (
    definition.isContextCompatible &&
    !(await definition.isContextCompatible(db, actor, activeContext))
  ) {
    throw new CapabilityError(
      409,
      "capability_not_available_in_context",
      "This capability is not available for the active work context."
    );
  }
  return { definition, activeContext, route, manifest };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

async function planSignature(secret: string, value: unknown): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const result = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(canonicalJson(value))
  );
  return [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Governed Salesforce plans sign with SERVICE_SECRET; Nango-backed plans use NANGO_SECRET_KEY. */
async function resolvePlanSigningSecret(
  env: WorkbenchCapabilityEnv,
  capabilityId: string
): Promise<{ secret: string; useGovernedChain: boolean }> {
  const serviceSecret = await readSecret(env.SERVICE_SECRET);
  const useGovernedChain = canDispatchViaGovernedChain(env, capabilityId, serviceSecret);
  if (useGovernedChain) {
    return { secret: serviceSecret, useGovernedChain: true };
  }
  const nangoSecret = await readSecret(env.NANGO_SECRET_KEY);
  return { secret: nangoSecret, useGovernedChain: false };
}

async function appendAudit(
  db: D1Database,
  actor: WorkbenchCapabilityActor,
  action: string,
  entityId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO action_audit
         (tenant_id, action, entity_id, capability_id, provider, context_id, actor_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      actor.tenantId,
      action,
      entityId,
      metadata.capabilityId ?? null,
      metadata.provider ?? null,
      metadata.contextId ?? null,
      actor.userId,
      new Date().toISOString()
    )
    .run();
}

async function insertActionRun(
  db: D1Database,
  actor: WorkbenchCapabilityActor,
  planId: string
): Promise<string> {
  const runId = `war_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO action_runs
         (id, tenant_id, plan_id, status, actor_id, created_at, updated_at)
       VALUES (?, ?, ?, 'running', ?, ?, ?)`
    )
    .bind(runId, actor.tenantId, planId, actor.userId, now, now)
    .run();
  return runId;
}

async function completeActionRun(
  db: D1Database,
  runId: string | null,
  status: "success" | "failed",
  result?: Record<string, unknown>,
  error?: string
): Promise<void> {
  if (!runId) return;
  try {
    await db
      .prepare(
        `UPDATE action_runs
            SET status = ?, completed_at = ?, result = ?, error_details = ?
          WHERE id = ?`
      )
      .bind(status, new Date().toISOString(), JSON.stringify(result || {}), error || null, runId)
      .run();
  } catch {
    // Best-effort secondary execution ledger; the proposal state remains the
    // primary idempotency guard.
  }
}

/**
 * Record the execution on the shared outcome substrate. Provider
 * acknowledgement lands as reported status only — `verified_at` stays NULL
 * until an independent source read-back confirms the expected effect. This is
 * the same `outcome_events` surface the host-execution reconcile loop uses,
 * so one verifier can cover both execution paths.
 *
 * evidence_json carries only what a verifier needs to re-observe the effect:
 * the plan identity, expected target, and the provider result reference —
 * never the request payload or provider response body.
 */
/** Workbench capability id → semantic capability id for verifyOutcome routing. */
const WORKBENCH_SEMANTIC_CAPABILITY: Record<string, string> = {
  "salesforce.account.update": "crm.account.update",
  "spine.proof.echo": "spine.proof.echo",
  "gmail.message.send": "email.send",
  "jira.issue.create": "crm.task.create",
};

type WorkbenchClosureStatus = "acknowledged" | "verification_pending" | "reconciled" | "divergent";

function closureStatusFromVerification(verification: OutcomeVerification): WorkbenchClosureStatus {
  switch (verification.state) {
    case "reconciled":
    case "promoted":
      return "reconciled";
    case "partially_reconciled":
    case "reconciliation_failed":
      return "divergent";
    case "provider_acknowledged":
    case "reconciling":
      return "verification_pending";
    default:
      return "verification_pending";
  }
}

function actionKindForCapability(capabilityId: string): string {
  if (capabilityId.endsWith(".create")) return "create";
  if (capabilityId.includes(".send")) return "send";
  return "update";
}

async function resolveVerificationTarget(
  db: D1Database,
  tenantId: string,
  execution: CapabilityPlanExecution,
  reference: Record<string, unknown>
): Promise<string | undefined> {
  if (execution.capabilityId === "spine.proof.echo") {
    const anchor =
      (execution.request.data as Record<string, unknown>).proofAnchor ??
      execution.activeContext.entityId;
    return typeof anchor === "string" && anchor.trim() ? anchor.trim() : undefined;
  }
  if (execution.capabilityId === "salesforce.account.update" && execution.activeContext.entityId) {
    const row = await db
      .prepare(
        `SELECT source_id
           FROM spine_entities
          WHERE tenant_id = ? AND id = ? AND source = 'salesforce' AND status = 'active'
          LIMIT 1`
      )
      .bind(tenantId, execution.activeContext.entityId)
      .first<{ source_id?: string | null }>();
    return row?.source_id || undefined;
  }
  if (execution.capabilityId === "jira.issue.create") {
    const issueKey = reference.issueKey ?? reference.key;
    if (typeof issueKey === "string" && issueKey.trim()) return issueKey.trim();
  }
  return execution.activeContext.entityId;
}

function reporterObservedEffectsFromReference(
  execution: CapabilityPlanExecution,
  reference: Record<string, unknown>
): { observed_effects: Record<string, string>[] } | undefined {
  const effects: Record<string, string>[] = [];
  switch (execution.capabilityId) {
    case "jira.issue.create": {
      const issueKey = reference.issueKey ?? reference.key;
      const issueId = reference.issueId ?? reference.id;
      const targetId =
        typeof issueKey === "string" ? issueKey : typeof issueId === "string" ? issueId : undefined;
      if (targetId) {
        effects.push({
          kind: "crm_task",
          operation: "create",
          target_type: "salesforce_task",
          target_id: targetId,
        });
      }
      break;
    }
    case "gmail.message.send": {
      const messageId = reference.messageId ?? reference.id;
      if (typeof messageId === "string") {
        effects.push({
          kind: "email_message",
          operation: "send",
          target_type: "gmail_message",
          target_id: messageId,
        });
      }
      break;
    }
    case "salesforce.account.update": {
      const accountId = reference.accountId ?? reference.salesforce_account_id;
      if (
        typeof accountId === "string" &&
        (reference.reconciliation_state === "reconciled" ||
          reference.reconciliation_state === "promoted")
      ) {
        effects.push({
          kind: "crm_account",
          operation: "update",
          target_type: "salesforce_account",
          target_id: accountId,
        });
      }
      break;
    }
    case "spine.proof.echo": {
      const anchor = reference.proofAnchor ?? reference.provider_reference;
      if (
        typeof anchor === "string" &&
        (reference.reconciliation_state === "reconciled" ||
          reference.reconciliation_state === "promoted")
      ) {
        effects.push({
          kind: "proof_echo",
          operation: "record",
          target_type: "spine_proof_anchor",
          target_id: anchor,
        });
      }
      break;
    }
    default:
      break;
  }
  return effects.length ? { observed_effects: effects } : undefined;
}

async function recordExecutionOutcome(
  db: D1Database,
  input: {
    tenantId: string;
    planId: string;
    runId: string;
    execution: CapabilityPlanExecution;
    status: "success" | "failure";
    reference?: Record<string, unknown>;
    errorClass?: string;
  }
): Promise<string> {
  const now = new Date().toISOString();
  const outcomeId = `woe_${crypto.randomUUID()}`;
  await db
    .prepare(
      `INSERT INTO outcome_events
         (id, package_id, status, evidence_json, source, idempotency_key, occurred_at, received_at, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .bind(
      outcomeId,
      input.planId,
      input.status,
      JSON.stringify({
        run_id: input.runId,
        expected_effect: {
          capability_id: input.execution.capabilityId,
          provider: input.execution.provider,
          provider_config_key: input.execution.providerConfigKey,
          method: input.execution.request.method,
          endpoint: input.execution.request.endpoint,
          entity_type: input.execution.activeContext.entityType,
          entity_id: input.execution.activeContext.entityId,
        },
        result_reference: input.reference || null,
        error_class: input.errorClass || null,
      }),
      "workbench_capability",
      `capability-execution:${input.runId}`,
      now,
      now
    )
    .run();
  return outcomeId;
}

async function persistOutcomeVerification(
  db: D1Database,
  outcomeId: string,
  verification: OutcomeVerification,
  reference: Record<string, unknown>,
  execution: CapabilityPlanExecution
): Promise<void> {
  await db
    .prepare("UPDATE outcome_events SET verified_at = ?, evidence_json = ? WHERE id = ?")
    .bind(
      verification.verifiedAt ?? null,
      JSON.stringify({
        expected_effect: {
          capability_id: execution.capabilityId,
          provider: execution.provider,
          entity_id: execution.activeContext.entityId,
        },
        result_reference: reference,
        verification: {
          state: verification.state,
          reconciliation_id: verification.reconciliationId,
          expected: verification.expectedCount,
          matched: verification.matchedCount,
          observation_sources: verification.observationSources,
          mismatches: verification.mismatchReasons.slice(0, 20),
        },
      }),
      outcomeId
    )
    .run();
}

async function reconcileWorkbenchOutcome(
  env: WorkbenchCapabilityEnv,
  db: D1Database,
  actor: WorkbenchCapabilityActor,
  planId: string,
  execution: CapabilityPlanExecution,
  reference: Record<string, unknown>,
  verification: OutcomeVerification,
  outcomeRef: string,
  now: string
): Promise<{ evidenceEntityId: string | null; reconciled: boolean }> {
  const evidenceId = `ent_ev_wcp_${planId.replace(/-/g, "").slice(0, 16)}`;
  const verified = verification.state === "reconciled" || verification.state === "promoted";
  const contradicted =
    verification.state !== "unverifiable" &&
    verification.state !== "reconciled" &&
    verification.state !== "promoted" &&
    verification.expectedCount > 0;
  const evStatus = verified ? "verified" : contradicted ? "contradicted" : "provider_acknowledged";
  const evData = {
    plan_id: planId,
    capability_id: execution.capabilityId,
    provider: execution.provider,
    context_id: execution.activeContext.contextId,
    entity_id: execution.activeContext.entityId,
    result_reference: reference,
    verification: {
      state: verification.state,
      reconciliation_id: verification.reconciliationId,
      expected: verification.expectedCount,
      matched: verification.matchedCount,
      observation_sources: verification.observationSources,
      verified_at: verification.verifiedAt ?? null,
    },
    observed_at: now,
    outcome_ref: outcomeRef,
  };
  const evName = `${execution.capabilityId} via ${execution.provider}`;

  if (env.HYPERDRIVE && verified) {
    const writer = createCanonicalSpineWriter(env.HYPERDRIVE);
    await writer({
      canonicalId: evidenceId,
      entityType: "execution_evidence",
      tenantId: actor.tenantId,
      name: evName,
      status: evStatus,
      payload: evData,
      canonicalFields: { name: evName, status: evStatus, provider: execution.provider },
      sourceConnector: "workbench_capability",
      sourceRecordId: `evidence:${planId}`,
      evidenceRefs: [evidenceId],
      actor: { type: "workbench_capability", id: planId, connector: execution.provider },
      correlationId: outcomeRef,
    });
  } else if (verified && !env.HYPERDRIVE) {
    return { evidenceEntityId: null, reconciled: false };
  }

  try {
    const exists = await db
      .prepare("SELECT id FROM spine_entities WHERE id = ?")
      .bind(evidenceId)
      .first();
    if (!exists) {
      await db
        .prepare(
          `/* EDGE_PROJECTION_WRITE */
           INSERT INTO spine_entities
             (id, tenant_id, entity_type, name, source, source_id, status, data, metadata, created_at, updated_at)
           VALUES (?, ?, 'execution_evidence', ?, 'workbench_capability', ?, ?, ?, '{}', ?, ?)`
        )
        .bind(
          evidenceId,
          actor.tenantId,
          evName,
          `evidence:${planId}`,
          evStatus,
          JSON.stringify(evData),
          now,
          now
        )
        .run();
    }

    if (execution.activeContext.entityId) {
      const entity = await db
        .prepare(
          `SELECT id, data FROM spine_entities
            WHERE tenant_id = ? AND id = ?`
        )
        .bind(actor.tenantId, execution.activeContext.entityId)
        .first<{ id: string; data?: string }>();
      if (entity) {
        let entityData: Record<string, unknown> = {};
        try {
          entityData = entity.data ? (JSON.parse(entity.data) as Record<string, unknown>) : {};
        } catch {
          entityData = {};
        }
        const mergedRefs = [
          ...new Set<string>([...((entityData.evidence_refs as string[]) || []), evidenceId]),
        ];
        const nextData = {
          ...entityData,
          evidence_refs: mergedRefs,
          last_verification: {
            state: verification.state,
            reconciliation_id: verification.reconciliationId,
            matched: verification.matchedCount,
            expected: verification.expectedCount,
            verified_at: verification.verifiedAt ?? null,
          },
          last_reconciled_at: now,
        };
        await db
          .prepare(
            `/* EDGE_PROJECTION_WRITE */
             UPDATE spine_entities SET data = ?, updated_at = ? WHERE id = ?`
          )
          .bind(JSON.stringify(nextData), now, entity.id)
          .run();
      }
    }
  } catch (edgeErr) {
    console.warn(
      JSON.stringify({
        level: "warn",
        code: "workbench_edge_reconciliation_failed",
        tenantId: actor.tenantId,
        planId,
        error: edgeErr instanceof Error ? edgeErr.message : String(edgeErr),
      })
    );
    return { evidenceEntityId: null, reconciled: false };
  }

  return { evidenceEntityId: evidenceId, reconciled: verified };
}

async function verifyAndReconcileWorkbenchExecution(
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor,
  input: {
    planId: string;
    runId: string;
    execution: CapabilityPlanExecution;
    reference: Record<string, unknown>;
    dispatchedAt: string;
  }
): Promise<{
  closureStatus: WorkbenchClosureStatus;
  verification: OutcomeVerification;
  reconciled: boolean;
  evidenceEntityId: string | null;
}> {
  const db = env.DB;
  if (!db) {
    throw new CapabilityError(503, "capability_service_unavailable", "Database unavailable.");
  }
  const now = new Date().toISOString();
  const outcomeId = await recordExecutionOutcome(db, {
    tenantId: actor.tenantId,
    planId: input.planId,
    runId: input.runId,
    execution: input.execution,
    status: "success",
    reference: input.reference,
  });

  const semanticCapabilityId = WORKBENCH_SEMANTIC_CAPABILITY[input.execution.capabilityId];
  const target = await resolveVerificationTarget(
    db,
    actor.tenantId,
    input.execution,
    input.reference
  );
  const verifyPackage = {
    package_id: input.planId,
    created_at: input.execution.preparedAt,
    payload_json: JSON.stringify({
      action: { kind: actionKindForCapability(input.execution.capabilityId), target },
      resolved_routes: semanticCapabilityId
        ? [{ capabilityId: semanticCapabilityId, provider: input.execution.provider }]
        : [],
    }),
  };
  const reporterPayload = reporterObservedEffectsFromReference(input.execution, input.reference);
  const verification = await verifyOutcome(
    db,
    actor.tenantId,
    verifyPackage,
    {
      status: "success",
      reconciliation: reporterPayload,
    },
    input.dispatchedAt,
    now
  );
  await persistOutcomeVerification(db, outcomeId, verification, input.reference, input.execution);

  const { evidenceEntityId, reconciled } = await reconcileWorkbenchOutcome(
    env,
    db,
    actor,
    input.planId,
    input.execution,
    input.reference,
    verification,
    `capability-execution:${input.runId}`,
    now
  );

  await invalidateWorkbenchProjectionCaches(
    env.CACHE,
    projectionCacheKeysForWorkbenchClosure(
      actor,
      input.execution.activeContext.route,
      input.execution.capabilityId,
      input.execution.activeContext.entityId
    )
  );
  await invalidateAssembledContextAfterApproval(env, actor, input.execution.activeContext.entityId);

  const observedStatus = closureStatusFromVerification(verification);
  const closureStatus = reconciled ? "reconciled" : observedStatus === "reconciled" ? "verification_pending" : observedStatus;

  return { closureStatus, verification, reconciled, evidenceEntityId };
}

async function invalidateAssembledContextAfterApproval(
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor,
  entityId?: string
): Promise<void> {
  if (!entityId) return;
  await hopContextInvalidation(
    env,
    {
      tenantId: actor.tenantId,
      principalId: actor.userId,
      sessionId: actor.userId,
      ...(actor.workspaceId ? { workspaceId: actor.workspaceId } : {}),
      roles: [actor.role],
      permissions: ["context:read"],
    },
    approvalContextInvalidationEvent({
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId ?? deriveWorkspaceId(actor),
      entityId,
    })
  ).catch(() => undefined);
}

async function closeWorkbenchHermesExecution(
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor,
  input: {
    planId: string;
    runId: string;
    execution: CapabilityPlanExecution;
    reference: Record<string, unknown>;
    dispatchedAt: string;
    hermes: HermesExecutePayload;
  }
): Promise<{
  closureStatus: WorkbenchClosureStatus;
  verification: OutcomeVerification;
  reconciled: boolean;
  evidenceEntityId: string | null;
}> {
  const db = env.DB;
  if (!db) {
    throw new CapabilityError(503, "capability_service_unavailable", "Database unavailable.");
  }
  const now = new Date().toISOString();
  const outcomeId = await recordExecutionOutcome(db, {
    tenantId: actor.tenantId,
    planId: input.planId,
    runId: input.runId,
    execution: input.execution,
    status: "success",
    reference: { ...input.reference, hermes_execution: input.hermes.execution_id ?? null },
  });

  const verification = verificationFromHermesPayload(input.hermes, now);
  await persistOutcomeVerification(db, outcomeId, verification, input.reference, input.execution);

  const { evidenceEntityId, reconciled } = await reconcileWorkbenchOutcome(
    env,
    db,
    actor,
    input.planId,
    input.execution,
    input.reference,
    verification,
    `capability-execution:${input.runId}`,
    now
  );

  await invalidateWorkbenchProjectionCaches(
    env.CACHE,
    projectionCacheKeysForWorkbenchClosure(
      actor,
      input.execution.activeContext.route,
      input.execution.capabilityId,
      input.execution.activeContext.entityId
    )
  );
  await invalidateAssembledContextAfterApproval(env, actor, input.execution.activeContext.entityId);

  const observedStatus = closureStatusFromVerification(verification);
  const closureStatus = reconciled ? "reconciled" : observedStatus === "reconciled" ? "verification_pending" : observedStatus;

  return { closureStatus, verification, reconciled, evidenceEntityId };
}

function canApprove(role: string): boolean {
  return !["viewer", "read_only", "readonly"].includes(role.trim().toLowerCase());
}

function mayApproveAnotherUsersPlan(role: string): boolean {
  return ["owner", "admin", "manager"].includes(role.trim().toLowerCase());
}

function resultReference(
  capabilityId: string,
  providerResult: unknown,
  options?: { salesforceAccountRef?: string }
): Record<string, unknown> {
  const hermesRef = buildHermesWorkbenchReference(
    capabilityId,
    providerResult,
    options?.salesforceAccountRef
  );
  if (Object.keys(hermesRef).length > 0) {
    return hermesRef;
  }
  const record =
    providerResult && typeof providerResult === "object"
      ? (providerResult as Record<string, unknown>)
      : {};
  switch (capabilityId) {
    case "slack.message.send":
      return { channel: record.channel, timestamp: record.ts };
    case "gmail.message.send":
      return { messageId: record.id, threadId: record.threadId };
    case "google-calendar.event.create":
      return { eventId: record.id, htmlLink: record.htmlLink };
    case "jira.issue.create":
      return { issueId: record.id, issueKey: record.key };
    case "spine.proof.echo":
      return {
        proofAnchor: record.proofAnchor ?? record.provider_reference,
        provider_reference: record.provider_reference ?? record.proofAnchor,
      };
    default:
      return {};
  }
}

async function resolveCapabilities(
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor
): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);

  try {
    const [activeContext, manifest] = await Promise.all([
      getActiveContext(env.DB, actor),
      getActivatedRuntimeManifest(env.DB, actor.tenantId),
    ]);

    const capabilities = [] as ReturnType<typeof publicCapability>[];
    for (const definition of WORKBENCH_CAPABILITIES) {
      const route = routeForDefinition(manifest, definition);
      if (!route) continue;
      // Discovery must admit the same runtime as preparation. Governed
      // capabilities sign with SERVICE_SECRET; only Nango routes require a
      // Nango key. Missing runtime authority never exposes an executable action.
      const { secret } = await resolvePlanSigningSecret(env, definition.id);
      if (!secret) continue;
      // Canonical authority gate — a capability the fabric cannot resolve for
      // this tenant right now (revoked projection, drifted plane) is never
      // offered to the browser.
      try {
        await requireCanonicalResolution(env.DB, actor, definition.id, manifest, route);
      } catch {
        continue;
      }
      if (
        definition.isContextCompatible &&
        !(await definition.isContextCompatible(env.DB, actor, activeContext))
      ) {
        continue;
      }
      capabilities.push(publicCapability(definition));
    }

    return json({
      activeContext: publicContext(activeContext),
      capabilities,
    });
  } catch (error) {
    return capabilityErrorResponse(error);
  }
}

async function preparePlan(
  request: Request,
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor,
  capabilityId: string
): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);

  try {
    // A prepared plan must be signed before it reaches an approval surface.
    // Creating an unexecutable unsigned proposal would make the UI lie about
    // its ability to complete the work.
    const { secret, useGovernedChain } = await resolvePlanSigningSecret(env, capabilityId);
    if (!secret) {
      throw new CapabilityError(
        503,
        useGovernedChain ? "governed_runtime_unavailable" : "provider_runtime_unavailable",
        useGovernedChain
          ? "The governed execution trust boundary is not configured."
          : "The connected capability runtime is not configured."
      );
    }
    const body = await request.json().catch(() => null);
    const inputEnvelope = z
      .object({ input: z.record(z.string(), z.unknown()) })
      .strict()
      .safeParse(body);
    if (!inputEnvelope.success) {
      throw new CapabilityError(400, "invalid_request", "Provide a capability input object.");
    }

    const { definition, activeContext, route, manifest } = await requireReadyCapability(
      env.DB,
      actor,
      capabilityId
    );
    // A host-managed route is connectivity evidence through the owning host
    // plane, not a Nango-executable connection. Plans fail closed here rather
    // than signing a proposal the runtime can never honor.
    if (route.adapter !== "nango") {
      throw new CapabilityError(
        409,
        "capability_not_executable",
        "This capability is connected through a host-managed plane and is not executable through the governed Nango runtime."
      );
    }
    const parsedInput = definition.inputSchema.safeParse(
      stripWorkbenchInvokeMeta(inputEnvelope.data.input)
    );
    if (!parsedInput.success) {
      throw new CapabilityError(
        400,
        "invalid_input",
        "The input does not match this capability's requirements."
      );
    }

    const providerRequest = await definition.buildRequest(
      env.DB,
      actor,
      activeContext,
      parsedInput.data
    );
    const preparedAt = new Date().toISOString();
    const execution: CapabilityPlanExecution = {
      version: "workbench-capability-plan.v1",
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      capabilityId: definition.id,
      runtimeManifestVersion: manifest.manifestVersion,
      adapter: route.adapter,
      provider: route.provider,
      providerConfigKey: route.providerConfigKey,
      connectionId: route.connectionId,
      activeContext: {
        contextId: activeContext.contextId,
        route: activeContext.route,
        viewId: activeContext.viewId,
        ...(activeContext.workId ? { workId: activeContext.workId } : {}),
        entityType: activeContext.entityType,
        entityId: activeContext.entityId,
        eventId: activeContext.eventId,
      },
      request: providerRequest,
      review: parsedInput.data,
      preparedBy: actor.userId,
      preparedAt,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    };
    const storedPlan: StoredCapabilityPlan = {
      execution,
      signature: await planSignature(secret, execution),
    };
    const planId = `wcp_${crypto.randomUUID()}`;

    await env.DB.prepare(
      `INSERT INTO action_proposals
           (id, tenant_id, action_type, autonomy_level, confidence_score, parameters, priority, status, created_at)
         VALUES (?, ?, ?, 0, 1, ?, ?, 'pending', ?)`
    )
      .bind(
        planId,
        actor.tenantId,
        `workbench.capability.${definition.id}`,
        JSON.stringify(storedPlan),
        definition.risk === "high" ? "high" : "medium",
        preparedAt
      )
      .run();
    const clientCorrelationId =
      request.headers.get("x-correlation-id")?.trim() ||
      request.headers.get("X-Correlation-Id")?.trim() ||
      null;
    await appendAudit(env.DB, actor, "workbench_capability.plan_prepared", planId, {
      capabilityId: definition.id,
      provider: route.provider,
      contextId: activeContext.contextId,
      runtimeManifestVersion: manifest.manifestVersion,
      expiresAt: execution.expiresAt,
      clientCorrelationId,
    });

    return json({ status: "pending_approval", plan: publicPlan(planId, execution) }, 201);
  } catch (error) {
    return capabilityErrorResponse(error);
  }
}

function parseStoredPlan(value: unknown): StoredCapabilityPlan | null {
  if (!value || typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value) as StoredCapabilityPlan;
    if (
      parsed?.execution?.version !== "workbench-capability-plan.v1" ||
      typeof parsed.signature !== "string" ||
      typeof parsed.execution.runtimeManifestVersion !== "string" ||
      parsed.execution.adapter !== "nango" ||
      typeof parsed.execution.provider !== "string" ||
      typeof parsed.execution.providerConfigKey !== "string" ||
      typeof parsed.execution.connectionId !== "string" ||
      !parsed.execution.review ||
      typeof parsed.execution.review !== "object" ||
      Array.isArray(parsed.execution.review)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Read persisted proposals without issuing approval, retrying execution, or refreshing authority. */
async function pendingPlans(
  request: Request,
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor
): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);
  if (!actor.workspaceId) return json({ error: "workspace_scope_required" }, 409);
  try {
    const query = new URL(request.url).searchParams;
    if ([...query.keys()].some((key) => !["capabilityId", "viewId", "entityId", "cursor"].includes(key) || query.getAll(key).length !== 1)) {
      throw new CapabilityError(400, "invalid_request", "Use the current capability and work context.");
    }
    let cursor: { createdAt: string; id: string } | null = null;
    if (query.has("cursor")) {
      try {
        const encoded = query.get("cursor")!;
        if (encoded.length > 1024) throw new Error("invalid cursor");
        cursor = z.object({ createdAt: z.string().max(100), id: z.string().min(1).max(256) }).strict().parse(JSON.parse(atob(encoded)));
      } catch { throw new CapabilityError(400, "invalid_cursor", "Refresh the saved action list."); }
    }
    const capabilityId = query.get("capabilityId")?.trim();
    if (!capabilityId || !query.get("viewId")) {
      throw new CapabilityError(400, "invalid_request", "Capability and view are required.");
    }
    const definition = getCapability(capabilityId);
    if (!definition) throw new CapabilityError(404, "capability_not_found", "That Workbench capability is not available.");
    const [activeContext, manifest] = await Promise.all([getActiveContext(env.DB, actor), getActivatedRuntimeManifest(env.DB, actor.tenantId)]);
    const route = routeForDefinition(manifest, definition);
    let executionReady = false;
    try {
      // Projection/authorization vetoes still deny history. Connection and route
      // readiness only control execution; they cannot erase owned action status.
      await requireCanonicalResolution(env.DB, actor, capabilityId, manifest, route ?? undefined);
      executionReady = Boolean(route);
    } catch (error) {
      if (!(error instanceof CapabilityError) || error.status !== 409 ||
          !["capability_not_activated", "capability_unavailable", "capability_not_executable", "activated_route_changed"].includes(error.code)) throw error;
    }
    if (definition.isContextCompatible && !(await definition.isContextCompatible(env.DB, actor, activeContext))) {
      throw new CapabilityError(409, "capability_not_available_in_context", "This capability is not available for the active work context.");
    }
    if (query.get("viewId") !== activeContext.viewId ||
        (query.has("entityId") && query.get("entityId") !== activeContext.entityId)) {
      throw new CapabilityError(409, "active_context_changed", "Open the current work context before resuming this action.");
    }
    const { secret } = await resolvePlanSigningSecret(env, capabilityId);
    if (!secret) throw new CapabilityError(503, "capability_service_unavailable", "Action authority is unavailable.");
    const rows = await env.DB.prepare(
      `SELECT id, status, parameters, created_at FROM action_proposals
        WHERE tenant_id = ? AND action_type = ? AND status IN ('pending', 'approved', 'executed')
          AND json_valid(parameters)
          AND json_extract(parameters, '$.execution.tenantId') = ?
          AND json_extract(parameters, '$.execution.workspaceId') = ?
          AND json_extract(parameters, '$.execution.preparedBy') = ?
          AND json_extract(parameters, '$.execution.activeContext.viewId') = ?
          AND json_extract(parameters, '$.execution.activeContext.route') = ?
          AND coalesce(json_extract(parameters, '$.execution.activeContext.entityId'), '') = ?
          AND coalesce(json_extract(parameters, '$.execution.activeContext.workId'), '') = ?
          AND (status <> 'pending'
            OR EXISTS (SELECT 1 FROM action_runs r WHERE r.tenant_id = action_proposals.tenant_id AND (r.plan_id = action_proposals.id OR r.action_proposal_id = action_proposals.id))
            OR julianday(json_extract(parameters, '$.execution.expiresAt')) > julianday('now'))
          AND (? IS NULL OR coalesce(created_at, '') < ? OR (coalesce(created_at, '') = ? AND id < ?))
        ORDER BY created_at DESC, id DESC LIMIT 51`
    ).bind(actor.tenantId, `workbench.capability.${capabilityId}`, actor.tenantId, actor.workspaceId,
      actor.userId, activeContext.viewId, activeContext.route, activeContext.entityId ?? "", activeContext.workId ?? "",
      cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.id ?? null)
      .all<{ id: string; status: string; parameters: string; created_at: string | null }>();
    const plans = [];
    for (const row of rows.results ?? []) {
      const stored = parseStoredPlan(row.parameters);
      if (!stored || !timingSafeEqual(stored.signature, await planSignature(secret, stored.execution))) {
        throw new CapabilityError(409, "plan_integrity_failed", "A saved action could not be verified. Refresh its review before continuing.");
      }
      const execution = stored.execution;
      if (execution.capabilityId !== capabilityId || execution.tenantId !== actor.tenantId ||
          execution.workspaceId !== actor.workspaceId || execution.preparedBy !== actor.userId) {
        throw new CapabilityError(403, "plan_access_denied", "This saved action is not available in the current workspace.");
      }
      // A lagging proposal status must not make an already-started action
      // approvable or hide it on expiry. The tenant ledger is authoritative.
      const run = await env.DB.prepare("SELECT id FROM action_runs WHERE tenant_id = ? AND (plan_id = ? OR action_proposal_id = ?) LIMIT 1")
        .bind(actor.tenantId, row.id, row.id).first<{ id: string }>();
      const isUnsubmitted = row.status === "pending" && !run;
      if (isUnsubmitted) {
        const expiry = Date.parse(execution.expiresAt);
        if (!Number.isFinite(expiry) || expiry <= Date.now()) continue;
      } else {
        // Reuse the existing canonical receipt predicate. A provider acknowledgement
        // or an expired proposal cannot erase an uncertain submitted action.
        const receipt = await getActionAuditRecord(env, actor, row.id);
        if (receipt.status !== 404 && !receipt.ok) {
          throw new CapabilityError(503, "action_status_unavailable", "Saved action status is unavailable.");
        }
        if (receipt.ok && ((await receipt.json()) as { receipt?: { reconciled?: boolean } }).receipt?.reconciled === true) continue;
      }
      plans.push({ ...publicPlan(row.id, execution),
        status: isUnsubmitted ? "pending_approval" : "verification_pending",
        canApprove: isUnsubmitted && canApprove(actor.role) && executionReady &&
          execution.runtimeManifestVersion === manifest.manifestVersion && isActivatedRuntimeRoute(manifest, {
            capabilityId, adapter: execution.adapter, provider: execution.provider,
            providerConfigKey: execution.providerConfigKey, connectionId: execution.connectionId,
          }),
        canCancel: isUnsubmitted && canApprove(actor.role),
      });
    }
    return new Response(JSON.stringify({
      scope: { tenantId: actor.tenantId, workspaceId: actor.workspaceId, principalId: actor.userId },
      activeContext: publicContext(activeContext), plans, truncated: (rows.results?.length ?? 0) === 51,
      nextCursor: rows.results?.length === 51 ? btoa(JSON.stringify({ createdAt: rows.results[50].created_at ?? "", id: rows.results[50].id })) : null,
    }), { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = capabilityErrorResponse(error);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}

/** Explicit abandonment of an unsubmitted, owned proposal; never an execution rollback. */
async function cancelPlan(request: Request, env: WorkbenchCapabilityEnv, actor: WorkbenchCapabilityActor, planId: string): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);
  if (!actor.workspaceId || !canApprove(actor.role)) return json({ error: "forbidden" }, 403);
  try {
    if (!z.object({ confirmation: z.literal("cancel") }).strict().safeParse(await request.json().catch(() => null)).success) {
      throw new CapabilityError(400, "cancellation_confirmation_required", "Confirm cancellation of this pending action.");
    }
    const row = await env.DB.prepare("SELECT id, status, parameters FROM action_proposals WHERE id = ? AND tenant_id = ? LIMIT 1")
      .bind(planId, actor.tenantId).first<{ id: string; status: string; parameters: string }>();
    if (!row) throw new CapabilityError(404, "plan_not_found", "That pending action was not found.");
    const stored = parseStoredPlan(row.parameters);
    if (!stored || stored.execution.tenantId !== actor.tenantId || stored.execution.workspaceId !== actor.workspaceId || stored.execution.preparedBy !== actor.userId) {
      throw new CapabilityError(403, "plan_access_denied", "Only the preparer can cancel this pending action in its workspace.");
    }
    const { secret } = await resolvePlanSigningSecret(env, stored.execution.capabilityId);
    if (!secret) throw new CapabilityError(503, "capability_service_unavailable", "Action authority is unavailable.");
    if (!timingSafeEqual(stored.signature, await planSignature(secret, stored.execution))) {
      throw new CapabilityError(409, "plan_integrity_failed", "The saved action could not be verified.");
    }
    // Atomic with the approval transition. Any execution evidence (including a
    // failed/uncertain attempt or legacy link) rules out abandonment. Missing or
    // unreadable ledger schema fails this statement without changing the plan.
    const result = await env.DB.prepare(`UPDATE action_proposals SET status = 'cancelled'
      WHERE id = ? AND tenant_id = ? AND status = 'pending'
        AND NOT EXISTS (SELECT 1 FROM action_runs WHERE tenant_id = ? AND (plan_id = ? OR action_proposal_id = ?))`)
      .bind(planId, actor.tenantId, actor.tenantId, planId, planId).run();
    if (result.meta?.changes !== 1) {
      throw new CapabilityError(409, "plan_not_pending", "Submitted actions cannot be cancelled from this review.");
    }
    await appendAudit(env.DB, actor, "workbench_capability.plan_cancelled", planId, { capabilityId: stored.execution.capabilityId });
    return json({ status: "cancelled", planId });
  } catch (error) { return capabilityErrorResponse(error); }
}

async function approvePlan(
  request: Request,
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor,
  planId: string
): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);
  if (!canApprove(actor.role)) {
    return json({ error: "forbidden", message: "This role cannot approve external actions." }, 403);
  }

  try {
    const confirmation = z
      .object({ confirmation: z.literal("approve") })
      .strict()
      .safeParse(await request.json().catch(() => null));
    if (!confirmation.success) {
      throw new CapabilityError(
        400,
        "approval_confirmation_required",
        "Confirm this reviewed plan before it can be approved."
      );
    }
    const row = await env.DB.prepare(
      `SELECT id, action_type, status, parameters
           FROM action_proposals
          WHERE id = ? AND tenant_id = ?
          LIMIT 1`
    )
      .bind(planId, actor.tenantId)
      .first<{
        id?: string;
        action_type?: string;
        status?: string;
        parameters?: string | null;
      }>();
    if (!row || !row.id) {
      throw new CapabilityError(404, "plan_not_found", "That capability plan was not found.");
    }
    if (row.status !== "pending") {
      throw new CapabilityError(
        409,
        "plan_not_pending",
        "That capability plan is no longer awaiting approval."
      );
    }

    const storedPlan = parseStoredPlan(row.parameters);
    if (!storedPlan) {
      throw new CapabilityError(409, "invalid_plan", "That capability plan cannot be executed.");
    }
    const execution = storedPlan.execution;
    if (!actor.workspaceId || execution.tenantId !== actor.tenantId || execution.workspaceId !== actor.workspaceId) {
      throw new CapabilityError(403, "plan_access_denied", "The plan belongs to another workspace.");
    }
    const definition = getCapability(execution.capabilityId);
    if (!definition || row.action_type !== `workbench.capability.${execution.capabilityId}`) {
      throw new CapabilityError(
        409,
        "unrecognized_plan",
        "That capability plan is not executable."
      );
    }
    if (execution.preparedBy !== actor.userId && !mayApproveAnotherUsersPlan(actor.role)) {
      throw new CapabilityError(
        403,
        "approval_not_authorized",
        "Only the plan preparer or an authorized approver can approve this action."
      );
    }
    const { secret: signingSecret, useGovernedChain } = await resolvePlanSigningSecret(
      env,
      execution.capabilityId
    );
    if (!signingSecret) {
      throw new CapabilityError(
        503,
        useGovernedChain ? "governed_runtime_unavailable" : "provider_runtime_unavailable",
        useGovernedChain
          ? "The governed execution trust boundary is not configured."
          : "The connected capability runtime is not configured."
      );
    }
    if (!timingSafeEqual(storedPlan.signature, await planSignature(signingSecret, execution))) {
      throw new CapabilityError(
        409,
        "plan_integrity_failed",
        "The capability plan integrity check failed."
      );
    }
    if (!Number.isFinite(Date.parse(execution.expiresAt)) || Date.parse(execution.expiresAt) <= Date.now()) {
      throw new CapabilityError(
        409,
        "plan_expired",
        "That capability plan has expired. Prepare it again in context."
      );
    }
    const manifest = await getActivatedRuntimeManifest(env.DB, actor.tenantId);
    const route = routeForDefinition(manifest, definition);
    if (!route) {
      throw new CapabilityError(
        409,
        "activated_route_unavailable",
        "The configured connected route is no longer active. Prepare the action again in the current Workbench context."
      );
    }
    if (manifest.manifestVersion !== execution.runtimeManifestVersion) {
      throw new CapabilityError(
        409,
        "activated_route_changed",
        "The tenant runtime wiring changed after this plan was prepared. Prepare it again for review."
      );
    }
    if (
      !isActivatedRuntimeRoute(manifest, {
        capabilityId: execution.capabilityId,
        adapter: execution.adapter,
        provider: execution.provider,
        providerConfigKey: execution.providerConfigKey,
        connectionId: execution.connectionId,
      })
    ) {
      throw new CapabilityError(
        409,
        "activated_route_changed",
        "The plan route is no longer the tenant's activated route. Prepare it again for review."
      );
    }
    // Canonical re-authorization: a connection revoked or a projection vetoed
    // between prepare and approve must fail closed — the signed plan does not
    // grant authority the fabric no longer confirms.
    await requireCanonicalResolution(env.DB, actor, execution.capabilityId, manifest, route);

    if (!useGovernedChain) {
      const supported = GOVERNED_WORKBENCH_CAPABILITY_IDS.has(execution.capabilityId);
      throw new CapabilityError(
        supported ? 503 : 409,
        supported ? "governed_execution_unavailable" : "capability_not_on_governed_chain",
        supported
          ? "The governed execution route is unavailable."
          : "That capability is not on the governed execution chain."
      );
    }

    // Conditional state transition is the idempotency gate. Only the request
    // which changes pending → approved may enter Govern → Hermes.
    const approval = await env.DB.prepare(
      `UPDATE action_proposals
            SET status = 'approved'
          WHERE id = ? AND tenant_id = ? AND status = 'pending'
            AND NOT EXISTS (SELECT 1 FROM action_runs WHERE tenant_id = ? AND (plan_id = ? OR action_proposal_id = ?))`
    )
      .bind(planId, actor.tenantId, actor.tenantId, planId, planId)
      .run();
    if ((approval.meta?.changes || 0) !== 1) {
      throw new CapabilityError(
        409,
        "plan_already_decided",
        "That capability plan was already decided."
      );
    }

    await appendAudit(env.DB, actor, "workbench_capability.plan_approved", planId, {
      capabilityId: execution.capabilityId,
      provider: execution.provider,
      contextId: execution.activeContext.contextId,
    });

    const runId = await insertActionRun(env.DB, actor, planId);
    const dispatchedAt = new Date().toISOString();
    let domainRejected = false;
    try {
      let providerResult: unknown;
      let salesforceAccountRef: string | undefined;
      if (useGovernedChain) {
        salesforceAccountRef = await resolveVerificationTarget(
          env.DB,
          actor.tenantId,
          execution,
          {}
        );
        if (!salesforceAccountRef) {
          const hint =
            execution.capabilityId === "spine.proof.echo"
              ? "The active work context must include an entity id to use as the proof anchor."
              : "The focused account does not have a verified Salesforce record for governed execution.";
          throw new CapabilityError(
            409,
            execution.capabilityId === "spine.proof.echo"
              ? "proof_anchor_unavailable"
              : "focused_entity_not_backed_by_salesforce",
            hint
          );
        }
        const semanticId = WORKBENCH_SEMANTIC_CAPABILITY[execution.capabilityId];
        if (!semanticId) {
          throw new CapabilityError(
            409,
            "unrecognized_plan",
            "That capability plan is not executable."
          );
        }
        const clientCorrelation =
          request.headers.get("x-correlation-id")?.trim() ||
          request.headers.get("X-Correlation-Id")?.trim();
        // Re-resolve domain authority at the dispatch boundary. A prepared or
        // approved plan does not preserve access removed while review was open.
        // The signed plan's route, not a caller header, pins its domain lens.
        const planDomain = /^\/workspace\/personal(?:\/|$)/.test(execution.activeContext.route)
          ? "personal"
          : /^\/workspace\/work\/([^/?#]+)(?:\/|$)/.exec(execution.activeContext.route)?.[1] ?? "__unrecognized_signed_domain__";
        const domainDenial = await enforceDomainAccess(new Request(
          `https://gateway/api/v1/workbench/capability-plans/${encodeURIComponent(planId)}/approve`,
          { method: "POST", headers: { "x-spine-domain": planDomain } }
        ), env.DB, { tenantId: actor.tenantId, actorId: actor.userId, workspaceId: deriveWorkspaceId(actor) });
        if (domainDenial) {
          domainRejected = true;
          const denial: unknown = await domainDenial.json();
          const code = denial && typeof denial === "object" && "error" in denial && typeof denial.error === "string" ? denial.error : "domain_authority_unavailable";
          throw new CapabilityError(domainDenial.status, code, "Current domain access does not authorize this prepared action.");
        }
        providerResult = await dispatchViaGovernedChain(env, {
          actor,
          execution,
          correlationId: clientCorrelation || planId,
          origin: "workbench",
          salesforceAccountRef,
          semanticCapabilityId: semanticId,
          workspaceId: deriveWorkspaceId(actor),
          workId: execution.activeContext.workId,
        });
      } else {
        throw new CapabilityError(
          503,
          "governed_execution_unavailable",
          "The governed execution route is unavailable."
        );
      }
      const reference = resultReference(execution.capabilityId, providerResult, {
        salesforceAccountRef,
      });
      const completed = await env.DB.prepare(
        `UPDATE action_proposals
              SET status = 'executed'
            WHERE id = ? AND tenant_id = ? AND status = 'approved'`
      )
        .bind(planId, actor.tenantId)
        .run();
      if ((completed.meta?.changes || 0) !== 1) {
        throw new Error("Execution state could not be persisted");
      }
      await completeActionRun(env.DB, runId, "success", reference);
      const hermesPayload = parseHermesExecutePayload(providerResult);
      const closure = hermesPayload
        ? await closeWorkbenchHermesExecution(env, actor, {
            planId,
            runId,
            execution,
            reference,
            dispatchedAt,
            hermes: hermesPayload,
          })
        : await verifyAndReconcileWorkbenchExecution(env, actor, {
            planId,
            runId,
            execution,
            reference,
            dispatchedAt,
          });
      // A provider acknowledgement is not a durable verified closure. Store the
      // bounded closure only after verification and canonical reconciliation.
      await completeActionRun(env.DB, runId, "success", {
        ...reference,
        closure: {
          status: closure.closureStatus,
          reconciled: closure.reconciled,
          evidence_entity: closure.evidenceEntityId,
          verification: {
            state: closure.verification.state,
            reconciliation_id: closure.verification.reconciliationId,
            expected: closure.verification.expectedCount,
            matched: closure.verification.matchedCount,
            verified_at: closure.verification.verifiedAt ?? null,
          },
        },
      });
      await appendAudit(env.DB, actor, "workbench_capability.executed", planId, {
        capabilityId: execution.capabilityId,
        provider: execution.provider,
        contextId: execution.activeContext.contextId,
        verification_state: closure.verification.state,
        closure_status: closure.closureStatus,
        reconciled: closure.reconciled,
      });
      return json({
        status: closure.closureStatus,
        acknowledged: true,
        planId,
        result: { provider: execution.provider, ...reference },
        governed: hermesPayload ? reference : null,
        verification: {
          state: closure.verification.state,
          expected: closure.verification.expectedCount,
          matched: closure.verification.matchedCount,
          observation_sources: closure.verification.observationSources,
          verified_at: closure.verification.verifiedAt ?? null,
        },
        reconciled: closure.reconciled,
        evidence_entity: closure.evidenceEntityId,
      });
    } catch (error) {
      if (domainRejected && error instanceof CapabilityError) {
        await completeActionRun(env.DB, runId, "failed", { dispatchAttempted: false, reason: error.code }, "Domain authorization denied before dispatch");
        await appendAudit(env.DB, actor, "workbench_capability.execution_denied", planId, { capabilityId: execution.capabilityId, reason: error.code, dispatchAttempted: false });
        throw error;
      }
      await completeActionRun(env.DB, runId, "failed", undefined, "Provider execution failed");
      await recordExecutionOutcome(env.DB, {
        tenantId: actor.tenantId,
        planId,
        runId,
        execution,
        status: "failure",
        errorClass: "provider_execution_failed",
      });
      await appendAudit(env.DB, actor, "workbench_capability.execution_failed", planId, {
        capabilityId: execution.capabilityId,
        provider: execution.provider,
      });
      // Never relay a provider response body; it can contain credential- or
      // tenant-specific diagnostics. The plan remains approved for a human
      // operator to reconcile rather than silently retrying a side effect.
      throw new CapabilityError(
        502,
        "provider_execution_failed",
        "The provider did not confirm the action. It was not retried automatically."
      );
    }
  } catch (error) {
    return capabilityErrorResponse(error);
  }
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

async function executeProviderRequest(
  nango: NangoClient,
  execution: CapabilityPlanExecution,
  route: ActivatedRuntimeRoute
): Promise<unknown> {
  // Execution receives the currently activated route, not a route reconstructed
  // from a static capability definition or a plan-controlled provider field.
  // The caller has already verified that this exact route matches the signed
  // immutable plan.
  if (route.adapter !== "nango") {
    throw new Error(
      "Activated route adapter is not executable by the Workbench capability runtime"
    );
  }
  return nango.proxy(
    execution.request.method,
    route.providerConfigKey,
    route.connectionId,
    execution.request.endpoint,
    execution.request.data
  );
}

function capabilityErrorResponse(error: unknown): Response {
  if (error instanceof GovernedDispatchError) {
    return json({ error: error.code, message: error.message }, error.status);
  }
  if (error instanceof CapabilityError) {
    return json({ error: error.code, message: error.message }, error.status);
  }
  if (error instanceof z.ZodError) {
    return json({ error: "invalid_input", message: "The capability input is invalid." }, 400);
  }
  console.error("Workbench capability request failed", error);
  return json(
    {
      error: "capability_request_failed",
      message: "The capability request could not be completed.",
    },
    500
  );
}

/**
 * Authenticated Gateway routes. This function intentionally receives the
 * already-derived actor; it never reads tenant or user identity from the body.
 */
async function governedLiveProofDiagnostics(
  request: Request,
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor
): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);
  const url = new URL(request.url);
  const planId = url.searchParams.get("planId")?.trim();
  if (!planId) {
    return json({ error: "plan_id_required", message: "Provide planId query parameter." }, 400);
  }

  const proposal = await env.DB.prepare(
    `SELECT id, action_type, status, parameters, created_at
       FROM action_proposals
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`
  )
    .bind(planId, actor.tenantId)
    .first<{
      id?: string;
      action_type?: string;
      status?: string;
      parameters?: string | null;
      created_at?: string;
    }>();

  if (!proposal?.id) {
    return json({ error: "plan_not_found" }, 404);
  }

  let capabilityId: string | null = null;
  try {
    const stored = JSON.parse(String(proposal.parameters ?? "{}")) as {
      execution?: { capabilityId?: string };
    };
    capabilityId = stored.execution?.capabilityId ?? null;
  } catch {
    capabilityId = null;
  }

  if (capabilityId !== "spine.proof.echo") {
    return json(
      {
        error: "diagnostics_not_available",
        message: "Live proof diagnostics are only exposed for spine.proof.echo plans.",
      },
      403
    );
  }

  let audits: Record<string, unknown>[] = [];
  try {
    const auditRows = await env.DB.prepare(
      `SELECT action, entity_id, capability_id, provider, context_id, actor_id, created_at
         FROM action_audit
        WHERE tenant_id = ? AND entity_id = ?
        ORDER BY created_at ASC`
    )
      .bind(actor.tenantId, planId)
      .all<{ action?: string; created_at?: string; capability_id?: string; provider?: string }>();
    audits = auditRows.results ?? [];
  } catch {
    audits = [];
  }

  let outcome: Record<string, unknown> | null = null;
  try {
    outcome =
      (await env.DB.prepare(
        `SELECT id, status, verified_at, evidence_json, occurred_at
           FROM outcome_events
          WHERE package_id = ?
          LIMIT 1`
      )
        .bind(planId)
        .first()) ?? null;
  } catch {
    outcome = null;
  }

  return json({
    planId,
    tenantId: actor.tenantId,
    capabilityId,
    proposalStatus: proposal.status,
    audits,
    outcome: outcome
      ? {
          status: outcome.status,
          verified_at: outcome.verified_at ?? null,
          evidence: outcome.evidence_json ? safeJson(String(outcome.evidence_json)) : null,
        }
      : null,
    directProviderBypass: false,
    governedPath: true,
  });
}

async function getActionAuditRecord(
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor,
  actionId: string
): Promise<Response> {
  if (!env.DB) return json({ error: "capability_service_unavailable" }, 503);

  try {
    const auditRow = await env.DB.prepare(
      `SELECT id, tenant_id, action, entity_id, capability_id, provider, context_id, actor_id, created_at
         FROM action_audit
        WHERE (id = ? OR entity_id = ? OR context_id = ?) AND tenant_id = ?
        ORDER BY created_at DESC
        LIMIT 1`
    )
      .bind(actionId, actionId, actionId, actor.tenantId)
      .first<{
        id?: string;
        tenant_id?: string;
        action?: string;
        entity_id?: string;
        capability_id?: string;
        provider?: string;
        context_id?: string;
        actor_id?: string;
        created_at?: string;
      }>();

    const planId = auditRow?.action?.startsWith("workbench_capability.") && auditRow.entity_id
      ? auditRow.entity_id : actionId;
    const runRow = await env.DB.prepare(
      `SELECT id, tenant_id, plan_id, status, actor_id, result, created_at
         FROM action_runs
        WHERE (id = ? OR plan_id = ?) AND tenant_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT 1`
    )
      .bind(actionId, planId, actor.tenantId)
      .first<{
        id?: string;
        tenant_id?: string;
        plan_id?: string;
        status?: string;
        actor_id?: string;
        result?: string;
        created_at?: string;
      }>();

    if (!auditRow && !runRow) {
      return json(
        {
          error: "action_audit_not_found",
          message: "Receipt does not exist in authoritative tenant ledger.",
        },
        404
      );
    }

    const object = (value: unknown): Record<string, unknown> =>
      value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const closure = object(safeJson(runRow?.result).closure);
    const verification = object(closure.verification);
    const isReconciled = (runRow?.status === "success" || runRow?.status === "reconciled") &&
      closure.reconciled === true && closure.status === "reconciled" &&
      typeof closure.evidence_entity === "string" && closure.evidence_entity.trim().length > 0 &&
      (verification.state === "reconciled" || verification.state === "promoted") &&
      typeof verification.reconciliation_id === "string" && verification.reconciliation_id.trim().length > 0 &&
      typeof verification.verified_at === "string" && Number.isFinite(Date.parse(verification.verified_at)) &&
      typeof verification.expected === "number" && Number.isInteger(verification.expected) && verification.expected > 0 &&
      verification.matched === verification.expected;


    return json({
      ok: true,
      receipt: {
        id: auditRow?.id || runRow?.id || actionId,
        tenant_id: auditRow?.tenant_id || runRow?.tenant_id || actor.tenantId,
        action: auditRow?.action || "workbench_capability.executed",
        capability_id: auditRow?.capability_id ?? null,
        actor_id: auditRow?.actor_id || runRow?.actor_id || actor.userId,
        status: runRow?.status || "executed",
        reconciled: !!isReconciled,
        created_at: auditRow?.created_at || runRow?.created_at || new Date().toISOString(),
      },
    });
  } catch (err) {
    return json(
      { error: "internal_error", message: err instanceof Error ? err.message : String(err) },
      500
    );
  }
}

export async function routeWorkbenchCapabilityRequest(
  request: Request,
  env: WorkbenchCapabilityEnv,
  actor: WorkbenchCapabilityActor
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path === "/api/v1/workbench/diagnostics/governed-live-proof") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return governedLiveProofDiagnostics(request, env, actor);
  }
  if (path === "/api/v1/workbench/capabilities/resolve") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return resolveCapabilities(env, actor);
  }
  if (path === "/api/v1/workbench/capability-plans") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return pendingPlans(request, env, actor);
  }

  const actionAuditMatch = path.match(/^\/api\/v1\/workbench\/action-audit\/([^/]+)$/);
  if (actionAuditMatch) {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return getActionAuditRecord(env, actor, decodeURIComponent(actionAuditMatch[1]));
  }

  const invokeMatch = path.match(/^\/api\/v1\/workbench\/capabilities\/([^/]+)\/invoke$/);
  if (invokeMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return preparePlan(request, env, actor, decodeURIComponent(invokeMatch[1]));
  }

  const cancelMatch = path.match(/^\/api\/v1\/workbench\/capability-plans\/([^/]+)\/cancel$/);
  if (cancelMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return cancelPlan(request, env, actor, decodeURIComponent(cancelMatch[1]));
  }

  const approveMatch = path.match(/^\/api\/v1\/workbench\/capability-plans\/([^/]+)\/approve$/);
  if (approveMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return approvePlan(request, env, actor, decodeURIComponent(approveMatch[1]));
  }

  return null;
}

export const __test__ = {
  WORKBENCH_CAPABILITIES,
  canonicalJson,
  planSignature,
  gmailRawMessage,
  WORKBENCH_SEMANTIC_CAPABILITY,
  closureStatusFromVerification,
  reporterObservedEffectsFromReference,
  verifyAndReconcileWorkbenchExecution,
};
