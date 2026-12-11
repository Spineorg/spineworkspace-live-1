/** Platform-operator evidence. Customer membership alone never grants this surface. */
export const CONTROL_VIEWS = ["tenants", "releases", "incidents", "access"] as const;
export type ControlView = (typeof CONTROL_VIEWS)[number];
export type ControlScope = { tenantId: string; workspaceId: string; principalId: string };
export interface ControlTenant {
  id: string;
  name: string;
  slug: string;
  plan: string;
  status: string;
  workspaceCount: number;
  memberCount: number;
  updatedAt: string;
  revision: string;
}
export interface ControlRelease {
  id: string;
  service: string;
  environment: string;
  version: string;
  commit: string | null;
  status: string;
  provider: string;
  createdAt: string;
  updatedAt: string;
  revision: string;
  review: {
    verdict: "accepted" | "needs_attention";
    by: string;
    at: string;
    revision: string;
    reason: string;
  } | null;
}
export interface ControlIncident {
  id: string;
  tenantId: string;
  title: string;
  severity: "low" | "medium" | "high" | "critical";
  state: "open" | "acknowledged" | "resolved";
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
export interface ControlEvent {
  id: string;
  operation: string;
  targetId: string;
  actorId: string;
  at: string;
  reason: string;
}
export interface ControlEvidence {
  version: "control-console.v1";
  scope: ControlScope;
  view: ControlView;
  observedAt: string;
  authority: {
    role: "observer" | "operator";
    grantedAt: string;
    grantedBy: string;
    expiresAt: string | null;
  };
  tenants: ControlTenant[];
  releases: ControlRelease[];
  incidents: ControlIncident[];
  events: ControlEvent[];
  truncated: boolean;
}
export type ControlCommand =
  | {
      operation: "rename_tenant";
      targetId: string;
      expectedRevision: string;
      name: string;
      reason: string;
      requestKey: string;
    }
  | {
      operation: "create_incident";
      tenantId: string;
      title: string;
      severity: ControlIncident["severity"];
      reason: string;
      requestKey: string;
    }
  | {
      operation: "transition_incident";
      targetId: string;
      expectedRevision: number;
      state: ControlIncident["state"];
      reason: string;
      requestKey: string;
    }
  | {
      operation: "review_release";
      targetId: string;
      expectedRevision: string;
      verdict: "accepted" | "needs_attention";
      reason: string;
      requestKey: string;
    };
const object = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown, max = 240): v is string =>
  typeof v === "string" &&
  v.trim().length > 0 &&
  v.length <= max &&
  Array.from(v).every(
    (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
  );
const id = (v: unknown): v is string => str(v) && /^[A-Za-z0-9][A-Za-z0-9_.:@-]*$/.test(v);
const instant = (v: unknown): v is string => str(v) && Number.isFinite(Date.parse(v));
const count = (v: unknown): v is number =>
  Number.isSafeInteger(v) && typeof v === "number" && v >= 0;
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const isControlView = (v: unknown): v is ControlView =>
  CONTROL_VIEWS.some((view) => view === v);
export function parseControlCommand(value: unknown): ControlCommand | null {
  const b = object(value);
  if (!b || !str(b.reason, 1000) || !id(b.requestKey) || b.requestKey.length < 16) return null;
  const common = { reason: b.reason.trim(), requestKey: b.requestKey };
  const exact = (keys: string[]) =>
    Object.keys(b).every((k) => ["operation", "reason", "requestKey", ...keys].includes(k));
  if (
    b.operation === "rename_tenant" &&
    exact(["targetId", "expectedRevision", "name"]) &&
    id(b.targetId) &&
    hash(b.expectedRevision) &&
    str(b.name, 160)
  )
    return {
      ...common,
      operation: b.operation,
      targetId: b.targetId,
      expectedRevision: b.expectedRevision,
      name: b.name.trim(),
    };
  if (
    b.operation === "create_incident" &&
    exact(["tenantId", "title", "severity"]) &&
    id(b.tenantId) &&
    str(b.title, 200) &&
    ["low", "medium", "high", "critical"].includes(String(b.severity))
  )
    return {
      ...common,
      operation: b.operation,
      tenantId: b.tenantId,
      title: b.title.trim(),
      severity: b.severity as ControlIncident["severity"],
    };
  if (
    b.operation === "transition_incident" &&
    exact(["targetId", "expectedRevision", "state"]) &&
    id(b.targetId) &&
    count(b.expectedRevision) &&
    b.expectedRevision > 0 &&
    ["open", "acknowledged", "resolved"].includes(String(b.state))
  )
    return {
      ...common,
      operation: b.operation,
      targetId: b.targetId,
      expectedRevision: b.expectedRevision,
      state: b.state as ControlIncident["state"],
    };
  if (
    b.operation === "review_release" &&
    exact(["targetId", "expectedRevision", "verdict"]) &&
    id(b.targetId) &&
    hash(b.expectedRevision) &&
    (b.verdict === "accepted" || b.verdict === "needs_attention")
  )
    return {
      ...common,
      operation: b.operation,
      targetId: b.targetId,
      expectedRevision: b.expectedRevision,
      verdict: b.verdict,
    };
  return null;
}
export function parseControlEvidence(
  value: unknown,
  expected: ControlScope,
  view: ControlView
): ControlEvidence | null {
  const b = object(value),
    s = object(b?.scope),
    a = object(b?.authority);
  if (
    !b ||
    b.version !== "control-console.v1" ||
    b.view !== view ||
    !s ||
    s.tenantId !== expected.tenantId ||
    s.workspaceId !== expected.workspaceId ||
    s.principalId !== expected.principalId ||
    !instant(b.observedAt) ||
    !a ||
    (a.role !== "operator" && a.role !== "observer") ||
    !instant(a.grantedAt) ||
    !id(a.grantedBy) ||
    !(a.expiresAt === null || instant(a.expiresAt)) ||
    typeof b.truncated !== "boolean"
  )
    return null;
  for (const field of ["tenants", "releases", "incidents", "events"])
    if (!Array.isArray(b[field]) || b[field].length > 100) return null;
  const tenants: ControlTenant[] = [],
    releases: ControlRelease[] = [],
    incidents: ControlIncident[] = [],
    events: ControlEvent[] = [];
  for (const v of b.tenants as unknown[]) {
    const r = object(v);
    if (
      !r ||
      !id(r.id) ||
      !str(r.name, 160) ||
      !str(r.slug) ||
      !str(r.plan) ||
      !str(r.status) ||
      !count(r.workspaceCount) ||
      !count(r.memberCount) ||
      !instant(r.updatedAt) ||
      !hash(r.revision)
    )
      return null;
    tenants.push({
      id: r.id,
      name: r.name,
      slug: r.slug,
      plan: r.plan,
      status: r.status,
      workspaceCount: r.workspaceCount,
      memberCount: r.memberCount,
      updatedAt: r.updatedAt,
      revision: r.revision,
    });
  }
  for (const v of b.releases as unknown[]) {
    const r = object(v);
    if (
      !r ||
      !id(r.id) ||
      !str(r.service) ||
      !str(r.environment) ||
      !str(r.version) ||
      !(r.commit === null || str(r.commit)) ||
      !str(r.status) ||
      !str(r.provider) ||
      !instant(r.createdAt) ||
      !instant(r.updatedAt) ||
      !hash(r.revision)
    )
      return null;
    const q = object(r.review);
    let review: ControlRelease["review"] = null;
    if (r.review !== null) {
      if (
        !q ||
        (q.verdict !== "accepted" && q.verdict !== "needs_attention") ||
        !id(q.by) ||
        !instant(q.at) ||
        !hash(q.revision) ||
        !str(q.reason, 1000)
      )
        return null;
      review = { verdict: q.verdict, by: q.by, at: q.at, revision: q.revision, reason: q.reason };
    }
    releases.push({
      id: r.id,
      service: r.service,
      environment: r.environment,
      version: r.version,
      commit: typeof r.commit === "string" ? r.commit : null,
      status: r.status,
      provider: r.provider,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      revision: r.revision,
      review,
    });
  }
  for (const v of b.incidents as unknown[]) {
    const r = object(v);
    if (
      !r ||
      !id(r.id) ||
      !id(r.tenantId) ||
      !str(r.title, 200) ||
      !["low", "medium", "high", "critical"].includes(String(r.severity)) ||
      !["open", "acknowledged", "resolved"].includes(String(r.state)) ||
      !count(r.revision) ||
      r.revision < 1 ||
      !id(r.createdBy) ||
      !id(r.updatedBy) ||
      !instant(r.createdAt) ||
      !instant(r.updatedAt)
    )
      return null;
    incidents.push({
      id: r.id,
      tenantId: r.tenantId,
      title: r.title,
      severity: r.severity as ControlIncident["severity"],
      state: r.state as ControlIncident["state"],
      revision: r.revision,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      updatedBy: r.updatedBy,
      updatedAt: r.updatedAt,
    });
  }
  for (const v of b.events as unknown[]) {
    const r = object(v);
    if (
      !r ||
      !id(r.id) ||
      !id(r.targetId) ||
      !str(r.operation) ||
      !id(r.actorId) ||
      !instant(r.at) ||
      !str(r.reason, 1000)
    )
      return null;
    events.push({
      id: r.id,
      targetId: r.targetId,
      operation: r.operation,
      actorId: r.actorId,
      at: r.at,
      reason: r.reason,
    });
  }
  if (
    (view !== "tenants" && tenants.length) ||
    (view !== "releases" && releases.length) ||
    (view !== "incidents" && incidents.length) ||
    [tenants, releases, incidents, events].some(
      (rows) => new Set(rows.map((r) => r.id)).size !== rows.length
    )
  )
    return null;
  return {
    version: "control-console.v1",
    scope: { ...expected },
    view,
    observedAt: b.observedAt,
    authority: {
      role: a.role,
      grantedAt: a.grantedAt,
      grantedBy: a.grantedBy,
      expiresAt: typeof a.expiresAt === "string" ? a.expiresAt : null,
    },
    tenants,
    releases,
    incidents,
    events,
    truncated: b.truncated,
  };
}
