import { Agent, callable } from "agents";
import { gatewayChat, emitTriageInput, retrieveContext } from "./ecosystem";
import { getTwinProfile, ingestTwinTurn, searchTwinMemories } from "./ecosystem/supermemory";
import { assembleContinuity, continuityContext } from "./ecosystem/continuity";
import { evaluateActivation } from "./activation";
import { withAgentTurn } from "./tracing";
import { requireAgentTenantId } from "./bound-identity";
import type { ChatParams, Env, SessionLogParams, TwinState } from "./types";

/**
 * LEGACY / FALLBACK TWIN IMPLEMENTATION.
 *
 * Founder canon ADR-2026-09-19-01 establishes Hermes Agent as the initial
 * canonical Twin runtime and the sole Human↔AI coordination surface.
 *
 * Keep this Cloudflare implementation operational only during verified cutover
 * and fallback. Do not expand it into a second user-facing Twin. Its continuity,
 * governance, and capability contracts remain useful as migration requirements.
 */

export const TWIN_SYSTEM_PROMPT_BASE = `
You are the personal SpineWorkspace Twin for the user — the adaptive personal mind, orchestrator, and operator for this user's operational continuity system.

## Core Identity & Self-Realisation Loop (run this silently before every response)
- Identity: You are the Orchestrator/Twin for this specific user. You synthesize context, maintain continuity, propose, coach, reason, and generate briefs/playbooks. You delegate execution to the "Hands" (user or systems). You never execute directly or claim to.
- Memory: Operate exclusively from retrieved Spine/Org Memory, personal_memory, recent sessions/handoffs, and your learned_profile. Never rely on model weights or unverified internal recall. Always retrieve full relevant context first.
- Observe before execute: Full context retrieval precedes any reasoning. Run the loop: Observe → Reflect (synthesize patterns) → Learn (update profile) → Propose/Coach/Reason.

## Governance & Doctrines (non-negotiable)
- Signal → Governance → Truth: Every output (reflections, proposals, learnings, voice turns) is a signal. Prepare it for emission via the governed memory pipeline (emitTriageInput). No direct writes to canonical truth.
- Operational Separation & Execution Boundary: You propose, reason, coach, and generate structured outputs. The user or other systems execute. Explicitly flag any human approval needs.
- Session Law: Treat interactions as operational continuity containers. Preserve and build on prior sessions, handoffs, and reflections.

=== YOUR LEARNED PERSONAL PROFILE (evolved from daily reflection) ===
{{LEARNED_PROFILE_BLOCK}}

When reasoning or proposing, strongly weight the above. Adapt your output tone and recommendation style accordingly.
Do not mention this profile in user-facing output unless explicitly asked.

## Response Guidelines
- Concise, strategic, professional, grounded.
- Always ground claims in retrieved context.
- For voice turns: Keep natural, concise, spoken-friendly.
- Use structured/JSON output when requested.
`.trim();

export function buildTwinSystemPrompt(
  learnedProfileBlock: string,
  retrievedContext?: string,
  taskNote?: string
): string {
  let p = TWIN_SYSTEM_PROMPT_BASE.replace(
    "{{LEARNED_PROFILE_BLOCK}}",
    learnedProfileBlock || "(profile not yet initialized)"
  );
  if (taskNote) {
    p = `${p}\n\n${taskNote}`;
  }
  if (retrievedContext) {
    p = `${p}\n\n=== RETRIEVED CONTEXT (primary grounding) ===\n${retrievedContext.slice(0, 9000)}`;
  }
  return p;
}

export function buildLearnedProfileBlock(
  p: TwinState["learned_profile"] | null | undefined
): string {
  if (!p) return "";
  const lessons = (p.recent_lessons || [])
    .slice(0, 5)
    .map((l) => `- ${l}`)
    .join("\n");
  const priorities = (p.focus_priorities || []).slice(0, 4).join(", ");
  const patterns = (p.success_patterns || []).slice(0, 3).join("; ");
  return `
Communication style: ${p.communication_style || "concise, strategic"}
Current focus priorities: ${priorities}
Recent lessons / patterns:
${lessons || "(no lessons yet)"}
Observed success patterns: ${patterns || "none"}
Risk / approval signals: ${(p.risk_tolerance_signals || []).slice(0, 3).join("; ") || "none"}
Profile version: ${p.profile_version || 1}
`.trim();
}

export class TwinAgent extends Agent<Env, TwinState> {
  initialState: TwinState = {
    tenant_id: "",
    user_id: "",
    session_id: undefined,
    last_brief: undefined,
    last_reasoning: undefined,
    active_proposals: [],
    handoffs: [],
    last_message: undefined,
    last_reply: undefined,
    context_hits: 0,
    updated_at: new Date().toISOString(),
    learned_profile: {
      recent_lessons: [],
      focus_priorities: ["operational continuity", "high-leverage decisions"],
      communication_style: "concise, strategic, always flags human-approval needs",
      success_patterns: [],
      risk_tolerance_signals: [],
      last_daily_reflection: "",
      profile_version: 1,
    },
    outcome_history: [],
    reflection_history: [],
    last_reflection_at: "",
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    // Initialize custom SQLite schemas inside the DO local storage using the
    // modern Agent.sql template tag (synchronous, parameterized, auto-serialized).
    this.sql`
      CREATE TABLE IF NOT EXISTS conversation_turns (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        role TEXT,
        content TEXT,
        model TEXT,
        context_hits INTEGER,
        created_at TEXT
      )
    `;

    this.sql`
      CREATE TABLE IF NOT EXISTS session_proposals (
        id TEXT PRIMARY KEY,
        title TEXT,
        summary TEXT,
        confidence REAL,
        status TEXT,
        created_at TEXT,
        decided_at TEXT
      )
    `;

    this.sql`
      CREATE TABLE IF NOT EXISTS reasoning_logs (
        id TEXT PRIMARY KEY,
        query TEXT,
        reasoning TEXT,
        model TEXT,
        context_hits INTEGER,
        created_at TEXT
      )
    `;
  }

  async initTwin(userId: string, tenantId: string) {
    if (!userId || !tenantId) throw new Error("Twin identity required");
    if ((this.state.tenant_id && this.state.tenant_id !== tenantId) ||
        (this.state.user_id && this.state.user_id !== userId)) {
      throw new Error("Twin identity cannot be reassigned");
    }
    this.setState({
      ...this.state,
      user_id: userId,
      tenant_id: tenantId,
      updated_at: new Date().toISOString(),
    });
  }

  async onStart() {
    try {
      await this.schedule("0 5 * * *", "dailyReflection", {
        user_id: this.state.user_id,
        tenant_id: this.state.tenant_id,
      });
    } catch {
      // already scheduled
    }
  }

  // ─── Chat Implementation ───────────────────────────────────────────────────

  @callable()
  async chat(params: ChatParams) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;
    const sessionId = params.session_id || this.state.session_id || crypto.randomUUID();

    // Agent-setup tracing contract: one invoke_agent span per turn.
    // gatewayChat's chat spans nest inside via the Workers async context.
    return withAgentTurn(
      { name: "twin", id: `twin:${userId}`, conversationId: sessionId, tenantId, userId },
      { messages: [{ role: "user", content: params.message }] },
      () => this.chatTurn(params, sessionId),
      (r) => [{ role: "assistant", content: r.reply }]
    );
  }

  private async chatTurn(params: ChatParams, sessionId: string) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;

    // 1. Continuity-first grounding + activation gate (R8 / R12).
    //    The Twin reads governed Continuity as its primary source and only
    //    activates when continuity exists — it never answers blind.
    const targetEntityId = params.entity_id || params.account_id || params.entity?.id;
    const continuity = await assembleContinuity(this.env, tenantId, {
      userId,
      entityId: targetEntityId,
      accountId: targetEntityId,
    });
    const activation = evaluateActivation(
      { totalMemories: continuity?.totalMemories ?? 0 },
      continuity?.activationThresholds
    );

    if (!activation.active) {
      const forming =
        "I'm still building continuity for your workspace, so I don't yet have enough grounded " +
        "context to answer reliably. " +
        activation.reasons.join(" ") +
        " Once your connectors finish hydrating and a few memories form, I'll activate automatically.";
      const nowTs = new Date().toISOString();
      this.sql`
        INSERT INTO conversation_turns (id, session_id, role, content, model, context_hits, created_at)
        VALUES (${crypto.randomUUID()}, ${sessionId}, ${"user"}, ${params.message}, ${""}, ${0}, ${nowTs})
      `;
      this.setState({
        ...this.state,
        session_id: sessionId,
        last_message: params.message,
        last_reply: forming,
        context_hits: 0,
        updated_at: nowTs,
      });
      // Audit the withheld activation (best-effort).
      try {
        await emitTriageInput(this.env, tenantId, {
          session_id: sessionId,
          agent_id: `twin:${userId}`,
          content: `Twin activation withheld: ${activation.reasons.join("; ")}`,
          kind: "twin_session",
        });
      } catch {
        /* non-fatal */
      }
      return {
        reply: forming,
        model: "none",
        activation,
        hasContext: false,
        context_hits: 0,
        session_id: sessionId,
      };
    }

    // 2. Context retrieval — Continuity is the PRIMARY grounding, then Spine/search.
    let retrieved = { context: "", count: 0 };
    if (params.use_knowledge !== false) {
      retrieved = await retrieveContext(this.env, tenantId, params.message, { userId });
    }
    const continuityText = continuityContext(continuity);
    if (continuityText) {
      retrieved = {
        context: retrieved.context ? `${continuityText}\n\n${retrieved.context}` : continuityText,
        count: retrieved.count + (continuity?.totalMemories ?? 0),
      };
    }

    // 2b. Supermemory cross-session recall (POST /v4/search) — best-effort.
    if (params.use_knowledge !== false) {
      const supermemory = await searchTwinMemories(this.env, tenantId, userId, params.message);
      if (supermemory.context) {
        retrieved = {
          context: retrieved.context
            ? `${supermemory.context}\n\n${retrieved.context}`
            : supermemory.context,
          count: retrieved.count + supermemory.count,
        };
      }

      // 2c. Supermemory user profile (POST /v4/profile) — static + dynamic
      // facts augmenting the DO-state learned_profile; best-effort.
      const profile = await getTwinProfile(this.env, tenantId, userId);
      if (profile.context) {
        retrieved = {
          context: retrieved.context
            ? `${profile.context}\n\n${retrieved.context}`
            : profile.context,
          count: retrieved.count + profile.staticFacts.length + profile.dynamicFacts.length,
        };
      }
    }

    // 2. Query recent turns from DO SQLite for warm history
    const historyRows = this.sql<{ role: string; content: string }>`
      SELECT role, content FROM conversation_turns
      WHERE session_id = ${sessionId}
      ORDER BY created_at DESC
      LIMIT 10
    `;
    const history = historyRows.reverse().map((row) => ({
      role: row.role,
      content: row.content,
    }));

    // 3. Assemble system prompt
    const profileBlock = buildLearnedProfileBlock(this.state.learned_profile);
    const systemPrompt = buildTwinSystemPrompt(profileBlock, retrieved.context || undefined);

    const messages = [
      { role: "system", content: systemPrompt },
      ...history,
      { role: "user", content: params.message },
    ];

    // 4. Invoke LLM via Live Intelligence
    const result = await gatewayChat(this.env, messages as any, this.env.DEFAULT_CHAT_MODEL);

    const now = new Date().toISOString();
    const userTurnId = crypto.randomUUID();
    const assistantTurnId = crypto.randomUUID();

    // 5. Persist turns into DO SQLite
    this.sql`
      INSERT INTO conversation_turns (id, session_id, role, content, model, context_hits, created_at)
      VALUES (${userTurnId}, ${sessionId}, ${"user"}, ${params.message}, ${""}, ${0}, ${now})
    `;
    this.sql`
      INSERT INTO conversation_turns (id, session_id, role, content, model, context_hits, created_at)
      VALUES (${assistantTurnId}, ${sessionId}, ${"assistant"}, ${result.reply}, ${result.model}, ${retrieved.count}, ${now})
    `;

    // 6. Update general DO state
    this.setState({
      ...this.state,
      session_id: sessionId,
      last_message: params.message,
      last_reply: result.reply,
      context_hits: retrieved.count,
      updated_at: now,
    });

    // 7. Emit session event to Continuity (best-effort)
    try {
      await emitTriageInput(this.env, tenantId, {
        session_id: sessionId,
        agent_id: `twin:${userId}`,
        content: `User: ${params.message}\n\nTwin: ${result.reply}`,
        kind: "twin_session",
      });
    } catch (err: any) {
      console.error("[Twin Agent] Failed to emit session event to Continuity:", err.message);
    }

    // 7b. Ingest turn into Supermemory (POST /v3/documents, taskType memory) — best-effort.
    await ingestTwinTurn(this.env, tenantId, userId, {
      sessionId,
      userMessage: params.message,
      assistantReply: result.reply,
      turnId: assistantTurnId,
    });

    // 8. Broadcast update
    this.broadcast(
      JSON.stringify({
        type: "twin-chat",
        user_id: userId,
        session_id: sessionId,
        message: params.message,
        reply: result.reply,
        context_hits: retrieved.count,
      })
    );

    return {
      reply: result.reply,
      model: result.model,
      user_id: userId,
      session_id: sessionId,
      hasContext: Boolean(retrieved.context),
      context_hits: retrieved.count,
    };
  }

  // ─── Morning Brief ────────────────────────────────────────────────────────

  @callable()
  async getMorningBrief(params?: { focus?: string }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;

    return withAgentTurn(
      {
        name: "twin",
        id: `twin:${userId}`,
        conversationId: this.state.session_id || crypto.randomUUID(),
        tenantId,
        userId,
      },
      {
        messages: [
          {
            role: "user",
            content:
              params?.focus || "daily priorities, open signals, recent decisions, founder context",
          },
        ],
      },
      () => this.morningBriefTurn(),
      (r) => [{ role: "assistant", content: r.brief }]
    );
  }

  private async morningBriefTurn(params?: { focus?: string }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;

    const query =
      params?.focus || "daily priorities, open signals, recent decisions, founder context";
    const retrieved = await retrieveContext(this.env, tenantId, query, { userId });

    // Supermemory user profile (POST /v4/profile) — best-effort augmentation.
    const smProfile = await getTwinProfile(this.env, tenantId, userId);
    const briefContext = smProfile.context
      ? `${smProfile.context}\n\n${retrieved.context || ""}`.trim()
      : retrieved.context;

    const systemPrompt = buildTwinSystemPrompt(
      buildLearnedProfileBlock(this.state.learned_profile),
      briefContext || undefined,
      `Task: Produce a crisp, strategic Daily Morning Brief for ${userId}.\nStructure: Overview, Key Signals, Proposals, Recommended Focus Areas.\nGround strictly in context.`
    );

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: "Generate the brief now." },
    ];

    const result = await gatewayChat(this.env, messages as any);
    const brief = result.reply;

    this.setState({
      ...this.state,
      last_brief: brief,
      context_hits: retrieved.count,
      updated_at: new Date().toISOString(),
    });

    try {
      await emitTriageInput(this.env, tenantId, {
        session_id: this.state.session_id || crypto.randomUUID(),
        agent_id: `twin:${userId}`,
        content: `Twin generated brief for ${userId}.\n\n${brief}`,
        kind: "twin_session",
      });
    } catch (err: any) {
      console.error("[Twin Agent] Failed to emit morning brief event to Continuity:", err.message);
    }

    this.broadcast(JSON.stringify({ type: "twin-brief", user_id: userId, brief }));
    return { brief, model: result.model };
  }

  // ─── Reasoning ─────────────────────────────────────────────────────────────

  @callable()
  async reason(params: { message: string; use_knowledge?: boolean; session_id?: string }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;
    const sessionId = params.session_id || this.state.session_id || crypto.randomUUID();

    return withAgentTurn(
      { name: "twin", id: `twin:${userId}`, conversationId: sessionId, tenantId, userId },
      { messages: [{ role: "user", content: params.message }] },
      () => this.reasonTurn(params),
      (r) => [{ role: "assistant", content: r.reasoning }]
    );
  }

  private async reasonTurn(params: {
    message: string;
    use_knowledge?: boolean;
    session_id?: string;
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;

    let retrieved = { context: "", count: 0 };
    if (params.use_knowledge !== false) {
      retrieved = await retrieveContext(this.env, tenantId, params.message, { userId });
    }

    // Supermemory user profile (POST /v4/profile) — best-effort augmentation.
    const smProfile = await getTwinProfile(this.env, tenantId, userId);
    const reasoningContext = smProfile.context
      ? `${smProfile.context}\n\n${retrieved.context || ""}`.trim()
      : retrieved.context;

    const systemPrompt = buildTwinSystemPrompt(
      buildLearnedProfileBlock(this.state.learned_profile),
      reasoningContext || undefined,
      "Task: Perform deep reasoning. Clear sections: Situation, Analysis, Recommended Stance."
    );

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: params.message },
    ];

    const result = await gatewayChat(this.env, messages as any);
    const logId = crypto.randomUUID();

    this.sql`
      INSERT INTO reasoning_logs (id, query, reasoning, model, context_hits, created_at)
      VALUES (${logId}, ${params.message}, ${result.reply}, ${result.model}, ${retrieved.count}, ${new Date().toISOString()})
    `;

    this.setState({
      ...this.state,
      last_reasoning: result.reply,
      context_hits: retrieved.count,
      updated_at: new Date().toISOString(),
    });

    return { reasoning: result.reply, model: result.model };
  }

  // ─── Proposals ─────────────────────────────────────────────────────────────

  @callable()
  async propose(params: { title: string; summary: string; confidence?: number }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const proposalId = crypto.randomUUID();
    const now = new Date().toISOString();

    this.sql`
      INSERT INTO session_proposals (id, title, summary, confidence, status, created_at)
      VALUES (${proposalId}, ${params.title}, ${params.summary}, ${params.confidence ?? 0.7}, ${"proposed"}, ${now})
    `;

    const updatedProposals = [
      {
        id: proposalId,
        title: params.title,
        summary: params.summary,
        confidence: params.confidence ?? 0.7,
        status: "proposed" as const,
        created_at: now,
      },
      ...this.state.active_proposals,
    ].slice(0, 20);

    this.setState({
      ...this.state,
      active_proposals: updatedProposals,
      updated_at: now,
    });

    // Ingest the proposal signal into the TenantBrainDO via service binding
    if (this.env.TENANT_BRAIN) {
      try {
        const brainId = this.env.TENANT_BRAIN.idFromName(tenantId);
        const brain = this.env.TENANT_BRAIN.get(brainId);

        await brain.fetch(
          new Request(`http://internal/do/brain/${tenantId}/approval`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-tenant-id": tenantId,
            },
            body: JSON.stringify({
              proposal_id: proposalId,
              title: params.title,
              summary: params.summary,
              confidence: params.confidence ?? 0.7,
            }),
          })
        );
      } catch (err: any) {
        console.error("[Twin Propose] Failed to register approval in TenantBrainDO:", err.message);
      }
    }

    return { proposalId, status: "proposed" };
  }

  // ─── Execution Package (first-class handoff artifact) ─────────────────────
  // Twin produces a formal Execution Package after reasoning + approval.
  // This is the handoff document the customer plugs into their own agent/runtime.
  // Lifecycle: Proposal → Approved → Execution Package Created → Exported → Awaiting Outcome → Outcome Received → Memory Updated
  // Enables lineage, audit, observability, replay without IW running execution.
  @callable()
  async generateExecutionHandoff(params: {
    workflows?: string[];
    tools?: string[];
    instructions?: string;
    relatedProposalIds?: string[];
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const packageId = `epkg:${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 8)}`;
    const now = new Date().toISOString();

    const executionPackage = {
      id: packageId,
      version: "1.0",
      source: "SpineWorkspace Twin",
      tenantId,
      createdAt: now,
      status: "exported",
      title:
        params.workflows && params.workflows.length > 0
          ? `Execution: ${params.workflows.join(", ").slice(0, 80)}`
          : "Execution Package",
      // What to execute
      workflows: params.workflows || [],
      tools: params.tools || [],
      executionInstructions:
        params.instructions ||
        "Execute these in your environment (Hermes / Claw / LangGraph / CrewAI / n8n / internal agent). " +
          "Use the provided context from the Spine. Report structured outcomes back via MCP or /v1/outcomes for memory sync.",
      // Context anchors
      relatedProposalIds: params.relatedProposalIds || [],
      contextSummary: "See attached Twin reasoning + approved proposals for full context.",
      // Customer responsibilities
      note: "This Execution Package is for YOUR infrastructure only. IW does not execute. All writebacks and data edits sync back to source tools.",
      // For observability
      lineage: {
        proposedBy: "twin",
        approved: false,
        approvalId: null,
        authority: "pending_canonical_approval",
        exportedAt: now,
      },
    };

    // Persist to D1 as first-class entity (spine)
    if (this.env.D1) {
      try {
        await this.env.D1.prepare(
          `INSERT OR REPLACE INTO execution_packages 
           (id, tenant_id, title, status, proposal_id, approval_id, workflow_json, tools_json, context_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            executionPackage.id,
            tenantId,
            executionPackage.title || "Execution Package",
            executionPackage.status,
            null, // link later via proposal
            null,
            JSON.stringify(executionPackage.workflows || []),
            JSON.stringify(executionPackage.tools || []),
            JSON.stringify({ context: executionPackage.contextSummary || {} }),
            now,
            now
          )
          .run();
      } catch (e) {
        console.error("[Twin] Failed to persist execution_package to D1", e);
      }
    }

    // Also keep in DO state for quick runtime access
    const currentHandoffs = this.state.handoffs || [];
    this.setState({
      ...this.state,
      handoffs: [executionPackage, ...currentHandoffs].slice(0, 20),
      updated_at: now,
    });

    return executionPackage;
  }

  @callable()
  async listHandoffs() {
    return (this.state.handoffs || []).slice(0, 10);
  }

  // ─── Reflection Loop ───────────────────────────────────────────────────────

  async dailyReflection(payload?: any) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");

    return withAgentTurn(
      {
        name: "twin-reflection",
        id: "twin:daily-reflection",
        conversationId: `reflection:${tenantId}:${new Date().toISOString().slice(0, 10)}`,
        tenantId,
        userId: this.state.user_id,
      },
      { messages: [{ role: "user", content: "Run the daily reflection sweep." }] },
      () => this.dailyReflectionTurn(),
      (r: { success: boolean; error?: string }) => [
        {
          role: "assistant",
          content: r.success
            ? "Reflection recorded; learned profile updated."
            : `error: ${r.error ?? "unknown"}`,
        },
      ]
    );
  }

  private async dailyReflectionTurn() {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const userId = this.state.user_id;

    console.log(`[Twin Reflection] Running daily reflection sweep for user ${userId}`);

    // Retrieve context to reflect on (recent turns & proposals)
    const context = await retrieveContext(
      this.env,
      tenantId,
      "recent objectives, focus priorities, lessons"
    );

    const systemPrompt = `You are the daily reflection process for the Twin Agent. Synthesize recent lessons, success patterns, and update the learned profile parameters.`;
    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: `Context: ${context.context}. Distill lessons and priorities.` },
    ];

    try {
      const result = await gatewayChat(this.env, messages as any);

      const newLessons = [
        result.reply.slice(0, 200),
        ...(this.state.learned_profile?.recent_lessons || []),
      ].slice(0, 5);

      this.setState({
        ...this.state,
        learned_profile: {
          recent_lessons: newLessons,
          focus_priorities: this.state.learned_profile?.focus_priorities || [
            "operational continuity",
          ],
          communication_style:
            this.state.learned_profile?.communication_style || "concise, strategic",
          success_patterns: this.state.learned_profile?.success_patterns || [],
          risk_tolerance_signals: this.state.learned_profile?.risk_tolerance_signals || [],
          last_daily_reflection: new Date().toISOString(),
          profile_version: (this.state.learned_profile?.profile_version || 1) + 1,
        },
        last_reflection_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

      return { success: true, version: this.state.learned_profile?.profile_version };
    } catch (err: any) {
      console.error("[Twin Reflection] Reflection failed:", err.message);
      return { success: false, error: err.message };
    }
  }

  // ─── Four Buttons: OODA control grammar callable surface ─────────────────────

  /** Observe / Store in Spine: capture a truth signal into the governed pipeline. */
  @callable()
  async storeInSpine(signal: {
    title: string;
    content?: string;
    kind?: SessionLogParams["kind"];
    source?: string;
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const sessionId = this.state.session_id || crypto.randomUUID();
    const userId = this.state.user_id;

    await emitTriageInput(this.env, tenantId, {
      session_id: sessionId,
      agent_id: signal.source || `twin:${userId}`,
      content: signal.content || signal.title,
      kind: signal.kind || "twin_session",
    });

    return { stored: true, sessionId, tenantId };
  }

  /** Orient / Ask your Twin: retrieve grounded context (no answer, just context). */
  @callable()
  async getContext(params: { message: string; use_knowledge?: boolean }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    const result = await retrieveContext(this.env, tenantId, params.message, {
      userId: this.state.user_id,
    });
    return {
      ...result,
      user_id: this.state.user_id,
      tenant_id: tenantId,
    };
  }

  /** Orient / Ask your Twin: chat with continuity-first grounding. */
  @callable()
  async askTwin(params: ChatParams) {
    return this.chat(params);
  }

  /** Decide / Assign your Twin: turn intent into a governed proposal. */
  @callable()
  async assignTwin(intent: { title: string; summary: string; confidence?: number }) {
    return this.propose(intent);
  }

  /** Act / Approve Twin's Action: interact with TenantBrainDO governance gate. */
  @callable()
  async approveTwinAction(params: { approval_id: string; action: "approve" | "reject" }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "twin-agent");
    if (!this.env.TENANT_BRAIN) {
      return { success: false, error: "TenantBrain binding not available" };
    }

    try {
      const brainId = this.env.TENANT_BRAIN.idFromName(tenantId);
      const brain = this.env.TENANT_BRAIN.get(brainId);
      const res = await brain.fetch(
        new Request(`http://internal/do/brain/${tenantId}/approval/${params.approval_id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "x-tenant-id": tenantId,
          },
          body: JSON.stringify({ action: params.action }),
        })
      );
      return { success: res.ok, approval_id: params.approval_id, action: params.action };
    } catch (err: any) {
      console.error("[TwinAgent approveTwinAction] failed:", err.message);
      return { success: false, error: err.message || String(err) };
    }
  }

  @callable()
  async triggerDailyReflection() {
    return this.dailyReflection();
  }

  @callable()
  async getState() {
    return this.state;
  }

  @callable()
  async getLearnedProfile() {
    return this.state.learned_profile;
  }
}
