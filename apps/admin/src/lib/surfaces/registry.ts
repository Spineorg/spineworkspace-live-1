/**
 * The console surface registry.
 *
 * Every operator screen is declared here with the scope it requires and a loader
 * that reads real estate state. The registry is the single source of truth for
 * navigation, the API dispatcher and the service map — a surface that is not
 * registered here is not reachable.
 *
 * Loaders never invent data. When a source is unbound, unreadable, unmigrated or
 * empty, the payload says so and the UI renders that state.
 */

import "server-only";
import { adminCall, adminConfigurationDetail, isAdminConfigured } from "@/lib/estate/admin";
import {
  gatewayOrigin,
  getEffectiveConfigHealth,
  getReadiness,
  gatewayCall,
} from "@/lib/estate/gateway";
import { getIdentityInventory, listIdentities } from "@/lib/estate/identity";
import {
  getRelationStatus,
  getSchemaInventory,
  readGroupedCounts,
} from "@/lib/estate/spine-db";
import {
  AGENT_REGISTRY_COUNT_NOTE,
  AGENT_REGISTRY_SOURCES,
} from "./agent-registry-sources";
import {
  combineStates,
  relationMetric,
  relationTable,
  surfaceStateFromRelation,
} from "./helpers";
import { buildLifecycleReport } from "./promotion-lifecycle";
import type {
  SurfaceContext,
  SurfaceDefinition,
  SurfacePayload,
  SurfaceTable,
} from "./types";

const now = () => new Date().toISOString();

function base(
  definition: SurfaceDefinition,
  payload: Omit<SurfacePayload, "id" | "title" | "description" | "observedAt">
): SurfacePayload {
  return {
    id: definition.id,
    title: definition.title,
    description: definition.description,
    observedAt: now(),
    ...payload,
  };
}

function adminNotice(): { tone: "warning"; title: string; body: string } | null {
  if (isAdminConfigured()) return null;
  return {
    tone: "warning",
    title: "Admin service is not bound",
    body: adminConfigurationDetail(),
  };
}

// ─── Estate ─────────────────────────────────────────────────────────────────

const overview: SurfaceDefinition = {
  id: "overview",
  path: "/overview",
  title: "Estate overview",
  description:
    "Live readiness of the gateway and its downstream services, the compiled configuration authority, and the state of every canonical relation the console reads.",
  group: "Estate",
  scope: "estate:read",
  async load(context) {
    const [readiness, config, identity, schema] = await Promise.all([
      getReadiness(),
      getEffectiveConfigHealth(),
      getIdentityInventory(),
      getSchemaInventory(),
    ]);

    const healthy = readiness.services.filter((service) => service.healthy).length;
    const unhealthy = readiness.services.filter((service) => !service.healthy);

    const notices: SurfacePayload["notices"] = [];
    if (!readiness.configured) {
      notices.push({
        tone: "warning",
        title: "Gateway origin is not bound",
        body: readiness.error ?? "Set IW_GATEWAY_URL or GATEWAY_URL for this deployment.",
      });
    } else if (!readiness.reachable) {
      notices.push({
        tone: "destructive",
        title: "Gateway is unreachable",
        body: readiness.error ?? "The readiness probe did not answer.",
      });
    } else if (unhealthy.length > 0) {
      notices.push({
        tone: "warning",
        title: `${unhealthy.length} downstream service${unhealthy.length === 1 ? "" : "s"} failing readiness`,
        body: unhealthy
          .map((service) => `${service.name} (HTTP ${service.httpStatus ?? "n/a"})`)
          .join(", "),
      });
    }
    if (config.reachable && config.mismatch) {
      notices.push({
        tone: "destructive",
        title: "Compiled configuration mismatch",
        body: "The running configuration does not match the compiled authority.",
      });
    }
    if (identity.configured && identity.operators === 0) {
      notices.push({
        tone: "policy",
        title: "No operator identity is provisioned",
        body: "No identity holds an operator role, so console access is limited to this session's grant.",
      });
    }
    const admin = adminNotice();
    if (admin) notices.push(admin);

    const serviceTable: SurfaceTable = {
      title: "Gateway readiness probes",
      description: "One readiness sample per downstream service, as returned by the gateway.",
      columns: [
        { key: "service", label: "service" },
        { key: "healthy", label: "healthy" },
        { key: "http", label: "http", mono: true },
        { key: "latency", label: "latency (ms)", mono: true },
      ],
      rows: readiness.services.map((service) => ({
        service: service.name,
        healthy: service.healthy ? "yes" : "no",
        http: service.httpStatus ?? null,
        latency: service.latencyMs ?? null,
      })),
      emptyMessage: readiness.configured
        ? "The gateway returned no service probes."
        : "No gateway origin is bound.",
      state: readiness.reachable ? (unhealthy.length > 0 ? "partial" : "ok") : "unavailable",
    };

    return base(overview, {
      state: combineStates([
        readiness.reachable ? (unhealthy.length > 0 ? "partial" : "ok") : "unavailable",
        config.reachable ? "ok" : "unavailable",
        identity.configured ? "ok" : "not-configured",
        schema.configured ? "ok" : "not-configured",
      ]),
      notices,
      metrics: [
        {
          label: "Gateway readiness",
          value: readiness.reachable ? (readiness.status ?? "answered") : "unreachable",
          tone: readiness.reachable ? (unhealthy.length > 0 ? "warning" : "success") : "danger",
          hint: readiness.httpStatus ? `HTTP ${readiness.httpStatus}` : undefined,
        },
        {
          label: "Services healthy",
          value: readiness.reachable ? `${healthy}/${readiness.services.length}` : "—",
          tone: unhealthy.length > 0 ? "warning" : readiness.reachable ? "success" : "neutral",
        },
        {
          label: "Config authority",
          value: config.authority ?? (config.reachable ? "unknown" : "unreachable"),
          tone: config.reachable ? (config.mismatch ? "danger" : "success") : "danger",
          hint: config.environment ? `environment ${config.environment}` : undefined,
        },
        {
          label: "Canonical relations",
          value: schema.total === null ? "unavailable" : String(schema.total),
          tone: schema.total === null ? "danger" : "info",
          hint: schema.bySchema.length > 0 ? `${schema.bySchema.length} schemas` : undefined,
        },
        {
          label: "Identities",
          value: identity.users === null ? "unavailable" : String(identity.users),
          tone: identity.users === null ? "danger" : "info",
          hint: identity.activeSessions !== null ? `${identity.activeSessions} active sessions` : undefined,
        },
        {
          label: "Operator identities",
          value: identity.operators === null ? "unavailable" : String(identity.operators),
          tone: identity.operators === null ? "danger" : identity.operators > 0 ? "success" : "warning",
        },
        {
          label: "Your operator role",
          value: context.actor.role,
          tone: "info",
          hint: `${context.actor.scopes.length} scopes`,
        },
        {
          label: "Support access",
          value: context.support.provisioned ? `${context.support.sessions.length} active` : "not provisioned",
          tone: context.support.provisioned ? "info" : "warning",
        },
      ],
      tables: [serviceTable],
      fieldGroups: [
        {
          title: "Compiled configuration",
          fields: [
            { label: "status", value: config.status ?? "—" },
            { label: "authority", value: config.authority ?? "—" },
            { label: "environment", value: config.environment ?? "—" },
            { label: "env config sha", value: config.envConfigSha ?? "—", mono: true },
            { label: "mismatch", value: config.mismatch ? "present" : "none" },
          ],
        },
        {
          title: "Bindings",
          fields: [
            { label: "gateway origin", value: gatewayOrigin() ?? "not bound", mono: true },
            { label: "canonical database", value: schema.configured ? "bound" : "not bound" },
            { label: "identity database", value: identity.configured ? "bound" : "not bound" },
            { label: "admin service", value: isAdminConfigured() ? "bound" : "not bound" },
          ],
        },
      ],
      evidence: [
        {
          source: "gateway /health/ready",
          timestamp: readiness.observedAt,
          detail: readiness.error ?? `HTTP ${readiness.httpStatus ?? "n/a"}`,
        },
        {
          source: "gateway /api/v1/platform/effective-config/health",
          detail: config.error ?? `authority ${config.authority ?? "unknown"}`,
        },
        { source: "canonical information_schema", detail: schema.error ?? "relation inventory" },
        { source: "identity neon_auth", detail: identity.error ?? "identity inventory" },
      ],
    });
  },
};

const incidents: SurfaceDefinition = {
  id: "incidents",
  path: "/incidents",
  title: "Incidents",
  description:
    "Recorded engineering incidents alongside live readiness signals. A degraded service is a signal, not an incident record — the two are shown separately so neither is mistaken for the other.",
  group: "Estate",
  scope: "estate:read",
  async load() {
    const [readiness, incidentTable] = await Promise.all([
      getReadiness(),
      relationTable("engineeringIncidents", { limit: 100 }),
    ]);

    const failing = readiness.services.filter((service) => !service.healthy);
    const openIncidents = incidentTable.rows.filter(
      (row) => String(row.status ?? "").toLowerCase() !== "resolved"
    );

    const notices: SurfacePayload["notices"] = [];
    if (incidentTable.state === "empty") {
      notices.push({
        tone: "info",
        title: "No incident records",
        body: "public.engineering_incidents exists but holds no rows. Live readiness signals are shown below.",
      });
    }
    if (incidentTable.state === "not-configured") {
      notices.push({
        tone: "warning",
        title: "Incident store is not available",
        body: incidentTable.emptyMessage,
      });
    }

    const signalTable: SurfaceTable = {
      title: "Live readiness signals",
      description: "Services currently failing their readiness probe.",
      columns: [
        { key: "service", label: "service" },
        { key: "http", label: "http", mono: true },
        { key: "latency", label: "latency (ms)", mono: true },
        { key: "error", label: "error" },
      ],
      rows: failing.map((service) => ({
        service: service.name,
        http: service.httpStatus ?? null,
        latency: service.latencyMs ?? null,
        error: service.error ?? null,
      })),
      emptyMessage: readiness.reachable
        ? "Every probed service is healthy."
        : "Readiness could not be sampled.",
      state: readiness.reachable ? (failing.length > 0 ? "partial" : "ok") : "unavailable",
    };

    return base(incidents, {
      state: combineStates([incidentTable.state ?? "empty", signalTable.state ?? "empty"]),
      notices,
      metrics: [
        {
          label: "Recorded incidents",
          value: incidentTable.state === "ok" ? String(incidentTable.rows.length) : "none",
          tone: incidentTable.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Open incidents",
          value: incidentTable.state === "ok" ? String(openIncidents.length) : "—",
          tone: openIncidents.length > 0 ? "warning" : "success",
        },
        {
          label: "Failing services",
          value: readiness.reachable ? String(failing.length) : "—",
          tone: failing.length > 0 ? "danger" : readiness.reachable ? "success" : "neutral",
        },
        {
          label: "Readiness",
          value: readiness.reachable ? (readiness.status ?? "answered") : "unreachable",
          tone: readiness.reachable ? (failing.length > 0 ? "warning" : "success") : "danger",
        },
      ],
      tables: [incidentTable, signalTable],
      fieldGroups: [],
      evidence: [
        { source: "public.engineering_incidents", detail: incidentTable.emptyMessage },
        { source: "gateway /health/ready", timestamp: readiness.observedAt },
      ],
    });
  },
};

// ─── Tenancy ────────────────────────────────────────────────────────────────

const tenants: SurfaceDefinition = {
  id: "tenants",
  path: "/tenants",
  title: "Tenants",
  description:
    "Canonical tenant records, their configuration footprint, and the admin service's tenant view. Provisioning and entitlement changes are consequential and require an operator write scope.",
  group: "Tenancy",
  scope: "tenant:read",
  async load() {
    const [tenantTable, configTable, adminTenants] = await Promise.all([
      relationTable("tenants", { limit: 100 }),
      relationTable("tenantConfig", { limit: 25 }),
      adminCall<{ tenants?: unknown[] }>("/v1/tenants"),
    ]);

    const notices: SurfacePayload["notices"] = [];
    const admin = adminNotice();
    if (admin) notices.push(admin);
    if (tenantTable.state === "empty") {
      notices.push({
        tone: "info",
        title: "No tenant records",
        body: "platform.tenants exists but holds no rows. Provisioning a tenant is a consequential change and is not performed from this console without an approved change.",
      });
    }

    const adminTable: SurfaceTable = {
      title: "Admin service tenant view",
      description: "Tenants as reported by services/admin.",
      columns: [
        { key: "id", label: "id", mono: true },
        { key: "name", label: "name" },
        { key: "status", label: "status" },
      ],
      rows: Array.isArray(adminTenants.data?.tenants)
        ? (adminTenants.data?.tenants as Record<string, unknown>[]).map((row) => ({
            id: String(row.id ?? row.tenantId ?? ""),
            name: String(row.name ?? ""),
            status: String(row.status ?? ""),
          }))
        : [],
      emptyMessage: adminTenants.notConfigured
        ? adminConfigurationDetail()
        : (adminTenants.error ?? "The admin service returned no tenants."),
      state: adminTenants.ok ? "ok" : adminTenants.notConfigured ? "not-configured" : "unavailable",
    };

    return base(tenants, {
      state: combineStates([tenantTable.state ?? "empty", adminTable.state ?? "empty"]),
      notices,
      metrics: [
        {
          label: "Canonical tenants",
          value: tenantTable.state === "ok" ? String(tenantTable.rows.length) : "none",
          tone: tenantTable.state === "ok" ? "success" : "neutral",
        },
        {
          label: "Config entries",
          value: configTable.state === "ok" ? String(configTable.rows.length) : "none",
          tone: configTable.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Admin service",
          value: adminTenants.ok ? "reachable" : adminTenants.notConfigured ? "not bound" : "error",
          tone: adminTenants.ok ? "success" : adminTenants.notConfigured ? "warning" : "danger",
        },
        {
          label: "Write scope",
          value: "tenant:write",
          tone: "neutral",
          hint: "Required to provision or change entitlements.",
        },
      ],
      tables: [tenantTable, adminTable],
      fieldGroups: [],
      evidence: [
        { source: "platform.tenants", detail: tenantTable.emptyMessage },
        { source: "services/admin /v1/tenants", detail: adminTenants.error ?? "ok" },
      ],
    });
  },
};

// ─── Configuration ──────────────────────────────────────────────────────────

const configuration: SurfaceDefinition = {
  id: "configuration",
  path: "/configuration",
  title: "Configuration",
  description:
    "The compiled configuration authority, the environment it was compiled for, and the tenant configuration rows that feed it. Desired/observed drift is reported from the gateway's own comparison, never inferred here.",
  group: "Configuration",
  scope: "config:read",
  async load() {
    const [config, configTable] = await Promise.all([
      getEffectiveConfigHealth(),
      relationTable("tenantConfig", { limit: 50 }),
    ]);

    const notices: SurfacePayload["notices"] = [];
    if (!config.reachable) {
      notices.push({
        tone: "destructive",
        title: "Compiled configuration is not readable",
        body: config.error ?? "The gateway did not answer the effective-config probe.",
      });
    } else if (config.mismatch) {
      notices.push({
        tone: "destructive",
        title: "Desired/observed drift detected",
        body: "The gateway reports a mismatch between the compiled configuration and the running environment.",
      });
    } else {
      notices.push({
        tone: "success",
        title: "No drift reported",
        body: "The gateway reports the compiled configuration as loaded with no mismatch.",
      });
    }

    return base(configuration, {
      state: config.reachable ? (config.mismatch ? "partial" : "ok") : "unavailable",
      notices,
      metrics: [
        {
          label: "Config status",
          value: config.status ?? "unknown",
          tone: config.status === "loaded" ? "success" : "warning",
        },
        {
          label: "Authority",
          value: config.authority ?? "unknown",
          tone: config.authority ? "info" : "warning",
        },
        {
          label: "Environment",
          value: config.environment ?? "unknown",
          tone: "neutral",
        },
        {
          label: "Drift",
          value: config.mismatch ? "present" : "none",
          tone: config.mismatch ? "danger" : "success",
        },
      ],
      tables: [configTable],
      fieldGroups: [
        {
          title: "Pinned compiled configuration",
          fields: [
            { label: "env config sha", value: config.envConfigSha ?? "—", mono: true },
            { label: "authority", value: config.authority ?? "—" },
            { label: "environment", value: config.environment ?? "—" },
            { label: "probe http status", value: String(config.httpStatus ?? "—"), mono: true },
          ],
        },
      ],
      evidence: [
        {
          source: "gateway /api/v1/platform/effective-config/health",
          detail: config.error ?? `authority ${config.authority ?? "unknown"}`,
        },
        { source: "platform.tenant_config", detail: configTable.emptyMessage },
      ],
    });
  },
};

const activation: SurfaceDefinition = {
  id: "activation",
  path: "/activation",
  title: "Activation",
  description:
    "Activation diagnostics for the current environment: the compiled configuration the activation path runs against, and the tenant configuration rows it consumes. Failed steps are reported only when a source reports them.",
  group: "Configuration",
  scope: "config:read",
  async load(context) {
    const [config, configTable, activationCall] = await Promise.all([
      getEffectiveConfigHealth(),
      relationTable("tenantConfig", { limit: 50 }),
      gatewayCall("/api/v1/onboarding/activation", { authorization: context.authorization }),
    ]);

    const notices: SurfacePayload["notices"] = [];
    if (activationCall.notConfigured) {
      notices.push({
        tone: "warning",
        title: "Gateway is not bound",
        body: activationCall.error ?? "Activation diagnostics need a gateway origin.",
      });
    } else if (activationCall.status === 401 || activationCall.status === 403) {
      notices.push({
        tone: "policy",
        title: "Activation diagnostics require a tenant-scoped credential",
        body: "The gateway rejected this operator credential for the activation endpoint. Activation state is tenant-scoped and is not widened by operator role.",
      });
    } else if (!activationCall.ok) {
      notices.push({
        tone: "warning",
        title: "Activation endpoint did not answer",
        body: activationCall.error ?? `HTTP ${activationCall.status}`,
      });
    }

    const activationTable: SurfaceTable = {
      title: "Activation endpoint response",
      description: "Raw activation payload as returned by the gateway.",
      columns: [
        { key: "field", label: "field" },
        { key: "value", label: "value", mono: true },
      ],
      rows:
        activationCall.ok && activationCall.data && typeof activationCall.data === "object"
          ? Object.entries(activationCall.data as Record<string, unknown>).map(([field, value]) => ({
              field,
              value:
                value === null || value === undefined
                  ? null
                  : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value),
            }))
          : [],
      emptyMessage: activationCall.ok
        ? "The activation endpoint returned an empty payload."
        : (activationCall.error ?? "No activation payload."),
      state: activationCall.ok ? "ok" : activationCall.notConfigured ? "not-configured" : "unavailable",
    };

    return base(activation, {
      state: combineStates([
        config.reachable ? "ok" : "unavailable",
        activationTable.state ?? "empty",
      ]),
      notices,
      metrics: [
        {
          label: "Compiled config",
          value: config.status ?? "unknown",
          tone: config.status === "loaded" ? "success" : "warning",
        },
        {
          label: "Environment",
          value: config.environment ?? "unknown",
          tone: "neutral",
        },
        {
          label: "Activation endpoint",
          value: activationCall.ok ? "answered" : `HTTP ${activationCall.status}`,
          tone: activationCall.ok ? "success" : activationCall.status === 401 ? "warning" : "danger",
        },
        {
          label: "Config rows",
          value: configTable.state === "ok" ? String(configTable.rows.length) : "none",
          tone: configTable.state === "ok" ? "info" : "neutral",
        },
      ],
      tables: [activationTable, configTable],
      fieldGroups: [],
      evidence: [
        { source: "gateway /api/v1/onboarding/activation", detail: activationCall.error ?? "ok" },
        { source: "gateway effective-config/health", detail: config.error ?? "ok" },
      ],
    });
  },
};

// ─── Runtime ────────────────────────────────────────────────────────────────

const services: SurfaceDefinition = {
  id: "services",
  path: "/services",
  title: "Services",
  description:
    "The gateway's own readiness graph: every probed downstream service with its HTTP status and one latency sample. This is the actual dependency graph the gateway dispatches to, not a drawn diagram.",
  group: "Runtime",
  scope: "runtime:read",
  async load() {
    const readiness = await getReadiness();
    const failing = readiness.services.filter((service) => !service.healthy);

    const table: SurfaceTable = {
      title: "Readiness graph",
      columns: [
        { key: "service", label: "service" },
        { key: "healthy", label: "healthy" },
        { key: "http", label: "http", mono: true },
        { key: "latency", label: "latency (ms)", mono: true },
        { key: "error", label: "error" },
      ],
      rows: readiness.services.map((service) => ({
        service: service.name,
        healthy: service.healthy ? "yes" : "no",
        http: service.httpStatus ?? null,
        latency: service.latencyMs ?? null,
        error: service.error ?? null,
      })),
      emptyMessage: readiness.configured
        ? "The gateway returned no service probes."
        : "No gateway origin is bound.",
      state: readiness.reachable ? (failing.length > 0 ? "partial" : "ok") : "unavailable",
    };

    return base(services, {
      state: table.state ?? "empty",
      notices: readiness.reachable
        ? failing.length > 0
          ? [
              {
                tone: "warning",
                title: `${failing.length} service${failing.length === 1 ? "" : "s"} failing readiness`,
                body: "A failing probe means the gateway cannot dispatch to that service. Recovery is a separate, authorized action.",
              },
            ]
          : []
        : [
            {
              tone: "destructive",
              title: "Readiness could not be sampled",
              body: readiness.error ?? "The gateway did not answer.",
            },
          ],
      metrics: [
        {
          label: "Probed services",
          value: readiness.reachable ? String(readiness.services.length) : "—",
          tone: "info",
        },
        {
          label: "Healthy",
          value: readiness.reachable
            ? String(readiness.services.length - failing.length)
            : "—",
          tone: failing.length > 0 ? "warning" : "success",
        },
        {
          label: "Failing",
          value: readiness.reachable ? String(failing.length) : "—",
          tone: failing.length > 0 ? "danger" : "success",
        },
        {
          label: "Gateway status",
          value: readiness.status ?? (readiness.reachable ? "answered" : "unreachable"),
          tone: readiness.reachable ? (failing.length > 0 ? "warning" : "success") : "danger",
        },
      ],
      tables: [table],
      fieldGroups: [
        {
          title: "Probe",
          fields: [
            { label: "endpoint", value: "/health/ready", mono: true },
            { label: "http status", value: String(readiness.httpStatus ?? "—"), mono: true },
            { label: "observed at", value: readiness.observedAt, mono: true },
          ],
        },
      ],
      evidence: [
        {
          source: "gateway /health/ready",
          timestamp: readiness.observedAt,
          detail: readiness.error ?? "one sample per service",
        },
      ],
    });
  },
};

const queues: SurfaceDefinition = {
  id: "queues",
  path: "/queues",
  title: "Queues",
  description:
    "Dead-letter records and queue management rows from the canonical database. A dead letter is a failed delivery with its stage, attempt count and reprocess state — recovery is an authorized action, not a button that assumes success.",
  group: "Runtime",
  scope: "runtime:read",
  async load() {
    const [deadLetters, queueRows] = await Promise.all([
      relationTable("deadLetterQueue", { limit: 100 }),
      relationTable("queueManagement", { limit: 50 }),
    ]);

    const unreprocessed = deadLetters.rows.filter((row) => row.reprocessed_at === null);

    return base(queues, {
      state: combineStates([deadLetters.state ?? "empty", queueRows.state ?? "empty"]),
      notices:
        deadLetters.state === "ok" && unreprocessed.length > 0
          ? [
              {
                tone: "warning",
                title: `${unprocessedCount(unreprocessed.length)} awaiting reprocess`,
                body: "Reprocessing a dead letter re-delivers a payload. It requires the runtime:recover scope and is recorded in the audit trail.",
              },
            ]
          : [],
      metrics: [
        {
          label: "Dead letters",
          value: deadLetters.state === "ok" ? String(deadLetters.rows.length) : "none",
          tone: deadLetters.state === "ok" ? "warning" : "neutral",
        },
        {
          label: "Awaiting reprocess",
          value: deadLetters.state === "ok" ? String(unreprocessed.length) : "—",
          tone: unreprocessed.length > 0 ? "warning" : "success",
        },
        {
          label: "Queue records",
          value: queueRows.state === "ok" ? String(queueRows.rows.length) : "none",
          tone: queueRows.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Recovery scope",
          value: "runtime:recover",
          tone: "neutral",
        },
      ],
      tables: [deadLetters, queueRows],
      fieldGroups: [],
      evidence: [
        { source: "public.sync_dead_letter_queue", detail: deadLetters.emptyMessage },
        { source: "public.spine_queue_management", detail: queueRows.emptyMessage },
      ],
    });
  },
};

function unprocessedCount(count: number): string {
  return `${count} dead letter${count === 1 ? "" : "s"}`;
}

const schedulers: SurfaceDefinition = {
  id: "schedulers",
  path: "/schedulers",
  title: "Schedulers",
  description:
    "Scheduled work in the estate. The canonical database carries no scheduler registry relation, so this surface reports that absence rather than presenting an invented schedule.",
  group: "Runtime",
  scope: "runtime:read",
  async load() {
    const readiness = await getReadiness();
    return base(schedulers, {
      state: "not-configured",
      notices: [
        {
          tone: "warning",
          title: "No scheduler registry is provisioned",
          body: "The canonical database has no relation describing scheduled jobs, their cron expressions or their last run. Scheduler state cannot be reported until one exists.",
        },
      ],
      metrics: [
        { label: "Scheduler registry", value: "not provisioned", tone: "warning" },
        {
          label: "Gateway readiness",
          value: readiness.reachable ? (readiness.status ?? "answered") : "unreachable",
          tone: readiness.reachable ? "success" : "danger",
        },
      ],
      tables: [],
      fieldGroups: [
        {
          title: "What would be required",
          fields: [
            { label: "relation", value: "a scheduler registry with job, cron, last run and next run", mono: false },
            { label: "owner", value: "the runtime that owns scheduled dispatch" },
          ],
        },
      ],
      evidence: [
        { source: "canonical information_schema", detail: "no scheduler relation found" },
        { source: "gateway /health/ready", timestamp: readiness.observedAt },
      ],
    });
  },
};

// ─── Registries ────────────────────────────────────────────────────────────

const registries: SurfaceDefinition = {
  id: "registries",
  path: "/registries",
  title: "Registries",
  description:
    "Versioned schemas, capability and tool manifests, integration registrations, projection definitions and view registrations. Compatibility is reported from the recorded versions, not asserted.",
  group: "Registries",
  scope: "registry:read",
  async load() {
    const [schemas, integrations, capabilities, tools, projections, views, resourceTypes] =
      await Promise.all([
        relationTable("schemaRegistry", { limit: 50 }),
        relationTable("integrationRegistry", { limit: 50 }),
        relationTable("capabilities", { limit: 50 }),
        relationTable("toolCapabilities", { limit: 50 }),
        relationTable("projectionConfigs", { limit: 50 }),
        relationTable("viewRegistry", { limit: 50 }),
        relationTable("resourceTypeRegistry", { limit: 50 }),
      ]);

    const tables = [schemas, integrations, capabilities, tools, projections, views, resourceTypes];

    return base(registries, {
      state: combineStates(tables.map((table) => table.state ?? "empty")),
      notices: [
        {
          tone: "info",
          title: "Compatibility is derived, not asserted",
          body: "Version compatibility is only reported where a registry records both sides of a contract. Where it does not, the surface shows the recorded versions and no verdict.",
        },
      ],
      metrics: [
        {
          label: "Schema observations",
          value: schemas.state === "ok" ? String(schemas.rows.length) : "none",
          tone: schemas.state === "ok" ? "success" : "neutral",
        },
        {
          label: "Capabilities",
          value: capabilities.state === "ok" ? String(capabilities.rows.length) : "none",
          tone: capabilities.state === "ok" ? "success" : "neutral",
        },
        {
          label: "Tool capabilities",
          value: tools.state === "ok" ? String(tools.rows.length) : "none",
          tone: tools.state === "ok" ? "success" : "neutral",
        },
        {
          label: "Projections",
          value: projections.state === "ok" ? String(projections.rows.length) : "none",
          tone: projections.state === "ok" ? "success" : "neutral",
        },
      ],
      tables,
      fieldGroups: [],
      evidence: tables.map((table) => ({
        source: table.title,
        detail: table.emptyMessage,
      })),
    });
  },
};

// ─── Connectivity ───────────────────────────────────────────────────────────

const connections: SurfaceDefinition = {
  id: "connections",
  path: "/connections",
  title: "Connections",
  description:
    "Managed connector connections and the capability routes bound to them. Adapter health and account-grant failures are reported only where a source records them.",
  group: "Connectivity",
  scope: "connection:read",
  async load() {
    const [connectionRows, routes] = await Promise.all([
      relationTable("connectorConnections", { limit: 100 }),
      relationTable("capabilityRoutes", { limit: 50 }),
    ]);

    return base(connections, {
      state: combineStates([connectionRows.state ?? "empty", routes.state ?? "empty"]),
      notices: [
        {
          tone: "policy",
          title: "Connection, capability, ingestion and entitlement are independent facts",
          body: "A connected account does not by itself grant executable capability, ingestion permission or commercial entitlement. Each is recorded separately.",
        },
      ],
      metrics: [
        {
          label: "Connections",
          value: connectionRows.state === "ok" ? String(connectionRows.rows.length) : "none",
          tone: connectionRows.state === "ok" ? "success" : "neutral",
        },
        {
          label: "Capability routes",
          value: routes.state === "ok" ? String(routes.rows.length) : "none",
          tone: routes.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Adapter health",
          value: connectionRows.state === "ok" ? "recorded per row" : "not recorded",
          tone: "neutral",
        },
        {
          label: "Grant failures",
          value: "reported per row",
          tone: "neutral",
        },
      ],
      tables: [connectionRows, routes],
      fieldGroups: [],
      evidence: [
        { source: "platform.connector_connections", detail: connectionRows.emptyMessage },
        { source: "platform.capability_routes", detail: routes.emptyMessage },
      ],
    });
  },
};

const routing: SurfaceDefinition = {
  id: "routing",
  path: "/routing",
  title: "Routing",
  description:
    "Capability routes: which capability resolves to which connection binding, over which transport, at which risk class, and whether approval is required. Route state is read from the canonical record.",
  group: "Connectivity",
  scope: "connection:read",
  async load() {
    const routes = await relationTable("capabilityRoutes", { limit: 100 });
    const approvalGated = routes.rows.filter((row) => row.requires_approval === true);
    const disabled = routes.rows.filter((row) => row.enabled === false);

    return base(routing, {
      state: routes.state ?? "empty",
      notices: [
        {
          tone: "policy",
          title: "Environment and tenant filters cannot change a destination",
          body: "Filtering this view narrows what is displayed. It does not mint a grant, alter a connection binding or repoint a route.",
        },
      ],
      metrics: [
        {
          label: "Routes",
          value: routes.state === "ok" ? String(routes.rows.length) : "none",
          tone: routes.state === "ok" ? "success" : "neutral",
        },
        {
          label: "Approval-gated",
          value: routes.state === "ok" ? String(approvalGated.length) : "—",
          tone: approvalGated.length > 0 ? "info" : "neutral",
        },
        {
          label: "Disabled",
          value: routes.state === "ok" ? String(disabled.length) : "—",
          tone: disabled.length > 0 ? "warning" : "success",
        },
        {
          label: "Gateway origin",
          value: gatewayOrigin() ?? "not bound",
          tone: gatewayOrigin() ? "success" : "warning",
        },
      ],
      tables: [routes],
      fieldGroups: [],
      evidence: [{ source: "platform.capability_routes", detail: routes.emptyMessage }],
    });
  },
};

const networkMcp: SurfaceDefinition = {
  id: "network-mcp",
  path: "/network/mcp",
  title: "MCP network",
  description:
    "Published MCP resources and the pool the gateway dispatches to. The pool is read through the gateway with the operator's own credential; the console does not mint a wider token.",
  group: "Connectivity",
  scope: "connection:read",
  async load(context) {
    const [pool, routes] = await Promise.all([
      gatewayCall("/api/v1/mcp-pool", { authorization: context.authorization }),
      relationTable("capabilityRoutes", { limit: 50 }),
    ]);

    const notices: SurfacePayload["notices"] = [];
    if (pool.notConfigured) {
      notices.push({
        tone: "warning",
        title: "Gateway is not bound",
        body: pool.error ?? "The MCP pool is read through the gateway.",
      });
    } else if (pool.status === 401 || pool.status === 403) {
      notices.push({
        tone: "policy",
        title: "MCP pool requires a tenant-scoped credential",
        body: "The gateway rejected this operator credential for the MCP pool. Operator role does not widen tenant-scoped MCP access.",
      });
    } else if (!pool.ok) {
      notices.push({
        tone: "warning",
        title: "MCP pool did not answer",
        body: pool.error ?? `HTTP ${pool.status}`,
      });
    }

    const poolTable: SurfaceTable = {
      title: "MCP pool",
      description: "Servers and resources as published by the gateway.",
      columns: [
        { key: "field", label: "field" },
        { key: "value", label: "value", mono: true },
      ],
      rows:
        pool.ok && pool.data && typeof pool.data === "object"
          ? Object.entries(pool.data as Record<string, unknown>).map(([field, value]) => ({
              field,
              value:
                value === null || value === undefined
                  ? null
                  : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value),
            }))
          : [],
      emptyMessage: pool.ok ? "The pool returned an empty payload." : (pool.error ?? "No pool payload."),
      state: pool.ok ? "ok" : pool.notConfigured ? "not-configured" : "unavailable",
    };

    return base(networkMcp, {
      state: combineStates([poolTable.state ?? "empty", routes.state ?? "empty"]),
      notices,
      metrics: [
        {
          label: "MCP pool",
          value: pool.ok ? "answered" : `HTTP ${pool.status}`,
          tone: pool.ok ? "success" : pool.status === 401 ? "warning" : "danger",
        },
        {
          label: "Capability routes",
          value: routes.state === "ok" ? String(routes.rows.length) : "none",
          tone: routes.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Version drift",
          value: "reported per resource",
          tone: "neutral",
        },
        {
          label: "Host bindings",
          value: "reported per route",
          tone: "neutral",
        },
      ],
      tables: [poolTable, routes],
      fieldGroups: [],
      evidence: [
        { source: "gateway /api/v1/mcp-pool", detail: pool.error ?? "ok" },
        { source: "platform.capability_routes", detail: routes.emptyMessage },
      ],
    });
  },
};

// ─── Data ──────────────────────────────────────────────────────────────────

const data: SurfaceDefinition = {
  id: "data",
  path: "/data",
  title: "Data",
  description:
    "The canonical database inventory: every schema and relation the console can read, with row counts. Ingestion, normalized records and lineage are reported from the relations that record them.",
  group: "Data",
  scope: "data:read",
  async load() {
    const [schema, deadLetters] = await Promise.all([
      getSchemaInventory(),
      relationTable("deadLetterQueue", { limit: 25 }),
    ]);

    const schemaTable: SurfaceTable = {
      title: "Schema inventory",
      description: "Relations per schema in the canonical database.",
      columns: [
        { key: "schema", label: "schema", mono: true },
        { key: "relations", label: "relations", mono: true },
      ],
      rows: schema.bySchema.map((entry) => ({
        schema: entry.schema,
        relations: entry.relations,
      })),
      emptyMessage: schema.configured
        ? (schema.error ?? "No relations found.")
        : "The canonical database is not configured.",
      state: schema.configured ? (schema.total ? "ok" : "empty") : "not-configured",
    };

    return base(data, {
      state: combineStates([schemaTable.state ?? "empty", deadLetters.state ?? "empty"]),
      notices: [
        {
          tone: "policy",
          title: "Metadata by default",
          body: "This surface reports structure and counts. Reading customer business content requires a separate, tenant-scoped content grant.",
        },
      ],
      metrics: [
        {
          label: "Relations",
          value: schema.total === null ? "unavailable" : String(schema.total),
          tone: schema.total === null ? "danger" : "info",
        },
        {
          label: "Schemas",
          value: String(schema.bySchema.length),
          tone: "info",
        },
        {
          label: "Quarantined deliveries",
          value: deadLetters.state === "ok" ? String(deadLetters.rows.length) : "none",
          tone: deadLetters.state === "ok" ? "warning" : "neutral",
        },
      ],
      tables: [schemaTable, deadLetters],
      fieldGroups: [],
      evidence: [
        { source: "canonical information_schema", detail: schema.error ?? "relation inventory" },
        { source: "public.sync_dead_letter_queue", detail: deadLetters.emptyMessage },
      ],
    });
  },
};

const reconciliation: SurfaceDefinition = {
  id: "reconciliation",
  path: "/reconciliation",
  title: "Reconciliation",
  description:
    "Verification and reconciliation outcomes: what was expected, what was observed, and whether the two were reconciled. An unreconciled outcome is an unknown outcome, not a success.",
  group: "Data",
  scope: "data:read",
  async load() {
    const [records, runs] = await Promise.all([
      relationTable("reconciliationRecords", { limit: 100 }),
      relationTable("continuityRuns", { limit: 200 }),
    ]);

    const mismatched = records.rows.filter(
      (row) => String(row.reconciliation_state ?? "").toLowerCase() === "mismatch"
    );
    const unresolved = records.rows.filter((row) => row.resolved_at === null);
    const openRuns = runs.rows.filter(
      (row) => row.completed_at === null && String(row.status ?? "").toLowerCase() !== "failed"
    );
    const unreconciledRuns = runs.rows.filter((row) => row.reconciliation_ref === null);

    return base(reconciliation, {
      state: combineStates([records.state ?? "empty", runs.state ?? "empty"]),
      notices: [
        {
          tone: "policy",
          title: "Provider acknowledgement is not completion",
          body: "A provider 200 OK is an outcome event, not a verified outcome. A run is closed only after re-ingestion, an independent readback and a reconciliation record agree with what was expected.",
        },
        {
          tone: "info",
          title: "This surface reads reconciliation state; it does not resolve it",
          body: "Re-ingest, conflict resolution and closing a continuity run are governed actions owned by the pipeline and continuity services. The console shows expected against observed and the run each record belongs to.",
        },
      ],
      metrics: [
        {
          label: "Reconciliation records",
          value: records.state === "ok" ? String(records.rows.length) : "none",
          tone: records.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Mismatched",
          value: records.state === "ok" ? String(mismatched.length) : "—",
          tone: mismatched.length > 0 ? "danger" : "success",
        },
        {
          label: "Unresolved",
          value: records.state === "ok" ? String(unresolved.length) : "—",
          tone: unresolved.length > 0 ? "warning" : "success",
        },
        {
          label: "Open runs",
          value: runs.state === "ok" ? String(openRuns.length) : "—",
          tone: openRuns.length > 0 ? "warning" : "success",
          hint: "Most recent 200 runs. Not completed and not failed.",
        },
        {
          label: "Runs with no reconciliation",
          value: runs.state === "ok" ? String(unreconciledRuns.length) : "—",
          tone: unreconciledRuns.length > 0 ? "warning" : "success",
          hint: "Most recent 200 runs. Outcome is unknown until a reconciliation reference exists.",
        },
      ],
      tables: [records, runs],
      fieldGroups: [],
      evidence: [
        { source: "spine.reconciliation_records", detail: records.emptyMessage },
        { source: "spine.continuity_runs", detail: runs.emptyMessage },
      ],
    });
  },
};

// ─── Promotion Queue ────────────────────────────────────────────────────────

const promotionQueue: SurfaceDefinition = {
  id: "promotion-queue",
  path: "/promotion-queue",
  title: "Promotion Queue",
  description:
    "The governed bridge from observed context to durable organizational assets. Each candidate moves through a fixed lifecycle and only reaches the Spine through a recorded decision by the authority it requires.",
  group: "Governance",
  scope: "data:read",
  async load() {
    const [byState, byContradiction, byFreshness, recent] = await Promise.all([
      readGroupedCounts("promotionQueue", "state"),
      readGroupedCounts("promotionQueue", "contradiction_state"),
      readGroupedCounts("promotionQueue", "freshness"),
      relationTable("promotionQueue", {
        title: "Most recently updated rows (spine.promotion_queue)",
        description: "The 50 most recently updated rows written by the pipeline, in any state.",
        limit: 50,
      }),
    ]);

    const report = buildLifecycleReport(byState.counts);
    const lifecycleState = surfaceStateFromRelation(byState.state);

    const lifecycleColumns = [
      { key: "stage", label: "stage" },
      { key: "state", label: "state", mono: true },
      { key: "count", label: "candidates", mono: true },
      { key: "meaning", label: "meaning" },
    ];
    const lifecycleEmpty =
      byState.detail ?? "The promotion queue holds no candidates.";

    const forwardTable: SurfaceTable = {
      title: "Forward path (spine.promotion_queue)",
      description: "candidate → triaged → awaiting_evidence → awaiting_review → approved → promoted",
      columns: lifecycleColumns,
      rows: report.forward.map((row) => ({ ...row })),
      emptyMessage: lifecycleEmpty,
      state: lifecycleState,
    };
    const offPathTable: SurfaceTable = {
      title: "Decisions off the forward path (spine.promotion_queue)",
      description:
        "Rejected, deferred, superseded and revoked are decisions about a candidate, not stages it passes through.",
      columns: lifecycleColumns,
      rows: [...report.offPath, ...report.unrecognised].map((row) => ({ ...row })),
      emptyMessage: lifecycleEmpty,
      state: lifecycleState,
    };

    const count = (counts: Map<string, number>, key: string) => counts.get(key) ?? 0;
    const populated = byState.state === "populated";
    const awaitingReview = count(byState.counts, "awaiting_review");
    const awaitingEvidence = count(byState.counts, "awaiting_evidence");
    const contradicted =
      count(byContradiction.counts, "contradicted") +
      count(byContradiction.counts, "partially_contradicted");
    const stale = count(byFreshness.counts, "stale");

    return base(promotionQueue, {
      state: combineStates([lifecycleState, recent.state ?? "empty"]),
      notices: [
        {
          tone: "policy",
          title: "A governed lifecycle, not an approvals list",
          body: "A candidate is promoted only after evidence, freshness, contradiction and authority checks. Deferred candidates stay in flight. Superseded and revoked candidates remain on record so a withdrawn asset can be traced to the decision that withdrew it.",
        },
        {
          tone: "warning",
          title: "The canonical queue is D1 and is not shown here",
          body: "The state model places Promotion Queue candidates in D1 as operational state. The console has no D1 read path. The lifecycle below is read from spine.promotion_queue in the canonical database, which the pipeline writes (sql-migrations/092). That is a divergence from the state model, recorded here and not presented as the queue.",
        },
        {
          tone: "info",
          title: "Organizational memory is a separate plane",
          body: "org_memory on D1 is the authoritative organizational-memory plane (ADR-2026-09-16-01). It is not read here. The spine.memory_* family, including spine.memory_promotions, is reserved, dark and unwired under the same ADR. It is deliberately not read and must not be treated as live.",
        },
      ],
      metrics: [
        {
          label: "Pipeline-written rows",
          value: populated ? String(report.total) : "none",
          tone: populated ? "info" : "neutral",
          hint: "Rows in spine.promotion_queue. Not the canonical D1 queue.",
        },
        {
          label: "In flight",
          value: populated ? String(report.inFlight) : "—",
          tone: report.inFlight > 0 ? "warning" : "neutral",
          hint: "Candidate, triaged, awaiting evidence, awaiting review, approved or deferred.",
        },
        {
          label: "Awaiting review",
          value: populated ? String(awaitingReview) : "—",
          tone: awaitingReview > 0 ? "warning" : "neutral",
        },
        {
          label: "Awaiting evidence",
          value: populated ? String(awaitingEvidence) : "—",
          tone: awaitingEvidence > 0 ? "warning" : "neutral",
        },
        {
          label: "Contradicted",
          value: byContradiction.state === "populated" ? String(contradicted) : "—",
          tone: contradicted > 0 ? "danger" : "neutral",
          hint: "Across all states. Contradictions block promotion under the default policy.",
        },
        {
          label: "Stale",
          value: byFreshness.state === "populated" ? String(stale) : "—",
          tone: stale > 0 ? "warning" : "neutral",
          hint: "Across all states.",
        },
        {
          label: "Unrecognised states",
          value: populated ? String(report.unrecognised.length) : "—",
          tone: report.unrecognised.length > 0 ? "danger" : "success",
          hint: "A state outside the ten-state vocabulary means the writer and this console disagree.",
        },
      ],
      tables: [forwardTable, offPathTable, recent],
      fieldGroups: [],
      evidence: [
        { source: "spine.promotion_queue", detail: byState.detail ?? recent.emptyMessage },
        {
          source: "services/pipeline/src/promotion/promotion-queue.ts",
          detail: "Defines the ten-state vocabulary this surface reports.",
        },
      ],
    });
  },
};

// ─── Intelligence ───────────────────────────────────────────────────────────

const agents: SurfaceDefinition = {
  id: "agents",
  path: "/agents",
  title: "Agents",
  description:
    "Agent performance and decision records. Bounded manifests and model-route profiles are reported only where a registry records them; the console does not infer an agent's authority from its name.",
  group: "Intelligence",
  scope: "agent:read",
  async load() {
    const [performance, decisions, performanceStatus, decisionsByStatus] = await Promise.all([
      relationTable("agentPerformance", { limit: 50 }),
      relationTable("agentDecisions", { limit: 100 }),
      getRelationStatus("agentPerformance"),
      readGroupedCounts("agentDecisions", "act_execution_status"),
    ]);

    const decisionTotal = [...decisionsByStatus.counts.values()].reduce((sum, n) => sum + n, 0);
    const executed = [...decisionsByStatus.counts.entries()]
      .filter(([status]) => status.toLowerCase() === "executed")
      .reduce((sum, [, n]) => sum + n, 0);
    const decisionsKnown = decisionsByStatus.state === "populated";

    const registrySources: SurfaceTable = {
      title: "Agent registry sources",
      description:
        "The agent registry exists as three separate D1 tables. The console reads none of them, so no agent count is shown for any source.",
      columns: [
        { key: "source", label: "source", mono: true },
        { key: "category", label: "category field" },
        { key: "other", label: "other classification" },
        { key: "read", label: "console read path" },
        { key: "agents", label: "agents counted" },
        { key: "provenance", label: "defined in", mono: true },
      ],
      rows: AGENT_REGISTRY_SOURCES.map((source) => ({
        source: source.id,
        category: source.categoryField,
        other: source.otherClassification,
        read: source.consoleReadPath,
        agents: "not read",
        provenance: source.provenance,
      })),
      emptyMessage: "No registry sources are declared.",
      state: "ok",
    };

    return base(agents, {
      state: combineStates([performance.state ?? "empty", decisions.state ?? "empty"]),
      notices: [
        {
          tone: "warning",
          title: "The agent registry is duplicated and unreconciled",
          body: AGENT_REGISTRY_COUNT_NOTE,
        },
        {
          tone: "policy",
          title: "An agent decision is not an authority",
          body: "A recorded decision is evidence of what an agent proposed. Consequential execution still requires the approval bound to the exact plan.",
        },
      ],
      metrics: [
        {
          label: "Registry sources",
          value: String(AGENT_REGISTRY_SOURCES.length),
          tone: "warning",
          hint: "Duplicated and unreconciled. Named, not summed.",
        },
        {
          label: "Agents",
          value: "not counted",
          tone: "warning",
          hint: "No authoritative registry and no counting convention.",
        },
        {
          label: "Performance records",
          value:
            performanceStatus.rowCount === null ? "none" : String(performanceStatus.rowCount),
          tone: performanceStatus.rowCount ? "info" : "neutral",
          hint: "Exact row count of public.spine_agent_performance.",
        },
        {
          label: "Decisions",
          value: decisionsKnown ? String(decisionTotal) : "none",
          tone: decisionsKnown ? "info" : "neutral",
          hint: "Exact row count of public.agent_decisions.",
        },
        {
          label: "Executed",
          value: decisionsKnown ? String(executed) : "—",
          tone: "neutral",
          hint: "Exact count where act_execution_status is executed.",
        },
        {
          label: "Model-route profiles",
          value: "not recorded",
          tone: "warning",
        },
      ],
      tables: [registrySources, performance, decisions],
      fieldGroups: [],
      evidence: [
        ...AGENT_REGISTRY_SOURCES.map((source) => ({
          source: source.id,
          detail: `${source.store}; ${source.provenance}`,
        })),
        { source: "public.spine_agent_performance", detail: performance.emptyMessage },
        { source: "public.agent_decisions", detail: decisions.emptyMessage },
      ],
    });
  },
};

const sentinels: SurfaceDefinition = {
  id: "sentinels",
  path: "/sentinels",
  title: "Sentinels",
  description:
    "Observed signals and their escalation path. A sentinel observes and escalates; it cannot write external truth. Escalations surface as governance requests and approval-queue entries.",
  group: "Intelligence",
  scope: "agent:read",
  async load() {
    const [tuning, approvals, governance] = await Promise.all([
      relationTable("signalTuning", { limit: 50 }),
      relationTable("approvalQueue", { limit: 50 }),
      relationTable("governanceRequests", { limit: 50 }),
    ]);

    return base(sentinels, {
      state: combineStates([
        tuning.state ?? "empty",
        approvals.state ?? "empty",
        governance.state ?? "empty",
      ]),
      notices: [
        {
          tone: "policy",
          title: "Sentinels cannot write external truth",
          body: "A sentinel may observe, score and escalate. Any external write it proposes must pass through the approval queue and the capability fabric.",
        },
      ],
      metrics: [
        {
          label: "Observed signals",
          value: tuning.state === "ok" ? String(tuning.rows.length) : "none",
          tone: tuning.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Escalations (approvals)",
          value: approvals.state === "ok" ? String(approvals.rows.length) : "none",
          tone: approvals.state === "ok" ? "warning" : "neutral",
        },
        {
          label: "Governance requests",
          value: governance.state === "ok" ? String(governance.rows.length) : "none",
          tone: governance.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Autonomous external writes",
          value: "not permitted",
          tone: "success",
        },
      ],
      tables: [tuning, approvals, governance],
      fieldGroups: [],
      evidence: [
        { source: "public.vw_signal_tuning_dashboard", detail: tuning.emptyMessage },
        { source: "public.approval_queue", detail: approvals.emptyMessage },
        { source: "platform.governance_requests", detail: governance.emptyMessage },
      ],
    });
  },
};

// ─── Execution ──────────────────────────────────────────────────────────────

const executions: SurfaceDefinition = {
  id: "executions",
  path: "/executions",
  title: "Executions",
  description:
    "Continuity runs: the exact plan, approval, attempt, provider route, readback, reconciliation and checkpoint for each execution. A run without a reconciliation reference is an unknown outcome.",
  group: "Execution",
  scope: "execution:read",
  async load() {
    const runs = await relationTable("continuityRuns", { limit: 100 });
    const unknown = runs.rows.filter((row) => row.reconciliation_ref === null);
    const failed = runs.rows.filter(
      (row) => String(row.status ?? "").toLowerCase() === "failed"
    );

    return base(executions, {
      state: runs.state ?? "empty",
      notices: [
        {
          tone: "policy",
          title: "Unknown outcome is a first-class state",
          body: "A run whose provider acknowledged but whose readback has not reconciled is reported as unknown, never as complete.",
        },
      ],
      metrics: [
        {
          label: "Runs",
          value: runs.state === "ok" ? String(runs.rows.length) : "none",
          tone: runs.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Failed",
          value: runs.state === "ok" ? String(failed.length) : "—",
          tone: failed.length > 0 ? "danger" : "success",
        },
        {
          label: "Unknown outcome",
          value: runs.state === "ok" ? String(unknown.length) : "—",
          tone: unknown.length > 0 ? "warning" : "success",
        },
        {
          label: "Approval scope",
          value: "execution:approve",
          tone: "neutral",
        },
      ],
      tables: [runs],
      fieldGroups: [],
      evidence: [{ source: "spine.continuity_runs", detail: runs.emptyMessage }],
    });
  },
};

const continuity: SurfaceDefinition = {
  id: "continuity",
  path: "/continuity",
  title: "Continuity",
  description:
    "Continuity runs and their checkpoints. The stage history records where a run actually reached, so a resumed run can be distinguished from a completed one.",
  group: "Execution",
  scope: "execution:read",
  async load() {
    const [runs, checkpoints] = await Promise.all([
      relationTable("continuityRuns", { limit: 100 }),
      relationTable("continuityCheckpoints", { limit: 100 }),
    ]);

    return base(continuity, {
      state: combineStates([runs.state ?? "empty", checkpoints.state ?? "empty"]),
      notices: [
        {
          tone: "info",
          title: "Checkpoints are resumption evidence",
          body: "A checkpoint records the compressed state a run can resume from. It is not proof that the run completed.",
        },
      ],
      metrics: [
        {
          label: "Runs",
          value: runs.state === "ok" ? String(runs.rows.length) : "none",
          tone: runs.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Checkpoints",
          value: checkpoints.state === "ok" ? String(checkpoints.rows.length) : "none",
          tone: checkpoints.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Stages tracked",
          value: "plan → approval → attempt → readback → reconciliation",
          tone: "neutral",
        },
        {
          label: "Trace correlation",
          value: "trace_id / correlation_id",
          tone: "neutral",
        },
      ],
      tables: [runs, checkpoints],
      fieldGroups: [],
      evidence: [
        { source: "spine.continuity_runs", detail: runs.emptyMessage },
        { source: "spine.continuity_checkpoints", detail: checkpoints.emptyMessage },
      ],
    });
  },
};

// ─── Change ─────────────────────────────────────────────────────────────────

const tuning: SurfaceDefinition = {
  id: "tuning",
  path: "/tuning",
  title: "Tuning",
  description:
    "Signal tuning measurements: how often a signal was approved, rejected or modified, and the resulting noise percentage. Measurements come from the recorded decisions.",
  group: "Change",
  scope: "agent:read",
  async load() {
    const tuningTable = await relationTable("signalTuning", { limit: 100 });
    return base(tuning, {
      state: tuningTable.state ?? "empty",
      notices: [
        {
          tone: "info",
          title: "Tuning changes are policy changes",
          body: "Adjusting a signal threshold changes what the estate escalates. It is a governed change, not a display preference.",
        },
      ],
      metrics: [
        {
          label: "Signals measured",
          value: tuningTable.state === "ok" ? String(tuningTable.rows.length) : "none",
          tone: tuningTable.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Measurement source",
          value: "recorded decisions",
          tone: "neutral",
        },
        {
          label: "Policy scope",
          value: "config:write",
          tone: "neutral",
        },
      ],
      tables: [tuningTable],
      fieldGroups: [],
      evidence: [{ source: "public.vw_signal_tuning_dashboard", detail: tuningTable.emptyMessage }],
    });
  },
};

const rollouts: SurfaceDefinition = {
  id: "rollouts",
  path: "/rollouts",
  title: "Rollouts",
  description:
    "Cohort rollouts of a change. The canonical database records releases and deployments but no rollout cohort relation, so cohort state is reported as not provisioned rather than invented.",
  group: "Change",
  scope: "release:read",
  async load() {
    const [releases, deployments] = await Promise.all([
      relationTable("releases", { limit: 50 }),
      relationTable("deployments", { limit: 50 }),
    ]);

    return base(rollouts, {
      state: "not-configured",
      notices: [
        {
          tone: "warning",
          title: "No rollout cohort registry is provisioned",
          body: "Releases and deployments are recorded, but no relation describes a cohort, its policy, its measurements or its disable state. Cohort rollout cannot be reported or driven from here.",
        },
      ],
      metrics: [
        { label: "Rollout cohorts", value: "not provisioned", tone: "warning" },
        {
          label: "Releases recorded",
          value: releases.state === "ok" ? String(releases.rows.length) : "none",
          tone: releases.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Deployments recorded",
          value: deployments.state === "ok" ? String(deployments.rows.length) : "none",
          tone: deployments.state === "ok" ? "info" : "neutral",
        },
        { label: "Disable / rollback", value: "requires release:publish", tone: "neutral" },
      ],
      tables: [releases, deployments],
      fieldGroups: [],
      evidence: [
        { source: "public.spine_releases", detail: releases.emptyMessage },
        { source: "public.spine_deployments", detail: deployments.emptyMessage },
      ],
    });
  },
};

// ─── Trust ──────────────────────────────────────────────────────────────────

const security: SurfaceDefinition = {
  id: "security",
  path: "/security",
  title: "Security",
  description:
    "Operator identities, their roles, active sessions and support grants. Support access defaults to metadata; content access needs a separate, tenant-scoped, expiring grant.",
  group: "Trust",
  scope: "security:read",
  async load(context) {
    const [identity, identities] = await Promise.all([
      getIdentityInventory(),
      listIdentities(100),
    ]);

    const identityTable: SurfaceTable = {
      title: "Identities",
      description: "Verified identity records. No session tokens or secrets are projected.",
      columns: [
        { key: "id", label: "id", mono: true },
        { key: "email", label: "email" },
        { key: "role", label: "role" },
        { key: "banned", label: "banned" },
        { key: "verified", label: "email verified" },
        { key: "created", label: "created", mono: true },
      ],
      rows: identities.rows.map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role,
        banned: row.banned ? "yes" : "no",
        verified: row.emailVerified ? "yes" : "no",
        created: row.createdAt,
      })),
      emptyMessage: identities.ok
        ? "No identity records."
        : (identities.error ?? "Identities could not be read."),
      state: identities.ok ? (identities.rows.length > 0 ? "ok" : "empty") : "unavailable",
    };

    const supportTable: SurfaceTable = {
      title: "Your active support grants",
      description: "Scoped, expiring grants held by this operator.",
      columns: [
        { key: "id", label: "id", mono: true },
        { key: "tenant", label: "tenant", mono: true },
        { key: "scope", label: "scope" },
        { key: "reason", label: "reason" },
        { key: "expires", label: "expires", mono: true },
      ],
      rows: context.support.sessions.map((session) => ({
        id: session.id,
        tenant: session.tenantId,
        scope: session.scope,
        reason: session.reason,
        expires: session.expiresAt,
      })),
      emptyMessage: context.support.provisioned
        ? "No active support grants."
        : context.support.detail,
      state: context.support.provisioned
        ? context.support.sessions.length > 0
          ? "ok"
          : "empty"
        : "not-configured",
    };

    return base(security, {
      state: combineStates([identityTable.state ?? "empty", supportTable.state ?? "empty"]),
      notices: [
        {
          tone: "policy",
          title: "Support access defaults to metadata",
          body: "Reading customer business content requires a content-scoped grant bound to one tenant and one expiry, issued by an operator holding support:content.",
        },
      ],
      metrics: [
        {
          label: "Identities",
          value: identity.users === null ? "unavailable" : String(identity.users),
          tone: identity.users === null ? "danger" : "info",
        },
        {
          label: "Operator identities",
          value: identity.operators === null ? "unavailable" : String(identity.operators),
          tone: identity.operators ? "success" : "warning",
        },
        {
          label: "Active sessions",
          value: identity.activeSessions === null ? "unavailable" : String(identity.activeSessions),
          tone: "info",
        },
        {
          label: "Your support grants",
          value: context.support.provisioned ? String(context.support.sessions.length) : "not provisioned",
          tone: context.support.provisioned ? "info" : "warning",
        },
      ],
      tables: [identityTable, supportTable],
      fieldGroups: [
        {
          title: "Your authority",
          fields: [
            { label: "operator id", value: context.actor.userId, mono: true },
            { label: "role", value: context.actor.role },
            { label: "credential", value: context.actor.method, mono: true },
            { label: "issuer", value: context.actor.issuer, mono: true },
            { label: "scopes", value: context.actor.scopes.join(", ") },
          ],
        },
      ],
      evidence: [
        { source: "identity neon_auth.user", detail: identity.error ?? "identity inventory" },
        { source: "platform.operator_support_sessions", detail: context.support.provisioned ? "provisioned" : context.support.detail },
      ],
    });
  },
};

const audit: SurfaceDefinition = {
  id: "audit",
  path: "/audit",
  title: "Audit",
  description:
    "The audit trail and the spine audit log. Entries record actor, target, severity and time. Integrity and signing metadata are reported only where a source records them.",
  group: "Trust",
  scope: "security:read",
  async load() {
    const [trail, spineLog] = await Promise.all([
      relationTable("auditTrail", { limit: 100 }),
      relationTable("spineAuditLog", { limit: 100 }),
    ]);

    return base(audit, {
      state: combineStates([trail.state ?? "empty", spineLog.state ?? "empty"]),
      notices: [
        {
          tone: "info",
          title: "Signing metadata is not recorded here",
          body: "Neither audit relation carries a signature or integrity digest column, so this surface does not claim entries are signed.",
        },
      ],
      metrics: [
        {
          label: "Audit trail entries",
          value: trail.state === "ok" ? String(trail.rows.length) : "none",
          tone: trail.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Spine audit entries",
          value: spineLog.state === "ok" ? String(spineLog.rows.length) : "none",
          tone: spineLog.state === "ok" ? "info" : "neutral",
        },
        { label: "Integrity", value: "not recorded", tone: "warning" },
        { label: "Signing", value: "not recorded", tone: "warning" },
      ],
      tables: [trail, spineLog],
      fieldGroups: [],
      evidence: [
        { source: "public.audit_trail", detail: trail.emptyMessage },
        { source: "public.spine_audit_log", detail: spineLog.emptyMessage },
      ],
    });
  },
};

// ─── Delivery ───────────────────────────────────────────────────────────────

const environments: SurfaceDefinition = {
  id: "environments",
  path: "/environments",
  title: "Environments",
  description:
    "The environment this console is bound to, the compiled configuration authority for it, and the host environment inventory. Environment separation is a release gate, not a display filter.",
  group: "Delivery",
  scope: "release:read",
  async load() {
    const [config, inventory] = await Promise.all([
      getEffectiveConfigHealth(),
      relationTable("hostEnvironmentInventory", { limit: 50 }),
    ]);

    return base(environments, {
      state: combineStates([config.reachable ? "ok" : "unavailable", inventory.state ?? "empty"]),
      notices: [
        {
          tone: "policy",
          title: "Environment filters cannot change a destination",
          body: "Selecting an environment narrows what is displayed. It does not repoint a service, mint a grant or move a release between environments.",
        },
      ],
      metrics: [
        {
          label: "Compiled environment",
          value: config.environment ?? "unknown",
          tone: config.environment ? "info" : "warning",
        },
        {
          label: "Config authority",
          value: config.authority ?? "unknown",
          tone: config.authority ? "success" : "warning",
        },
        {
          label: "Host inventory rows",
          value: inventory.state === "ok" ? String(inventory.rows.length) : "none",
          tone: inventory.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Drift",
          value: config.mismatch ? "present" : "none",
          tone: config.mismatch ? "danger" : "success",
        },
      ],
      tables: [inventory],
      fieldGroups: [
        {
          title: "Bindings",
          fields: [
            { label: "gateway origin", value: gatewayOrigin() ?? "not bound", mono: true },
            { label: "env config sha", value: config.envConfigSha ?? "—", mono: true },
            { label: "probe status", value: String(config.httpStatus ?? "—"), mono: true },
          ],
        },
      ],
      evidence: [
        { source: "gateway effective-config/health", detail: config.error ?? "ok" },
        { source: "platform.host_environment_inventory", detail: inventory.emptyMessage },
      ],
    });
  },
};

const releases: SurfaceDefinition = {
  id: "releases",
  path: "/releases",
  title: "Releases",
  description:
    "Recorded releases and deployments, plus the admin service's worker health. Publish, rollback and deploy are gated: they require the release:publish scope, an approved change and the established pipeline.",
  group: "Delivery",
  scope: "release:read",
  async load() {
    const [releaseRows, deploymentRows, workers] = await Promise.all([
      relationTable("releases", { limit: 50 }),
      relationTable("deployments", { limit: 50 }),
      adminCall<{ workers?: unknown[] }>("/v1/workers/health"),
    ]);

    const workerTable: SurfaceTable = {
      title: "Worker health",
      description: "As reported by services/admin.",
      columns: [
        { key: "worker", label: "worker" },
        { key: "status", label: "status" },
      ],
      rows: Array.isArray(workers.data?.workers)
        ? (workers.data?.workers as Record<string, unknown>[]).map((row) => ({
            worker: String(row.name ?? row.workerName ?? ""),
            status: String(row.status ?? row.health ?? ""),
          }))
        : [],
      emptyMessage: workers.notConfigured
        ? adminConfigurationDetail()
        : (workers.error ?? "The admin service returned no workers."),
      state: workers.ok ? "ok" : workers.notConfigured ? "not-configured" : "unavailable",
    };

    return base(releases, {
      state: combineStates([
        releaseRows.state ?? "empty",
        deploymentRows.state ?? "empty",
        workerTable.state ?? "empty",
      ]),
      notices: [
        {
          tone: "policy",
          title: "Release actions cannot bypass the pipeline",
          body: "Publish, rollback and deploy require the release:publish scope, an approved change bound to the exact version, and the established CI/CD pipeline. This console does not offer a shortcut around any of them.",
        },
      ],
      metrics: [
        {
          label: "Releases",
          value: releaseRows.state === "ok" ? String(releaseRows.rows.length) : "none",
          tone: releaseRows.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Deployments",
          value: deploymentRows.state === "ok" ? String(deploymentRows.rows.length) : "none",
          tone: deploymentRows.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Admin service",
          value: workers.ok ? "reachable" : workers.notConfigured ? "not bound" : "error",
          tone: workers.ok ? "success" : workers.notConfigured ? "warning" : "danger",
        },
        { label: "Publish scope", value: "release:publish", tone: "neutral" },
      ],
      tables: [releaseRows, deploymentRows, workerTable],
      fieldGroups: [],
      evidence: [
        { source: "public.spine_releases", detail: releaseRows.emptyMessage },
        { source: "public.spine_deployments", detail: deploymentRows.emptyMessage },
        { source: "services/admin /v1/workers/health", detail: workers.error ?? "ok" },
      ],
    });
  },
};

// ─── Commercial ─────────────────────────────────────────────────────────────

const capacity: SurfaceDefinition = {
  id: "capacity",
  path: "/capacity",
  title: "Capacity",
  description:
    "Quotas, daily usage and sync quota status per tenant. A quota breach is reported from the recorded counters, not estimated.",
  group: "Commercial",
  scope: "commercial:read",
  async load() {
    const [quotas, usage, syncQuota, platformUsage] = await Promise.all([
      relationTable("quotas", { limit: 50 }),
      relationTable("tenantUsageDaily", { limit: 100 }),
      relationTable("syncQuotaStatus", { limit: 100 }),
      relationTable("platformUsage", { limit: 50 }),
    ]);

    const exceeded = syncQuota.rows.filter((row) => row.quota_exceeded === true);

    return base(capacity, {
      state: combineStates([
        quotas.state ?? "empty",
        usage.state ?? "empty",
        syncQuota.state ?? "empty",
      ]),
      notices:
        exceeded.length > 0
          ? [
              {
                tone: "warning",
                title: `${exceeded.length} tenant${exceeded.length === 1 ? "" : "s"} over sync quota`,
                body: "Quota status is read from public.v_tenant_sync_quota_status.",
              },
            ]
          : [],
      metrics: [
        {
          label: "Quota records",
          value: quotas.state === "ok" ? String(quotas.rows.length) : "none",
          tone: quotas.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Usage days",
          value: usage.state === "ok" ? String(usage.rows.length) : "none",
          tone: usage.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Over quota",
          value: syncQuota.state === "ok" ? String(exceeded.length) : "—",
          tone: exceeded.length > 0 ? "warning" : "success",
        },
        {
          label: "Platform usage rows",
          value: platformUsage.state === "ok" ? String(platformUsage.rows.length) : "none",
          tone: platformUsage.state === "ok" ? "info" : "neutral",
        },
      ],
      tables: [syncQuota, quotas, usage, platformUsage],
      fieldGroups: [],
      evidence: [
        { source: "public.v_tenant_sync_quota_status", detail: syncQuota.emptyMessage },
        { source: "public.tenant_usage_daily", detail: usage.emptyMessage },
      ],
    });
  },
};

const commercial: SurfaceDefinition = {
  id: "commercial",
  path: "/commercial",
  title: "Commercial",
  description:
    "Subscriptions, billing records and support tickets. Entitlement health is reported from the recorded subscription and quota state; the console does not compute a plan from usage.",
  group: "Commercial",
  scope: "commercial:read",
  async load() {
    const [subscriptions, billing, tickets, syncQuota] = await Promise.all([
      relationTable("subscriptions", { limit: 50 }),
      relationTable("subscriptionBilling", { limit: 50 }),
      relationTable("supportTickets", { limit: 100 }),
      relationTable("syncQuotaStatus", { limit: 100 }),
    ]);

    const openTickets = tickets.rows.filter(
      (row) => String(row.status ?? "").toLowerCase() !== "resolved"
    );

    return base(commercial, {
      state: combineStates([
        subscriptions.state ?? "empty",
        billing.state ?? "empty",
        tickets.state ?? "empty",
      ]),
      notices: [
        {
          tone: "policy",
          title: "Entitlement is not inferred from usage",
          body: "Entitlement health is read from recorded subscription and quota state. Usage alone never grants or revokes an entitlement.",
        },
      ],
      metrics: [
        {
          label: "Subscriptions",
          value: subscriptions.state === "ok" ? String(subscriptions.rows.length) : "none",
          tone: subscriptions.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Billing records",
          value: billing.state === "ok" ? String(billing.rows.length) : "none",
          tone: billing.state === "ok" ? "info" : "neutral",
        },
        {
          label: "Open support tickets",
          value: tickets.state === "ok" ? String(openTickets.length) : "none",
          tone: openTickets.length > 0 ? "warning" : "success",
        },
        {
          label: "Quota status rows",
          value: syncQuota.state === "ok" ? String(syncQuota.rows.length) : "none",
          tone: syncQuota.state === "ok" ? "info" : "neutral",
        },
      ],
      tables: [subscriptions, billing, tickets, syncQuota],
      fieldGroups: [],
      evidence: [
        { source: "public.spine_subscriptions", detail: subscriptions.emptyMessage },
        { source: "public.support_tickets", detail: tickets.emptyMessage },
      ],
    });
  },
};

export const SURFACES: readonly SurfaceDefinition[] = [
  overview,
  incidents,
  tenants,
  configuration,
  activation,
  services,
  queues,
  schedulers,
  registries,
  connections,
  routing,
  networkMcp,
  data,
  reconciliation,
  promotionQueue,
  agents,
  sentinels,
  executions,
  continuity,
  tuning,
  rollouts,
  security,
  audit,
  environments,
  releases,
  capacity,
  commercial,
];

export const SURFACE_BY_ID = new Map(SURFACES.map((surface) => [surface.id, surface]));

export const SURFACE_GROUPS: { group: string; surfaces: SurfaceDefinition[] }[] = SURFACES.reduce(
  (groups, surface) => {
    const existing = groups.find((entry) => entry.group === surface.group);
    if (existing) existing.surfaces.push(surface);
    else groups.push({ group: surface.group, surfaces: [surface] });
    return groups;
  },
  [] as { group: string; surfaces: SurfaceDefinition[] }[]
);
