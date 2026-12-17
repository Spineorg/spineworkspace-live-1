import type { ServiceLayer, TopologyEdge, TopologyNode } from "@spineworkspace/service-management/inventory";

export type Band = ServiceLayer | "external";

export const bandOrder: Band[] = ["Experience", "Edge", "Identity", "Capability", "Context", "Execution", "Commercial", "Infrastructure", "external"];
export const bandLabels: Record<Band, string> = {
  Experience: "Experience",
  Edge: "Edge",
  Identity: "Identity",
  Capability: "Capability",
  Context: "Context",
  Execution: "Execution",
  Commercial: "Commercial",
  Infrastructure: "Infrastructure",
  external: "Outside this repository",
};

export const NODE_HEIGHT = 50;
const MIN_NODE_WIDTH = 164;
const MAX_NODE_WIDTH = 216;
const GAP_X = 18;
const ROW_HEIGHT = 92;
const GUTTER = 150;
const PAD = 24;
const ARC = 38;
const ORDERING_PASSES = 6;

export type PlacedNode = TopologyNode & { band: Band; x: number; y: number; width: number };
export type PlacedEdge = TopologyEdge & { d: string };
export type Layout = { width: number; height: number; bands: { band: Band; y: number }[]; nodes: PlacedNode[]; edges: PlacedEdge[] };

type Row = { band: Band; members: TopologyNode[] };

/**
 * One row per layer, Experience at the top and binding targets outside the repository at the bottom.
 * Rows with fewer nodes get wider nodes, and nodes in a row are ordered by where their neighbours in
 * other rows sit (a few barycentre passes), which keeps lines from crossing more than they must.
 */
export function layoutTopology(nodes: TopologyNode[], edges: TopologyEdge[]): Layout {
  const bandOf = (node: TopologyNode): Band => (node.kind === "external" ? "external" : node.layer ?? "external");
  const rows: Row[] = bandOrder
    .map((band) => ({ band, members: nodes.filter((node) => bandOf(node) === band) }))
    .filter((row) => row.members.length > 0);
  const widest = Math.max(1, ...rows.map((row) => row.members.length));
  const content = widest * MIN_NODE_WIDTH + (widest - 1) * GAP_X;
  const widthFor = (count: number) => Math.min(MAX_NODE_WIDTH, Math.floor((content - (count - 1) * GAP_X) / count));

  const place = (): PlacedNode[] => rows.flatMap((row, index) => {
    const width = widthFor(row.members.length);
    const rowWidth = row.members.length * width + (row.members.length - 1) * GAP_X;
    const left = GUTTER + (content - rowWidth) / 2;
    const y = PAD + index * ROW_HEIGHT + (ROW_HEIGHT - NODE_HEIGHT) / 2;
    return row.members.map((node, column) => ({ ...node, band: row.band, x: left + column * (width + GAP_X), y, width }));
  });

  const rowOf = new Map(nodes.map((node) => [node.id, bandOf(node)]));
  const neighbours = new Map<string, string[]>(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    if (rowOf.get(edge.from) === rowOf.get(edge.to)) continue;
    neighbours.get(edge.from)?.push(edge.to);
    neighbours.get(edge.to)?.push(edge.from);
  }
  for (let pass = 0; pass < ORDERING_PASSES; pass++) {
    for (const row of pass % 2 === 0 ? rows : [...rows].reverse()) {
      const centre = new Map(place().map((node) => [node.id, node.x + node.width / 2]));
      const score = (node: TopologyNode) => {
        const xs = (neighbours.get(node.id) ?? []).map((id) => centre.get(id)).filter((x): x is number => x !== undefined);
        return xs.length ? xs.reduce((sum, x) => sum + x, 0) / xs.length : centre.get(node.id) ?? 0;
      };
      row.members = row.members
        .map((node, index) => ({ node, index, key: score(node) }))
        .sort((a, b) => a.key - b.key || a.index - b.index)
        .map((entry) => entry.node);
    }
  }

  const placed = place();
  const byId = new Map(placed.map((node) => [node.id, node]));
  const routed = edges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    return from && to ? [{ ...edge, d: route(from, to) }] : [];
  });
  return {
    width: GUTTER + content + PAD,
    height: PAD * 2 + rows.length * ROW_HEIGHT,
    bands: rows.map((row, index) => ({ band: row.band, y: PAD + index * ROW_HEIGHT + ROW_HEIGHT / 2 })),
    nodes: placed,
    edges: routed,
  };
}

function route(from: PlacedNode, to: PlacedNode): string {
  const x1 = from.x + from.width / 2;
  const x2 = to.x + to.width / 2;
  if (from.y === to.y) {
    // Same layer: arc over the row, between the two node tops.
    return `M ${x1} ${from.y} C ${x1} ${from.y - ARC}, ${x2} ${to.y - ARC}, ${x2} ${to.y - 4}`;
  }
  const down = to.y > from.y;
  const y1 = down ? from.y + NODE_HEIGHT : from.y;
  const y2 = down ? to.y - 4 : to.y + NODE_HEIGHT + 4;
  const middle = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`;
}
