import { Agent, callable } from "agents";
import type { Env } from "../types";

const REQUIRED_HERMES_TWIN_CAPABILITIES = [
  "twin.identity.soul",
  "twin.context.project",
  "continuity.sessions",
  "continuity.session_search",
  "memory.persistent",
  "skills.registry",
  "skills.auto_load",
  "tools.toolsets",
  "agents.delegate",
  "mcp.client",
  "runtime.api.capabilities",
] as const;

const RECOMMENDED_HERMES_TWIN_CAPABILITIES = [
  "plugins.runtime",
  "automation.schedule",
  "runtime.checkpoint",
  "runtime.api.skills",
  "runtime.api.toolsets",
] as const;

type HermesTwinReadiness = "READY" | "PARTIAL" | "BLOCKED";

interface LearnedRuntimeSnapshot {
  runtimeId: "hermes-agent";
  runtimeInstanceId: string;
  version?: string;
  capabilities: string[];
  skills: string[];
  toolsets: string[];
  source: "host-connected" | "host-controlled";
  observedAt: string;
}

interface ConfigurationAgentState {
  tenant_id: string;
  learned_runtime?: LearnedRuntimeSnapshot;
  updated_at: string;
}

/**
 * Configuration Agent
 *
 * Silent control-plane agent that learns a normalized, non-secret Hermes Agent
 * capability snapshot from Connected Ecosystem discovery and compiles the
 * desired Twin runtime profile.
 *
 * It does NOT:
 * - hold provider credentials or OAuth tokens;
 * - choose a model/provider for the user;
 * - activate every discovered tool/skill/MCP;
 * - grant execution authority;
 * - write canonical Spine truth.
 *
 * Canonical mapping: packages/skills/src/hermes-twin-runtime/SKILL.md
 */
export class ConfigurationAgent extends Agent<Env, ConfigurationAgentState> {
  initialState: ConfigurationAgentState = {
    tenant_id: "",
    updated_at: new Date().toISOString(),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql`
      CREATE TABLE IF NOT EXISTS learned_runtime_profiles (
        runtime_instance_id TEXT PRIMARY KEY,
        runtime_id TEXT NOT NULL,
        version TEXT,
        source TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        skills_json TEXT NOT NULL,
        toolsets_json TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `;
  }

  @callable()
  async init(tenantId: string) {
    this.setState({
      ...this.state,
      tenant_id: tenantId,
      updated_at: new Date().toISOString(),
    });
  }

  /**
   * Learn verified runtime metadata supplied by host-connected discovery.
   * The caller is responsible for authenticating to Hermes; this method
   * accepts capability metadata only and intentionally has no credential field.
   */
  @callable()
  async learnHermesRuntime(snapshot: {
    runtimeInstanceId: string;
    version?: string;
    capabilities: string[];
    skills?: string[];
    toolsets?: string[];
    source?: "host-connected" | "host-controlled";
    observedAt?: string;
  }) {
    const now = new Date().toISOString();
    const learned: LearnedRuntimeSnapshot = {
      runtimeId: "hermes-agent",
      runtimeInstanceId: snapshot.runtimeInstanceId,
      version: snapshot.version,
      capabilities: unique(snapshot.capabilities),
      skills: unique(snapshot.skills || []),
      toolsets: unique(snapshot.toolsets || []),
      source: snapshot.source || "host-connected",
      observedAt: snapshot.observedAt || now,
    };

    this.sql`
      INSERT INTO learned_runtime_profiles (
        runtime_instance_id, runtime_id, version, source,
        capabilities_json, skills_json, toolsets_json, observed_at, updated_at
      ) VALUES (
        ${learned.runtimeInstanceId},
        ${learned.runtimeId},
        ${learned.version || null},
        ${learned.source},
        ${JSON.stringify(learned.capabilities)},
        ${JSON.stringify(learned.skills)},
        ${JSON.stringify(learned.toolsets)},
        ${learned.observedAt},
        ${now}
      )
      ON CONFLICT(runtime_instance_id) DO UPDATE SET
        version = excluded.version,
        source = excluded.source,
        capabilities_json = excluded.capabilities_json,
        skills_json = excluded.skills_json,
        toolsets_json = excluded.toolsets_json,
        observed_at = excluded.observed_at,
        updated_at = excluded.updated_at
    `;

    this.setState({
      ...this.state,
      learned_runtime: learned,
      updated_at: now,
    });

    return this.compileHermesTwinProfile();
  }

  /**
   * Compile desired state. This never activates a runtime and never returns a
   * concrete model/provider selection.
   */
  @callable()
  async compileHermesTwinProfile() {
    const learned = this.state.learned_runtime;

    if (!learned) {
      return this.compileResult("BLOCKED", [], [...REQUIRED_HERMES_TWIN_CAPABILITIES], [
        "Hermes runtime capability evidence has not been learned from Connected Ecosystem discovery.",
      ]);
    }

    const verified = new Set(learned.capabilities);
    const missing = REQUIRED_HERMES_TWIN_CAPABILITIES.filter((id) => !verified.has(id));
    const missingRecommended = RECOMMENDED_HERMES_TWIN_CAPABILITIES.filter(
      (id) => !verified.has(id)
    );

    const readiness: HermesTwinReadiness = missing.length === 0 ? "READY" : "PARTIAL";
    const warnings = missingRecommended.length
      ? [`Recommended Hermes capabilities not yet verified: ${missingRecommended.join(", ")}`]
      : [];

    return this.compileResult(readiness, [...verified], [...missing], warnings);
  }

  @callable()
  async getHermesTwinReadiness() {
    return this.compileHermesTwinProfile();
  }

  @callable()
  async getLearnedRuntime() {
    return this.state.learned_runtime || null;
  }

  private compileResult(
    readiness: HermesTwinReadiness,
    verifiedCapabilities: string[],
    missingRequiredCapabilities: string[],
    warnings: string[]
  ) {
    return {
      runtimeId: "hermes-agent" as const,
      learnedAt: this.state.learned_runtime?.observedAt || this.state.updated_at,
      readiness,
      verifiedCapabilities,
      missingRequiredCapabilities,
      warnings,
      desiredProfile: {
        surface: "twin" as const,
        humanAiCoordination: "twin_only" as const,
        identity: {
          soul: "required" as const,
          iwCanon: "required" as const,
        },
        continuity: {
          preserveExistingSessions: true as const,
          sessionSearch: "required" as const,
          promotionToSpine: "governed_only" as const,
        },
        skills: {
          mode: "minimal_autoload" as const,
        },
        delegation: {
          enabled: true as const,
          resultsReturnToTwin: true as const,
        },
        capabilities: {
          source: "capability_fabric" as const,
        },
        mcp: {
          source: "connected_ecosystem" as const,
        },
        modelVisibility: "hidden" as const,
        modelSelection: "automatic" as const,
        governedWritesOnly: true as const,
      },
    };
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}
