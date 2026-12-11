/**
 * Workbench Route Context Assembler — ADR-2026-10-07-02.
 *
 * The Workbench Worker assembles one route projection from parallel bound
 * reads. SQL goes through RelationalStoreAdapter (duck-typed here so plane-3
 * contracts do not import vendor SDKs). Service bindings are transport only.
 * Consequential writes stay CapabilityIntent → Gateway/Govern → Hermes.
 */

import {
  ACCOUNT_360_COVERAGE_CONTRACT,
  evaluateProjectionCoverage,
  type ProjectionCoverageEvaluation,
} from "./projection-coverage-contract";

/** Compatible with `@spineworkspace/adapters` RelationalStoreAdapter.query. */
export interface WorkbenchRelationalStore {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
}

/** Cloudflare Worker service binding (Fetcher) — not a public URL. */
export interface ServiceBindingFetcher {
  // `unknown` keeps this contract compilable for consumers without DOM lib;
  // callers pass real Request/URL values at runtime.
  fetch(input: unknown, init?: unknown): Promise<Response>;
}

export interface WorkbenchInternalBindings {
  SPINE?: ServiceBindingFetcher;
  CONTEXT?: ServiceBindingFetcher;
  CAPABILITY?: ServiceBindingFetcher;
  CONTINUITY?: ServiceBindingFetcher;
  /** Present when the web host uses one Gateway binding as transport. */
  GATEWAY?: ServiceBindingFetcher;
}

export type HydrationLevel = "instant" | "operational" | "deep";

export interface RouteDataRequirements {
  entity?: boolean;
  account?: boolean;
  goals?: boolean;
  kpis?: boolean;
  signals?: boolean;
  work?: boolean;
  continuity?: boolean;
  capabilities?: boolean;
  /** Operational Spine Fabric rows already written by the normalizer. */
  fabric?: boolean;
}

export type RouteRequirementMaturity = "day1" | "gradual";

export type RouteRequirementKey = keyof RouteDataRequirements;

/**
 * Operational read slices for account routes when store/bindings exist.
 * Legitimacy of the "Account 360" **name** is governed separately by
 * {@link evaluateProjectionCoverage} / Projection Coverage Contract — not this catalog.
 */
export const ACCOUNT_360_REQUIREMENTS: RouteDataRequirements = {
  entity: true,
  account: true,
  goals: true,
  kpis: true,
  signals: true,
  work: true,
  continuity: true,
  capabilities: true,
};

/** Tool-gated slice enablement — not time-based hydration. */
export const ACCOUNT_360_MATURITY: RouteRequirementMaturity = "gradual";

/** Day 1 assembled route: owner-scoped open Work when the read plane exists. */
export const MY_WORK_DAY1_REQUIREMENTS: RouteDataRequirements = {
  work: true,
};

/** Platform pages read Spine Fabric only. Tool APIs are not a projection source. */
export const PLATFORM_FABRIC_REQUIREMENTS: RouteDataRequirements = {
  fabric: true,
};

/** Entity types the normalizer may have published for a platform section. */
export const PLATFORM_FABRIC_ENTITY_TYPES: Record<string, readonly string[]> = {
  "integration-manager": ["integration", "connector"],
  "connector-marketplace": ["connector"],
  "capability-manager": ["capability", "Capability"],
  "mcp-pool": ["mcp_server"],
  "ai-models": ["ai_model", "agent"],
  agents: ["agent"],
  knowledge: ["knowledge", "Knowledge"],
  "memory-continuity": ["continuity", "Memory", "Conversation"],
  runtime: ["runtime"],
  automation: ["automation"],
  pipelines: ["pipeline"],
  governance: ["governance_decision", "Decision", "Policy"],
  observability: ["observability_signal", "Signal"],
};

/** Broader My Work catalog; signals/capabilities join when their tools exist. */
export const MY_WORK_REQUIREMENTS: RouteDataRequirements = {
  work: true,
  signals: true,
  capabilities: true,
};

export interface SliceToolAvailability {
  store: boolean;
  spine: boolean;
  capability: boolean;
  continuity: boolean;
  context: boolean;
}

export function sliceToolAvailability(input: {
  store?: WorkbenchRelationalStore;
  bindings?: WorkbenchInternalBindings;
}): SliceToolAvailability {
  return {
    store: Boolean(input.store),
    spine: Boolean(input.bindings?.SPINE),
    capability: Boolean(input.bindings?.CAPABILITY),
    continuity: Boolean(input.bindings?.CONTINUITY),
    context: Boolean(input.bindings?.CONTEXT),
  };
}

function sliceHasTools(key: RouteRequirementKey, availability: SliceToolAvailability): boolean {
  if (key === "capabilities") return availability.capability;
  if (key === "continuity") return availability.continuity || availability.context;
  if (key === "goals") return availability.store;
  if (key === "fabric") return availability.store || availability.spine;
  return availability.store || availability.spine;
}

/**
 * Intersect a route catalog with tools that actually exist.
 * Gradual catalogs omit slices whose tools are missing.
 * Day 1 keeps declared slices so the assembler can fail closed.
 */
export function enableAvailableRequirements(
  catalog: RouteDataRequirements,
  availability: SliceToolAvailability,
  maturity: RouteRequirementMaturity
): RouteDataRequirements {
  const enabled: RouteDataRequirements = {};
  for (const key of Object.keys(catalog) as RouteRequirementKey[]) {
    if (!catalog[key]) continue;
    if (sliceHasTools(key, availability) || maturity === "day1") enabled[key] = true;
  }
  return enabled;
}

export function pendingRequirementKeys(
  catalog: RouteDataRequirements,
  enabled: RouteDataRequirements
): RouteRequirementKey[] {
  return (Object.keys(catalog) as RouteRequirementKey[]).filter((key) => catalog[key] && !enabled[key]);
}

export const WORKBENCH_ROUTE_SLOS = {
  authTenantMs: 100,
  criticalSqlMs: 150,
  bindingMs: 100,
  instantAssemblyMs: 500,
  operationalContextMs: 1500,
  canonicalContextMaxMs: 3000,
  clientApiWaterfallsForRouteHydration: 0,
} as const;

export type CacheClass =
  | "static_projection"
  | "org_config"
  | "business_summary"
  | "work_approvals"
  | "identity_authority";

/** Seconds. `0` means do not treat cache as truth — fetch authoritative. */
export const CACHE_TTL_SECONDS: Record<CacheClass, number> = {
  static_projection: 3600,
  org_config: 300,
  business_summary: 15,
  work_approvals: 0,
  identity_authority: 0,
};

export const WORKBENCH_MUTATION_PATH =
  "Workbench → CapabilityIntent → Gateway/Govern → Hermes → AuthorizedExecutionCommand";

export interface WorkbenchRouteIdentity {
  tenantId: string;
  workspaceId?: string;
  principalId: string;
  accountId?: string;
  entityId?: string;
  projectionId?: string;
  routeId: string;
  /** Platform section whose Spine Fabric entity types should be read. */
  section?: string;
}

export interface AssembledOpenWork {
  workId: string;
  workType: string;
  title: string;
  objective: string | null;
  status: string;
  priority: string;
  dueAt: string | null;
  relatedEntityIds: unknown;
}

export type AssembledSliceStatus = "ready" | "empty" | "skipped" | "unavailable";

export interface AssembledSlice<T> {
  status: AssembledSliceStatus;
  data: T;
}

export interface AssembledWorkbenchRoute {
  contractVersion: "workbench-route.v1";
  hydration: HydrationLevel;
  identity: WorkbenchRouteIdentity;
  maturity: RouteRequirementMaturity;
  catalog: RouteDataRequirements;
  requirements: RouteDataRequirements;
  pendingSlices: RouteRequirementKey[];
  clientRestHydrationCalls: 0;
  authorization: "ok" | "denied";
  degraded: boolean;
  account: AssembledSlice<Record<string, unknown> | null>;
  kpis: AssembledSlice<Record<string, unknown>[]>;
  signals: AssembledSlice<Record<string, unknown>[]>;
  work: AssembledSlice<AssembledOpenWork[]>;
  goals: AssembledSlice<Record<string, unknown>[]>;
  capabilities: AssembledSlice<Record<string, unknown>[]>;
  continuity: AssembledSlice<Record<string, unknown> | null>;
  entity: AssembledSlice<Record<string, unknown> | null>;
  fabric: AssembledSlice<Record<string, unknown>[]>;
  /** Set for account-360 routes — governs whether the 360 name is legitimate. */
  projectionCoverage?: ProjectionCoverageEvaluation;
  timingsMs: Record<string, number>;
}

export interface AssembleWorkbenchRouteInput {
  identity: WorkbenchRouteIdentity;
  requirements: RouteDataRequirements;
  /** Default: gradual for Account 360 catalog, day1 otherwise. */
  maturity?: RouteRequirementMaturity;
  hydration?: HydrationLevel;
  store?: WorkbenchRelationalStore;
  bindings?: WorkbenchInternalBindings;
  /** Forwarded onto internal binding fetches only. */
  sessionHeaders?: unknown;
}

const TERMINAL_WORK = new Set(["completed", "verified", "cancelled"]);

export function requirementsForHydration(
  base: RouteDataRequirements,
  hydration: HydrationLevel
): RouteDataRequirements {
  if (hydration === "instant") {
    return {
      entity: base.entity,
      account: base.account,
    };
  }
  if (hydration === "operational") {
    return {
      entity: base.entity,
      account: base.account,
      goals: base.goals,
      kpis: base.kpis,
      signals: base.signals,
      work: base.work,
      fabric: base.fabric,
    };
  }
  return { ...base };
}

function emptySlice<T>(data: T, skipped: boolean): AssembledSlice<T> {
  return { status: skipped ? "skipped" : "empty", data };
}

function fromRows<T>(rows: T[], skipped: boolean): AssembledSlice<T[]> {
  if (skipped) return emptySlice([], true);
  return { status: rows.length === 0 ? "empty" : "ready", data: rows };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function mapOpenWork(row: Record<string, unknown>): AssembledOpenWork {
  return {
    workId: asString(row.work_id ?? row.workId ?? row.id),
    workType: asString(row.work_type ?? row.workType),
    title: asString(row.title ?? row.name) || "Work",
    objective: typeof row.objective === "string" ? row.objective : null,
    status: asString(row.status),
    priority: asString(row.priority) || "medium",
    dueAt: typeof row.due_at === "string" ? row.due_at : typeof row.dueAt === "string" ? row.dueAt : null,
    relatedEntityIds: row.related_entity_ids ?? row.relatedEntityIds ?? [],
  };
}

export async function getAccountContext(
  store: WorkbenchRelationalStore,
  tenantId: string,
  accountId: string
): Promise<Record<string, unknown> | null> {
  const rows = await store.query<Record<string, unknown>>(
    `SELECT canonical_id, entity_type, name, status, domain, data
     FROM spine.current_entities
     WHERE tenant_id = $1 AND canonical_id = $2
     LIMIT 1`,
    [tenantId, accountId]
  );
  return rows[0] ?? null;
}

export async function getKpisForEntity(
  store: WorkbenchRelationalStore,
  tenantId: string,
  entityId: string
): Promise<Record<string, unknown>[]> {
  return store.query<Record<string, unknown>>(
    `SELECT kpi_id, metric_name, metric_key, domain, value, target_value, status, entity_id, updated_at
     FROM spine.kpi_records
     WHERE tenant_id = $1 AND entity_id = $2 AND status_lifecycle = 'active'
     ORDER BY updated_at DESC
     LIMIT 50`,
    [tenantId, entityId]
  );
}

export async function getSignalsForEntity(
  store: WorkbenchRelationalStore,
  tenantId: string,
  entityId: string
): Promise<Record<string, unknown>[]> {
  return store.query<Record<string, unknown>>(
    `SELECT signal_id, signal_type, domain, severity, status, entity_id, last_seen_at
     FROM spine.signal_records
     WHERE tenant_id = $1 AND entity_id = $2
       AND status IN ('active', 'acknowledged', 'investigating', 'work_created')
       AND COALESCE(status_lifecycle, 'active') = 'active'
     ORDER BY last_seen_at DESC NULLS LAST
     LIMIT 50`,
    [tenantId, entityId]
  );
}

export async function getOpenWork(
  store: WorkbenchRelationalStore,
  tenantId: string,
  principalId: string
): Promise<AssembledOpenWork[]> {
  const rows = await store.query<Record<string, unknown>>(
    `SELECT work_id, work_type, title, objective, status, priority, due_at, owner_id, related_entity_ids, updated_at
     FROM spine.work_records
     WHERE tenant_id = $1
       AND owner_id = $2
       AND status NOT IN ('completed', 'verified', 'cancelled')
     ORDER BY CASE priority
                WHEN 'urgent' THEN 0 WHEN 'high' THEN 1
                WHEN 'medium' THEN 2 ELSE 3 END,
              due_at ASC NULLS LAST
     LIMIT 50`,
    [tenantId, principalId]
  );
  return rows.map(mapOpenWork).filter((row) => row.workId && !TERMINAL_WORK.has(row.status));
}

export async function getGoalsForAccount(
  store: WorkbenchRelationalStore,
  tenantId: string,
  accountId: string
): Promise<Record<string, unknown>[]> {
  return store.query<Record<string, unknown>>(
    `SELECT goal_id, name, status, account_id
     FROM spine.goal
     WHERE tenant_id = $1 AND account_id = $2
     LIMIT 20`,
    [tenantId, accountId]
  );
}

export async function getFabricEntities(
  store: WorkbenchRelationalStore,
  tenantId: string,
  entityTypes: readonly string[]
): Promise<Record<string, unknown>[]> {
  if (entityTypes.length === 0) return [];
  const placeholders = entityTypes.map((_, index) => `$${index + 2}`).join(", ");
  return store.query<Record<string, unknown>>(
    `SELECT canonical_id, entity_type, name, status, domain, data
     FROM spine.current_entities
     WHERE tenant_id = $1 AND entity_type IN (${placeholders})
     ORDER BY valid_from DESC
     LIMIT 50`,
    [tenantId, ...entityTypes]
  );
}

export function mapFabricRow(row: Record<string, unknown>): Record<string, unknown> | null {
  const id = asString(row.canonical_id ?? row.id);
  const title = asString(row.name ?? row.title);
  if (!id || !title) return null;
  const data = isRecord(row.data) ? row.data : {};
  const summary = asString(data.summary ?? data.description ?? row.domain);
  return {
    id,
    title,
    description: summary || "Recorded in Spine Fabric for this tenant.",
    status: asString(row.status) || "recorded",
    kind: asString(row.entity_type) || "entity",
  };
}

async function bindingJson(
  fetcher: ServiceBindingFetcher,
  path: string,
  headers?: unknown
): Promise<unknown> {
  const response = await fetcher.fetch(new Request(`https://internal${path}`), {
    method: "GET",
    headers: headers as Record<string, string>,
  });
  if (!response.ok) throw new Error(`binding_${response.status}`);
  return response.json();
}

function jsonRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (isRecord(payload) && Array.isArray(payload.data)) return payload.data.filter(isRecord);
  return [];
}

function capabilityIdsFromRows(rows: Record<string, unknown>[]): string[] {
  return rows
    .map((row) => String(row.id ?? row.capability_id ?? row.capabilityId ?? row.capability ?? ""))
    .filter(Boolean);
}

/** Capability ids for coverage evaluation — not gated on Deep hydration slices. */
async function resolveTenantCapabilityIds(
  input: AssembleWorkbenchRouteInput,
  capabilitySlice: AssembledSlice<Record<string, unknown>[]>
): Promise<string[]> {
  const fromSlice = capabilityIdsFromRows(capabilitySlice.data);
  if (fromSlice.length > 0) return fromSlice;
  const cap = input.bindings?.CAPABILITY;
  if (!cap) return [];
  try {
    const payload = await bindingJson(cap, "/api/v1/capabilities/effective", input.sessionHeaders);
    return capabilityIdsFromRows(jsonRows(payload));
  } catch {
    return [];
  }
}

async function timed<T>(timings: Record<string, number>, key: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    return await fn();
  } finally {
    timings[key] = Date.now() - started;
  }
}

export function assertAssemblerUsesInternalTransportOnly(source: string): string[] {
  const violations: string[] = [];
  if (/fetch\(\s*["']https:\/\/gateway/i.test(source)) {
    violations.push("assembler must not fetch public Gateway HTTP");
  }
  if (/from\s+["']@neondatabase\/serverless["']/.test(source)) {
    violations.push("assembler must not import Neon SDK");
  }
  return violations;
}

function defaultMaturity(input: AssembleWorkbenchRouteInput): RouteRequirementMaturity {
  if (input.maturity) return input.maturity;
  if (input.identity.routeId === "account-360" || input.identity.routeId === "account360") {
    return ACCOUNT_360_MATURITY;
  }
  return "day1";
}

/**
 * Parallel route assembler. Independent slices start together.
 * Gradual catalogs (Account 360) only run slices whose tools exist.
 * Day 1 missing store + missing Spine binding → degraded, not client REST fan-out.
 */
export async function assembleWorkbenchRoute(
  input: AssembleWorkbenchRouteInput
): Promise<AssembledWorkbenchRoute> {
  const hydration = input.hydration ?? "operational";
  const maturity = defaultMaturity(input);
  const catalog = requirementsForHydration(input.requirements, hydration);
  const availability = sliceToolAvailability(input);
  const requirements = enableAvailableRequirements(catalog, availability, maturity);
  const pendingSlices = pendingRequirementKeys(catalog, requirements);
  const timingsMs: Record<string, number> = {};
  const entityId = input.identity.entityId ?? input.identity.accountId;
  const store = input.store;
  const spine = input.bindings?.SPINE;
  const canReadSql = Boolean(store);

  if (!input.identity.tenantId || !input.identity.principalId) {
    return deniedRoute(input.identity, catalog, requirements, pendingSlices, maturity, hydration, timingsMs);
  }

  const account = emptySlice<Record<string, unknown> | null>(null, !requirements.account);
  const entity = emptySlice<Record<string, unknown> | null>(null, !requirements.entity);
  const kpis = emptySlice<Record<string, unknown>[]>([], !requirements.kpis);
  const signals = emptySlice<Record<string, unknown>[]>([], !requirements.signals);
  const work = emptySlice<AssembledOpenWork[]>([], !requirements.work);
  const goals = emptySlice<Record<string, unknown>[]>([], !requirements.goals);
  const capabilities = emptySlice<Record<string, unknown>[]>([], !requirements.capabilities);
  const continuity = emptySlice<Record<string, unknown> | null>(null, !requirements.continuity);
  const fabric = emptySlice<Record<string, unknown>[]>([], !requirements.fabric);

  const slices = { account, entity, kpis, signals, work, goals, capabilities, continuity, fabric };
  const tasks: Promise<void>[] = [];

  const runSlice = (key: string, enabled: boolean | undefined, fn: () => Promise<void>) => {
    if (!enabled) return;
    tasks.push(timed(timingsMs, key, fn).then(() => undefined));
  };

  runSlice("account", requirements.account && Boolean(input.identity.accountId), async () => {
    const id = input.identity.accountId!;
    if (store) {
      const row = await getAccountContext(store, input.identity.tenantId, id);
      slices.account = { status: row ? "ready" : "empty", data: row };
      return;
    }
    if (spine) {
      const payload = await bindingJson(
        spine,
        `/api/v1/spine/operational/entity360/${encodeURIComponent(id)}`,
        input.sessionHeaders
      );
      const row = isRecord(payload) && isRecord(payload.data) ? payload.data : isRecord(payload) ? payload : null;
      slices.account = { status: row ? "ready" : "empty", data: row };
      return;
    }
    slices.account = { status: "unavailable", data: null };
  });

  runSlice("entity", requirements.entity && Boolean(entityId), async () => {
    const id = entityId!;
    if (store) {
      const row = await getAccountContext(store, input.identity.tenantId, id);
      slices.entity = { status: row ? "ready" : "empty", data: row };
      return;
    }
    if (spine) {
      const payload = await bindingJson(
        spine,
        `/api/v1/spine/entities?id=${encodeURIComponent(id)}`,
        input.sessionHeaders
      );
      const rows = jsonRows(payload);
      slices.entity = { status: rows[0] ? "ready" : "empty", data: rows[0] ?? null };
      return;
    }
    slices.entity = { status: "unavailable", data: null };
  });

  runSlice("kpis", requirements.kpis && Boolean(entityId), async () => {
    const id = entityId!;
    if (store) {
      slices.kpis = fromRows(await getKpisForEntity(store, input.identity.tenantId, id), false);
      return;
    }
    if (spine) {
      slices.kpis = fromRows(
        jsonRows(await bindingJson(spine, `/api/v1/spine/kpis?entity=${encodeURIComponent(id)}`, input.sessionHeaders)),
        false
      );
      return;
    }
    slices.kpis = { status: "unavailable", data: [] };
  });

  runSlice("signals", requirements.signals, async () => {
    if (store && entityId) {
      slices.signals = fromRows(await getSignalsForEntity(store, input.identity.tenantId, entityId), false);
      return;
    }
    if (store && requirements.work) {
      slices.signals = fromRows([], false);
      return;
    }
    if (spine) {
      const path = entityId
        ? `/api/v1/spine/signals?entity=${encodeURIComponent(entityId)}`
        : "/api/v1/spine/signals";
      slices.signals = fromRows(jsonRows(await bindingJson(spine, path, input.sessionHeaders)), false);
      return;
    }
    slices.signals = { status: "unavailable", data: [] };
  });

  runSlice("work", requirements.work, async () => {
    if (store) {
      const rows = await getOpenWork(store, input.identity.tenantId, input.identity.principalId);
      slices.work = fromRows(rows, false);
      return;
    }
    if (spine) {
      const rows = jsonRows(
        await bindingJson(spine, "/api/v1/spine/work?mine=true", input.sessionHeaders)
      ).map(mapOpenWork);
      slices.work = fromRows(rows, false);
      return;
    }
    slices.work = { status: "unavailable", data: [] };
  });

  runSlice("goals", requirements.goals && Boolean(input.identity.accountId), async () => {
    const id = input.identity.accountId!;
    if (store) {
      slices.goals = fromRows(await getGoalsForAccount(store, input.identity.tenantId, id), false);
      return;
    }
    slices.goals = { status: canReadSql ? "empty" : "unavailable", data: [] };
  });

  runSlice("capabilities", requirements.capabilities, async () => {
    const cap = input.bindings?.CAPABILITY;
    if (!cap) {
      slices.capabilities = { status: "skipped", data: [] };
      return;
    }
    slices.capabilities = fromRows(
      jsonRows(await bindingJson(cap, "/api/v1/capabilities/effective", input.sessionHeaders)),
      false
    );
  });

  runSlice("continuity", requirements.continuity, async () => {
    const continuity = input.bindings?.CONTINUITY;
    if (!continuity) {
      slices.continuity = { status: "skipped", data: null };
      return;
    }
    const payload = await bindingJson(continuity, "/api/v1/continuity/resume", input.sessionHeaders);
    slices.continuity = {
      status: isRecord(payload) ? "ready" : "empty",
      data: isRecord(payload) ? payload : null,
    };
  });

  runSlice("fabric", requirements.fabric, async () => {
    try {
      const types = PLATFORM_FABRIC_ENTITY_TYPES[input.identity.section || ""] ?? [];
      if (types.length === 0) {
        slices.fabric = { status: "empty", data: [] };
        return;
      }
      if (store) {
        const rows = (await getFabricEntities(store, input.identity.tenantId, types))
          .map(mapFabricRow)
          .filter((row): row is Record<string, unknown> => row !== null);
        slices.fabric = fromRows(rows, false);
        return;
      }
      if (spine) {
        const merged: Record<string, unknown>[] = [];
        for (const entityType of types) {
          const payload = await bindingJson(
            spine,
            `/api/v1/spine/entities?type=${encodeURIComponent(entityType)}`,
            input.sessionHeaders
          );
          for (const row of jsonRows(payload)) {
            const mapped = mapFabricRow(row);
            if (mapped) merged.push(mapped);
          }
        }
        slices.fabric = fromRows(merged, false);
        return;
      }
      slices.fabric = { status: "unavailable", data: [] };
    } catch {
      slices.fabric = { status: "unavailable", data: [] };
    }
  });

  const wallStarted = Date.now();
  const results = await Promise.allSettled(tasks);
  timingsMs.wall = Date.now() - wallStarted;
  let degraded = false;
  for (const result of results) {
    if (result.status === "rejected") degraded = true;
  }
  if (maturity === "day1") {
    if (
      slices.work.status === "unavailable" ||
      slices.kpis.status === "unavailable" ||
      slices.signals.status === "unavailable" ||
      slices.account.status === "unavailable"
    ) {
      degraded = true;
    }
  }

  let projectionCoverage: ProjectionCoverageEvaluation | undefined;
  const routeId = input.identity.routeId?.toLowerCase() ?? "";
  if (routeId === "account-360" || routeId === "account360") {
    const capabilityIds = await resolveTenantCapabilityIds(input, slices.capabilities);
    projectionCoverage = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, {
      capabilityIds,
    });
  }

  return {
    contractVersion: "workbench-route.v1",
    hydration,
    identity: input.identity,
    maturity,
    catalog,
    requirements,
    pendingSlices,
    clientRestHydrationCalls: 0,
    authorization: "ok",
    degraded,
    ...slices,
    projectionCoverage,
    timingsMs,
  };
}

function deniedRoute(
  identity: WorkbenchRouteIdentity,
  catalog: RouteDataRequirements,
  requirements: RouteDataRequirements,
  pendingSlices: RouteRequirementKey[],
  maturity: RouteRequirementMaturity,
  hydration: HydrationLevel,
  timingsMs: Record<string, number>
): AssembledWorkbenchRoute {
  return {
    contractVersion: "workbench-route.v1",
    hydration,
    identity,
    maturity,
    catalog,
    requirements,
    pendingSlices,
    clientRestHydrationCalls: 0,
    authorization: "denied",
    degraded: false,
    account: emptySlice(null, true),
    kpis: emptySlice([], true),
    signals: emptySlice([], true),
    work: emptySlice([], true),
    goals: emptySlice([], true),
    capabilities: emptySlice([], true),
    continuity: emptySlice(null, true),
    entity: emptySlice(null, true),
    fabric: emptySlice([], true),
    timingsMs,
  };
}
