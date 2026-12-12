import { describe, it, expect } from "vitest";
import {
  BRIDGE_DISTRIBUTION_PROFILES,
  toolsForDistributionProfile,
  scopesForDistributionProfile,
  hasContinuityBridgeToolScope,
} from "./oauth-scopes";
import {
  INTERNAL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
  PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS,
} from "../continuity-bridge";

const ALL_BRIDGE_TOOLS = [
  "get_my_continuity",
  "get_active_context",
  "get_my_focus",
  "get_context",
  "get_changes",
  "get_related",
  "get_history",
  "get_commitments",
  "get_decisions",
  "get_permitted_memory",
  "get_relevant_knowledge",
  "ask_twin",
  "assign_twin",
  "get_prepared_work",
  "get_available_actions",
  "prepare_action",
  "get_action_plan",
  "approve_action",
  "store_in_spine",
  // ADR-2026-09-27-01: five public projection readers
  "get_goals",
  "get_kpis",
  "get_signals",
  "get_work",
  "get_evidence",
  // ADR-2026-09-27-02: BC-depth + governed change-analysis reads
  "get_business_context",
  "get_context_continuity",
  "get_entity_detail",
  "get_change_impact",
  "get_impact_summary",
  // Internal/elevated
  "project_context",
  "relay_state",
  "handoff_agent",
  "delegate_action",
  "fetch_secret_refs",
];

const PUBLIC_PROFILES = ["chatgpt", "claude", "gemini", "perplexity"] as const;

describe("Continuity Bridge distribution profiles", () => {
  it("limits observation consent to source submission without general writes, approval or execution", () => {
    expect(ALL_BRIDGE_TOOLS.filter(tool => hasContinuityBridgeToolScope(tool, "continuity:observe"))).toEqual(["store_in_spine"]);
    expect(hasContinuityBridgeToolScope("store_in_spine", "mcp:tools continuity:read")).toBe(false);
  });
  it("publishes exactly the 29 ratified semantic Spine tools (ADR-2026-09-27-02)", () => {
    expect(PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS).toHaveLength(29);
    expect(PUBLIC_CONTINUITY_BRIDGE_TOOL_DEFINITIONS.map((tool) => tool.name)).toEqual(
      ALL_BRIDGE_TOOLS.slice(0, 29)
    );
    expect(INTERNAL_CONTINUITY_BRIDGE_TOOL_DEFINITIONS).toHaveLength(5);
  });

  it("exposes all 29 ratified semantic tools for chatgpt and nine for other marketplace profiles", () => {
    for (const profile of PUBLIC_PROFILES) {
      const tools = toolsForDistributionProfile(
        profile,
        ALL_BRIDGE_TOOLS.map((name) => ({ name }))
      );
      const expectedLength = profile === "chatgpt" ? 29 : 9;
      expect(tools).toHaveLength(expectedLength);
      expect(new Set(tools.map((tool: any) => tool.name))).toEqual(
        new Set(BRIDGE_DISTRIBUTION_PROFILES[profile].allowed)
      );
    }
  });

  it("keeps internal profile access to all canonical bridge tools", () => {
    const tools = toolsForDistributionProfile(
      "internal",
      ALL_BRIDGE_TOOLS.map((name) => ({ name }))
    );
    expect(tools).toHaveLength(ALL_BRIDGE_TOOLS.length);
  });

  it("hides elevated/delegation tools from the sealed ChatGPT profile while exposing ratified context tools", () => {
    const internalOnly = [
      "project_context",
      "relay_state",
      "handoff_agent",
      "delegate_action",
      "fetch_secret_refs",
    ];

    const tools = toolsForDistributionProfile(
      "chatgpt",
      ALL_BRIDGE_TOOLS.map((name) => ({ name }))
    );
    const exposed = new Set(tools.map((tool: any) => tool.name));

    for (const tool of internalOnly) {
      expect(exposed.has(tool)).toBe(false);
    }

    const expectedContextTools = [
      "get_business_context",
      "get_kpis",
      "get_signals",
      "get_work",
      "get_permitted_memory",
      "get_context",
      "get_changes",
      "get_related",
      "get_history",
      "get_commitments",
      "get_decisions",
      "get_relevant_knowledge",
      "get_action_plan",
      "get_my_focus",
    ];
    for (const tool of expectedContextTools) {
      expect(exposed.has(tool)).toBe(true);
    }
  });

  it("continues to require continuity:approve for approve_action under public scopes", () => {
    const scopes = scopesForDistributionProfile("chatgpt");
    expect(hasContinuityBridgeToolScope("approve_action", scopes.join(" "))).toBe(true);
    expect(hasContinuityBridgeToolScope("approve_action", "continuity:read")).toBe(false);
  });

  it("continues to require both continuity:write and context:share for delegate_action", () => {
    const publicScopes = scopesForDistributionProfile("chatgpt");
    expect(hasContinuityBridgeToolScope("delegate_action", publicScopes.join(" "))).toBe(false);
    expect(hasContinuityBridgeToolScope("delegate_action", "continuity:write context:share")).toBe(
      true
    );
  });
});
