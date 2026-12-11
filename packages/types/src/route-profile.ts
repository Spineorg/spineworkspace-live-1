/**
 * Canonical route profiles — the frozen vocabulary agents and capabilities use
 * to request AI capacity without naming a concrete model or provider.
 *
 * Canonical source: `packages/model-gateway/src/omni-route-adapter.ts` (GATE-04).
 * OmniRoute resolves each profile to the actual model/provider at request time;
 * nothing outside OmniRoute may select a concrete model (locked canon, law 11:
 * "OmniRoute reuse — do not build a second generic router").
 */
export type RouteProfile =
  | "fast-interactive" // Low latency, conversational, lightweight
  | "reasoning-standard" // Balanced reasoning, tool calling, structured output
  | "reasoning-deep" // Deep analysis, chain-of-thought, complex reasoning
  | "engineering-standard" // Code generation, technical analysis, debugging
  | "mcp-tool-use" // MCP tool orchestration, multi-step tool chains
  | "sentinel-economy" // Background monitoring, low-cost, batch-friendly
  | "research-cited"; // Research synthesis, citation-heavy, multi-source

export const ROUTE_PROFILES: readonly RouteProfile[] = [
  "fast-interactive",
  "reasoning-standard",
  "reasoning-deep",
  "engineering-standard",
  "mcp-tool-use",
  "sentinel-economy",
  "research-cited",
];
