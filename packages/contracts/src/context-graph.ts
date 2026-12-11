/** Current canonical graph restricted by immutable workspace admission receipts. */
export interface ContextGraphNode {
  id: string; label: string; type: string; version: number; source: string | null; admittedAt: string; evidenceRef: string;
}
export interface ContextGraphEdge { id: string; from: string; to: string; relation: string; observedAt: string }
export interface ContextGraphEvidence {
  version: "context-graph.v1";
  scope: { tenantId: string; workspaceId: string; principalId: string };
  observedAt: string; nodes: ContextGraphNode[]; edges: ContextGraphEdge[]; truncated: boolean;
}
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 1000;
const instant = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
export function parseContextGraphEvidence(input: unknown, expected: ContextGraphEvidence["scope"]): ContextGraphEvidence | null {
  const value = object(input), scope = object(value?.scope);
  if (!value || !scope || value.version !== "context-graph.v1" || scope.tenantId !== expected.tenantId || scope.workspaceId !== expected.workspaceId || scope.principalId !== expected.principalId || !instant(value.observedAt) || typeof value.truncated !== "boolean" || !Array.isArray(value.nodes) || value.nodes.length > 100 || !Array.isArray(value.edges) || value.edges.length > 200) return null;
  const nodes: ContextGraphNode[] = [], edges: ContextGraphEdge[] = [], ids = new Set<string>(), edgeIds = new Set<string>();
  for (const raw of value.nodes) {
    const row = object(raw);
    if (!row || !text(row.id) || ids.has(row.id) || !text(row.label) || !text(row.type) || typeof row.version !== "number" || !Number.isSafeInteger(row.version) || row.version < 1 || !(row.source === null || text(row.source)) || !instant(row.admittedAt) || typeof row.evidenceRef !== "string" || !/^intake:[a-f0-9]{64}$/.test(row.evidenceRef)) return null;
    ids.add(row.id); nodes.push({ id: row.id, label: row.label, type: row.type, version: row.version, source: typeof row.source === "string" ? row.source : null, admittedAt: row.admittedAt, evidenceRef: row.evidenceRef });
  }
  for (const raw of value.edges) {
    const row = object(raw);
    if (!row || !text(row.id) || edgeIds.has(row.id) || !text(row.from) || !ids.has(row.from) || !text(row.to) || !ids.has(row.to) || !text(row.relation) || !instant(row.observedAt)) return null;
    edgeIds.add(row.id); edges.push({ id: row.id, from: row.from, to: row.to, relation: row.relation, observedAt: row.observedAt });
  }
  return { version: "context-graph.v1", scope: { tenantId: expected.tenantId, workspaceId: expected.workspaceId, principalId: expected.principalId }, observedAt: value.observedAt, nodes, edges, truncated: value.truncated };
}

export interface WorkspaceCanonicalEntityEvidence {
  version: "workspace-entity.v1"; scope: ContextGraphEvidence["scope"]; observedAt: string; requestedRef: string;
  entity: ContextGraphNode & { data: Record<string, unknown> };
}
export function parseWorkspaceCanonicalEntity(value: unknown, expected: ContextGraphEvidence["scope"], requestedRef: string): WorkspaceCanonicalEntityEvidence | null {
  const body = object(value), entity = object(body?.entity), data = object(entity?.data);
  if (!body || body.version !== "workspace-entity.v1" || body.requestedRef !== requestedRef || !entity || !data || JSON.stringify(data).length > 32_000) return null;
  const graph = parseContextGraphEvidence({ ...body, version: "context-graph.v1", nodes: [entity], edges: [], truncated: false }, expected);
  return graph ? { version: "workspace-entity.v1", scope: graph.scope, observedAt: graph.observedAt, requestedRef, entity: { ...graph.nodes[0], data } } : null;
}
