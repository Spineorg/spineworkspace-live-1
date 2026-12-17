import { catalog } from "./catalog";
import type { Topology } from "./types";

/** Service-to-service dependency graph: declared dependencies plus Cloudflare service bindings. */
export function getTopology(): Topology {
  return {
    nodes: catalog.nodes.map((node) => ({ ...node })),
    edges: catalog.edges.map((edge) => ({ ...edge })),
  };
}
